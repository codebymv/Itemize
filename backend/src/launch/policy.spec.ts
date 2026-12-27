import { createHash } from 'node:crypto';
import {
  approvalOnly, capabilities, Capability, defaultable, gated, launchSet, managerOnly, ownerOnly, pilots, selfServable,
} from './capabilities';
import { launchValues, policyKeys, readiness } from '../../test/launch-fixtures';
import { publicOffer } from './offer';
import {
  alreadySent, cardOnFile, cardOnFileSql, defaultSet, describeEnvironment, eligibleAccount, eligibleOrganization, enabled,
  environmentEnabled, invited, plansOpen, PolicyState,
  projection, readable, signupMode, unrestricted, validateLaunchEnvironment,
} from './policy';

const organization = (overrides: Partial<PolicyState> = {}): PolicyState => ({
  launch_legacy: false, plan: 'free', subscription_status: 'none', trial_ends_at: null, subscription_grace_ends_at: null, stripe_subscription_id: null,
  launch_card_verified_at: null, stripe_customer_id: null, enrolled: [], history: [], role: 'owner', email: 'owner@example.invalid', ...overrides,
});
const future = () => new Date(Date.now() + 7 * 86_400_000);
const trial = { plan: 'starter', subscription_status: 'trialing', trial_ends_at: future() };
// Studio, because social is not sold on Solo.
const card = { plan: 'unlimited', subscription_status: 'active', stripe_subscription_id: 'sub_synthetic', stripe_customer_id: 'cus_synthetic', launch_card_verified_at: new Date() };
const grace = { ...card, subscription_status: 'past_due', subscription_grace_ends_at: future() };
const enrolledIn = (...names: Capability[]) => ({ enrolled: names, history: names });

