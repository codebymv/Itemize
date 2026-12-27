import { createHash } from 'node:crypto';
import { Pool, PoolClient } from 'pg';
import { hasLapsed, hasPaidEntitlement, inPaymentGrace, PaidEntitlementState } from '../billing/billing-entitlement';
import { paidEntitlementSql } from '../billing/paid-entitlement.sql';
import { itemizeGraphqlError } from '../common/graphql-error';
import {
  AnyCapability, capabilities, Capability, defaultable, environmentOnly, everyCapability, freeTier, gated,
  isCapability, isPilot, launchSet, managerOnly, ownerOnly, pilots, selfServable, stoppable, studioOnly,
} from './capabilities';

/**
 * One decision for every surface: which capability may this organization use?
 *
 * Inputs, in the order they are applied:
 *   off switch    ITEMIZE_DISABLED_CAPABILITIES turns a capability off for everyone.
 *   grandfather   An organization that predates the policy keeps what it had.
 *                 ITEMIZE_DEFAULT_CAPABILITIES=legacy extends that to every organization.
 *   readiness     The provider is configured and the worker that owns the queue is running.
 *   default set   On when ITEMIZE_DEFAULT_CAPABILITIES names it. Gated capabilities cannot be named.
 *   self-service  On when ITEMIZE_SELF_SERVE_CAPABILITIES names it. Buying a plan is all it takes.
 *   enrollment    On when ITEMIZE_ENABLED_PILOTS names it, the operator is available and the
 *                 organization holds an unexpired enrollment.
 *   role          Sends and money are for the owner, or the owner and admins.
 *   plan          A paid plan where one is needed today. A gated capability needs a card on
 *                 file as well, and a trial does not count as one. A failed renewal has a
 *                 grace period, and after a plan ends its records stay readable.
 *
 * With nothing configured, registration needs an invitation and a new
 * organization has no capability at all.
 */

type Environment = NodeJS.ProcessEnv;

const words = (value?: string) => (value ?? '').split(',').map((word) => word.trim()).filter(Boolean);
const flag = (name: string) => process.env[name]?.trim() === 'true';
const configured = (...names: string[]) => names.every((name) => Boolean(process.env[name]?.trim()));

export const preserving = () => process.env.ITEMIZE_DEFAULT_CAPABILITIES?.trim() === 'legacy';
export const signupMode = (): 'open' | 'invite' =>
  process.env.ITEMIZE_SIGNUP_MODE?.trim() === 'open' ? 'open' : 'invite';
export const switchedOff = (feature: AnyCapability) =>
  words(process.env.ITEMIZE_DISABLED_CAPABILITIES).includes(feature);
const operatorAvailable = () => flag('ITEMIZE_OPERATOR_AVAILABLE');
export const canApprove = (id: number | undefined) => !!id && id > 0 &&
  process.env.ITEMIZE_LAUNCH_APPROVER_USER_ID?.trim() === String(id);
const pilotSwitchedOn = (feature: AnyCapability) =>
  words(process.env.ITEMIZE_ENABLED_PILOTS).includes(feature) && operatorAvailable();
const selfServed = (feature: AnyCapability) =>
  (selfServable as readonly string[]).includes(feature)
  && words(process.env.ITEMIZE_SELF_SERVE_CAPABILITIES).includes(feature);
/** Sold with Studio, so a smaller plan does not open it. An enrollment still can. */
const soldOn = (plan: string | null, feature: Capability) =>
  !studioOnly.includes(feature) || plan === 'unlimited' || plan === 'pro';

const emailDigest = (email: string) => createHash('sha256').update(email.trim().toLowerCase()).digest('hex');

/** Anyone who signs up can buy a plan, so a message may tell them to. */
export const plansOpen = () => preserving()
  || (!switchedOff('checkout') && selfServed('checkout') && ready('checkout'));

