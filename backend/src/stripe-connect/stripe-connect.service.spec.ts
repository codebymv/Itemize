import { Pool, PoolClient } from 'pg';
import {
  createStripeConnectState,
  verifyStripeConnectState,
} from './stripe-connect-state';
import { InvoiceCheckoutService } from '../invoices/invoice-checkout.service';
import { StripeConnectClient } from './stripe-connect.provider';
import { StripeConnectService } from './stripe-connect.service';

describe('StripeConnectService', () => {
  const savedSecret = process.env.JWT_SECRET;
  let stripe: jest.Mocked<StripeConnectClient>;
  const checkout = { closeForOrganization: jest.fn() };
  const connect = (pool: Pool) => new StripeConnectService(stripe, pool, checkout as unknown as InvoiceCheckoutService);

  beforeEach(() => {
    process.env.JWT_SECRET = 'stripe-connect-service-secret';
    checkout.closeForOrganization.mockReset().mockResolvedValue('closed');
    stripe = {
      createAccount: jest.fn(),
      retrieveAccount: jest.fn(),
      createOnboardingLink: jest.fn(),
    };
  });

  afterAll(() => {
    if (savedSecret === undefined) delete process.env.JWT_SECRET;
    else process.env.JWT_SECRET = savedSecret;
  });

  it('reuses the organization account and returns a hosted onboarding link', async () => {
    const client = {
      query: jest.fn()
        .mockResolvedValueOnce({ rows: [] })
        .mockResolvedValueOnce({ rows: [] })
        .mockResolvedValueOnce({ rows: [{ stripe_account_id: 'acct_Existing123' }] })
        .mockResolvedValueOnce({ rows: [] })
        .mockResolvedValueOnce({ rows: [] }),
      release: jest.fn(),
    } as unknown as jest.Mocked<PoolClient>;
    const pool = {
      connect: jest.fn().mockResolvedValue(client),
      query: jest.fn().mockResolvedValue({ rows: [{ '?column?': 1 }] }),
    } as unknown as Pool;
    stripe.retrieveAccount.mockResolvedValue({
      stripeAccountId: 'acct_Existing123',
      chargesEnabled: false,
      detailsSubmitted: false,
    });
    stripe.createOnboardingLink.mockResolvedValue(
      'https://connect.stripe.com/setup/s/example',
    );

    const service = connect(pool);
    await expect(service.start(5, 9, '/payment-settings')).resolves.toBe(
      'https://connect.stripe.com/setup/s/example',
    );

    expect(stripe.createAccount).not.toHaveBeenCalled();
    const state = stripe.createOnboardingLink.mock.calls[0][1];
    expect(verifyStripeConnectState(state)).toEqual({
      userId: 5,
      organizationId: 9,
      returnPath: '/payment-settings',
    });
    expect(client.release).toHaveBeenCalledTimes(1);
    const [ownership, identity] = (pool.query as jest.Mock).mock.calls[0];
    // Connect is the one thing that turns a disconnected account on again.
    expect((pool.query as jest.Mock).mock.calls[1][0]).toContain('SET stripe_disconnected_at = NULL');
    expect(ownership).toContain("role = 'owner'");
    expect(identity).toEqual([5, 9]);
  });

  it('refuses to start for anyone but the owner, before any account or link exists', async () => {
    const pool = {
      connect: jest.fn(),
      query: jest.fn().mockResolvedValue({ rows: [] }),
    } as unknown as Pool;
    const service = connect(pool);

    await expect(service.start(5, 9, '/payment-settings')).rejects.toMatchObject({
      extensions: { code: 'FORBIDDEN', reason: 'OWNER_REQUIRED' },
    });
    expect(pool.connect).not.toHaveBeenCalled();
    expect(stripe.createAccount).not.toHaveBeenCalled();
    expect(stripe.retrieveAccount).not.toHaveBeenCalled();
    expect(stripe.createOnboardingLink).not.toHaveBeenCalled();
  });

  it('refuses a return or a resume once its signer no longer owns the organization', async () => {
    const pool = {
      connect: jest.fn(),
      query: jest.fn().mockResolvedValue({ rows: [] }),
    } as unknown as Pool;
    const service = connect(pool);
    const state = createStripeConnectState({ userId: 5, organizationId: 9, returnUrl: '/payment-settings' });

    await expect(service.complete(state)).rejects.toThrow('Invalid Stripe state');
    await expect(service.refresh(state)).rejects.toThrow('Invalid Stripe state');
    expect((pool.query as jest.Mock).mock.calls.every(([sql]) => String(sql).includes("role = 'owner'"))).toBe(true);
    expect(pool.query).toHaveBeenCalledTimes(2);
    expect(pool.connect).not.toHaveBeenCalled();
    expect(stripe.retrieveAccount).not.toHaveBeenCalled();
    expect(stripe.createOnboardingLink).not.toHaveBeenCalled();
  });

  it('refuses a return that is older than a day, whoever signed it', async () => {
    const pool = { connect: jest.fn(), query: jest.fn() } as unknown as Pool;
    const service = connect(pool);
    const stale = createStripeConnectState(
      { userId: 5, organizationId: 9, returnUrl: '/payment-settings' },
      { now: Date.now() - 24 * 60 * 60 * 1000 - 1000 },
    );

    await expect(service.complete(stale)).rejects.toThrow('Expired or invalid OAuth state');
    await expect(service.refresh(stale)).rejects.toThrow('Expired or invalid OAuth state');
    expect(pool.query).not.toHaveBeenCalled();
    expect(stripe.createOnboardingLink).not.toHaveBeenCalled();
  });

  it('marks onboarding complete only when details and charges are active', async () => {
    const stateServicePool = {
      query: jest.fn().mockImplementation((sql: string) => {
        if (sql.includes('organization_members')) return { rows: [{ '?column?': 1 }] };
        if (sql.includes('SELECT stripe_account_id')) {
          return { rows: [{ stripe_account_id: 'acct_Connected123', stripe_disconnected_at: null }] };
        }
        return { rows: [], rowCount: 1 };
      }),
    } as unknown as Pool;
    stripe.retrieveAccount.mockResolvedValue({
      stripeAccountId: 'acct_Connected123',
      chargesEnabled: true,
      detailsSubmitted: true,
    });
    const service = connect(stateServicePool);
    const startedAt = Date.now();
    const state = createStripeConnectState(
      { userId: 5, organizationId: 9, returnUrl: '/payment-settings' },
      { now: startedAt },
    );

    await expect(service.complete(state)).resolves.toEqual({
      connected: true,
      returnPath: '/payment-settings',
    });
    expect(stateServicePool.query).toHaveBeenCalledWith(
      expect.stringContaining('SET stripe_connected = $2'),
      [9, true],
    );
  });

  it('comes back from Stripe to nothing once the owner has disconnected', async () => {
    const pool = {
      connect: jest.fn(),
      query: jest.fn().mockImplementation((sql: string) => (sql.includes('organization_members')
        ? { rows: [{ '?column?': 1 }] }
        : { rows: [{ stripe_account_id: 'acct_Connected123', stripe_disconnected_at: new Date() }] })),
    } as unknown as Pool;
    const state = createStripeConnectState({ userId: 5, organizationId: 9, returnUrl: '/payment-settings' });

    await expect(connect(pool).complete(state)).rejects.toThrow('Stripe was disconnected in the meantime');
    await expect(connect(pool).refresh(state)).rejects.toThrow('Stripe was disconnected in the meantime');
    expect(stripe.retrieveAccount).not.toHaveBeenCalled();
    expect(stripe.createOnboardingLink).not.toHaveBeenCalled();
    expect((pool.query as jest.Mock).mock.calls.some(([sql]) => String(sql).includes('UPDATE'))).toBe(false);
  });

  it('closes the open card pages, then disconnects without losing the reusable account reference', async () => {
    const pool = { query: jest.fn().mockResolvedValue({ rows: [{ '?column?': 1 }] }) } as unknown as Pool;
    let statementsBefore = -1;
    checkout.closeForOrganization.mockImplementationOnce(async () => {
      statementsBefore = (pool.query as jest.Mock).mock.calls.length;
      return 'closed';
    });

    await expect(connect(pool).disconnect(5, 9)).resolves.toBe(true);
    const [[ownership, identity], [change]] = (pool.query as jest.Mock).mock.calls;
    expect(ownership).toContain("role = 'owner'");
    // Nothing about a plan: whoever connected it can still take it off after theirs has ended.
    expect(ownership).not.toContain('launch_org');
    expect(identity).toEqual([5, 9]);
    expect(change).toContain('stripe_connected = FALSE');
    expect(change).toContain('stripe_disconnected_at = NOW()');
    expect(change).not.toContain('stripe_account_id = NULL');
    // Once before the switch, and once after it for a page opened in between.
    expect(statementsBefore).toBe(1);
    expect(checkout.closeForOrganization.mock.calls).toEqual([[9], [9]]);
  });

  it('stays connected and says so when Stripe cannot be reached to close them', async () => {
    const pool = { query: jest.fn().mockResolvedValue({ rows: [{ '?column?': 1 }] }) } as unknown as Pool;
    checkout.closeForOrganization.mockResolvedValue('open');

    await expect(connect(pool).disconnect(5, 9)).rejects.toMatchObject({
      extensions: { code: 'CONFLICT', reason: 'STRIPE_UNREACHABLE' },
    });
    expect(pool.query).toHaveBeenCalledTimes(1);
  });

  it('refuses to disconnect for anyone but the owner, and changes nothing', async () => {
    const pool = { query: jest.fn().mockResolvedValue({ rows: [] }) } as unknown as Pool;

    await expect(connect(pool).disconnect(5, 9)).rejects.toMatchObject({
      extensions: { code: 'FORBIDDEN', reason: 'OWNER_REQUIRED' },
    });
    expect(pool.query).toHaveBeenCalledTimes(1);
    expect(checkout.closeForOrganization).not.toHaveBeenCalled();
  });
});