describe('launch policy', () => {
  const original = { ...process.env };
  const configure = (values: Record<string, string>) => Object.assign(process.env, values);
  const everyPilotOn = () => configure({
    ...launchValues, ...readiness, ITEMIZE_ENABLED_PILOTS: pilots.join(','), ITEMIZE_OPERATOR_AVAILABLE: 'true',
  });

  beforeEach(() => {
    for (const key of [...policyKeys, ...Object.keys(readiness), 'STRIPE_WEBHOOK_SECRET', 'GEMINI_API_KEY']) delete process.env[key];
  });
  afterAll(() => { process.env = original; });

  describe('with nothing configured', () => {
    it('needs an invitation to register and gives a new organization nothing', () => {
      expect(signupMode()).toBe('invite');
      expect(invited('anyone@example.invalid')).toBe(false);
      for (const state of [organization(), organization(card), organization({ ...card, ...enrolledIn(...pilots) })]) {
        for (const capability of capabilities) {
          expect([capability, enabled(state, capability)]).toEqual([capability, false]);
          expect([capability, readable(state, capability)]).toEqual([capability, state.history.includes(capability)]);
        }
      }
      expect(projection(organization(card))).toEqual([]);
      expect(defaultSet()).toEqual([]);
      expect(environmentEnabled('visitorAssistant')).toBe(false);
      expect(() => validateLaunchEnvironment({})).not.toThrow();
    });

    it('keeps an organization that predates the policy as it was', () => {
      const state = organization({ launch_legacy: true, role: 'member' });
      for (const capability of capabilities) {
        // Buying needs an invitation in invite mode, for every organization.
        const expected = capability !== 'checkout';
        expect([capability, enabled(state, capability, { write: true })]).toEqual([capability, expected]);
      }
      expect(unrestricted(state)).toBe(true);
      expect(projection(state)).toContain('legacy');
    });
  });

  describe('registration', () => {
    it('admits only hashed addresses in invite mode, whatever their case', () => {
      const digest = createHash('sha256').update('invited@example.invalid').digest('hex');
      configure({ ITEMIZE_INVITE_EMAIL_SHA256: `${digest.toUpperCase()}, ${'0'.repeat(64)}` });
      expect(invited(' Invited@Example.invalid ')).toBe(true);
      expect(invited('other@example.invalid')).toBe(false);
      expect(projection(organization({ email: 'invited@example.invalid' }))).toEqual(['invited']);
    });

    it('admits everyone in open mode', () => {
      configure({ ITEMIZE_SIGNUP_MODE: 'open' });
      expect(signupMode()).toBe('open');
      expect(invited('anyone@example.invalid')).toBe(true);
    });
  });

  describe('the launch values', () => {
    beforeEach(() => configure(launchValues));

    it('give a new organization the launch set and no pilot', () => {
      expect(defaultSet()).toEqual([...launchSet]);
      const paid = organization(trial);
      for (const capability of launchSet) expect([capability, enabled(paid, capability, { write: true })]).toEqual([capability, true]);
      for (const capability of pilots) expect([capability, enabled(paid, capability)]).toEqual([capability, false]);
      expect(projection(paid)).toEqual([...launchSet, 'invited']);
    });

    it('leave the plan rule where it is today for the launch set', () => {
      const free = organization();
      expect(launchSet.filter((capability) => enabled(free, capability))).toEqual(['private', 'settings', 'export']);
      const lapsed = organization({ plan: 'starter', subscription_status: 'past_due', stripe_subscription_id: 'sub_synthetic' });
      expect(enabled(lapsed, 'invoices')).toBe(false);
      // What they made stays readable and exportable. The plan guard refuses a workspace that never had a plan.
      for (const capability of launchSet) expect([capability, readable(lapsed, capability)]).toEqual([capability, true]);
      expect(readable(lapsed, 'campaigns')).toBe(false);
      // The interface still lists the tool so it can show its own upgrade prompt.
      expect(projection(free)).toEqual([...launchSet, 'invited']);
    });

    it('let a viewer read but not change, except their own private capture', () => {
      const viewer = organization({ ...trial, role: 'viewer' });
      expect(enabled(viewer, 'crm')).toBe(true);
      expect(enabled(viewer, 'crm', { write: true })).toBe(false);
      expect(enabled(viewer, 'private', { write: true })).toBe(true);
    });
  });

  describe('a capability that sends or spends', () => {
    beforeEach(everyPilotOn);

    it('covers every pilot that reaches a real person or costs money', () => {
      expect([...gated].sort()).toEqual([
        'ai', 'booking', 'calendarSync', 'campaigns', 'chat', 'connect', 'estimateDelivery', 'forms',
        'invoiceDelivery', 'messaging', 'recurring', 'reviews', 'signatures', 'sms', 'social', 'team', 'workflows',
      ]);
      expect(gated.filter((capability) => defaultable.includes(capability))).toEqual([]);
      expect(approvalOnly.filter((capability) => defaultable.includes(capability))).toEqual([]);
    });

    it.each([...gated])('%s needs an enrollment and a card on file, both', (capability) => {
      const enrollment = enrolledIn(capability);
      expect(enabled(organization(), capability)).toBe(false);
      expect(enabled(organization(trial), capability)).toBe(false);
      expect(enabled(organization(card), capability)).toBe(false);
      expect(enabled(organization(enrollment), capability)).toBe(false);
      expect(enabled(organization({ ...enrollment, ...trial }), capability)).toBe(false);
      expect(enabled(organization({ ...enrollment, ...card, subscription_status: 'past_due' }), capability)).toBe(false);
      expect(enabled(organization({ ...enrollment, ...card, stripe_subscription_id: null }), capability)).toBe(false);
      expect(enabled(organization({ ...enrollment, ...card }), capability, { write: true })).toBe(true);
    });

    it.each([...gated])('%s cannot be granted by the default set', (capability) => {
      configure({ ITEMIZE_DEFAULT_CAPABILITIES: `${launchValues.ITEMIZE_DEFAULT_CAPABILITIES},${capability}` });
      expect(() => validateLaunchEnvironment(process.env)).toThrow(/ITEMIZE_DEFAULT_CAPABILITIES/);
      expect(enabled(organization(card), capability)).toBe(false);
      expect(eligibleOrganization('o.id', capability)).toContain('launch_enrollments');
    });

    it.each([...gated])('%s stays off while its pilot, the operator or its provider is not ready', (capability) => {
      const both = organization({ ...enrolledIn(capability), ...card });
      configure({ ITEMIZE_ENABLED_PILOTS: pilots.filter((name) => name !== capability).join(',') });
      expect(enabled(both, capability)).toBe(false);
      everyPilotOn();
      configure({ ITEMIZE_OPERATOR_AVAILABLE: 'false' });
      expect(enabled(both, capability)).toBe(false);
      everyPilotOn();
      for (const key of Object.keys(readiness)) delete process.env[key];
      expect(enabled(both, capability)).toBe(false);
    });

    it('does not count a trial, a lapsed renewal or a plan without a subscription as a card', () => {
      expect(cardOnFile(organization(trial))).toBe(false);
      expect(cardOnFile(organization({ ...card, subscription_status: 'past_due' }))).toBe(false);
      expect(cardOnFile(organization({ ...card, subscription_status: 'canceled' }))).toBe(false);
      expect(cardOnFile(organization({ ...card, stripe_subscription_id: null }))).toBe(false);
      expect(cardOnFile(organization({ ...card, plan: 'free' }))).toBe(false);
      expect(cardOnFile(organization({ ...card, launch_card_verified_at: null }))).toBe(false);
      expect(cardOnFile(organization({ ...card, launch_card_verified_at: new Date(0) }))).toBe(false);
      expect(cardOnFile(organization({ ...card, launch_card_verified_at: future() }))).toBe(false);
      expect(cardOnFile(organization({ ...card, stripe_customer_id: null }))).toBe(false);
      expect(cardOnFile(organization(card))).toBe(true);
    });

    it('keeps a card through the grace period of a failed renewal', () => {
      expect(cardOnFile(organization(grace))).toBe(true);
      expect(cardOnFile(organization({ ...grace, subscription_grace_ends_at: new Date(0) }))).toBe(false);
      expect(cardOnFile(organization({ ...grace, launch_card_verified_at: null }))).toBe(false);
      expect(enabled(organization({ ...enrolledIn('invoiceDelivery'), ...grace }), 'invoiceDelivery', { write: true })).toBe(true);
    });

    it('tells the interface when the card is the one thing missing', () => {
      const waiting = organization({ ...enrolledIn('estimateDelivery'), ...trial });
      expect(projection(waiting)).toEqual([...launchSet, 'estimateDelivery:card', 'invited']);
      expect(projection(organization({ ...enrolledIn('estimateDelivery'), ...card })))
        .toEqual([...launchSet, 'estimateDelivery', 'invited']);
      expect(projection(organization(card))).toEqual([...launchSet, 'invited']);
    });

    it('keeps a tool in sight after the plan has ended when something in it can still be stopped', () => {
      const names: Capability[] = ['recurring', 'chat', 'estimateDelivery', 'messaging'];
      const ended = { ...card, subscription_status: 'canceled' };
      const after = [...launchSet, 'recurring', 'chat', 'estimateDelivery:card', 'messaging:card'];
      expect(projection(organization({ ...enrolledIn(...names), ...ended })).sort()).toEqual([...after, 'invited'].sort());
      // To see it is all: using it still needs a plan.
      expect(enabled(organization({ ...enrolledIn(...names), ...ended }), 'recurring')).toBe(false);
      expect(projection(organization({ ...enrolledIn(...names), ...ended, role: 'member' }))).not.toContain('recurring');
      expect(projection(organization({ ...enrolledIn(...names), ...trial }))).toContain('recurring:card');
      expect(projection(organization(enrolledIn(...names)))).toContain('recurring:card');
    });

    it('keeps social for the plans it is sold on', () => {
      const solo = organization({ ...enrolledIn('social'), ...card, plan: 'starter' });
      expect(enabled(solo, 'social')).toBe(false);
      expect(projection(solo)).not.toContain('social:card');
      expect(enabled(organization({ ...enrolledIn('social'), ...card }), 'social')).toBe(true);
    });

    it('keeps sends and money for the people who run the organization', () => {
      for (const capability of gated) {
        const member = organization({ ...enrolledIn(capability), ...card, role: 'member' });
        const expected = !managerOnly.includes(capability) && !ownerOnly.includes(capability);
        expect([capability, enabled(member, capability)]).toEqual([capability, expected]);
        const admin = organization({ ...enrolledIn(capability), ...card, role: 'admin' });
        expect([capability, enabled(admin, capability)]).toEqual([capability, !ownerOnly.includes(capability)]);
      }
    });
  });

  describe('approval without a card', () => {
    beforeEach(everyPilotOn);

    it('lets an enrolled owner buy, which is how a card gets on file', () => {
      expect(enabled(organization(), 'checkout')).toBe(false);
      expect(enabled(organization(enrolledIn('checkout')), 'checkout', { write: true })).toBe(true);
      expect(enabled(organization({ ...enrolledIn('checkout'), role: 'admin' }), 'checkout')).toBe(false);
    });

    it('keeps the paid plan rule for the client work integration', () => {
      expect(enabled(organization(enrolledIn('gleam')), 'gleam')).toBe(false);
      expect(enabled(organization({ ...enrolledIn('gleam'), ...trial }), 'gleam', { write: true })).toBe(true);
    });
  });

  describe('self-service', () => {
    beforeEach(() => configure({
      ...launchValues, ...readiness, ITEMIZE_SELF_SERVE_CAPABILITIES: selfServable.join(','), ITEMIZE_OPERATOR_AVAILABLE: 'false',
    }));

    it('lets the owner of any workspace buy, with no enrollment and no operator', () => {
      for (const state of [organization(), organization(trial), organization({ plan: 'free', subscription_status: 'canceled' })]) {
        expect(enabled(state, 'checkout', { write: true })).toBe(true);
        expect(projection(state)).toContain('checkout');
      }
      const admin = organization({ role: 'admin' });
      expect(enabled(admin, 'checkout', { write: true })).toBe(false);
      expect(projection(admin)).toContain('checkout:owner');
      expect(projection(admin)).not.toContain('checkout');
    });

    it('opens client emails once the plan is paid, and says what is missing before that', () => {
      for (const feature of ['estimateDelivery', 'invoiceDelivery'] as const) {
        for (const plan of ['starter', 'unlimited']) {
          expect(enabled(organization({ ...card, plan }), feature, { write: true })).toBe(true);
          expect(enabled(organization({ ...grace, plan }), feature, { write: true })).toBe(true);
        }
        expect(enabled(organization(trial), feature)).toBe(false);
        expect(projection(organization(trial))).toContain(`${feature}:card`);
        expect(enabled(organization({ ...card, role: 'member' }), feature)).toBe(false);
      }
    });

    it('sells the team tools with Studio', () => {
      expect(enabled(organization(card), 'team', { write: true })).toBe(true);
      const solo = organization({ ...card, plan: 'starter' });
      expect(enabled(solo, 'team')).toBe(false);
      expect(projection(solo)).toContain('team:studio');
      expect(projection(organization())).toContain('team:studio');
      // A Studio workspace has the tool and still learns that a smaller plan would not.
      expect(projection(organization(card))).toEqual(expect.arrayContaining(['team', 'team:studio']));
      expect(projection(organization({ ...card, launch_legacy: true }))).not.toContain('team:studio');
      expect(projection(organization({ ...card, launch_card_verified_at: null }))).toContain('team:card');
      expect(eligibleOrganization('o.id', 'team')).toContain("launch_org.plan IN ('unlimited','pro')");
    });

    it('opens nothing else, whatever the setting says', () => {
      configure({ ITEMIZE_SELF_SERVE_CAPABILITIES: pilots.join(',') });
      for (const capability of pilots.filter((name) => !(selfServable as readonly string[]).includes(name))) {
        expect([capability, enabled(organization(card), capability)]).toEqual([capability, false]);
        expect(projection(organization(card)).filter((entry) => entry.split(':')[0] === capability)).toEqual([]);
      }
      expect(() => validateLaunchEnvironment(process.env)).toThrow('ITEMIZE_SELF_SERVE_CAPABILITIES');
      configure({ ITEMIZE_SELF_SERVE_CAPABILITIES: selfServable.join(',') });
      expect(() => validateLaunchEnvironment(process.env)).not.toThrow();
    });

    it('stays closed when it is not named, switched off or not ready', () => {
      const paid = organization(card);
      configure({ ITEMIZE_DISABLED_CAPABILITIES: 'invoiceDelivery' });
      expect(enabled(paid, 'invoiceDelivery')).toBe(false);
      expect(eligibleOrganization('o.id', 'invoiceDelivery')).toBe('FALSE');
      // What a client already has asks for nothing but this switch.
      expect([alreadySent('invoiceDelivery'), alreadySent('connect')]).toEqual(['FALSE', 'TRUE']);
      configure({ ITEMIZE_DISABLED_CAPABILITIES: '', ITEMIZE_SELF_SERVE_CAPABILITIES: '' });
      for (const capability of selfServable) expect(enabled(paid, capability)).toBe(false);
      expect(projection(organization())).toEqual([...launchSet, 'invited']);
      configure({ ITEMIZE_SELF_SERVE_CAPABILITIES: selfServable.join(',') });
      delete process.env.INVOICE_EMAIL_RECOVERY_ENABLED;
      expect(enabled(paid, 'invoiceDelivery')).toBe(false);
    });

    it('asks a worker for the card and the plan, not for an enrollment', () => {
      const predicate = eligibleOrganization('o.id', 'invoiceDelivery');
      expect(predicate).toContain(cardOnFileSql('launch_org'));
      expect(predicate).not.toContain('launch_enrollments');
      configure({ ITEMIZE_ENABLED_PILOTS: 'team', ITEMIZE_OPERATOR_AVAILABLE: 'true' });
      expect(eligibleOrganization('o.id', 'team')).toMatch(/launch_enrollments[\s\S]+ OR launch_org\.plan IN/);
    });

    it('is what the assistant and the operator are told', () => {
      expect(describeEnvironment().pilots.filter((pilot) => pilot.selfServe).map((pilot) => pilot.capability).sort())
        .toEqual([...selfServable].sort());
      expect(publicOffer()).toContain('Anyone can buy a plan');
      expect(plansOpen()).toBe(true);
      expect(publicOffer()).toContain('emailing invoices to clients');
      expect(publicOffer()).not.toMatch(/campaign|workflow|booking|signature|opened by Itemize/i);
      configure({ ITEMIZE_SELF_SERVE_CAPABILITIES: '' });
      expect(publicOffer()).not.toContain('buy a plan');
      expect(plansOpen()).toBe(false);
    });
  });

  describe('history and the off switch', () => {
    beforeEach(everyPilotOn);

    it('keeps records readable after an enrollment ends', () => {
      const ended = organization({ ...card, enrolled: [], history: ['campaigns'] });
      expect(enabled(ended, 'campaigns')).toBe(false);
      expect(readable(ended, 'campaigns')).toBe(true);
      expect(readable(ended, 'workflows')).toBe(false);
    });

    it('turns a capability off for every organization, existing ones included', () => {
      configure({ ITEMIZE_DISABLED_CAPABILITIES: 'campaigns,invoices' });
      const existing = organization({ launch_legacy: true });
      expect(enabled(existing, 'campaigns')).toBe(false);
      expect(enabled(existing, 'workflows')).toBe(true);
      expect(readable(existing, 'campaigns')).toBe(true);
      expect(unrestricted(existing)).toBe(false);
      expect(projection(existing)).not.toContain('legacy');
      expect(enabled(organization({ ...enrolledIn('campaigns'), ...card }), 'campaigns')).toBe(false);
      expect(enabled(organization(card), 'invoices')).toBe(false);
      expect(eligibleOrganization('o.id', 'campaigns')).toBe('FALSE');
      expect(defaultSet()).not.toContain('invoices');
    });

    it('says whether a member may send, also where another tool is switched off for everyone', () => {
      configure({ ITEMIZE_DISABLED_CAPABILITIES: 'campaigns' });
      expect(projection(organization({ launch_legacy: true }))).toContain('membersSend');
      expect(projection(organization({ ...enrolledIn('estimateDelivery', 'invoiceDelivery'), ...card }))).not.toContain('membersSend');
      configure({ ITEMIZE_DISABLED_CAPABILITIES: 'invoiceDelivery' });
      expect(projection(organization({ launch_legacy: true }))).not.toContain('membersSend');
    });

    it('changes nothing for anyone when the default set is the word legacy', () => {
      configure({ ITEMIZE_DEFAULT_CAPABILITIES: 'legacy' });
      const state = organization({ role: 'viewer' });
      for (const capability of capabilities) expect(enabled(state, capability, { write: true })).toBe(true);
      expect(eligibleOrganization('o.id', 'campaigns')).toBe('TRUE');
      expect(eligibleAccount('l.user_id', 'vault', 'sharing')).toBe('TRUE');
      expect(defaultSet()).toBeUndefined();
      expect(publicOffer()).toBeUndefined();
      expect(environmentEnabled('visitorAssistant')).toBe(true);
    });
  });

  describe('the public assistant', () => {
    it('is not switched on by enrolling an organization in the workspace assistant', () => {
      configure({ ...launchValues, ...readiness, ITEMIZE_ENABLED_PILOTS: 'ai', ITEMIZE_OPERATOR_AVAILABLE: 'true' });
      expect(enabled(organization({ ...enrolledIn('ai'), ...card }), 'ai')).toBe(true);
      expect(environmentEnabled('visitorAssistant')).toBe(false);
    });

    it('has its own name, and its own off switch', () => {
      configure({ ...launchValues, ...readiness, ITEMIZE_ENABLED_PILOTS: 'visitorAssistant', ITEMIZE_OPERATOR_AVAILABLE: 'true' });
      expect(environmentEnabled('visitorAssistant')).toBe(true);
      expect(enabled(organization({ ...enrolledIn('ai'), ...card }), 'ai')).toBe(false);
      configure({ ITEMIZE_DISABLED_CAPABILITIES: 'visitorAssistant' });
      expect(environmentEnabled('visitorAssistant')).toBe(false);
      configure({ ITEMIZE_DISABLED_CAPABILITIES: '', ITEMIZE_OPERATOR_AVAILABLE: 'false' });
      expect(environmentEnabled('visitorAssistant')).toBe(false);
    });

    it('describes only what anyone who signs up can use', () => {
      configure(launchValues);
      const offer = publicOffer();
      expect(offer).toContain('estimates');
      expect(offer).toContain('invoices');
      expect(offer).not.toMatch(/campaign|workflow|booking|signature|conversation|whiteboard|deal/i);
      configure({ ITEMIZE_DEFAULT_CAPABILITIES: '' });
      expect(publicOffer()).toContain('opened by Itemize');
    });
  });

  describe('what the operator is shown about the environment', () => {
    it('shows nothing open when nothing is configured', () => {
      const shown = describeEnvironment();
      expect(shown).toMatchObject({
        signupMode: 'invite', preserving: false, defaultSet: [], disabled: [], operatorAvailable: false, visitorAssistant: false,
      });
      expect(shown.pilots.map((pilot) => pilot.capability)).toEqual([...pilots]);
      expect(shown.pilots.filter((pilot) => pilot.open)).toEqual([]);
    });

    it('shows the launch values, and which pilots an enrollment would open', () => {
      configure({ ...launchValues, ...readiness, ITEMIZE_ENABLED_PILOTS: 'checkout,estimateDelivery', ITEMIZE_OPERATOR_AVAILABLE: 'true' });
      const shown = describeEnvironment();
      expect(shown).toMatchObject({ signupMode: 'open', preserving: false, operatorAvailable: true, visitorAssistant: false });
      expect(shown.defaultSet).toEqual(['private', 'settings', 'export', 'crm', 'estimates', 'invoices', 'manualPayments']);
      expect(shown.pilots.filter((pilot) => pilot.open).map((pilot) => pilot.capability)).toEqual(['estimateDelivery', 'checkout']);
      expect(shown.pilots.find((pilot) => pilot.capability === 'estimateDelivery')).toEqual({
        capability: 'estimateDelivery', selfServe: false, open: true, ready: true, needsCard: true,
      });
      expect(shown.pilots.find((pilot) => pilot.capability === 'checkout')?.needsCard).toBe(false);
    });

    it('shows a pilot as closed while the operator is away or it is switched off', () => {
      configure({ ...launchValues, ...readiness, ITEMIZE_ENABLED_PILOTS: 'estimateDelivery,campaigns', ITEMIZE_OPERATOR_AVAILABLE: 'false' });
      expect(describeEnvironment().pilots.filter((pilot) => pilot.open)).toEqual([]);
      configure({ ITEMIZE_OPERATOR_AVAILABLE: 'true', ITEMIZE_DISABLED_CAPABILITIES: 'campaigns' });
      const shown = describeEnvironment();
      expect(shown.disabled).toEqual(['campaigns']);
      expect(shown.pilots.filter((pilot) => pilot.open).map((pilot) => pilot.capability)).toEqual(['estimateDelivery']);
    });

    it('shows a pilot that is open but has no provider behind it', () => {
      configure({ ...launchValues, ITEMIZE_ENABLED_PILOTS: 'estimateDelivery', ITEMIZE_OPERATOR_AVAILABLE: 'true' });
      expect(describeEnvironment().pilots.find((pilot) => pilot.capability === 'estimateDelivery'))
        .toMatchObject({ open: true, ready: false });
    });

    it('says when every organization is treated as it was', () => {
      configure({ ITEMIZE_DEFAULT_CAPABILITIES: 'legacy', ITEMIZE_SIGNUP_MODE: 'open' });
      expect(describeEnvironment()).toMatchObject({ signupMode: 'open', preserving: true, defaultSet: [], visitorAssistant: true });
    });
  });

  describe('the worker and public route predicate', () => {
    beforeEach(everyPilotOn);

    it('asks for the enrollment, the paid plan and the card of a gated capability', () => {
      const predicate = eligibleOrganization('delivery.organization_id', 'estimateDelivery');
      expect(predicate).toContain('launch_org.id = delivery.organization_id');
      expect(predicate).toContain('launch_org.launch_legacy OR');
      expect(predicate).toContain("launch_pilot.capability = 'estimateDelivery'");
      expect(predicate).toContain("launch_org.subscription_status IN ('active','past_due') AND launch_org.stripe_subscription_id IS NOT NULL");
      expect(eligibleOrganization('o.id', 'social')).toContain("launch_org.plan <> 'starter'");
    });

    it('asks for no enrollment for the default set, and no plan where none is needed today', () => {
      const crm = eligibleOrganization('o.id', 'crm');
      expect(crm).not.toContain('launch_enrollments');
      expect(crm).toContain('subscription_status');
      expect(eligibleOrganization('o.id', 'private')).toContain('launch_org.launch_legacy OR (TRUE)');
    });

    it('leaves only existing organizations eligible while a pilot is not switched on or not ready', () => {
      configure({ ITEMIZE_ENABLED_PILOTS: 'checkout' });
      const off = eligibleOrganization('o.id', 'campaigns');
      expect(off).toContain('launch_org.launch_legacy)');
      expect(off).not.toContain('launch_enrollments');
      everyPilotOn();
      delete process.env.CAMPAIGN_DELIVERY_SCHEDULER_ENABLED;
      expect(eligibleOrganization('o.id', 'campaigns')).toBe(off);
    });

    it('follows the owner for what belongs to a person', () => {
      const shared = eligibleAccount('l.user_id', 'vault', 'sharing');
      expect(shared).toContain('launch_member.user_id = l.user_id');
      expect(shared).toContain("launch_pilot.capability = 'vault'");
      expect(shared).toContain("launch_pilot.capability = 'sharing'");
    });

    it('uses one definition of a card on file for the predicate and the operator view', () => {
      const card = cardOnFileSql('launch_org');
      expect(card).toContain("launch_org.subscription_status IN ('active','past_due') AND launch_org.stripe_subscription_id IS NOT NULL");
      expect(eligibleOrganization('o.id', 'campaigns')).toContain(card);
      expect(eligibleOrganization('o.id', 'crm')).not.toContain('stripe_subscription_id');
      expect(() => cardOnFileSql('o; DROP TABLE users')).toThrow();
    });

    it('accepts only internal selectors', () => {
      expect(() => eligibleOrganization('o.id; DROP TABLE users', 'crm')).toThrow('Invalid policy selector');
      expect(() => eligibleOrganization('o.id', 'unknown' as Capability)).toThrow('Invalid policy selector');
      expect(() => eligibleAccount("u.id'", 'sharing')).toThrow('Invalid policy selector');
      expect(() => eligibleAccount('u.id')).toThrow('Invalid policy selector');
    });

    it('refuses a column name the predicate\'s own tables could answer to', () => {
      // The membership table has a user_id, so a bare one would compare that table with itself.
      expect(() => eligibleAccount('user_id', 'sharing')).toThrow('Invalid policy selector');
      expect(() => eligibleAccount('launch_member.user_id', 'sharing')).toThrow('Invalid policy selector');
      // The same for any bare column of the organizations table.
      expect(() => eligibleOrganization('id', 'crm')).toThrow('Invalid policy selector');
      expect(() => eligibleOrganization('plan', 'crm')).toThrow('Invalid policy selector');
      expect(() => eligibleOrganization('launch_org.id', 'crm')).toThrow('Invalid policy selector');
      expect(() => eligibleOrganization('launch_pilot.organization_id', 'crm')).toThrow('Invalid policy selector');
      // organization_id is not a column of the organizations table, so it can only mean the caller's.
      expect(eligibleOrganization('organization_id', 'crm')).toContain('launch_org.id = organization_id');
      expect(eligibleAccount('l.user_id', 'sharing')).toContain('launch_member.user_id = l.user_id');
    });
  });

  describe('startup validation', () => {
    it('accepts the launch values and the value that changes nothing', () => {
      expect(() => validateLaunchEnvironment({
        ...launchValues, ITEMIZE_ENABLED_PILOTS: 'checkout,estimateDelivery,visitorAssistant',
        ITEMIZE_OPERATOR_AVAILABLE: 'true', ITEMIZE_DISABLED_CAPABILITIES: 'campaigns',
        ITEMIZE_INVITE_EMAIL_SHA256: 'a'.repeat(64),
      })).not.toThrow();
      expect(() => validateLaunchEnvironment({ ITEMIZE_DEFAULT_CAPABILITIES: 'legacy', ITEMIZE_SIGNUP_MODE: 'open' })).not.toThrow();
    });

    it.each([
      [{ ITEMIZE_SIGNUP_MODE: 'closed' }, 'ITEMIZE_SIGNUP_MODE'],
      [{ ITEMIZE_OPERATOR_AVAILABLE: 'yes' }, 'ITEMIZE_OPERATOR_AVAILABLE'],
      [{ ITEMIZE_DEFAULT_CAPABILITIES: 'crm,invoice' }, 'ITEMIZE_DEFAULT_CAPABILITIES'],
      [{ ITEMIZE_DEFAULT_CAPABILITIES: 'crm,checkout' }, 'ITEMIZE_DEFAULT_CAPABILITIES'],
      [{ ITEMIZE_DEFAULT_CAPABILITIES: 'legacy,crm' }, 'ITEMIZE_DEFAULT_CAPABILITIES'],
      [{ ITEMIZE_ENABLED_PILOTS: 'crm' }, 'ITEMIZE_ENABLED_PILOTS'],
      [{ ITEMIZE_DISABLED_CAPABILITIES: 'campaign' }, 'ITEMIZE_DISABLED_CAPABILITIES'],
      [{ ITEMIZE_INVITE_EMAIL_SHA256: 'owner@example.invalid' }, 'ITEMIZE_INVITE_EMAIL_SHA256'],
    ])('refuses to start on %j', (environment, key) => {
      expect(() => validateLaunchEnvironment(environment)).toThrow(key);
    });

    it('never repeats a configured value in its message', () => {
      expect(() => validateLaunchEnvironment({ ITEMIZE_DISABLED_CAPABILITIES: 'secretword' }))
        .toThrow(expect.objectContaining({ message: expect.not.stringContaining('secretword') }));
    });
  });
});