/** In invite mode an address must be on the hashed invitation list. */
export function invited(email: string): boolean {
  return signupMode() === 'open'
    || words(process.env.ITEMIZE_INVITE_EMAIL_SHA256).map((word) => word.toLowerCase()).includes(emailDigest(email));
}

export function assertInvited(email: string): void {
  if (!invited(email)) {
    throw itemizeGraphqlError('An invitation is required to continue.', 'FORBIDDEN', { reason: 'INVITATION_REQUIRED' });
  }
}

export function unavailable(): never {
  throw itemizeGraphqlError('This feature is unavailable for this workspace.', 'FORBIDDEN', {
    reason: 'FEATURE_UNAVAILABLE',
  });
}

/**
 * Provider credentials are present and the worker that owns the capability's
 * queue is switched on. A send with no owner would sit queued forever.
 */
export function ready(feature: AnyCapability): boolean {
  switch (feature) {
    case 'estimateDelivery': return configured('RESEND_API_KEY') && flag('ESTIMATE_EMAIL_DELIVERY_SCHEDULER_ENABLED');
    case 'invoiceDelivery': return configured('RESEND_API_KEY') && flag('INVOICE_EMAIL_RECOVERY_ENABLED');
    // Production keeps logos in shared storage, and an upload without it is refused.
    case 'branding': return process.env.NODE_ENV !== 'production'
      || configured('AWS_S3_BUCKET', 'AWS_ACCESS_KEY_ID', 'AWS_SECRET_ACCESS_KEY');
    case 'recurring': return flag('INVOICE_NEST_JOBS_ENABLED');
    case 'connect': return configured('STRIPE_SECRET_KEY')
      && (configured('STRIPE_INVOICE_WEBHOOK_SECRET') || configured('STRIPE_WEBHOOK_SECRET'));
    case 'checkout': return flag('ITEMIZE_SUBSCRIPTION_BILLING_ENABLED')
      && configured('STRIPE_SECRET_KEY', 'STRIPE_BILLING_WEBHOOK_SECRET', 'STRIPE_PRICE_STARTER_MONTHLY');
    case 'team': return configured('RESEND_API_KEY');
    // Booking and form notices are delivered by the workflow worker.
    case 'booking': case 'forms': case 'workflows': return flag('WORKFLOW_NEST_SCHEDULER_ENABLED');
    case 'calendarSync': return configured('GOOGLE_CLIENT_ID', 'GOOGLE_CLIENT_SECRET') && flag('CALENDAR_SYNC_NEST_JOBS_ENABLED');
    case 'signatures': return configured('RESEND_API_KEY', 'AWS_S3_BUCKET') && flag('SIGNATURE_JOBS_SCHEDULER_ENABLED');
    case 'campaigns': return configured('RESEND_API_KEY') && flag('CAMPAIGN_DELIVERY_SCHEDULER_ENABLED');
    case 'messaging': return configured('RESEND_API_KEY') && flag('MESSAGE_DELIVERY_SCHEDULER_ENABLED');
    case 'sms': return configured('TWILIO_ACCOUNT_SID', 'TWILIO_AUTH_TOKEN', 'TWILIO_PHONE_NUMBER')
      && flag('MESSAGE_DELIVERY_SCHEDULER_ENABLED');
    case 'reviews': return configured('RESEND_API_KEY') && flag('REPUTATION_REQUEST_DELIVERY_SCHEDULER_ENABLED');
    case 'social': return configured('FACEBOOK_APP_ID', 'FACEBOOK_APP_SECRET') && flag('SOCIAL_MESSAGE_DELIVERY_SCHEDULER_ENABLED');
    // A revoked link reaches an open viewer through the realtime host.
    case 'chat': case 'sharing': return flag('REALTIME_HOST_NESTJS_ENABLED');
    case 'ai': case 'visitorAssistant': return configured('OPENAI_API_KEY') || configured('GEMINI_API_KEY');
    case 'gleam': return flag('GLEAM_PAIRING_ENABLED');
    default: return true;
  }
}

