import {
  hasLapsed,
  hasPaidEntitlement,
  hasPlanEntitlement,
  signatureDocumentLimit,
} from './billing-entitlement';

describe('hasPaidEntitlement', () => {
  const now = Date.parse('2026-08-20T12:00:00.000Z');

  it('allows active paid plans and an unexpired trial', () => {
    expect(hasPaidEntitlement({ plan: 'starter', subscription_status: 'active', trial_ends_at: null, subscription_grace_ends_at: null }, now)).toBe(true);
    expect(hasPaidEntitlement({ plan: 'starter', subscription_status: 'trialing', trial_ends_at: '2026-08-21T12:00:00.000Z', subscription_grace_ends_at: null }, now)).toBe(true);
  });

  it('denies free, inactive, and expired states', () => {
    expect(hasPaidEntitlement({ plan: 'free', subscription_status: 'none', trial_ends_at: null, subscription_grace_ends_at: null }, now)).toBe(false);
    expect(hasPaidEntitlement({ plan: 'starter', subscription_status: 'none', trial_ends_at: null, subscription_grace_ends_at: null }, now)).toBe(false);
    expect(hasPaidEntitlement({ plan: 'starter', subscription_status: 'trialing', trial_ends_at: '2026-08-19T12:00:00.000Z', subscription_grace_ends_at: null }, now)).toBe(false);
  });

  it('keeps paid tools during the grace period after a failed renewal, and only then', () => {
    const failed = { plan: 'starter', subscription_status: 'past_due', trial_ends_at: null };
    expect(hasPaidEntitlement({ ...failed, subscription_grace_ends_at: '2026-08-20T12:00:01.000Z' }, now)).toBe(true);
    expect(hasPaidEntitlement({ ...failed, subscription_grace_ends_at: '2026-08-20T12:00:00.000Z' }, now)).toBe(false);
    expect(hasPaidEntitlement({ ...failed, subscription_grace_ends_at: null }, now)).toBe(false);
    // A leftover date opens nothing for another state.
    for (const subscription_status of ['unpaid', 'canceled', 'incomplete', 'none']) {
      expect(hasPaidEntitlement({ ...failed, subscription_status, subscription_grace_ends_at: '2026-08-21T12:00:00.000Z' }, now)).toBe(false);
    }
  });

  it('tells a customer whose plan ended from one who never had a plan', () => {
    const none = { trial_ends_at: null, subscription_grace_ends_at: null };
    expect(hasLapsed({ ...none, plan: 'free', subscription_status: 'canceled' }, now)).toBe(true);
    expect(hasLapsed({ ...none, plan: 'starter', subscription_status: 'unpaid' }, now)).toBe(true);
    expect(hasLapsed({ ...none, plan: 'starter', subscription_status: 'trialing', trial_ends_at: '2026-08-19T12:00:00.000Z' }, now)).toBe(true);
    expect(hasLapsed({ ...none, plan: 'free', subscription_status: 'none' }, now)).toBe(false);
    expect(hasLapsed({ ...none, plan: 'free', subscription_status: null }, now)).toBe(false);
    expect(hasLapsed({ ...none, plan: 'starter', subscription_status: 'active' }, now)).toBe(false);
    expect(hasLapsed(undefined, now)).toBe(false);
  });

  it('requires the configured plan tier as well as live billing', () => {
    const activeStarter = { plan: 'starter', subscription_status: 'active', trial_ends_at: null, subscription_grace_ends_at: null };
    const activeStudio = { plan: 'unlimited', subscription_status: 'active', trial_ends_at: null, subscription_grace_ends_at: null };

    expect(hasPlanEntitlement(activeStarter, 'starter', now)).toBe(true);
    expect(hasPlanEntitlement(activeStarter, 'unlimited', now)).toBe(false);
    expect(hasPlanEntitlement(activeStudio, 'starter', now)).toBe(true);
    expect(hasPlanEntitlement(activeStudio, 'unlimited', now)).toBe(true);
  });

  it('matches the public monthly signature contract', () => {
    expect(signatureDocumentLimit('free')).toBe(0);
    expect(signatureDocumentLimit('starter')).toBe(25);
    expect(signatureDocumentLimit('unlimited')).toBe(Number.POSITIVE_INFINITY);
    expect(signatureDocumentLimit('pro')).toBe(Number.POSITIVE_INFINITY);
  });
});
