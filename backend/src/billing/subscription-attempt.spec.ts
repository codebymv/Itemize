import type Stripe from 'stripe';
import {
  CheckoutConflict,
  closeOpenSessions,
  resumableUrl,
  subscriptionAttempt,
} from './subscription-attempt';

const params = {
  customer: 'cus_one',
  success_url: 'https://example.test/paid',
  cancel_url: 'https://example.test/cancel',
  metadata: { organizationId: 'one', type: 'subscription_upgrade', checkoutPriceId: 'price_solo' },
};
const session = {
  ...params, id: 'cs_pending', mode: 'subscription', status: 'open',
  created: Math.floor(Date.now() / 1000), url: 'https://checkout.stripe.test/open',
};
const sessions = (...entries: unknown[]) => {
  const list = jest.fn(() => (async function* () { yield* entries; })());
  return { checkout: { sessions: { list } } } as unknown as Stripe;
};

describe('one subscription checkout at a time', () => {
  it('gives two first visits the same key while keeping separate customers independent', async () => {
    const stripe = sessions();
    const first = await subscriptionAttempt(stripe, 'cus_one');
    expect((await subscriptionAttempt(stripe, 'cus_one')).key).toBe(first.key);
    expect((await subscriptionAttempt(stripe, 'cus_two')).key).not.toBe(first.key);
    expect(stripe.checkout.sessions.list).toHaveBeenCalledWith({ customer: 'cus_one', limit: 100 });
    expect(resumableUrl(first, params)).toBeUndefined();
  });

  it.each(['expired', 'complete'])('advances the key only after a %s subscription session', async status => {
    const initial = await subscriptionAttempt(sessions(), 'cus_one');
    const payment = { ...session, mode: 'payment' };
    expect((await subscriptionAttempt(sessions(payment), 'cus_one')).key).toBe(initial.key);
    const prior = { ...session, status };
    const next = await subscriptionAttempt(sessions(payment, prior), 'cus_one');
    expect(next.key).not.toBe(initial.key);
    expect(next.open).toEqual([]);
    const resumed = await subscriptionAttempt(sessions(payment, { ...session, id: 'cs_two' }, prior), 'cus_one');
    expect(resumed.key).toBe(next.key);
    expect(resumableUrl(resumed, params)).toBe(session.url);
  });

  it.each([
    { metadata: { ...params.metadata, organizationId: 'other' } },
    { metadata: { ...params.metadata, checkoutPriceId: 'price_other' } },
    { metadata: null }, { success_url: 'https://elsewhere.test' },
    { cancel_url: 'https://elsewhere.test' }, { url: null },
  ])('does not resume a page with different terms or incomplete context %#', async changes => {
    const attempt = await subscriptionAttempt(sessions({ ...session, ...changes }), 'cus_one');
    expect(attempt.open).toHaveLength(1);
    expect(resumableUrl(attempt, params)).toBeUndefined();
  });

  it('does not choose between two open subscription sessions', async () => {
    const state = await subscriptionAttempt(sessions(session, { ...session, id: 'cs_old' }), 'cus_one');
    expect(resumableUrl(state, params)).toBeUndefined();
  });

  it('closes every open page before a new one, and sells nothing over a page that was just paid', async () => {
    const attempt = await subscriptionAttempt(sessions(session, { ...session, id: 'cs_old' }), 'cus_one');
    const expire = jest.fn().mockResolvedValue({});
    const retrieve = jest.fn();
    const stripe = { checkout: { sessions: { expire, retrieve } } } as unknown as Stripe;
    await closeOpenSessions(stripe, attempt);
    expect(expire.mock.calls).toEqual([['cs_pending'], ['cs_old']]);

    expire.mockRejectedValue(new Error('not open'));
    retrieve.mockResolvedValue({ status: 'expired' });
    await expect(closeOpenSessions(stripe, attempt)).resolves.toBeUndefined();
    retrieve.mockResolvedValue({ status: 'complete' });
    await expect(closeOpenSessions(stripe, attempt)).rejects.toBeInstanceOf(CheckoutConflict);
    retrieve.mockResolvedValue({ status: 'open' });
    await expect(closeOpenSessions(stripe, attempt)).rejects.toThrow('not open');
  });

  it('stops on an unknown state or a mismatched customer', async () => {
    await expect(subscriptionAttempt(sessions({ ...session, status: null }), 'cus_one')).rejects.toThrow();
    await expect(subscriptionAttempt(sessions(session), 'cus_two')).rejects.toThrow();
  });
});