export type PolicyState = PaidEntitlementState & {
  launch_legacy: boolean;
  /** Set only by a subscription bought through checkout. A trial started without a card has none. */
  stripe_subscription_id: string | null;
  stripe_customer_id: string | null;
  launch_card_verified_at: Date | null;
  /** Pilots the organization holds an unexpired enrollment for. */
  enrolled: string[];
  /** Pilots the organization has ever been enrolled in. Their history stays readable. */
  history: string[];
  role: string;
  email: string;
};

/**
 * Evidence comes from a fresh provider read. Never infer an attached payment
 * method from subscription status. A stalled refresh worker closes access.
 */
export const cardOnFile = (state: Pick<PolicyState, 'plan' | 'subscription_status' | 'trial_ends_at' | 'subscription_grace_ends_at' | 'stripe_subscription_id' | 'stripe_customer_id' | 'launch_card_verified_at'>) =>
  hasPaidEntitlement(state) && (state.subscription_status === 'active' || inPaymentGrace(state))
  && Boolean(state.stripe_subscription_id)
  && Boolean(state.stripe_customer_id)
  && (state.launch_card_verified_at?.getTime() ?? 0) > Date.now() - 86_400_000
  && (state.launch_card_verified_at?.getTime() ?? 0) <= Date.now();

/** `cardOnFile`, for a query. The paid predicate has already checked the end of any grace period. */
export const cardOnFileSql = (organization: string): string => `(${paidEntitlementSql(organization)}
    AND ${organization}.subscription_status IN ('active','past_due') AND ${organization}.stripe_subscription_id IS NOT NULL
    AND NULLIF(${organization}.stripe_customer_id, '') IS NOT NULL AND ${organization}.stripe_subscription_id <> ''
    AND COALESCE(${organization}.launch_card_verified_at > CURRENT_TIMESTAMP - INTERVAL '24 hours'
      AND ${organization}.launch_card_verified_at <= CURRENT_TIMESTAMP, FALSE))`;

const planAllows = (state: PolicyState, feature: Capability) => {
  if (gated.includes(feature)) return cardOnFile(state) && (feature !== 'social' || state.plan !== 'starter');
  return freeTier.includes(feature) || hasPaidEntitlement(state);
};

/** Environment, enrollment and role. Everything except the plan. */
function granted(state: PolicyState, feature: Capability, write: boolean): boolean {
  if (switchedOff(feature)) return false;
  if (feature === 'checkout' && !invited(state.email)) return false;
  if (state.launch_legacy || preserving()) return true;
  if (!ready(feature)) return false;
  const byDefault = defaultable.includes(feature) && words(process.env.ITEMIZE_DEFAULT_CAPABILITIES).includes(feature);
  const bySelfService = selfServed(feature) && soldOn(state.plan, feature);
  const byEnrollment = isPilot(feature) && pilotSwitchedOn(feature) && state.enrolled.includes(feature);
  if (!byDefault && !bySelfService && !byEnrollment) return false;
  if (ownerOnly.includes(feature) && state.role !== 'owner') return false;
  if (managerOnly.includes(feature) && state.role !== 'owner' && state.role !== 'admin') return false;
  return !(write && state.role === 'viewer' && feature !== 'private');
}

export function enabled(state: PolicyState, feature: Capability, { write = false }: { write?: boolean } = {}): boolean {
  if (!granted(state, feature, write)) return false;
  return state.launch_legacy || preserving() || planAllows(state, feature);
}

/** The caller's role lets them run this tool, whatever the plan covers today. */
export const runsTool = (state: PolicyState, feature: Capability): boolean => {
  if (state.role === 'owner') return true;
  if (state.role === 'viewer' || ownerOnly.includes(feature)) return false;
  return state.role === 'admin' || state.launch_legacy || preserving() || !managerOnly.includes(feature);
};

/**
 * A read of existing records. Allowed wherever the organization already has
 * history, and for the launch set after its plan ends. The plan guard has
 * already refused an organization that never had one.
 */
