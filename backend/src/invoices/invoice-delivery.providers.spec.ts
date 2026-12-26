import { StripeInvoicePaymentLinkProvider } from './invoice-delivery.providers';

describe('StripeInvoicePaymentLinkProvider', () => {
  const originalSecret = process.env.STRIPE_SECRET_KEY;
  const originalFrontend = process.env.FRONTEND_URL;
  const request = {
    invoiceId: 12,
    invoiceNumber: 'INV-12',
    organizationId: 4,
    amountDue: '26.06',
    currency: 'USD',
    customerName: 'Ada',
    customerEmail: null,
    idempotencyKey: 'invoice-payment-page:4:12',
    stripeAccountId: 'acct_connected',
    returnUrl: 'https://app.itemize.test/pay/private-token',
  };
  const provider = new StripeInvoicePaymentLinkProvider();
  const answer = (status: number, body: unknown, headers: Record<string, string> = {}) => ({
    ok: status < 400, status, headers: new Headers(headers), json: async () => body,
  });
  const forms = () => calls().map(([, options]) => new URLSearchParams(options.body));
  const calls = () => (global.fetch as jest.Mock).mock.calls;

  beforeEach(() => {
    process.env.STRIPE_SECRET_KEY = 'sk_test_contract';
    process.env.FRONTEND_URL = 'https://app.itemize.test/path';
    global.fetch = jest.fn();
  });

  afterAll(() => {
    process.env.STRIPE_SECRET_KEY = originalSecret;
    process.env.FRONTEND_URL = originalFrontend;
  });

  it('opens a card page for the exact amount, on the connected account, for one hour', async () => {
    (global.fetch as jest.Mock).mockResolvedValueOnce(answer(200, { id: 'cs_fresh', url: 'https://checkout.test/fresh' }));

    await expect(provider.create(request)).resolves.toEqual({
      kind: 'ready', sessionId: 'cs_fresh', url: 'https://checkout.test/fresh',
    });
    const [[url, options]] = calls();
    const form = new URLSearchParams(options.body);
    expect(url).toBe('https://api.stripe.com/v1/checkout/sessions');
    expect(options.headers['Idempotency-Key']).toBe(request.idempotencyKey);
    expect(options.headers['Stripe-Account']).toBe('acct_connected');
    expect(form.get('line_items[0][price_data][unit_amount]')).toBe('2606');
    expect(form.get('metadata[invoice_id]')).toBe('12');
    expect(form.get('metadata[organization_id]')).toBe('4');
    expect(form.has('customer_email')).toBe(false);
    expect(form.get('success_url'))
      .toBe('https://app.itemize.test/invoice/payment/success?session_id={CHECKOUT_SESSION_ID}');
    expect(form.get('cancel_url')).toBe(request.returnUrl);
    const minutes = (Number(form.get('expires_at')) - Date.now() / 1000) / 60;
    expect(minutes).toBeGreaterThan(58);
    expect(minutes).toBeLessThanOrEqual(60);
  });

  it('asks Stripe for nothing when nothing is due', async () => {
    await expect(provider.create({ ...request, amountDue: '0.00' })).rejects.toThrow('no payable balance');
    expect(global.fetch).not.toHaveBeenCalled();
  });

  it.each([
    [400, 'amount_too_small', 'amount_too_small'],
    [400, 'amount_too_large', 'amount_too_large'],
    [400, 'testmode_charges_only', 'account_not_ready'],
    [403, 'account_invalid', 'account_access'],
    [400, 'parameter_unknown', 'other'],
    [402, undefined, 'other'],
  ])('reads %i %s as a refusal: %s', async (status, code, reason) => {
    (global.fetch as jest.Mock).mockResolvedValueOnce(answer(
      status, { error: { code, param: 'line_items[0][price_data]', message: 'About ada@example.test' } }, { 'Request-Id': 'req_1' },
    ));
    const result = await provider.create({ ...request, customerEmail: 'ada@example.test' });
    expect(result).toEqual({
      kind: 'refused',
      refusal: { reason, code: code ?? 'none', status, param: 'line_items[0][price_data]', requestId: 'req_1' },
    });
    expect(JSON.stringify(result)).not.toContain('ada');
    expect(global.fetch).toHaveBeenCalledTimes(1);
  });

  it('keeps no clear answer apart from a refusal', async () => {
    for (const status of [401, 409, 424, 429, 500, 503]) {
      (global.fetch as jest.Mock).mockResolvedValueOnce(answer(status, {}));
      await expect(provider.create(request)).rejects.toMatchObject({ status, keyRefused: status === 401 });
    }
    (global.fetch as jest.Mock).mockResolvedValueOnce(answer(400, {}, { 'Stripe-Should-Retry': 'true' }));
    await expect(provider.create(request)).rejects.toThrow('Stripe is unavailable');
  });

  it.each([
    'ada@example.test', ' ada.b+invoices@mail.example.co.uk ',
  ])('fills in a well formed address: %s', async (customerEmail) => {
    (global.fetch as jest.Mock).mockResolvedValueOnce(answer(200, { id: 'cs_1', url: 'https://checkout.test/1' }));
    await provider.create({ ...request, customerEmail });
    expect(forms()[0].get('customer_email')).toBe(customerEmail.trim());
  });

  it.each([
    'ada', 'ada@example', 'ada@@example.test', 'ada @example.test', '.ada@example.test', 'a..b@example.test',
    'ada@example.test, bob@example.test', 'Ada <ada@example.test>', 'ada@-example.test', 'ädä@example.test', '',
  ])('leaves out an odd address and opens the card page all the same: %s', async (customerEmail) => {
    (global.fetch as jest.Mock).mockResolvedValueOnce(answer(200, { id: 'cs_1', url: 'https://checkout.test/1' }));
    await expect(provider.create({ ...request, customerEmail })).resolves.toMatchObject({ kind: 'ready' });
    expect(forms()[0].has('customer_email')).toBe(false);
  });

  it('asks again without the address when Stripe finds it odd', async () => {
    (global.fetch as jest.Mock)
      .mockResolvedValueOnce(answer(400, { error: { code: 'email_invalid', param: 'customer_email' } }))
      .mockResolvedValueOnce(answer(200, { id: 'cs_1', url: 'https://checkout.test/1' }));
    await expect(provider.create({ ...request, customerEmail: 'ada@example.test' })).resolves.toMatchObject({ kind: 'ready' });
    expect(forms().map((form) => form.has('customer_email'))).toEqual([true, false]);
    // Stripe answers a repeated key with the first answer, so the second request needs its own.
    expect(new Set(calls().map(([, options]) => options.headers['Idempotency-Key'])).size).toBe(2);
  });

  it('says what became of a card page, and never guesses', async () => {
    (global.fetch as jest.Mock).mockResolvedValueOnce(answer(200, {
      status: 'complete', url: null, amount_total: 2606, currency: 'usd', payment_intent: 'pi_1', expires_at: 1_800_000_000,
    }));
    await expect(provider.find('cs_1', 'acct_connected')).resolves.toEqual({
      status: 'complete', url: null, amountCents: 2606, currency: 'USD', paymentReference: 'pi_1', expiresAt: 1_800_000_000_000,
    });
    expect(calls()[0][1].method).toBe('GET');
    for (const status of [403, 404]) {
      (global.fetch as jest.Mock).mockResolvedValueOnce(answer(status, {}));
      await expect(provider.find('cs_1', 'acct_connected')).resolves.toBeNull();
    }
    (global.fetch as jest.Mock).mockResolvedValueOnce(answer(200, { status: 'new-in-2030' }));
    await expect(provider.find('cs_1', 'acct_connected')).rejects.toThrow('did not say');
  });

  it('closes an open card page, and finds out why when Stripe refuses', async () => {
    (global.fetch as jest.Mock).mockResolvedValueOnce(answer(200, { status: 'expired' }));
    await expect(provider.close('cs_1', 'acct_connected')).resolves.toBe('closed');
    expect(calls()[0][0]).toBe('https://api.stripe.com/v1/checkout/sessions/cs_1/expire');
    expect(calls()[0][1].method).toBe('POST');
    for (const [status, outcome] of [['complete', 'paid'], ['expired', 'closed']]) {
      (global.fetch as jest.Mock)
        .mockResolvedValueOnce(answer(400, {}))
        .mockResolvedValueOnce(answer(200, { status }));
      await expect(provider.close('cs_1', 'acct_connected')).resolves.toBe(outcome);
    }
    (global.fetch as jest.Mock)
      .mockResolvedValueOnce(answer(400, {}))
      .mockResolvedValueOnce(answer(200, { status: 'open' }));
    await expect(provider.close('cs_1', 'acct_connected')).rejects.toThrow('did not close');
  });
});
