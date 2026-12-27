export type PaidEntitlementState = {
  plan: string | null;
  subscription_status: string | null;
  trial_ends_at: Date | string | null;
  /** Set when a renewal payment fails. Paid tools keep working until then. */
  subscription_grace_ends_at: Date | string | null;
};

/** How long paid tools keep working while Stripe retries a failed renewal. */
export const PAYMENT_GRACE_DAYS = 7;

const PAID_PLANS = new Set(['starter', 'unlimited', 'pro']);
const PLAN_TIERS: Record<string, number> = {
  free: 0,
  starter: 1,
  unlimited: 2,
  pro: 3,
};

const isAfter = (value: Date | string | null | undefined, now: number): boolean => {
  if (!value) return false;
  const time = new Date(value).getTime();
  return Number.isFinite(time) && time > now;
};

/** A renewal failed and the customer still has time to fix the card. */
export const inPaymentGrace = (
  state: Pick<PaidEntitlementState, 'subscription_status' | 'subscription_grace_ends_at'>,
  now = Date.now(),
): boolean =>
  state.subscription_status === 'past_due' && isAfter(state.subscription_grace_ends_at, now);

/**
 * The organization had a trial or a plan and no longer does. It keeps reading
 * and exporting what it made, and can end or stop what it still has
 * (`allowedAfterPlan`). Changing anything else needs a plan.
 */
export const hasLapsed = (state: PaidEntitlementState | undefined, now = Date.now()): boolean =>
  !!state && !hasPaidEntitlement(state, now)
  && !!state.subscription_status && state.subscription_status !== 'none';

/** Paid features fail closed unless billing is active, in grace, or an unexpired trial exists. */
export const hasPaidEntitlement = (
  state: PaidEntitlementState | undefined,
  now = Date.now(),
): boolean => {
  if (!state || !state.plan || !PAID_PLANS.has(state.plan)) return false;
  if (state.subscription_status === 'active') return true;
  if (inPaymentGrace(state, now)) return true;
  return state.subscription_status === 'trialing' && isAfter(state.trial_ends_at, now);
};

export const hasPlanEntitlement = (
  state: PaidEntitlementState | undefined,
  requiredPlan: 'starter' | 'unlimited' | 'pro',
  now = Date.now(),
): boolean =>
  hasPaidEntitlement(state, now) &&
  (PLAN_TIERS[state?.plan ?? 'free'] ?? 0) >= PLAN_TIERS[requiredPlan];

export const signatureDocumentLimit = (plan: string | null): number =>
  plan === 'starter' ? 25 : plan === 'free' || !plan ? 0 : Number.POSITIVE_INFINITY;