export const readable = (state: PolicyState, feature: Capability) =>
  enabled(state, feature) || state.launch_legacy || preserving() || state.history.includes(feature)
  || ((launchSet as readonly string[]).includes(feature) && granted(state, feature, false));

/** True when the policy changes nothing for this organization. */
export const unrestricted = (state: PolicyState) =>
  (state.launch_legacy || preserving()) && words(process.env.ITEMIZE_DISABLED_CAPABILITIES).length === 0;

/**
 * What the interface may show. A launch capability is listed whatever the plan,
 * because the interface shows its own upgrade prompt. A gated capability is
 * listed only once the card is on file, and `name:card` says that the card is
 * the one thing missing. After a plan has ended the ones in `stoppable` are listed
 * again, because their pages are where something is cancelled or switched off. `name:studio` says it is sold with Studio and no
 * smaller plan, whichever plan this is, and `checkout:owner` that the
 * workspace owner can buy but this member cannot. `membersSend` says that a
 * member may send estimates and invoices here, not only the owner and admins.
 */
export function projection(state: PolicyState): string[] {
  const shown: string[] = [];
  const existing = state.launch_legacy || preserving();
  for (const capability of capabilities) {
    const enrolled = isPilot(capability) && pilotSwitchedOn(capability) && state.enrolled.includes(capability);
    if (!existing && !enrolled && studioOnly.includes(capability) && granted({ ...state, plan: 'unlimited' }, capability, false)) {
      shown.push(`${capability}:studio`);
    }
    if (!granted(state, capability, false)) {
      if (capability === 'checkout' && granted({ ...state, role: 'owner' }, capability, false)) {
        shown.push('checkout:owner');
      }
      continue;
    }
    const open = !gated.includes(capability) || enabled(state, capability)
      || (stoppable.includes(capability) && hasLapsed(state));
    if (open) shown.push(capability);
    else if (!cardOnFile(state)) shown.push(`${capability}:card`);
  }
  if (granted({ ...state, role: 'member' }, 'estimateDelivery', true)
    && granted({ ...state, role: 'member' }, 'invoiceDelivery', true)) shown.push('membersSend');
  if (unrestricted(state)) shown.push('legacy');
  if (invited(state.email)) shown.push('invited');
  return shown;
}

/** What anyone who signs up can use. Undefined when every organization is treated as it was before. */
export const defaultSet = (): Capability[] | undefined => (preserving()
  ? undefined
  : defaultable.filter((capability) => !switchedOff(capability)
    && words(process.env.ITEMIZE_DEFAULT_CAPABILITIES).includes(capability)));

/**
 * Surfaces with no organization follow the environment alone. Enrolling an
 * organization in a pilot never switches one of these on.
 */
export const environmentEnabled = (feature: typeof environmentOnly[number]) =>
  !switchedOff(feature) && (preserving() || (pilotSwitchedOn(feature) && ready(feature)));

/**
 * What this environment is configured to offer, for the operator's console.
 * Names and switches only. The invitation list is never part of it.
 */
export const describeEnvironment = () => ({
  signupMode: signupMode(),
  preserving: preserving(),
  defaultSet: defaultSet() ?? [],
  disabled: everyCapability.filter(switchedOff),
  operatorAvailable: operatorAvailable(),
  visitorAssistant: environmentEnabled('visitorAssistant'),
  pilots: pilots.map((feature) => ({
    capability: feature as string,
    /** Anyone can open it by buying a plan. No enrollment needed. */
    selfServe: !switchedOff(feature) && selfServed(feature),
    /** Named for enrollment here, with the operator available, and not switched off. */
    open: !switchedOff(feature) && pilotSwitchedOn(feature),
    ready: ready(feature),
    needsCard: gated.includes(feature),
  })),
});

type Db = Pick<Pool | PoolClient, 'query'>;

