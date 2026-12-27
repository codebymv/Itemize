import { randomUUID } from 'node:crypto';
import { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import { Pool } from 'pg';
import request from 'supertest';
import Stripe from 'stripe';
import { AppModule } from '../../src/app.module';
import { configureApp } from '../../src/configure-app';
import { PG_POOL } from '../../src/database/database.module';
import { InvoiceCheckoutService } from '../../src/invoices/invoice-checkout.service';
import {
  CheckoutRefusal,
  CheckoutRequest,
  INVOICE_PAYMENT_LINK_PROVIDER,
  InvoicePaymentLinkProvider,
} from '../../src/invoices/invoice-delivery.providers';
import { InvoicePaymentPageService } from '../../src/invoices/invoice-payment-page.service';
import { InvoicesService } from '../../src/invoices/invoices.service';
import { PaymentMethod, PaymentPeriod, PaymentStatus } from '../../src/payments/payment.types';
import { PaymentsService } from '../../src/payments/payments.service';
import { PaymentDisputeEmailService } from '../../src/payment-disputes/payment-dispute-email.service';
import { STRIPE_CONNECT_CLIENT } from '../../src/stripe-connect/stripe-connect.provider';
import { StripeConnectService } from '../../src/stripe-connect/stripe-connect.service';

const account = 'acct_PageMerchant';
const phone = '(520) 555-0142';

/** Stands in for Stripe. It keeps sessions the way Stripe does, and can be cut off. */
class StandInStripe implements InvoicePaymentLinkProvider {
  sessions = new Map<string, CheckoutRequest & {
    status: 'open' | 'complete' | 'expired'; reference: string; expiresAt: number;
  }>();
  down = false;
  refusal: CheckoutRefusal | null = null;
  whileCreating?: () => Promise<unknown>;

  async create(asked: CheckoutRequest) {
    this.reach();
    if (this.refusal) return { kind: 'refused' as const, refusal: this.refusal };
    const sessionId = `cs_test_${randomUUID().replace(/-/g, '')}`;
    this.sessions.set(sessionId, {
      ...asked, status: 'open', reference: `pi_${sessionId.slice(8)}`, expiresAt: Date.now() + 60 * 60_000,
    });
    await this.whileCreating?.();
    return { kind: 'ready' as const, sessionId, url: `https://checkout.stripe.test/${sessionId}` };
  }

  async find(sessionId: string, stripeAccountId: string) {
    this.reach();
    const session = this.sessions.get(sessionId);
    if (!session || session.stripeAccountId !== stripeAccountId) return null;
    return {
      status: session.status,
      url: session.status === 'open' ? `https://checkout.stripe.test/${sessionId}` : null,
      amountCents: Math.round(Number(session.amountDue) * 100),
      currency: session.currency,
      expiresAt: session.expiresAt,
      paymentReference: session.status === 'complete' ? session.reference : null,
    };
  }

  async close(sessionId: string, stripeAccountId: string) {
    this.reach();
    const session = this.sessions.get(sessionId);
    if (!session || session.stripeAccountId !== stripeAccountId) return 'closed' as const;
    if (session.status === 'complete') return 'paid' as const;
    session.status = 'expired';
    return 'closed' as const;
  }

  of(invoiceId: number) {
    return [...this.sessions].filter(([, session]) => session.invoiceId === invoiceId)
      .map(([id, session]) => ({ id, status: session.status, amount: session.amountDue }));
  }

  private reach() { if (this.down) throw new Error('Stripe is unavailable'); }
}

describe('The page an invoice is paid from', () => {
  let app: NestExpressApplication;
  let pool: Pool;
  let pages: InvoicePaymentPageService;
  let checkout: InvoiceCheckoutService;
  let connection: StripeConnectService;
  let userId: number;
  let organizationId: number;
  let businessId: number;
  const stripe = new StandInStripe();
  const secret = 'whsec_invoice_payment_page';
  const signer = new Stripe('sk_test_invoice_payment_page');
  const originalSecret = process.env.STRIPE_WEBHOOK_SECRET;
  const events: string[] = [];

  beforeAll(async () => {
    const connectionString = process.env.TEST_DATABASE_URL;
    if (!connectionString) throw new Error('TEST_DATABASE_URL is required for payment page tests');
    process.env.DATABASE_URL ||= 'postgresql://unused/test';
    process.env.STRIPE_WEBHOOK_SECRET = secret;
    pool = new Pool({ connectionString, ssl: process.env.TEST_DATABASE_SSL === 'true' });
    const suffix = `${Date.now()}-${process.pid}`;
    const one = async (sql: string, values: unknown[]) => Number((await pool.query(sql, values)).rows[0].id);
    userId = await one(`INSERT INTO users (email, name, provider, email_verified)
      VALUES ($1, 'Page Owner', 'email', true) RETURNING id`, [`page-owner-${suffix}@test.itemize`]);
    organizationId = await one(`INSERT INTO organizations (name, slug, launch_legacy)
      VALUES ('Page Workspace', $1, true) RETURNING id`, [`page-${suffix}`]);
    await pool.query(`INSERT INTO organization_members (organization_id, user_id, role, joined_at)
      VALUES ($1, $2, 'owner', NOW())`, [organizationId, userId]);
    businessId = await one(`INSERT INTO businesses (organization_id, name, phone, email)
      VALUES ($1, 'Saguaro Plumbing', $2, 'office@saguaro.test') RETURNING id`, [organizationId, phone]);
    await pool.query(`INSERT INTO payment_settings (organization_id, stripe_account_id, stripe_connected)
      VALUES ($1, $2, true)`, [organizationId, account]);

    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(PG_POOL).useValue(pool)
      .overrideProvider(INVOICE_PAYMENT_LINK_PROVIDER).useValue(stripe)
      .overrideProvider(STRIPE_CONNECT_CLIENT).useValue({
        retrieveAccount: async () => ({ stripeAccountId: account, chargesEnabled: true, detailsSubmitted: true }),
        createOnboardingLink: async () => 'https://connect.stripe.test/setup',
      })
      .compile();
    app = moduleRef.createNestApplication<NestExpressApplication>({ bodyParser: false, logger: false });
    configureApp(app);
    await app.init();
    pages = moduleRef.get(InvoicePaymentPageService);
    checkout = moduleRef.get(InvoiceCheckoutService);
    connection = moduleRef.get(StripeConnectService);
  });

  beforeEach(() => { stripe.down = false; stripe.refusal = null; stripe.whileCreating = undefined; });

  afterAll(async () => {
    if (pool) {
      await pool.query('DELETE FROM invoice_payment_holds WHERE stripe_event_id = ANY($1::text[])', [events]);
      await pool.query('DELETE FROM stripe_webhook_events WHERE event_id = ANY($1::text[])', [events]);
      await pool.query('DELETE FROM payment_disputes WHERE payment_reference = ANY($1::text[])',
        [[...stripe.sessions.values()].map((session) => session.reference)]);
      await pool.query('DELETE FROM unmatched_payment_refunds WHERE payment_reference = ANY($1::text[])',
        [[...stripe.sessions.values()].map((session) => session.reference)]);
      if (organizationId) await pool.query('DELETE FROM organizations WHERE id = $1', [organizationId]);
      if (userId) await pool.query('DELETE FROM users WHERE id = $1', [userId]);
    }
    if (app) await app.close();
    if (originalSecret === undefined) delete process.env.STRIPE_WEBHOOK_SECRET;
    else process.env.STRIPE_WEBHOOK_SECRET = originalSecret;
  });

  let number = 0;
  /** A sent invoice of $552.00 and the link its email carries. */
  const invoice = async (amount = '552.00') => {
    number += 1;
    const id = Number((await pool.query(
      `INSERT INTO invoices (organization_id, business_id, invoice_number, customer_name, customer_email,
         subtotal, total, amount_paid, amount_due, currency, status, issue_date, due_date, sent_at, created_by)
       VALUES ($1, $2, $3, 'Dana Reyes', 'dana@reyes.test', $4, $4, 0, $4, 'USD', 'sent',
         CURRENT_DATE, CURRENT_DATE + 14, NOW(), $5) RETURNING id`,
      [organizationId, businessId, `PAGE-${process.pid}-${number}`, amount, userId],
    )).rows[0].id);
    const { url } = await pages.issue({
      organizationId, invoiceId: id, deliveryId: null, requestKey: `email:${id}`, amountDue: amount, currency: 'USD',
    });
    return { id, token: url.split('/pay/')[1] };
  };
  const open = (token: string) => request(app.getHttpServer()).get(`/api/public/invoice-pages/${token}`);
  const press = (token: string, amount = '552.00') => request(app.getHttpServer())
    .post(`/api/public/invoice-pages/${token}/pay`).send({ amount, currency: 'USD' });
  const pressed = async (token: string, amount?: string) => (await press(token, amount).expect(200)).body.data;
  const setDue = (id: number, total: string) => pool.query(
    'UPDATE invoices SET subtotal = $2, total = $2, amount_due = $2::numeric - amount_paid WHERE id = $1', [id, total]);
  const intents = async (id: number) => (await pool.query(
    'SELECT status FROM invoice_payment_link_intents WHERE invoice_id = $1 ORDER BY id', [id])).rows.map((row) => row.status);
  const balance = async (id: number) => (await pool.query(
    'SELECT status, amount_paid, amount_due FROM invoices WHERE id = $1', [id])).rows[0];
  const holds = async (id: number) => (await pool.query(
    'SELECT reason, amount FROM invoice_payment_holds WHERE invoice_id = $1', [id])).rows;
  /** The customer finishes on Stripe's page. */
  const finish = (sessionId: string) => { stripe.sessions.get(sessionId)!.status = 'complete'; };
  /** What the customer reads when Stripe brings them back. */
  const thanks = async (sessionId: string) => (await request(app.getHttpServer())
    .get(`/api/public/invoice-payments/${sessionId}`).expect(200)).body.data;
  /** Stripe tells the server something, which can be much later, twice or in another order. */
  const deliver = async (
    type: string, object: object, id = `evt_page_${process.pid}_${events.length}`, on = account, created = Math.floor(Date.now() / 1000),
  ) => {
    events.push(id);
    const payload = JSON.stringify({ id, type, account: on, created, data: { object } });
    return (await request(app.getHttpServer()).post('/api/invoices/webhook/stripe')
      .set('Content-Type', 'application/json')
      .set('Stripe-Signature', signer.webhooks.generateTestHeaderString({ payload, secret }))
      .send(payload).expect(200)).body.data;
  };
  const notify = async (sessionId: string) => {
    const session = stripe.sessions.get(sessionId)!;
    return deliver('checkout.session.completed', {
      id: sessionId, payment_intent: session.reference, payment_status: 'paid',
      amount_total: Math.round(Number(session.amountDue) * 100), currency: 'usd',
      metadata: { invoice_id: String(session.invoiceId), organization_id: String(organizationId) },
    });
  };
  /** The owner gives money back at Stripe. */
  const refund = (sessionId: string, dollars: number, {
    id = `re_${sessionId.slice(8)}`, status = 'succeeded', event = undefined as string | undefined, on = account,
  } = {}) => deliver(status === 'failed' ? 'refund.failed' : 'refund.updated', {
    id, payment_intent: stripe.sessions.get(sessionId)!.reference, amount: dollars * 100, currency: 'usd', status,
  }, event, on);
  const told = async (id: number, type: string) => (await pool.query<{ title: string; body: string; href: string }>(
    `SELECT notice.title, notice.body, notice.href
     FROM user_notifications notice JOIN notification_events event ON event.id = notice.event_id
     WHERE event.organization_id = $1 AND event.entity_id::text = $2 AND event.event_type = $3 ORDER BY notice.id`,
    [organizationId, String(id), type])).rows;
  /** Paid on the old amount after the invoice went down to $412.00. The payment is on hold. */
  const held = async ({ reported = true } = {}) => {
    const { id, token } = await invoice();
    await pressed(token);
    await setDue(id, '412.00');
    const [session] = stripe.of(id);
    finish(session.id);
    if (reported) expect((await notify(session.id)).reason).toBe('payment_held');
    return { id, token, session: session.id };
  };
  const holdOf = async (id: number) => (await pool.query(
    'SELECT status, resolution, resolution_note, resolved_by, closed_by_refund FROM invoice_payment_holds WHERE invoice_id = $1',
    [id])).rows[0];

  it('says who asks and what is due, and leaves no trace when only opened', async () => {
    const { id, token } = await invoice();
    for (let scan = 0; scan < 3; scan += 1) await open(token).expect(200);
    const opened = await open(token).expect(200);
    expect(opened.headers['cache-control']).toBe('private, no-store');
    expect(opened.headers['x-robots-tag']).toBe('noindex, nofollow');
    expect(opened.headers['referrer-policy']).toBe('no-referrer');
    expect(opened.body.data).toMatchObject({
      state: 'due', told: null, held: null,
      business: { name: 'Saguaro Plumbing', phone, email: 'office@saguaro.test' },
      invoice: { total: '552.00', amountPaid: '0.00', amountDue: '552.00', currency: 'USD' },
    });
    expect(JSON.stringify(opened.body)).not.toContain('dana@reyes.test');
    expect(stripe.of(id)).toEqual([]);
    expect(await intents(id)).toEqual([]);
    const stored = (await pool.query('SELECT * FROM invoice_payment_pages WHERE invoice_id = $1', [id])).rows[0];
    expect(JSON.stringify(stored)).not.toContain(token);
  });

  it('does not open for a wrong, short or foreign link', async () => {
    for (const token of ['not-a-token', 'A'.repeat(43), `${(await invoice()).token.slice(0, -1)}!`]) {
      await open(token).expect(404);
      await press(token).expect(404);
    }
  });

  it('gives two tabs and five hurried presses the same card page', async () => {
    const { id, token } = await invoice();
    const answers = await Promise.all(Array.from({ length: 5 }, () => pressed(token)));
    expect(answers.map((answer) => answer.outcome)).toEqual(Array(5).fill('checkout'));
    expect(new Set(answers.map((answer) => answer.url)).size).toBe(1);
    expect((await pressed(token)).url).toBe(answers[0].url);
    expect(stripe.of(id)).toHaveLength(1);
    expect(await intents(id)).toEqual(['ready']);
  });

  it('keeps the button in the email good after the owner copied a link, and the other way round', async () => {
    const { id, token } = await invoice();
    const first = await pressed(token);
    const copied = (await pages.issue({
      organizationId, invoiceId: id, deliveryId: null, requestKey: `copied:${id}`, amountDue: '552.00', currency: 'USD',
    })).url.split('/pay/')[1];
    expect(copied).not.toBe(token);
    expect((await pressed(copied)).url).toBe(first.url);
    expect((await pressed(token)).url).toBe(first.url);
    const [session, ...others] = stripe.of(id);
    expect(others).toEqual([]);
    finish(session.id);
    expect((await notify(session.id)).handled).toBe(true);
    expect(await holds(id)).toEqual([]);
    expect(await balance(id)).toMatchObject({ status: 'paid' });
  });

  it('never makes a second charge while the first payment is on its way', async () => {
    const { id, token } = await invoice();
    await pressed(token);
    const [session] = stripe.of(id);
    finish(session.id);
    expect((await pressed(token)).outcome).toBe('confirming');
    expect(stripe.of(id)).toHaveLength(1);
    expect(await thanks(session.id)).toMatchObject({ status: 'processing', amount: '552.00' });
    expect((await notify(session.id)).handled).toBe(true);
    expect(await thanks(session.id)).toMatchObject({ status: 'paid', amount: '552.00', businessName: 'Saguaro Plumbing' });
    expect((await notify(session.id)).duplicatePayment).toBe(true);
    expect(await balance(id)).toEqual({ status: 'paid', amount_paid: '552.00', amount_due: '0.00' });
    const after = await pressed(token);
    expect(after).toMatchObject({ outcome: 'changed', page: { state: 'paid', invoice: { amountPaid: '552.00' } } });
    expect(stripe.of(id)).toHaveLength(1);
  });

  it('closes the card page when the amount changes and asks for the new amount', async () => {
    const { id, token } = await invoice();
    await pressed(token);
    await setDue(id, '412.00');
    expect((await checkout.closeDue(25, id)).closed).toBe(1);
    expect(stripe.of(id)).toEqual([expect.objectContaining({ status: 'expired', amount: '552.00' })]);
    const old = await pressed(token, '552.00');
    expect(old).toMatchObject({
      outcome: 'changed',
      page: { state: 'due', invoice: { amountDue: '412.00' }, told: { amount: '552.00', byEmail: false } },
    });
    expect((await pressed(token, '412.00')).outcome).toBe('checkout');
    expect(stripe.of(id).map(({ status, amount }) => [status, amount]))
      .toEqual([['expired', '552.00'], ['open', '412.00']]);
  });

  it('closes the card page of the old amount on the next press, even if nothing did before', async () => {
    const { id, token } = await invoice();
    await pressed(token);
    await setDue(id, '600.00');
    expect((await pressed(token, '600.00')).outcome).toBe('checkout');
    expect(stripe.of(id).map(({ status }) => status)).toEqual(['expired', 'open']);
  });

  it('closes the card page when the owner saves another amount, records cash, or cancels the invoice', async () => {
    const until = async (check: () => boolean) => {
      for (let i = 0; i < 40 && !check(); i += 1) await new Promise((resolve) => { setTimeout(resolve, 50); });
      return check();
    };
    const changed = await invoice();
    await pressed(changed.token);
    await app.get(InvoicesService).update(organizationId, changed.id, {
      items: [{ name: 'Repair', quantity: '1', unitPrice: '412.00', taxRate: '0' }],
    } as never);
    expect(await until(() => stripe.of(changed.id)[0].status === 'expired')).toBe(true);

    const cash = await invoice();
    await pressed(cash.token);
    await app.get(PaymentsService).record(organizationId, userId, {
      invoiceId: cash.id, amount: '552.00', currency: 'USD',
      paymentMethod: PaymentMethod.CASH, status: PaymentStatus.SUCCEEDED,
    } as never, `cash-${cash.id}-${Date.now()}`);
    expect(await until(() => stripe.of(cash.id)[0].status === 'expired')).toBe(true);
    expect((await open(cash.token)).body.data.state).toBe('paid');

    const gone = await invoice();
    await pressed(gone.token);
    await app.get(InvoicesService).cancel(organizationId, userId, gone.id);
    expect(stripe.of(gone.id)[0].status).toBe('expired');
    expect((await open(gone.token)).body.data).toMatchObject({ state: 'cancelled', invoice: { amountDue: '0.00' } });
    expect(await pressed(gone.token)).toMatchObject({ outcome: 'changed', page: { state: 'cancelled' } });
    await app.get(InvoicesService).delete(organizationId, gone.id);
    await open(gone.token).expect(404);
  });

  it('closes the card page for the rest when the payment before it was a mistake', async () => {
    const { id, token } = await invoice();
    const payments = app.get(PaymentsService);
    const { payment } = await payments.record(organizationId, userId, {
      invoiceId: id, amount: '100.00', currency: 'USD', paymentMethod: PaymentMethod.CASH, status: PaymentStatus.SUCCEEDED,
    }, `mistake-${id}`);
    expect((await pressed(token, '452.00')).outcome).toBe('checkout');
    await payments.cancelRecorded(organizationId, userId, payment.id);
    for (let tries = 0; tries < 50 && stripe.of(id)[0].status !== 'expired'; tries += 1) await new Promise((resolve) => setTimeout(resolve, 50));
    expect(stripe.of(id)[0].status).toBe('expired');
    expect((await open(token)).body.data).toMatchObject({ state: 'due', invoice: { amountPaid: '0.00', amountDue: '552.00' } });
  });

  describe('an invoice that is cancelled while the customer pays by card', () => {
    const invoices = () => app.get(InvoicesService);
    const cancel = (id: number) => invoices().cancel(organizationId, userId, id);

    it('is not cancelled when they have just paid, and is paid once Stripe says so', async () => {
      const { id, token } = await invoice();
      await pressed(token);
      const [session] = stripe.of(id);
      finish(session.id);
      await expect(cancel(id)).rejects.toMatchObject({ extensions: { code: 'CONFLICT', reason: 'INVOICE_BEING_PAID' } });
      expect(await balance(id)).toMatchObject({ status: 'sent', amount_due: '552.00' });
      expect((await notify(session.id)).handled).toBe(true);
      expect(await balance(id)).toMatchObject({ status: 'paid', amount_paid: '552.00' });
      await expect(cancel(id)).rejects.toMatchObject({ extensions: { reason: 'INVOICE_NOT_CANCELLABLE', status: 'paid' } });
    });

    /** Stripe could not be reached at that moment, so the page stayed open and they paid on it. */
    const paidAfterwards = async () => {
      const { id, token } = await invoice();
      await pressed(token);
      stripe.down = true;
      expect((await cancel(id)).status).toBe('cancelled');
      stripe.down = false;
      const [session] = stripe.of(id);
      expect(session.status).toBe('open');
      finish(session.id);
      return { id, token, session: session.id };
    };

    it('stays cancelled when the money comes in afterwards, and the owner is told where it is', async () => {
      const { id, token, session } = await paidAfterwards();
      expect((await notify(session)).reason).toBe('payment_held');
      expect(await balance(id)).toEqual({ status: 'cancelled', amount_paid: '0.00', amount_due: '0.00' });
      expect((await pool.query('SELECT 1 FROM payments WHERE invoice_id = $1', [id])).rowCount).toBe(0);
      const { invoiceNumber, heldPayment, deletable } = await invoices().get(organizationId, id);
      expect(heldPayment).toEqual({ amount: '552.00', currency: 'USD', at: expect.any(Date) });
      expect(deletable).toBe(false);
      expect(await told(id, 'invoice.payment_held')).toEqual([{
        title: 'Card payment for a cancelled invoice',
        body: `A card payment of $552.00 for ${invoiceNumber} came in after the invoice was cancelled. The money is in your Stripe account and is not on the invoice. You can give it back in Stripe. Support has been told too.`,
        href: `/invoices/${id}`,
      }]);
      expect((await open(token)).body.data).toMatchObject({ state: 'cancelled', held: { amount: '552.00' } });

      // Told by Stripe once more, it still counts nowhere.
      await notify(session);
      expect(await holds(id)).toHaveLength(1);
      await refund(session, 552);
      expect((await invoices().get(organizationId, id)).heldPayment).toBeNull();
      expect(await balance(id)).toMatchObject({ status: 'cancelled', amount_due: '0.00' });
    });

    it('can\'t be deleted before Stripe has said what became of an open card page', async () => {
      const { id, session } = await paidAfterwards();
      await expect(invoices().delete(organizationId, id)).rejects.toMatchObject({ extensions: { reason: 'INVOICE_HAS_PAYMENT' } });
      await notify(session);
      await expect(invoices().delete(organizationId, id)).rejects.toMatchObject({ extensions: { reason: 'INVOICE_HAS_PAYMENT' } });
    });

    it('is payable again on a new card page once it is opened again', async () => {
      const { id, token } = await invoice();
      const first = await pressed(token);
      await cancel(id);
      expect(await invoices().reopen(organizationId, id)).toMatchObject({ status: 'sent', amountDue: '552.00' });
      const second = await pressed(token);
      expect(second.outcome).toBe('checkout');
      expect(second.url).not.toBe(first.url);
      const session = stripe.of(id)[1];
      finish(session.id);
      expect((await notify(session.id)).handled).toBe(true);
      expect(await balance(id)).toMatchObject({ status: 'paid' });
    });
  });

  describe('an invoice that ever had a payment', () => {
    const invoices = () => app.get(InvoicesService);
    const remove = (id: number) => invoices().delete(organizationId, id);
    const cash = (invoiceId: number, amount: string, status = PaymentStatus.SUCCEEDED) => app.get(PaymentsService)
      .record(organizationId, userId, {
        invoiceId, amount, currency: 'USD', paymentMethod: PaymentMethod.CASH, status,
      } as never, `kept-${invoiceId}-${amount}-${status}`);
    /** Can be deleted by its state, so only the payment stands in the way. */
    const called = async (status: 'draft' | 'cancelled') => {
      const made = await invoice();
      await pool.query(`UPDATE invoices SET status = $2::text, sent_at = CASE WHEN $2::text = 'draft' THEN NULL ELSE sent_at END WHERE id = $1`, [made.id, status]);
      return made;
    };
    const exists = async (id: number) => (await pool.query('SELECT 1 FROM invoices WHERE id = $1', [id])).rowCount === 1;
    const stays = async (id: number) => {
      const { invoiceNumber, deletable } = await invoices().get(organizationId, id);
      expect(deletable).toBe(false);
      await expect(remove(id)).rejects.toMatchObject({
        message: `${invoiceNumber} has a payment on record, so it can't be deleted`,
        extensions: { code: 'CONFLICT', reason: 'INVOICE_HAS_PAYMENT' },
      });
      expect(await exists(id)).toBe(true);
    };
    const paidByCard = async () => {
      const { id, token } = await invoice();
      await pressed(token);
      const [session] = stripe.of(id);
      finish(session.id);
      await notify(session.id);
      return { id, token, session: session.id };
    };

    it('stays when it was paid by card, also after all of it was given back', async () => {
      const { id, session } = await paidByCard();
      await stays(id);
      await refund(session, 552);
      expect(await balance(id)).toMatchObject({ status: 'refunded', amount_paid: '0.00' });
      await stays(id);
    });

    it.each([
      ['paid in cash', '552.00', PaymentStatus.SUCCEEDED],
      ['paid in part', '100.00', PaymentStatus.SUCCEEDED],
      ['noted as still on its way', '100.00', PaymentStatus.PENDING],
    ])('stays when it was %s', async (_how, amount, status) => {
      const { id } = await invoice();
      await cash(id, amount, status);
      await stays(id);
    });

    it('stays while a card payment for it waits for review, and once that was given back', async () => {
      const { id, session } = await held();
      await stays(id);
      await refund(session, 552);
      expect(await holdOf(id)).toMatchObject({ status: 'resolved', resolution: 'refunded' });
      await stays(id);
    });

    it('can go when the money was a stranger\'s, or was no payment for it at all', async () => {
      const [stranger, dismissed] = [await invoice(), await held()];
      await pool.query(
        `INSERT INTO invoice_payment_holds (stripe_event_id, provider_session_id, payment_reference,
           stripe_account_id, organization_id, invoice_id, amount, currency, reason)
         VALUES ($1, $1, $1, 'acct_Stranger', $2, $3, 1, 'USD', 'link_missing')`,
        [`evt_stranger_${process.pid}`, organizationId, stranger.id]);
      events.push(`evt_stranger_${process.pid}`);
      await pool.query(`UPDATE invoice_payment_holds SET status = 'resolved', resolution = 'dismissed',
        resolution_note = 'The same payment twice', resolved_at = NOW() WHERE invoice_id = $1`, [dismissed.id]);
      for (const { id } of [stranger, dismissed]) {
        await invoices().cancel(organizationId, userId, id);
        expect((await invoices().get(organizationId, id)).deletable).toBe(true);
        await remove(id);
        expect(await exists(id)).toBe(false);
      }
    });

    it('leaves the card page of the rest open when it refuses', async () => {
      const { id, token } = await invoice();
      await cash(id, '100.00');
      await pressed(token, '452.00');
      await stays(id);
      expect(stripe.of(id)).toEqual([expect.objectContaining({ status: 'open', amount: '452.00' })]);
      expect((await pressed(token, '452.00')).outcome).toBe('checkout');
    });

    it('stays when the customer has just paid and the payment is still on its way', async () => {
      const { id, token } = await called('draft');
      await pressed(token);
      const [session] = stripe.of(id);
      finish(session.id);
      expect((await invoices().get(organizationId, id)).deletable).toBe(true);
      await expect(remove(id)).rejects.toMatchObject({ extensions: { reason: 'INVOICE_HAS_PAYMENT' } });
      expect((await notify(session.id)).handled).toBe(true);
      expect(await balance(id)).toMatchObject({ status: 'paid', amount_paid: '552.00' });
      await stays(id);
    });

    it('stays for now when its open card page can\'t be closed, and can go once it is', async () => {
      const { id, token } = await called('draft');
      await pressed(token);
      stripe.down = true;
      await expect(remove(id)).rejects.toMatchObject({
        extensions: { code: 'CONFLICT', reason: 'INVOICE_CARD_PAGE_OPEN' },
      });
      expect(await exists(id)).toBe(true);
      stripe.down = false;
      await remove(id);
      expect(stripe.of(id)[0].status).toBe('expired');
      expect(await exists(id)).toBe(false);
    });

    it('stays when a payment is being written down in the same moment', async () => {
      const { id } = await called('draft');
      const other = await pool.connect();
      try {
        await other.query('BEGIN');
        await other.query('SELECT 1 FROM invoices WHERE id = $1 FOR UPDATE', [id]);
        const removing = remove(id).then(() => 'deleted', (error) => error.extensions.reason);
        for (let i = 0; i < 100; i += 1) {
          const { rowCount } = await pool.query(
            `SELECT 1 FROM pg_stat_activity WHERE wait_event_type = 'Lock' AND datname = current_database()
               AND query LIKE 'SELECT invoice_number FROM invoices%'`);
          if (rowCount) break;
          await new Promise((resolve) => { setTimeout(resolve, 20); });
        }
        await other.query(`INSERT INTO payments (organization_id, invoice_id, amount, currency, payment_method, status, paid_at)
          VALUES ($1, $2, 100, 'USD', 'cash', 'succeeded', NOW())`, [organizationId, id]);
        await other.query('COMMIT');
        expect(await removing).toBe('INVOICE_HAS_PAYMENT');
      } finally {
        await other.query('ROLLBACK');
        other.release();
      }
      expect(await exists(id)).toBe(true);
    });

    it('never leaves a payment without its invoice when both happen at once', async () => {
      for (let round = 0; round < 12; round += 1) {
        const { id } = await called('draft');
        const recording = round % 2 ? cash(id, '552.00') : null;
        const [removed, recorded] = await Promise.allSettled([remove(id), recording ?? cash(id, '552.00')]);
        expect([removed.status, recorded.status].sort()).toEqual(['fulfilled', 'rejected']);
        const { rowCount } = await pool.query('SELECT 1 FROM payments WHERE organization_id = $1 AND invoice_id IS NULL', [organizationId]);
        expect(rowCount).toBe(0);
      }
    });

    it('says so in the list, where a draft and a cancelled one can go and a sent one can\'t', async () => {
      const [draft, off, sent, paid] = [await called('draft'), await called('cancelled'), await invoice(), await invoice()];
      await cash(paid.id, '552.00');
      const { nodes } = await invoices().list(organizationId, {}, { page: 1, pageSize: 50 });
      const shown = new Map(nodes.map(({ id, deletable }) => [id, deletable]));
      expect([draft, off, sent, paid].map(({ id }) => shown.get(id))).toEqual([true, true, false, false]);
      await remove(draft.id);
      await remove(off.id);
      await stays(paid.id);
      const { invoiceNumber } = await invoices().get(organizationId, sent.id);
      for (const status of ['sent', 'viewed', 'overdue', 'partial', 'paid', 'refunded']) {
        await pool.query('UPDATE invoices SET status = $2 WHERE id = $1', [sent.id, status]);
        await expect(remove(sent.id)).rejects.toMatchObject({
          message: `${invoiceNumber} was sent, so it can't be deleted. Cancel it instead`,
          extensions: { code: 'CONFLICT', reason: 'INVOICE_WAS_SENT' },
        });
      }
      expect(await exists(sent.id)).toBe(true);
    });
  });

  it('tries again later when Stripe could not close it, and leaves a paid one alone', async () => {
    const { id, token } = await invoice();
    await pressed(token);
    await setDue(id, '412.00');
    stripe.down = true;
    expect((await checkout.closeDue(25, id)).closed).toBe(0);
    stripe.down = false;
    expect((await checkout.closeDue(25, id)).closed).toBe(0);
    await pool.query("UPDATE invoice_payment_link_intents SET close_after = NOW() - INTERVAL '1 second' WHERE invoice_id = $1", [id]);
    expect((await checkout.closeDue(25, id)).closed).toBe(1);

    const paid = await invoice();
    await pressed(paid.token);
    finish(stripe.of(paid.id)[0].id);
    await setDue(paid.id, '600.00');
    expect((await checkout.closeDue(25, paid.id)).closed).toBe(0);
    expect((await pool.query("SELECT close_after = 'infinity' AS never FROM invoice_payment_link_intents WHERE invoice_id = $1",
      [paid.id])).rows[0].never).toBe(true);
    expect(await intents(paid.id)).toEqual(['ready']);
  });

  it('keeps a payment that arrives after a failed closing: part of a higher amount', async () => {
    const { id, token } = await invoice();
    await pressed(token);
    await setDue(id, '600.00');
    stripe.down = true;
    await checkout.closeDue(25, id);
    const [session] = stripe.of(id);
    finish(session.id);
    await notify(session.id);
    await notify(session.id);
    expect(await balance(id)).toEqual({ status: 'partial', amount_paid: '552.00', amount_due: '48.00' });
    stripe.down = false;
    expect((await open(token)).body.data).toMatchObject({
      state: 'due', invoice: { amountPaid: '552.00', amountDue: '48.00' }, told: { amount: '552.00' },
    });
    expect((await pressed(token, '48.00')).outcome).toBe('checkout');
  });

  it('keeps a payment that arrives after a failed closing: more than is owed, and asks for nothing more', async () => {
    const { id, token } = await invoice();
    await pressed(token);
    await setDue(id, '412.00');
    stripe.down = true;
    await checkout.closeDue(25, id);
    const [session] = stripe.of(id);
    finish(session.id);
    expect((await notify(session.id)).reason).toBe('payment_held');
    await notify(session.id);
    expect(await holds(id)).toEqual([{ reason: 'exceeds_balance', amount: '552.00' }]);
    expect(await balance(id)).toEqual({ status: 'sent', amount_paid: '0.00', amount_due: '412.00' });
    stripe.down = false;
    expect((await open(token)).body.data).toMatchObject({ state: 'in_review', held: { amount: '552.00', currency: 'USD' } });
    expect(await pressed(token, '412.00')).toMatchObject({ outcome: 'changed', page: { state: 'in_review' } });
    expect(stripe.of(id)).toHaveLength(1);
  });

  it('does not let a stranger\'s payment keep an invoice from being paid', async () => {
    const { id, token } = await invoice();
    const event = `evt_stranger_${id}`;
    events.push(event);
    await pool.query(
      `INSERT INTO invoice_payment_holds (stripe_event_id, provider_session_id, payment_reference, stripe_account_id,
         organization_id, invoice_id, amount, currency, reason)
       VALUES ($1, 'cs_stranger', $1, 'acct_Stranger', $2, $3, 1, 'USD', 'account_mismatch')`, [event, organizationId, id]);
    expect((await open(token)).body.data.state).toBe('due');
    expect((await pressed(token)).outcome).toBe('checkout');
  });

  it('says so when Stripe is away, and works on the next press', async () => {
    const { id, token } = await invoice();
    stripe.down = true;
    expect(await pressed(token)).toMatchObject({ outcome: 'unreachable', page: { state: 'due' } });
    stripe.down = false;
    expect((await pressed(token)).outcome).toBe('checkout');
    expect(await intents(id)).toEqual(['rejected', 'ready']);
  });

  it('tells a refusal from an outage, and tells the owner once for each reason', async () => {
    const { id, token } = await invoice('0.30');
    const no = (reason: CheckoutRefusal['reason'], code: string): CheckoutRefusal => ({
      reason, code, status: 400, param: null, requestId: 'req_1',
    });
    stripe.refusal = no('amount_too_small', 'amount_too_small');
    for (let i = 0; i < 3; i += 1) {
      expect(await pressed(token, '0.30')).toMatchObject({ outcome: 'refused', page: { state: 'due', business: { phone } } });
    }
    const number = (await pool.query('SELECT invoice_number FROM invoices WHERE id = $1', [id])).rows[0].invoice_number;
    expect(await told(id, 'invoice.card_refused')).toEqual([{
      title: `Stripe won't take a card payment for ${number}`,
      body: 'Someone pressed Pay for $0.30, and Stripe turned it down. Nothing was charged. The amount is less than Stripe takes by card. Ask for it another way, or add it to a later invoice.',
      href: `/invoices/${id}`,
    }]);
    stripe.refusal = no('account_access', 'account_invalid');
    await pressed(token, '0.30');
    await pressed(token, '0.30');
    expect((await told(id, 'invoice.card_refused')).map((notice) => notice.href))
      .toEqual([`/invoices/${id}`, '/payment-settings']);
    expect(await intents(id)).toEqual(Array(5).fill('rejected'));
    stripe.refusal = null;
    expect((await pressed(token, '0.30')).outcome).toBe('checkout');
  });

  it('gives out no card page that is about to close', async () => {
    const { id, token } = await invoice();
    await pressed(token);
    const [first] = stripe.of(id);
    stripe.sessions.get(first.id)!.expiresAt = Date.now() + 16 * 60_000;
    expect((await pressed(token)).url).toContain(first.id);
    stripe.sessions.get(first.id)!.expiresAt = Date.now() + 14 * 60_000;
    const { url } = await pressed(token);
    const [old, fresh, ...others] = stripe.of(id);
    expect(others).toEqual([]);
    expect([old.status, fresh.status]).toEqual(['expired', 'open']);
    expect(url).toContain(fresh.id);
    expect(await intents(id)).toEqual(['rejected', 'ready']);
  });

  it('closes a hold by itself when all of the money went back, and lets the customer pay again', async () => {
    const { id, token, session } = await held();
    expect((await open(token)).body.data.state).toBe('in_review');
    expect(await refund(session, 552, { event: `evt_once_${id}` })).toMatchObject({ handled: true, reason: 'payment_hold_closed' });
    expect(await holdOf(id)).toMatchObject({ status: 'resolved', resolution: 'refunded', resolved_by: null, closed_by_refund: true });
    expect((await holdOf(id)).resolution_note).toMatch(/^Closed by itself, not by a person: .*\$552\.00.*\(re_/);
    // The same event again, and another event about the same refund.
    expect((await refund(session, 552, { event: `evt_once_${id}` })).duplicateEvent).toBe(true);
    expect((await refund(session, 552)).handled).toBe(false);
    expect(await told(id, 'invoice.payment_hold_refunded')).toHaveLength(1);
    expect((await open(token)).body.data).toMatchObject({ state: 'due', invoice: { amountDue: '412.00' }, refund: null });
    expect((await pressed(token, '412.00')).outcome).toBe('checkout');
    const next = stripe.of(id)[1];
    finish(next.id);
    expect((await notify(next.id)).handled).toBe(true);
    expect(await balance(id)).toEqual({ status: 'paid', amount_paid: '412.00', amount_due: '0.00' });
  });

  it('keeps the hold after a partial, a pending or a foreign refund, and closes it once the parts make the whole', async () => {
    const { id, token, session } = await held();
    expect(await refund(session, 100, { id: `re_a${id}` })).toMatchObject({ handled: false, reason: 'payment_hold_unchanged' });
    await refund(session, 452, { id: `re_b${id}`, status: 'pending' });
    await refund(session, 552, { id: `re_c${id}`, on: 'acct_Stranger' });
    expect(await holdOf(id)).toMatchObject({ status: 'open', resolution: null });
    expect((await open(token)).body.data.state).toBe('in_review');
    expect(await pressed(token, '412.00')).toMatchObject({ outcome: 'changed', page: { state: 'in_review' } });
    expect((await refund(session, 452, { id: `re_b${id}` })).reason).toBe('payment_hold_closed');
    // Stripe keeps no order, so an older status can arrive last.
    await refund(session, 452, { id: `re_b${id}`, status: 'pending' });
    expect(await holdOf(id)).toMatchObject({ status: 'resolved', resolution: 'refunded' });
  });

  it('counts a refund that Stripe reported before the payment', async () => {
    const whole = await held({ reported: false });
    expect(await refund(whole.session, 552)).toMatchObject({ handled: false, reason: 'payment_not_found' });
    await notify(whole.session);
    expect(await holdOf(whole.id)).toMatchObject({ status: 'resolved', resolution: 'refunded', closed_by_refund: true });
    expect(await told(whole.id, 'invoice.payment_held')).toEqual([]);
    expect(await told(whole.id, 'invoice.payment_hold_refunded')).toHaveLength(1);
    expect((await open(whole.token)).body.data.state).toBe('due');

    const part = await held({ reported: false });
    await refund(part.session, 100);
    await notify(part.session);
    expect(await holdOf(part.id)).toMatchObject({ status: 'open' });
    expect((await open(part.token)).body.data.state).toBe('in_review');

    // A payment that fits the invoice is credited, and what went back is taken off again.
    const credited = await invoice();
    await pressed(credited.token);
    const [session] = stripe.of(credited.id);
    finish(session.id);
    await refund(session.id, 100);
    expect((await notify(session.id)).handled).toBe(true);
    expect(await balance(credited.id)).toEqual({ status: 'paid', amount_paid: '452.00', amount_due: '0.00' });
  });

  it('opens the hold again when Stripe says the refund failed after all, but not one a person closed', async () => {
    const { id, token, session } = await held();
    await refund(session, 552);
    expect((await refund(session, 552, { status: 'failed' })).reason).toBe('payment_hold_reopened');
    expect(await holdOf(id)).toEqual({
      status: 'open', resolution: null, resolution_note: null, resolved_by: null, closed_by_refund: false,
    });
    expect((await told(id, 'invoice.payment_hold_reopened'))[0].body).toContain('$552.00');
    expect((await open(token)).body.data.state).toBe('in_review');

    const byHand = await held();
    await pool.query(`UPDATE invoice_payment_holds SET status = 'resolved', resolution = 'refunded',
      resolution_note = 'Refunded at Stripe', resolved_by = $2, resolved_at = NOW() WHERE invoice_id = $1`, [byHand.id, userId]);
    await refund(byHand.session, 552);
    await refund(byHand.session, 552, { status: 'failed' });
    expect(await holdOf(byHand.id)).toMatchObject({ status: 'resolved', resolution_note: 'Refunded at Stripe', resolved_by: userId });
  });

  it('does not ask for money that was given back', async () => {
    const { id, token } = await invoice();
    await pressed(token);
    const [session] = stripe.of(id);
    finish(session.id);
    await notify(session.id);
    await refund(session.id, 100, { status: 'pending' });
    expect((await open(token)).body.data).toMatchObject({ state: 'paid', refund: null });
    await refund(session.id, 100);
    expect(await balance(id)).toEqual({ status: 'paid', amount_paid: '452.00', amount_due: '0.00' });
    expect((await open(token)).body.data).toMatchObject({
      state: 'paid', refund: { paid: '552.00', refunded: '100.00', at: expect.any(String) },
    });
    expect(await pressed(token, '100.00')).toMatchObject({ outcome: 'changed', page: { state: 'paid' } });
    expect(await checkout.start(organizationId, id, { amount: '100.00', currency: 'USD' }, 'x')).toEqual({ kind: 'changed' });
    expect(stripe.of(id)).toHaveLength(1);
    await refund(session.id, 452, { id: `re_rest${id}` });
    expect((await open(token)).body.data.state).toBe('refunded');
  });

  it('takes the part that was never paid after money went back: 1,000, 500 paid, 100 back, 500 by card', async () => {
    const { id, token } = await invoice('500.00');
    await pressed(token, '500.00');
    const [first] = stripe.of(id);
    finish(first.id);
    await pool.query('UPDATE invoices SET subtotal = 1000, total = 1000 WHERE id = $1', [id]);
    await notify(first.id);
    await refund(first.id, 100);
    expect((await open(token)).body.data).toMatchObject({
      state: 'due', invoice: { total: '1000.00', amountPaid: '400.00', amountDue: '500.00' },
      refund: { paid: '500.00', refunded: '100.00' },
    });
    // Not the money that went back, only what was never paid.
    expect((await pressed(token, '600.00')).outcome).toBe('changed');
    expect((await pressed(token, '500.00')).outcome).toBe('checkout');
    const second = stripe.of(id)[1];
    expect(second).toMatchObject({ amount: '500.00', status: 'open' });
    // Another refund meanwhile doesn't close the page the customer is on: the sum is the same.
    await refund(first.id, 50, { id: `re_more${id}` });
    expect(await checkout.closeDue(10, id)).toEqual({ closed: 0 });
    finish(second.id);
    expect((await notify(second.id)).handled).toBe(true);
    expect(await balance(id)).toEqual({ status: 'paid', amount_paid: '850.00', amount_due: '0.00' });
    expect((await open(token)).body.data).toMatchObject({ state: 'paid', refund: { paid: '1000.00', refunded: '150.00' } });
  });

  it('makes no second card page while the first can\'t be checked', async () => {
    const { id, token } = await invoice();
    await pressed(token);
    stripe.down = true;
    expect((await pressed(token)).outcome).toBe('unreachable');
    expect(stripe.of(id)).toHaveLength(1);
  });

  it('gives out no card page for an amount that changed while Stripe was answering', async () => {
    const { id, token } = await invoice();
    stripe.whileCreating = () => setDue(id, '412.00');
    expect(await pressed(token)).toMatchObject({ outcome: 'changed', page: { invoice: { amountDue: '412.00' } } });
    expect(stripe.of(id)).toEqual([expect.objectContaining({ status: 'expired' })]);
  });

  it('is not blocked by a press that was cut off, or by an unclear answer from before', async () => {
    const { id, token } = await invoice();
    await pool.query(
      `INSERT INTO invoice_payment_link_intents (organization_id, invoice_id, idempotency_key, amount_due, currency, invoice_number, status)
       SELECT organization_id, id, 'older', amount_due, currency, invoice_number, 'reconciliation_required' FROM invoices WHERE id = $1`, [id]);
    expect((await pressed(token)).outcome).toBe('checkout');
    const cut = await invoice();
    await pool.query(
      `INSERT INTO invoice_payment_link_intents (organization_id, invoice_id, idempotency_key, amount_due, currency, invoice_number, status, updated_at)
       SELECT organization_id, id, 'cut-off', amount_due, currency, invoice_number, 'processing', NOW() - INTERVAL '2 minutes'
       FROM invoices WHERE id = $1`, [cut.id]);
    expect((await pressed(cut.token)).outcome).toBe('checkout');
  });

  it('closes the direct Stripe page of an email sent before this page existed', async () => {
    const { id, token } = await invoice();
    const direct = await stripe.create({
      invoiceId: id, invoiceNumber: 'x', organizationId, amountDue: '552.00', currency: 'USD', customerName: null,
      customerEmail: null, idempotencyKey: 'direct', stripeAccountId: account, returnUrl: 'x',
    });
    await pool.query(
      `INSERT INTO invoice_email_deliveries (organization_id, invoice_id, requested_by_user_id, idempotency_key,
         recipient_email, subject, payload, status, payment_session_id, payment_url, payment_account_id)
       VALUES ($1, $2, $3, 'before', 'dana@reyes.test', 'Invoice', '{}', 'sent', $4, $5, $6)`,
      [organizationId, id, userId, direct.sessionId, direct.url, account]);
    expect((await pressed(token)).outcome).toBe('checkout');
    expect(stripe.of(id).map(({ status }) => status)).toEqual(['expired', 'open']);
  });

  it.each([
    ['paid', '0', 'paid'], ['refunded', '0', 'refunded'], ['cancelled', '552', 'cancelled'], ['sent', '0', 'nothing_due'],
  ])('asks for nothing when the invoice is %s with %s due', async (status, due, state) => {
    const { id, token } = await invoice();
    await pool.query('UPDATE invoices SET status = $2, amount_due = $3 WHERE id = $1', [id, status, due]);
    expect((await open(token)).body.data.state).toBe(state);
    expect(await pressed(token)).toMatchObject({ outcome: 'changed', page: { state } });
    expect(stripe.of(id)).toEqual([]);
  });

  it('shows what is due but no card button when the business can\'t take cards', async () => {
    const { id, token } = await invoice();
    await pool.query('UPDATE payment_settings SET stripe_connected = false WHERE organization_id = $1', [organizationId]);
    try {
      expect((await open(token)).body.data).toMatchObject({ state: 'due_no_card', invoice: { amountDue: '552.00' } });
      expect(await pressed(token)).toMatchObject({ outcome: 'changed', page: { state: 'due_no_card' } });
      expect(stripe.of(id)).toEqual([]);
    } finally {
      await pool.query('UPDATE payment_settings SET stripe_connected = true WHERE organization_id = $1', [organizationId]);
    }
  });

  describe('a business that disconnects Stripe', () => {
    const settings = async () => (await pool.query(
      `SELECT stripe_connected, stripe_connected_at IS NOT NULL AS dated, stripe_disconnected_at IS NOT NULL AS disconnected, stripe_account_id
       FROM payment_settings WHERE organization_id = $1`, [organizationId])).rows[0];
    /** Stripe goes on reporting on the account: a new address, a new bank account. */
    const report = () => deliver('account.updated', { id: account, charges_enabled: true, details_submitted: true });

    afterEach(() => pool.query(
      `UPDATE payment_settings SET stripe_connected = true, stripe_connected_at = NOW(), stripe_disconnected_at = NULL
       WHERE organization_id = $1`, [organizationId]));

    it('closes every open card page first, and customers see how to pay another way', async () => {
      const [one, two] = [await invoice(), await invoice('90.00')];
      await pressed(one.token);
      await pressed(two.token, '90.00');
      await expect(connection.disconnect(userId, organizationId)).resolves.toBe(true);
      expect(stripe.of(one.id).concat(stripe.of(two.id)).map((session) => session.status)).toEqual(['expired', 'expired']);
      expect((await open(one.token)).body.data).toMatchObject({ state: 'due_no_card', invoice: { amountDue: '552.00' } });
      expect(await pressed(one.token)).toMatchObject({ outcome: 'changed', page: { state: 'due_no_card' } });
      expect(stripe.of(one.id)).toHaveLength(1);
    });

    it('stays connected when Stripe can\'t be reached for that, and customers can still pay', async () => {
      const { id, token } = await invoice();
      await pressed(token);
      stripe.down = true;
      await expect(connection.disconnect(userId, organizationId)).rejects.toMatchObject({
        extensions: { reason: 'STRIPE_UNREACHABLE' },
      });
      stripe.down = false;
      expect(await settings()).toMatchObject({ stripe_connected: true, disconnected: false });
      expect((await open(token)).body.data.state).toBe('due');
      const [session] = stripe.of(id);
      finish(session.id);
      await notify(session.id);
      expect(await balance(id)).toMatchObject({ status: 'paid', amount_due: '0.00' });
    });

    it('still gets what a customer paid in that moment, on the invoice', async () => {
      const { id, token } = await invoice();
      await pressed(token);
      const [session] = stripe.of(id);
      finish(session.id);
      await expect(connection.disconnect(userId, organizationId)).resolves.toBe(true);
      expect(await notify(session.id)).toMatchObject({ handled: true });
      expect(await balance(id)).toMatchObject({ status: 'paid', amount_paid: '552.00', amount_due: '0.00' });
      expect(await holds(id)).toEqual([]);
      expect(await told(id, 'invoice.paid')).toHaveLength(1);
    });

    it('hands out no card page that was being opened while it disconnected', async () => {
      const { id, token } = await invoice();
      stripe.whileCreating = () => connection.disconnect(userId, organizationId);
      expect(await pressed(token)).toMatchObject({ outcome: 'changed', page: { state: 'due_no_card' } });
      expect(stripe.of(id).map((session) => session.status)).toEqual(['expired']);
    });

    it('closes a page that got through, within the next cycle', async () => {
      const { id, token } = await invoice();
      await pressed(token);
      await pool.query('UPDATE payment_settings SET stripe_connected = false WHERE organization_id = $1', [organizationId]);
      expect((await checkout.closeDue(25, id)).closed).toBe(1);
      expect(stripe.of(id).map((session) => session.status)).toEqual(['expired']);
    });

    it('stays disconnected whatever Stripe reports, until the owner presses Connect', async () => {
      const link = await connection.start(userId, organizationId, '/payment-settings');
      expect(link).toBe('https://connect.stripe.test/setup');
      await connection.disconnect(userId, organizationId);
      expect(await report()).toMatchObject({ handled: true });
      expect(await settings()).toEqual({
        stripe_connected: false, dated: false, disconnected: true, stripe_account_id: account,
      });
      await connection.start(userId, organizationId, '/payment-settings');
      expect(await settings()).toMatchObject({ stripe_connected: false, disconnected: false });
      await report();
      expect(await settings()).toMatchObject({ stripe_connected: true, dated: true, disconnected: false });
    });

    it('stays disconnected when Stripe reports at the very moment the owner disconnects', async () => {
      const owner = await pool.connect();
      try {
        await owner.query('BEGIN');
        await owner.query(
          `UPDATE payment_settings SET stripe_connected = FALSE, stripe_connected_at = NULL, stripe_disconnected_at = NOW()
           WHERE organization_id = $1`, [organizationId]);
        const reported = report();
        const waits = async () => (await owner.query(
          `SELECT 1 FROM pg_locks waiting JOIN pg_stat_activity activity ON activity.pid = waiting.pid
           WHERE NOT waiting.granted AND activity.datname = current_database()
             AND activity.query LIKE '%UPDATE payment_settings%'`)).rows.length > 0;
        for (let tries = 0; !await waits(); tries += 1) {
          if (tries === 200) throw new Error('The report never waited for the disconnect');
          await new Promise((resolve) => { setTimeout(resolve, 25); });
        }
        await owner.query('COMMIT');
        expect(await reported).toMatchObject({ handled: true });
      } finally {
        await owner.query('ROLLBACK');
        owner.release();
      }
      expect(await settings()).toMatchObject({ stripe_connected: false, dated: false, disconnected: true });
    });
  });

  describe('a card payment that is disputed at the bank', () => {
    const opened = Math.floor(Date.UTC(2027, 0, 2, 17) / 1000);
    const answerBy = Math.floor(Date.UTC(2027, 0, 9, 6, 59) / 1000);
    /** Stripe says how far a dispute is. `at`: how many seconds after the first message it says so. */
    const dispute = (sessionId: string, status: string, {
      at = 0, dollars = 552, id = `du_${sessionId.slice(8)}`, on = account, currency = 'usd', reason = 'product_not_received',
      type = ['won', 'lost', 'warning_closed'].includes(status) ? 'closed' : 'updated',
    } = {}) => deliver(`charge.dispute.${type}`, {
      id, payment_intent: stripe.sessions.get(sessionId)!.reference, amount: dollars * 100, currency, status, reason,
      is_charge_refundable: status.startsWith('warning'), created: opened, evidence_details: { due_by: answerBy },
    }, undefined, on, opened + at);
    const paid = async ({ reported = true } = {}) => {
      const { id, token } = await invoice();
      await pressed(token);
      const [session] = stripe.of(id);
      finish(session.id);
      if (reported) await notify(session.id);
      return { id, token, session: session.id };
    };
    const shown = async (id: number) => (await app.get(InvoicesService).get(organizationId, id)).payments[0];
    const listed = async (id: number) => (await app.get(PaymentsService).list(organizationId, { page: 1, pageSize: 100 }, PaymentPeriod.ALL_TIME))
      .nodes.find((payment) => payment.invoiceId === id)!;
    const giveBack = async (id: number, amount: string) => app.get(PaymentsService)
      .refund(organizationId, (await listed(id)).id, { amount, idempotencyKey: randomUUID() });

    beforeAll(() => pool.query(
      `UPDATE organizations SET settings = COALESCE(settings, '{}'::jsonb) || '{"timezone": "America/Phoenix"}' WHERE id = $1`,
      [organizationId]));

    it('stays on the invoice while it is open, and the owner hears until when Stripe wants an answer', async () => {
      const { id, session } = await paid();
      // Whichever of the five Stripe sends first, and however many.
      for (const type of ['funds_withdrawn', 'created', 'updated']) {
        expect(await dispute(session, 'needs_response', { type })).toMatchObject({ handled: true });
      }
      expect(await balance(id)).toEqual({ status: 'paid', amount_paid: '552.00', amount_due: '0.00' });
      const notices = await told(id, 'payment.dispute_dispute');
      expect(notices).toHaveLength(1);
      expect(notices[0]).toMatchObject({ title: expect.stringMatching(/^Card payment for PAGE-.* disputed$/), href: `/invoices/${id}` });
      // In the business's own time, where it is still the day before.
      expect(notices[0].body).toMatch(/^Answer in Stripe by January 8 at 11:59\sPM, or the money goes back to the cardholder\.$/);
      expect((await shown(id)).dispute).toEqual({
        stage: 'dispute', amount: '552.00', currency: 'USD',
        story: 'The cardholder says they didn’t get what they paid for, and asked their bank for the money back. Stripe holds it until the bank decides.',
        deadline: notices[0].body,
        answerBy: new Date(answerBy * 1000), openedAt: new Date(opened * 1000), closedAt: null,
      });
      expect(await listed(id)).toMatchObject({ refundableAmount: '0.00', dispute: { stage: 'dispute' } });
      await expect(giveBack(id, '552.00')).rejects.toThrow(/disputed/);
      await dispute(session, 'under_review', { at: 60 });
      expect((await shown(id)).dispute).toMatchObject({ stage: 'dispute', story: expect.stringContaining('Stripe holds it'), deadline: null, answerBy: null });
      expect(await told(id, 'payment.dispute_dispute')).toHaveLength(1);
    });

    it('goes back to the customer when it is lost, and the invoice does not ask for it again', async () => {
      const { id, token, session } = await paid();
      await dispute(session, 'needs_response');
      await dispute(session, 'lost', { at: 60 });
      await dispute(session, 'lost', { at: 61, type: 'updated' });
      expect(await balance(id)).toEqual({ status: 'refunded', amount_paid: '0.00', amount_due: '0.00' });
      expect(await listed(id)).toMatchObject({ status: 'refunded', refundedAmount: '552.00', dispute: { stage: 'lost', amount: '552.00' } });
      expect((await told(id, 'payment.dispute_lost')).map((notice) => notice.body)).toEqual([
        '$552.00 went back to the cardholder and isn’t owed again.',
      ]);
      expect(await pressed(token, '552.00')).toMatchObject({ outcome: 'changed', page: { state: 'refunded' } });
      // An appeal can still turn it round.
      await dispute(session, 'won', { at: 120 });
      expect(await balance(id)).toEqual({ status: 'paid', amount_paid: '552.00', amount_due: '0.00' });
      expect(await told(id, 'payment.dispute_won')).toHaveLength(1);
    });

    it('takes nothing off when it is won, and can be refunded again', async () => {
      const { id, session } = await paid();
      await dispute(session, 'needs_response');
      await dispute(session, 'won', { at: 60 });
      expect(await balance(id)).toEqual({ status: 'paid', amount_paid: '552.00', amount_due: '0.00' });
      expect(await listed(id)).toMatchObject({ refundableAmount: '552.00', dispute: { stage: 'won', closedAt: expect.any(Date) } });
    });

    it('gives the same result whatever comes first: the end, the beginning or the payment', async () => {
      const { id, session } = await paid({ reported: false });
      expect(await dispute(session, 'lost', { at: 60 })).toMatchObject({ handled: false, reason: 'payment_not_found' });
      await dispute(session, 'needs_response', { type: 'created' });
      expect((await notify(session)).handled).toBe(true);
      // In the same second as the end, and only then the beginning again.
      await dispute(session, 'needs_response', { at: 60, type: 'funds_withdrawn' });
      expect(await balance(id)).toEqual({ status: 'refunded', amount_paid: '0.00', amount_due: '0.00' });
      expect(await told(id, 'payment.dispute_dispute')).toEqual([]);
      expect(await told(id, 'payment.dispute_lost')).toHaveLength(1);
    });

    it('never takes more off than is left of the payment', async () => {
      const { id, session } = await paid();
      await refund(session, 100);
      await dispute(session, 'lost', { at: 60 });
      expect(await listed(id)).toMatchObject({ refundedAmount: '552.00', refundableAmount: '0.00', dispute: { stage: 'lost', amount: '452.00' } });
      expect(await balance(id)).toMatchObject({ status: 'refunded', amount_due: '0.00' });

      const part = await paid();
      await dispute(part.session, 'lost', { dollars: 200, at: 60 });
      expect(await balance(part.id)).toEqual({ status: 'paid', amount_paid: '352.00', amount_due: '0.00' });

      const foreign = await paid();
      await dispute(foreign.session, 'lost', { currency: 'eur', at: 60 });
      expect(await balance(foreign.id)).toEqual({ status: 'paid', amount_paid: '552.00', amount_due: '0.00' });
    });

    it('leaves the money alone while a bank only asks, and says so when that is over', async () => {
      const { id, session } = await paid();
      await dispute(session, 'warning_needs_response');
      expect((await told(id, 'payment.dispute_inquiry'))[0].body).toMatch(/^Answer in Stripe by January 8 at 11:59\sPM, or it can become a dispute\.$/);
      expect((await shown(id)).dispute?.story).toContain('The money is still yours.');
      expect(await listed(id)).toMatchObject({ refundableAmount: '552.00', dispute: { stage: 'inquiry' } });
      await dispute(session, 'warning_closed', { at: 60 });
      expect(await told(id, 'payment.dispute_inquiry_closed')).toHaveLength(1);
      expect((await shown(id)).dispute).toBeNull();
      expect(await balance(id)).toMatchObject({ status: 'paid', amount_paid: '552.00' });
    });

    it('is named beside what was received for as long as Stripe holds the money, without changing the sum', async () => {
      const total = async () => (await app.get(PaymentsService).revenueFlow(organizationId, PaymentPeriod.ALL_TIME))
        .currencies.find(({ currency }) => currency === 'USD')!.summary;
      const { session } = await paid();
      const asked = await paid();
      const before = await total();
      await dispute(asked.session, 'warning_needs_response');
      expect(await total()).toEqual(before);
      await dispute(session, 'needs_response', { dollars: 200 });
      // A second one over the same payment, for more than is left of it.
      await dispute(session, 'needs_response', { id: `du_more${session.slice(8)}` });
      expect(await total()).toEqual({ ...before, disputed: (Number(before.disputed) + 552).toFixed(2) });
      await dispute(session, 'won', { dollars: 200, at: 60 });
      await dispute(session, 'won', { id: `du_more${session.slice(8)}`, at: 60 });
      expect(await total()).toEqual(before);
    });

    it('ignores disputes over payments that were not made here', async () => {
      const { id, session } = await paid();
      expect(await dispute(session, 'lost', { on: 'acct_Stranger', id: `du_other${id}` })).toMatchObject({ handled: false, reason: 'payment_not_found' });
      expect(await deliver('charge.dispute.created', { id: 'du_old', payment_intent: null, charge: 'ch_old' }))
        .toMatchObject({ handled: false, reason: 'payment_not_found' });
      expect(await balance(id)).toMatchObject({ status: 'paid', amount_paid: '552.00' });
      expect((await shown(id)).dispute).toBeNull();
    });

    it('settles a held payment that was lost, with one notice', async () => {
      const { id, session } = await held();
      await dispute(session, 'needs_response');
      expect(await told(id, 'payment.dispute_dispute')).toHaveLength(1);
      await dispute(session, 'lost', { at: 60 });
      expect(await holdOf(id)).toMatchObject({ status: 'resolved', resolution: 'refunded', closed_by_refund: true });
      expect(await told(id, 'invoice.payment_hold_refunded')).toHaveLength(1);
      expect(await told(id, 'payment.dispute_lost')).toEqual([]);
    });

    it('emails the owner once while there is something to answer, and tries again when that fails', async () => {
      const emails = app.get(PaymentDisputeEmailService);
      const originalKey = process.env.RESEND_API_KEY;
      process.env.RESEND_API_KEY = 're_test_disputes';
      await pool.query('UPDATE payment_disputes SET email_after = NULL');
      const post = jest.spyOn(globalThis, 'fetch');
      try {
        const [{ id, session }, over] = [await paid(), await paid()];
        await dispute(session, 'needs_response');
        // Answered, decided and closed before anybody could be written to.
        await dispute(over.session, 'needs_response');
        await dispute(over.session, 'won', { at: 1 });
        post.mockRejectedValueOnce(new Error('offline'));
        expect(await emails.runDue(10)).toEqual({ disputeEmails: 0, disputeEmailsFailed: 1 });
        expect(await emails.runDue(10)).toEqual({ disputeEmails: 0, disputeEmailsFailed: 0 });
        await pool.query('UPDATE payment_disputes SET email_after = NOW() WHERE email_after IS NOT NULL');
        post.mockResolvedValueOnce(new Response('{"id":"email_1"}', { status: 200 }));
        expect(await emails.runDue(10)).toEqual({ disputeEmails: 1, disputeEmailsFailed: 0 });
        const calls = post.mock.calls.map(([, init]) => ({
          key: (init!.headers as Record<string, string>)['Idempotency-Key'], ...JSON.parse(String(init!.body)),
        }));
        expect(calls).toHaveLength(2);
        expect(calls[0]).toEqual(calls[1]);
        expect(calls[0]).toMatchObject({
          key: `payment-dispute:du_${session.slice(8)}:dispute`,
          to: [expect.stringMatching(/^page-owner-/)],
          subject: expect.stringMatching(/^Card payment for PAGE-.* disputed$/),
          text: expect.stringMatching(new RegExp(`The card payment of \\$552\\.00 for PAGE-\\S+ is disputed\\. The cardholder says [^]*January 8 at 11:59\\sPM[^]*https://dashboard\\.stripe\\.com/disputes[^]*/invoices/${id}$`)),
        });
        await dispute(session, 'under_review', { at: 60 });
        expect(await emails.runDue(10)).toEqual({ disputeEmails: 0, disputeEmailsFailed: 0 });
      } finally {
        post.mockRestore();
        if (originalKey === undefined) delete process.env.RESEND_API_KEY; else process.env.RESEND_API_KEY = originalKey;
      }
    });
  });

  it('refuses a press that does not say what the customer saw', async () => {
    const { token } = await invoice();
    for (const body of [{}, { amount: '-1', currency: 'USD' }, { amount: '1e3', currency: 'USD' }, { amount: '552.00' }]) {
      await request(app.getHttpServer()).post(`/api/public/invoice-pages/${token}/pay`).send(body).expect(400);
    }
  });
});
