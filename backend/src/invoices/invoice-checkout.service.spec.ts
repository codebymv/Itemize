import { Logger } from '@nestjs/common';
import * as Sentry from '@sentry/node';
import { InvoiceCheckoutService } from './invoice-checkout.service';
import { StripeUnavailableError } from './invoice-delivery.providers';

jest.mock('@sentry/node', () => ({ captureMessage: jest.fn() }));

describe('What is written down when no card page opens', () => {
  const claim = {
    id: 1, organization_id: 4, invoice_id: 12, invoice_number: 'INV-12', amount_due: '26.06', currency: 'USD',
    customer_name: 'Ada Reyes', customer_email: 'ada@example.test', created_by: 7, stripe_account_id: 'acct_1',
  };
  const pages = {
    claim: jest.fn().mockResolvedValue({ kind: 'claimed', claim, earlier: [] }), refuse: jest.fn(), giveUp: jest.fn(),
  };
  const stripe = { create: jest.fn(), find: jest.fn(), close: jest.fn() };
  const service = new InvoiceCheckoutService(pages as never, stripe as never);
  const start = () => service.start(4, 12, { amount: '26.06', currency: 'USD' }, 'https://app.itemize.test/pay/private-token');
  const refusal = { status: 400, param: null, requestId: 'req_1' };
  let warn: jest.SpyInstance;
  let error: jest.SpyInstance;

  beforeEach(() => {
    jest.clearAllMocks();
    warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation();
    error = jest.spyOn(Logger.prototype, 'error').mockImplementation();
  });
  afterEach(() => {
    const written = JSON.stringify([warn.mock.calls, error.mock.calls, (Sentry.captureMessage as jest.Mock).mock.calls]);
    for (const secret of ['Ada', 'ada@', 'INV-12', '26.06', 'private-token']) expect(written).not.toContain(secret);
    jest.restoreAllMocks();
  });

  it("has Stripe's code for a refusal, and no customer", async () => {
    stripe.create.mockResolvedValue({ kind: 'refused', refusal: { ...refusal, reason: 'amount_too_small', code: 'amount_too_small' } });
    await expect(start()).resolves.toEqual({ kind: 'refused' });
    expect(pages.refuse).toHaveBeenCalledWith(claim, expect.objectContaining({ code: 'amount_too_small' }));
    expect(warn).toHaveBeenCalledWith('Stripe refused to open a card page', {
      ...refusal, reason: 'amount_too_small', code: 'amount_too_small',
    });
    expect(Sentry.captureMessage).not.toHaveBeenCalled();
  });

  it('calls us for a refusal the owner can do little about', async () => {
    stripe.create.mockResolvedValue({ kind: 'refused', refusal: { ...refusal, reason: 'other', code: 'parameter_unknown' } });
    await start();
    expect(Sentry.captureMessage).toHaveBeenCalledWith('Stripe refused to open a card page: parameter_unknown', 'warning');
  });

  it('has the kind of an outage, and calls us when it is our own key', async () => {
    stripe.create.mockRejectedValueOnce(new StripeUnavailableError(503));
    await expect(start()).resolves.toEqual({ kind: 'unreachable' });
    expect(warn).toHaveBeenLastCalledWith('No card page could be opened just now', { kind: 'StripeUnavailableError', status: 503 });
    stripe.create.mockRejectedValueOnce(new TypeError('fetch failed for ada@example.test'));
    await start();
    expect(warn).toHaveBeenLastCalledWith('No card page could be opened just now', { kind: 'TypeError', status: null });
    expect(Sentry.captureMessage).not.toHaveBeenCalled();
    stripe.create.mockRejectedValueOnce(new StripeUnavailableError(401, true));
    await expect(start()).resolves.toEqual({ kind: 'unreachable' });
    expect(error).toHaveBeenCalledWith('Stripe does not accept our key, so no invoice can be paid by card', { status: 401 });
    expect(Sentry.captureMessage).toHaveBeenCalledTimes(1);
  });
});