/** Reads the caller's standing in one organization, or in their default one. */
export async function loadPolicy(db: Db, userId: number, organizationId?: number): Promise<PolicyState | undefined> {
  const { rows } = await db.query<PolicyState>(
    `SELECT o.launch_legacy, o.plan, o.subscription_status, o.trial_ends_at, o.subscription_grace_ends_at,
            o.stripe_subscription_id,
            o.launch_card_verified_at, o.stripe_customer_id, m.role, u.email,
            ARRAY(SELECT e.capability FROM launch_enrollments e
                   WHERE e.organization_id = o.id AND e.enabled
                     AND (e.expires_at IS NULL OR e.expires_at > CURRENT_TIMESTAMP)) AS enrolled,
            ARRAY(SELECT e.capability FROM launch_enrollments e WHERE e.organization_id = o.id) AS history
       FROM users u
       JOIN organization_members m ON m.user_id = u.id
        AND m.organization_id = COALESCE($2::int, u.default_organization_id)
       JOIN organizations o ON o.id = m.organization_id
      WHERE u.id = $1`,
    [userId, organizationId ?? null],
  );
  return rows[0];
}

/**
 * The same decision as `enabled`, as a SQL predicate for workers and public
 * routes, which have no signed-in user and so no role. Enrollment and billing
 * are read when work is claimed or published, never cached at enqueue. Only
 * internal identifiers reach the expression.
 */
/**
 * A column of the calling query, placed inside a subquery. A bare name there
 * would be read as a column of the subquery's own table whenever that table
 * has one of the same name, and the comparison would then always hold. So the
 * name must carry its alias. The one bare name allowed is one the subquery's
 * table does not have.
 */
function outerColumn(selector: string, bare?: string): string {
  if (selector !== bare && !/^[a-z_]+\.[a-z_]+$/.test(selector)) throw new Error('Invalid policy selector');
  if (/^launch_(?:org|pilot)\./.test(selector)) throw new Error('Invalid policy selector');
  return selector;
}

export function eligibleOrganization(organization: string, feature: Capability): string {
  // The organizations table has no organization_id column, so that name always means the caller's.
  outerColumn(organization, 'organization_id');
  if (!isCapability(feature)) throw new Error('Invalid policy selector');
  if (switchedOff(feature)) return 'FALSE';
  if (preserving()) return 'TRUE';
  const grandfathered = `EXISTS (SELECT 1 FROM organizations launch_org
    WHERE launch_org.id = ${organization} AND launch_org.launch_legacy)`;
  if (!ready(feature)) return grandfathered;

  const enrollment = `EXISTS (SELECT 1 FROM launch_enrollments launch_pilot
      WHERE launch_pilot.organization_id = launch_org.id AND launch_pilot.capability = '${feature}'
        AND launch_pilot.enabled
        AND (launch_pilot.expires_at IS NULL OR launch_pilot.expires_at > CURRENT_TIMESTAMP))`;
  const byDefault = defaultable.includes(feature) && words(process.env.ITEMIZE_DEFAULT_CAPABILITIES).includes(feature);
  const byEnrollment = isPilot(feature) && pilotSwitchedOn(feature);
  const bySelfService = selfServed(feature);
  if (!byDefault && !bySelfService && !byEnrollment) return grandfathered;

  const conditions: string[] = [];
  if (!byDefault) {
    const grants: string[] = [];
    if (byEnrollment) grants.push(enrollment);
    if (bySelfService) grants.push(studioOnly.includes(feature) ? `launch_org.plan IN ('unlimited','pro')` : 'TRUE');
    if (!grants.includes('TRUE')) conditions.push(grants.length > 1 ? `(${grants.join(' OR ')})` : grants[0]);
  }
  if (gated.includes(feature)) {
    conditions.push(cardOnFileSql('launch_org'));
    if (feature === 'social') conditions.push(`launch_org.plan <> 'starter'`);
  } else if (!freeTier.includes(feature)) {
    conditions.push(paidEntitlementSql('launch_org'));
  }
  return `EXISTS (SELECT 1 FROM organizations launch_org WHERE launch_org.id = ${organization}
    AND (launch_org.launch_legacy OR (${conditions.join(' AND ') || 'TRUE'})))`;
}

