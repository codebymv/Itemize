import { Pool } from 'pg';
import { RequestContextService } from '../request-context/request-context.service';
import { BillingEntitlementService } from './billing-entitlement.service';

describe('BillingEntitlementService', () => {
  const requestContext = new RequestContextService();
  const pool = { query: jest.fn() };
  const service = new BillingEntitlementService(
    pool as unknown as Pool,
    requestContext,
  );

  beforeEach(() => jest.clearAllMocks());

  const inRequest = <T>(work: () => Promise<T>): Promise<T> =>
    requestContext.run({ requestId: 'entitlement-test' }, work);

  it.each([
    ['free', 'none', null],
    ['starter', 'canceled', null],
    ['starter', 'trialing', '2020-01-01T00:00:00.000Z'],
  ])(
    'denies plan %s with subscription state %s',
    async (plan, subscription_status, trial_ends_at) => {
      pool.query.mockResolvedValueOnce({
        rows: [{ plan, subscription_status, trial_ends_at }],
      });

      await expect(
        inRequest(() => service.assertPlan(7, 'starter')),
      ).rejects.toMatchObject({
        extensions: {
          code: 'FORBIDDEN',
          reason: 'SUBSCRIPTION_REQUIRED',
          requiredPlan: 'starter',
        },
      });
    },
  );

  it('allows an active plan at or above the required tier', async () => {
    pool.query.mockResolvedValueOnce({
      rows: [{ plan: 'unlimited', subscription_status: 'active', trial_ends_at: null }],
    });

    await expect(
      inRequest(() => service.assertPlan(7, 'unlimited')),
    ).resolves.toBeUndefined();
  });

  it('allows an unexpired trial and caches billing state within the request', async () => {
    pool.query.mockResolvedValueOnce({
      rows: [{
        plan: 'starter',
        subscription_status: 'trialing',
        trial_ends_at: new Date(Date.now() + 60_000),
      }],
    });

    await inRequest(async () => {
      await service.assertPlan(7, 'starter');
      await service.assertPlan(7, 'starter');
    });

    expect(pool.query).toHaveBeenCalledTimes(1);
  });

  it.each([
    ['a cancelled plan', 'free', 'canceled', null],
    ['an ended trial', 'starter', 'trialing', '2020-01-01T00:00:00.000Z'],
    ['an unpaid plan', 'unlimited', 'unpaid', null],
  ])('lets a customer read their own records after %s, and change nothing', async (_, plan, subscription_status, trial_ends_at) => {
    const rows = [{ plan, subscription_status, trial_ends_at, subscription_grace_ends_at: null }];
    pool.query.mockResolvedValue({ rows });
    await expect(inRequest(() => service.assertPlan(7, 'starter', { read: true }))).resolves.toBeUndefined();
    await expect(inRequest(() => service.assertPlan(7, 'starter'))).rejects.toBeInstanceOf(Error);
    // Tools of a larger plan were never theirs to keep.
    await expect(inRequest(() => service.assertPlan(7, 'unlimited', { read: true }))).rejects.toBeInstanceOf(Error);
  });

  it.each([
    ['a cancelled plan', 'free', 'canceled', null],
    ['an ended trial', 'starter', 'trialing', '2020-01-01T00:00:00.000Z'],
    ['an unpaid plan', 'unlimited', 'unpaid', null],
  ])('lets a customer stop what they have after %s, whichever plan it came with', async (_, plan, subscription_status, trial_ends_at) => {
    pool.query.mockResolvedValue({ rows: [{ plan, subscription_status, trial_ends_at, subscription_grace_ends_at: null }] });
    await expect(inRequest(() => service.assertPlan(7, 'starter', { stops: true }))).resolves.toBeUndefined();
    await expect(inRequest(() => service.assertPlan(7, 'unlimited', { stops: true }))).resolves.toBeUndefined();
    await expect(inRequest(() => service.assertPlan(7, 'starter'))).rejects.toMatchObject({
      message: expect.stringContaining('cancel, pause, refund and switch things off'),
      extensions: { reason: 'SUBSCRIPTION_REQUIRED' },
    });
  });

  it('has nothing to stop for a workspace that never had a plan', async () => {
    pool.query.mockResolvedValue({ rows: [{ plan: 'free', subscription_status: 'none', trial_ends_at: null, subscription_grace_ends_at: null }] });
    await expect(inRequest(() => service.assertPlan(7, 'starter', { stops: true }))).rejects.toBeInstanceOf(Error);
  });

  it('refuses a read from a workspace that never had a plan', async () => {
    pool.query.mockResolvedValue({ rows: [{ plan: 'free', subscription_status: 'none', trial_ends_at: null, subscription_grace_ends_at: null }] });
    await expect(inRequest(() => service.assertPlan(7, 'starter', { read: true }))).rejects.toMatchObject({
      extensions: { reason: 'SUBSCRIPTION_REQUIRED' },
    });
  });

  it('fails closed when the organization no longer exists', async () => {
    pool.query.mockResolvedValueOnce({ rows: [] });

    await expect(
      inRequest(() => service.assertPlan(99, 'starter')),
    ).rejects.toMatchObject({ extensions: { code: 'NOT_FOUND' } });
  });
});
