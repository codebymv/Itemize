import Stripe from 'stripe';
import { StripeBillingProvider } from './stripe-billing.provider';

const list = jest.fn();
const portalCreate = jest.fn();
jest.mock('stripe', () => ({ __esModule: true, default: jest.fn() }));

describe('Stripe billing recovery boundary', () => {
  const original = process.env;
  beforeEach(() => {
    process.env = { ...original, STRIPE_SECRET_KEY: 'sk_test_unit', STRIPE_BILLING_PORTAL_CONFIGURATION_ID: 'bpc_itemize' };
    jest.clearAllMocks();
    (Stripe as unknown as jest.Mock).mockImplementation(() => ({
      subscriptions: { list }, billingPortal: { sessions: { create: portalCreate } },
    }));
  });
  afterEach(() => { process.env = original; });

  it.each(['active', 'trialing', 'past_due', 'unpaid', 'paused', 'incomplete'])(
    'finds %s subscriptions for checkout recovery, even after historical rows', async status => {
      list.mockImplementation(() => (async function* () {
        for (let i = 0; i < 12; i++) yield { id: `old_${i}`, status: 'canceled' };
        yield { id: 'sub_current', status, items: { data: [{ price: { id: 'price_current' } }] } };
      })());
      const provider = new StripeBillingProvider();
      expect((await provider.activeSubscription('cus_unit', true))?.id).toBe('sub_current');
      expect((await provider.activeSubscription('cus_unit'))?.id ?? null)
        .toBe(['active', 'trialing'].includes(status) ? 'sub_current' : null);
    },
  );

  it('reports a cancellation scheduled for the end of the period in either form Stripe uses', async () => {
    const ending = async (fields: object) => {
      list.mockImplementation(() => (async function* () {
        yield { id: 'sub_current', status: 'active', items: { data: [{ current_period_end: 1800636864, price: { id: 'price_current' } }] }, ...fields };
      })());
      return (await new StripeBillingProvider().activeSubscription('cus_unit'))?.cancelAtPeriodEnd;
    };
    await expect(ending({ cancel_at_period_end: true, cancel_at: 1800636864 })).resolves.toBe(true);
    // The customer portal records only the date.
    await expect(ending({ cancel_at_period_end: false, cancel_at: 1800636864 })).resolves.toBe(true);
    await expect(ending({ cancel_at_period_end: false, cancel_at: null })).resolves.toBe(false);
    // Ending in a later period still renews first.
    await expect(ending({ cancel_at_period_end: false, cancel_at: 1803315264 })).resolves.toBe(false);
  });

  it('shares the checkout key across independent starts, resumes the same plan and replaces another', async () => {
    const sessions = {
      list: jest.fn().mockReturnValue([]),
      create: jest.fn().mockResolvedValue({ url: 'https://checkout.stripe.test/new' }),
      expire: jest.fn(),
    };
    (Stripe as unknown as jest.Mock).mockImplementation(() => ({ checkout: { sessions } }));
    const provider = new StripeBillingProvider();
    const start = async (priceId = 'price_one') => provider.createCheckoutSession({
      customerId: 'cus_unit', priceId, organizationId: 1,
      successUrl: 'https://itemize.test/success', cancelUrl: 'https://itemize.test/cancel',
      attempt: await provider.subscriptionAttempt('cus_unit'),
    });
    await Promise.all([start(), start()]);
    const first = sessions.create.mock.calls[0];
    expect(first[1].idempotencyKey).toBeTruthy();
    expect(first[1]).toEqual(sessions.create.mock.calls[1][1]);
    const open = { ...first[0], id: 'cs_old', status: 'open', url: 'https://checkout.stripe.test/open' };
    sessions.list.mockReturnValue([open]);
    await expect(start()).resolves.toBe('https://checkout.stripe.test/open');
    expect(sessions.expire).not.toHaveBeenCalled();
    expect(sessions.create).toHaveBeenCalledTimes(2);
    // A customer who picks another plan is not made to wait for the first page to expire.
    sessions.expire.mockImplementation(async () => { sessions.list.mockReturnValue([{ ...open, status: 'expired' }]); });
    await expect(start('price_another')).resolves.toBe('https://checkout.stripe.test/new');
    expect(sessions.expire).toHaveBeenCalledWith('cs_old');
    expect(sessions.create.mock.calls[2][0].line_items).toEqual([{ price: 'price_another', quantity: 1 }]);
    expect(sessions.create.mock.calls[2][1].idempotencyKey).not.toBe(first[1].idempotencyKey);
  });


  it('uses the isolated Itemize portal configuration', async () => {
    portalCreate.mockResolvedValue({ url: 'https://billing.stripe.test/session' });
    await new StripeBillingProvider().createPortalSession('cus_unit', 'https://itemize.test/settings', 'stable-key');
    expect(portalCreate).toHaveBeenCalledWith({ customer: 'cus_unit', return_url: 'https://itemize.test/settings', configuration: 'bpc_itemize' }, { idempotencyKey: 'stable-key' });
  });
});