/**
 * What was sent stays usable until it is paid, accepted, expired or taken back. So a page a client
 * was given asks for no plan of the business that sent it, only that the tool isn't off for everyone.
 * Sending something new asks `eligibleOrganization`.
 */
export const alreadySent = (feature: Capability): string => (switchedOff(feature) ? 'FALSE' : 'TRUE');

/**
 * For what belongs to a person rather than to an organization: lists, notes,
 * drawings and vaults. Their owner may act under any organization they belong
 * to, so a public link stays up while one of those organizations has every
 * named capability.
 */
export function eligibleAccount(user: string, ...features: Capability[]): string {
  // The membership table has a user_id of its own, so the caller's column must carry its alias.
  if (outerColumn(user).startsWith('launch_member.') || features.length === 0) throw new Error('Invalid policy selector');
  const each = features.map((feature) => eligibleOrganization('launch_member.organization_id', feature));
  if (each.includes('FALSE')) return 'FALSE';
  const needed = each.filter((predicate) => predicate !== 'TRUE');
  if (needed.length === 0) return 'TRUE';
  return `EXISTS (SELECT 1 FROM organization_members launch_member
    WHERE launch_member.user_id = ${user} AND ${needed.join(' AND ')})`;
}

export async function organizationEnabled(db: Db, organizationId: number, feature: Capability): Promise<boolean> {
  const predicate = eligibleOrganization('target.id', feature);
  if (predicate === 'TRUE' || predicate === 'FALSE') return predicate === 'TRUE';
  const result = await db.query(`SELECT ${predicate} AS allowed FROM (SELECT $1::int AS id) target`, [organizationId]);
  return result.rows[0]?.allowed === true;
}

/** Refuses to start on a misspelt name. A typo in the off switch would otherwise leave a capability on. */
export function validateLaunchEnvironment(environment: Environment = process.env): void {
  const approver = environment.ITEMIZE_LAUNCH_APPROVER_USER_ID?.trim();
  if (approver && (!/^[1-9]\d{0,9}$/.test(approver) || Number(approver) > 2147483647)) {
    throw new Error('ITEMIZE_LAUNCH_APPROVER_USER_ID must be a single positive user id');
  }
  const mode = environment.ITEMIZE_SIGNUP_MODE?.trim();
  if (mode && mode !== 'open' && mode !== 'invite') {
    throw new Error('ITEMIZE_SIGNUP_MODE must be either "open" or "invite"');
  }
  const operator = environment.ITEMIZE_OPERATOR_AVAILABLE?.trim();
  if (operator && operator !== 'true' && operator !== 'false') {
    throw new Error('ITEMIZE_OPERATOR_AVAILABLE must be either "true" or "false"');
  }
  const check = (key: string, allowed: readonly string[], problem: string) => {
    const unknown = words(environment[key]).filter((word) => !allowed.includes(word));
    if (unknown.length) throw new Error(`${key} has ${unknown.length} ${problem}`);
  };
  if (environment.ITEMIZE_DEFAULT_CAPABILITIES?.trim() !== 'legacy') {
    check('ITEMIZE_DEFAULT_CAPABILITIES', defaultable,
      'name that the default set cannot grant. Capabilities that send or spend are enrolled per organization');
  }
  check('ITEMIZE_SELF_SERVE_CAPABILITIES', selfServable, 'name that a customer cannot open by buying a plan');
  check('ITEMIZE_ENABLED_PILOTS', [...pilots, ...environmentOnly], 'unknown pilot name');
  check('ITEMIZE_DISABLED_CAPABILITIES', everyCapability, 'unknown capability name');
  if (words(environment.ITEMIZE_INVITE_EMAIL_SHA256).some((word) => !/^[0-9a-f]{64}$/i.test(word))) {
    throw new Error('ITEMIZE_INVITE_EMAIL_SHA256 must be a comma-separated list of SHA-256 digests');
  }
}
