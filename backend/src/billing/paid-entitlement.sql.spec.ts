import { paidEntitlementSql } from './paid-entitlement.sql';

describe('paidEntitlementSql', () => {
  it('matches the paid-plan and live-billing contract', () => {
    const sql = paidEntitlementSql('org');
    expect(sql).toContain("org.plan IN ('starter','unlimited','pro')");
    expect(sql).toContain("org.subscription_status='active'");
    expect(sql).toContain("org.subscription_status='trialing'");
    expect(sql).toContain('org.trial_ends_at>CURRENT_TIMESTAMP');
    expect(sql).toContain("org.subscription_status='past_due'");
    expect(sql).toContain('org.subscription_grace_ends_at>CURRENT_TIMESTAMP');
  });

  it('rejects an unsafe SQL alias', () => {
    expect(() => paidEntitlementSql('org; DROP TABLE users')).toThrow(
      'Unsafe organization SQL alias',
    );
  });
});
