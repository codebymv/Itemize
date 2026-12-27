import { randomUUID } from 'node:crypto';
import { JwtService } from '@nestjs/jwt';
import { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import { Pool } from 'pg';
import request from 'supertest';
import Stripe from 'stripe';
import { saveHeartbeats, workerSummaries } from '../../src/admin-operations/worker-health';
import { AppModule } from '../../src/app.module';
import { configureApp } from '../../src/configure-app';
import { PG_POOL } from '../../src/database/database.module';
import { InvoiceJobsService } from '../../src/invoice-jobs/invoice-jobs.service';
import { InvoicesRepository } from '../../src/invoices/invoices.repository';
import { PaymentMethod } from '../../src/payments/payment.types';
import { PaymentsService } from '../../src/payments/payments.service';
import { StripeRefundProvider, StripeRefundResult } from '../../src/payments/stripe-refund.provider';

const { runRefundNotOwedMigration, undoRefundNotOwed } =
  require('../../../db/src/db_refund_not_owed_migrations');

const account = 'acct_RefundRule';
const secret = 'whsec_refund_not_owed';

/** Money that was given back is never owed again, wherever the app shows or uses what is owed. */
describe('Money given back is not owed again', () => {
  let app: NestExpressApplication;
  let pool: Pool;
  let payments: PaymentsService;
  let userId: number;
  let organizationId: number;
  let token: string;
  let count = 0;
  const events: string[] = [];
  const signer = new Stripe('sk_test_refund_not_owed');
  const originalSecret = process.env.STRIPE_WEBHOOK_SECRET;
  /** Stands in for Stripe's refund call. */
  const stripe = { create: jest.fn<Promise<StripeRefundResult>, [{ paymentIntentId: string }]>() };

  beforeAll(async () => {
    const connectionString = process.env.TEST_DATABASE_URL;
    if (!connectionString) throw new Error('TEST_DATABASE_URL is required for the refund tests');
    process.env.JWT_SECRET ||= 'docker-integration-test-secret';
    process.env.DATABASE_URL ||= 'postgresql://unused/test';
    process.env.STRIPE_WEBHOOK_SECRET = secret;
    pool = new Pool({ connectionString, ssl: process.env.TEST_DATABASE_SSL === 'true' });
    const suffix = `${Date.now()}-${process.pid}`;
    const one = async (sql: string, values: unknown[]) => Number((await pool.query(sql, values)).rows[0].id);
    userId = await one(`INSERT INTO users (email, name, provider, email_verified)
      VALUES ($1, 'Refund Owner', 'email', true) RETURNING id`, [`refund-${suffix}@test.itemize`]);
    organizationId = await one(`INSERT INTO organizations (name, slug, plan, subscription_status, launch_legacy)
      VALUES ('Refund Workspace', $1, 'starter', 'active', true) RETURNING id`, [`refund-${suffix}`]);
    await pool.query(`INSERT INTO organization_members (organization_id, user_id, role, joined_at)
      VALUES ($1, $2, 'owner', NOW())`, [organizationId, userId]);
    await pool.query(`INSERT INTO payment_settings (organization_id, stripe_account_id, stripe_connected)
      VALUES ($1, $2, true)`, [organizationId, account]);
    token = await new JwtService().signAsync({ id: userId }, { secret: process.env.JWT_SECRET, expiresIn: '30m' });
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(PG_POOL).useValue(pool)
      .overrideProvider(StripeRefundProvider).useValue(stripe)
      .compile();
    app = moduleRef.createNestApplication<NestExpressApplication>({ bodyParser: false, logger: false });
    configureApp(app);
    await app.init();
    payments = app.get(PaymentsService);
  }, 60000);

  afterEach(() => pool.query('DELETE FROM invoices WHERE organization_id = $1', [organizationId]));

  afterAll(async () => {
    if (pool) {
      await pool.query('DELETE FROM stripe_webhook_events WHERE event_id = ANY($1::text[])', [events]);
      if (organizationId) await pool.query('DELETE FROM organizations WHERE id = $1', [organizationId]);
      if (userId) await pool.query('DELETE FROM users WHERE id = $1', [userId]);
    }
    if (app) await app.close();
    if (originalSecret === undefined) delete process.env.STRIPE_WEBHOOK_SECRET;
    else process.env.STRIPE_WEBHOOK_SECRET = originalSecret;
  });

  /** Sent, and ten days late. */
  const invoice = async (total: number, status = 'sent') => Number((await pool.query(
    `INSERT INTO invoices (organization_id, invoice_number, customer_name, customer_email, subtotal, total,
       amount_paid, amount_due, currency, status, issue_date, due_date, sent_at, created_by)
     VALUES ($1, $2, 'Dana Reyes', 'dana@reyes.test', $3, $3, 0, $3, 'USD', $4,
       CURRENT_DATE - 40, CURRENT_DATE - 10, NOW(), $5) RETURNING id`,
    [organizationId, `REFUND-${process.pid}-${++count}`, total, status, userId])).rows[0].id);
  /** A card payment, booked the way every payment is. */
  const pay = async (invoiceId: number, amount: number) => {
    const { payment } = await payments.recordInvoice(organizationId, userId, invoiceId, {
      amount: String(amount), paymentMethod: PaymentMethod.STRIPE,
    }, `pay-${randomUUID()}`);
    const reference = `pi_refund_${payment.id}`;
    await pool.query('UPDATE payments SET stripe_payment_intent_id = $2 WHERE id = $1', [payment.id, reference]);
    return { id: payment.id, reference };
  };
  /** What Stripe tells the server about a refund, in any order and as often as it likes. */
  const say = async (reference: string, dollars: number, refund: string, status = 'succeeded') => {
    const id = `evt_refund_${process.pid}_${events.length}`;
    events.push(id);
    const payload = JSON.stringify({
      id, type: status === 'failed' ? 'refund.failed' : 'refund.updated', account,
      data: { object: { id: refund, payment_intent: reference, amount: dollars * 100, currency: 'usd', status } },
    });
    return (await request(app.getHttpServer()).post('/api/invoices/webhook/stripe')
      .set('Content-Type', 'application/json')
      .set('Stripe-Signature', signer.webhooks.generateTestHeaderString({ payload, secret }))
      .send(payload).expect(200)).body.data;
  };
  const ask = async (query: string, variables: Record<string, unknown> = {}) => {
    const response = await request(app.getHttpServer()).post('/graphql')
      .set('Cookie', `itemize_auth=${token}; csrf-token=refund-csrf`)
      .set('x-csrf-token', 'refund-csrf').set('x-organization-id', String(organizationId))
      .send({ query, variables });
    expect(response.body.errors).toBeUndefined();
    return response.body.data;
  };
  const shown = async (id: number) => (await ask(
    'query($id: Int!) { invoice(id: $id) { status total amountPaid amountRefunded amountDue paidAt } }', { id })).invoice;
  const stored = async (id: number) => (await pool.query(
    'SELECT amount_paid, amount_due, status, paid_at FROM invoices WHERE id = $1', [id])).rows[0];
  const listed = async (status: string) => (await ask(
    `query { invoices(filter: { status: "${status}" }) { nodes { id } } }`)).invoices.nodes.map((row: { id: number }) => row.id);
  const totals = async () => Object.fromEntries((await app.get(InvoicesRepository).statusSummary(organizationId))
    .map((row) => [row.status, `${row.count}: ${row.amount}`]));
  const firstScreen = async () => (await ask(
    'query { dashboardAnalytics { invoiceMetrics { pending overdue paidThisMonth recentInvoices { id status } } } }')).dashboardAnalytics;
  const notices = async (id: number) => (await pool.query(
    `SELECT event.dedupe_key FROM notification_events event
     WHERE event.organization_id = $1 AND event.event_type = 'payment.refunded' AND event.entity_id::text = $2`,
    [organizationId, String(id)])).rows.length;

  it('leaves a paid invoice settled when part of the money goes back', async () => {
    const id = await invoice(1050);
    const { reference } = await pay(id, 1050);
    const before = await stored(id);
    await say(reference, 250, `re_a${id}`);
    expect(await shown(id)).toMatchObject({
      status: 'paid', total: '1050.00', amountPaid: '800.00', amountRefunded: '250.00', amountDue: '0.00',
    });
    expect((await stored(id)).paid_at).toEqual(before.paid_at);
    // It is long past its date, and nobody is told that it is late.
    expect(await listed('overdue')).toEqual([]);
    expect(await listed('unpaid')).toEqual([]);
    expect(await totals()).toEqual({ paid: '1: 800.00' });
    expect(await firstScreen()).toMatchObject({
      invoiceMetrics: { pending: 0, overdue: 0, paidThisMonth: 800, recentInvoices: [{ id, status: 'paid' }] },
    });
    expect((await app.get(InvoiceJobsService).runOverdueDetection()).map((row) => Number(row.id))).not.toContain(id);
  });

  it('asks a part-paid invoice only for the part that was never paid: 1,000, 500 paid, 100 back, 500 owed', async () => {
    const id = await invoice(1000);
    const first = await pay(id, 500);
    await say(first.reference, 100, `re_b${id}`);
    expect(await shown(id)).toMatchObject({
      status: 'partial', amountPaid: '400.00', amountRefunded: '100.00', amountDue: '500.00', paidAt: null,
    });
    // The payment says for itself how much of it went back, and when.
    expect((await ask('query($id: Int!) { invoice(id: $id) { payments { amount refundAmount refundedAt status } } }', { id })).invoice.payments)
      .toEqual([{ amount: '500.00', refundAmount: '100.00', refundedAt: expect.any(String), status: 'succeeded' }]);
    expect(await totals()).toEqual({ overdue: '1: 500.00' });
    await app.get(InvoiceJobsService).runOverdueDetection();
    // Another refund doesn't change that it is late, so the owner isn't told a second time.
    await say(first.reference, 50, `re_b2${id}`);
    expect(await stored(id)).toMatchObject({ status: 'overdue', amount_paid: '350.00', amount_due: '500.00' });

    const { invoice: rest } = await payments.recordInvoice(organizationId, userId, id, {
      amount: '500', paymentMethod: PaymentMethod.CASH,
    }, `rest-${randomUUID()}`);
    expect(rest).toEqual({ amountPaid: '850.00', amountDue: '0.00', status: 'paid' });
  });

  it('still asks for the unpaid part after a part payment went back in full, also with a new due date', async () => {
    const id = await invoice(1000);
    const { reference } = await pay(id, 500);
    await app.get(InvoiceJobsService).runOverdueDetection();
    await say(reference, 500, `re_c${id}`);
    expect(await stored(id)).toMatchObject({ status: 'overdue', amount_paid: '0.00', amount_due: '500.00' });
    const day = (await pool.query(`SELECT (CURRENT_DATE + 20)::text AS day`)).rows[0].day;
    await ask('mutation($id: Int!, $input: UpdateInvoiceInput!) { updateInvoice(id: $id, input: $input) { id } }',
      { id, input: { dueDate: day } });
    // Not back to "sent", where its lines could be changed.
    expect(await stored(id)).toMatchObject({ status: 'partial', amount_paid: '0.00', amount_due: '500.00' });
  });

  it('is refunded once everything went back, and only then', async () => {
    const id = await invoice(1000);
    const [first, second] = [await pay(id, 600), await pay(id, 400)];
    await say(first.reference, 600, `re_d${id}`);
    expect(await shown(id)).toMatchObject({ status: 'paid', amountPaid: '400.00', amountRefunded: '600.00', amountDue: '0.00' });
    await say(second.reference, 400, `re_e${id}`);
    expect(await shown(id)).toMatchObject({
      status: 'refunded', amountPaid: '0.00', amountRefunded: '1000.00', amountDue: '0.00', paidAt: null,
    });
  });

  it('takes a check after the card payment went back in full: paid, and nothing due', async () => {
    const id = await invoice(1000);
    const card = await pay(id, 1000);
    await say(card.reference, 1000, `re_check${id}`);
    expect(await shown(id)).toMatchObject({ status: 'refunded', amountPaid: '0.00', amountDue: '0.00' });
    await payments.recordInvoice(organizationId, userId, id, {
      amount: '1000', paymentMethod: PaymentMethod.CHECK,
    }, `check-${randomUUID()}`);
    const after = await shown(id);
    expect(after).toMatchObject({
      status: 'paid', amountPaid: '1000.00', amountRefunded: '1000.00', amountDue: '0.00',
    });
    expect(after.paidAt).not.toBeNull();
    expect(await listed('unpaid')).not.toContain(id);
  });

  it('does not count money back that never left: a refund that failed', async () => {
    const id = await invoice(1000);
    const { reference } = await pay(id, 500);
    await say(reference, 500, `re_f${id}`);
    await say(reference, 500, `re_f${id}`, 'failed');
    expect(await shown(id)).toMatchObject({ status: 'partial', amountPaid: '500.00', amountRefunded: '0.00', amountDue: '500.00' });
  });

  it('keeps the newer news when an older message comes late', async () => {
    const id = await invoice(1000);
    const { reference } = await pay(id, 1000);
    const refund = `re_g${id}`;
    const status = async () => (await pool.query('SELECT status FROM payment_refunds WHERE stripe_refund_id = $1', [refund])).rows;
    await say(reference, 200, refund);
    const after = await stored(id);
    await say(reference, 200, refund, 'pending');
    await say(reference, 200, refund);
    expect(await status()).toEqual([{ status: 'succeeded' }]);
    expect(await stored(id)).toEqual(after);
    expect(await notices(id)).toBe(1);
    await say(reference, 200, refund, 'failed');
    await say(reference, 200, refund);
    expect(await status()).toEqual([{ status: 'failed' }]);
    expect(await stored(id)).toMatchObject({ status: 'paid', amount_paid: '1000.00', amount_due: '0.00' });
    expect(await notices(id)).toBe(1);
  });

  it('counts one refund once when Stripe\'s message is here before its answer', async () => {
    const id = await invoice(1000);
    const payment = await pay(id, 500);
    const refundId = `re_h${id}`;
    stripe.create.mockImplementationOnce(async () => {
      await say(payment.reference, 100, refundId);
      return { kind: 'accepted', refundId, status: 'pending', failureCode: null, failureMessage: null };
    });
    const result = await payments.refund(organizationId, payment.id, {
      amount: '100', reason: 'Goodwill', idempotencyKey: `refund-${randomUUID()}`,
    });
    expect(result).toMatchObject({
      refundStatus: 'succeeded', invoice: { status: 'partial', amountPaid: '400.00', amountDue: '500.00' },
    });
    expect((await pool.query('SELECT status, reason, completed_at FROM payment_refunds WHERE payment_id = $1', [payment.id])).rows)
      .toEqual([{ status: 'succeeded', reason: 'Goodwill', completed_at: expect.any(Date) }]);
    expect(await notices(id)).toBe(1);

    // Stripe's answer first, as nearly always. Its message then changes nothing.
    stripe.create.mockResolvedValueOnce(
      { kind: 'accepted', refundId: `${refundId}b`, status: 'succeeded', failureCode: null, failureMessage: null });
    await payments.refund(organizationId, payment.id, { amount: '50', idempotencyKey: `refund-${randomUUID()}` });
    await say(payment.reference, 50, `${refundId}b`, 'pending');
    expect(await stored(id)).toMatchObject({ amount_paid: '350.00', amount_due: '500.00' });
    expect(await notices(id)).toBe(2);
  });

  it('counts a payment without a refunded sum as money that was kept', async () => {
    const id = await invoice(1000);
    const { reference } = await pay(id, 300);
    await pay(id, 200);
    // The column allows an empty value, and LEAST would skip it and take the whole payment.
    await pool.query('UPDATE payments SET refund_amount = NULL WHERE invoice_id = $1', [id]);
    expect(await shown(id)).toMatchObject({ amountPaid: '500.00', amountRefunded: '0.00', amountDue: '500.00' });
    await say(reference, 100, `re_empty${id}`);
    expect(await shown(id)).toMatchObject({ amountPaid: '400.00', amountRefunded: '100.00', amountDue: '500.00' });
    await pool.query(`UPDATE invoices SET amount_due = 600 WHERE id = $1`, [id]);
    await runRefundNotOwedMigration(pool);
    expect(await stored(id)).toMatchObject({ amount_paid: '400.00', amount_due: '500.00', status: 'partial' });
  });

  it('never calls a sent invoice of $0.00 late', async () => {
    const id = await invoice(0);
    const late = await invoice(100);
    expect(await listed('overdue')).toEqual([late]);
    expect(await listed('sent')).toEqual([id]);
    expect(await totals()).toEqual({ overdue: '1: 100.00' });
    const { invoiceMetrics } = await firstScreen();
    expect(invoiceMetrics).toMatchObject({ overdue: 1, pending: 1 });
    expect(invoiceMetrics.recentInvoices).toEqual(expect.arrayContaining([{ id, status: 'sent' }, { id: late, status: 'overdue' }]));
    expect((await app.get(InvoiceJobsService).runOverdueDetection()).map((row) => Number(row.id))).not.toContain(id);
    await saveHeartbeats(pool);
    expect(await workerSummaries(pool)).toBeDefined();
  });

  describe('invoices that had a refund before this rule', () => {
    /** What a refund wrote until now. */
    const asBefore = (id: number, paid: number, due: number, status: string) => pool.query(
      `UPDATE invoices SET amount_paid = $2, amount_due = $3, status = $4, paid_at = NULL WHERE id = $1`,
      [id, paid, due, status]);
    const refunded = async (total: number, paid: number, back: number) => {
      const id = await invoice(total);
      const { reference } = await pay(id, paid);
      await say(reference, back, `re_old${id}`);
      return id;
    };

    it('are right at once, and can be put back', async () => {
      const paid = await refunded(1050, 1050, 250);
      const paidAt = (await stored(paid)).paid_at;
      const part = await refunded(1000, 500, 100);
      const closed = await refunded(1000, 500, 500);
      const untouched = await invoice(300);
      await pay(untouched, 100);
      await asBefore(paid, 800, 250, 'overdue');
      await asBefore(part, 400, 600, 'partial');
      await asBefore(closed, 0, 0, 'refunded');
      const all = async () => Promise.all([paid, part, closed, untouched].map(stored));
      const before = await all();

      await runRefundNotOwedMigration(pool);
      const after = await all();
      expect(after[0]).toEqual({ amount_paid: '800.00', amount_due: '0.00', status: 'paid', paid_at: paidAt });
      expect(after[1]).toEqual({ amount_paid: '400.00', amount_due: '500.00', status: 'partial', paid_at: null });
      // It was closed on purpose, so it doesn't start to ask for money by itself. The other never had a refund.
      expect(after.slice(2)).toEqual(before.slice(2));
      const kept = () => pool.query('SELECT * FROM invoice_refund_balance_backups ORDER BY invoice_id');
      const { rows: backups } = await kept();
      await runRefundNotOwedMigration(pool);
      expect(await all()).toEqual(after);
      expect((await kept()).rows).toEqual(backups);

      expect(await undoRefundNotOwed(pool)).toEqual({ restored: [paid, part], left: [] });
      expect(await all()).toEqual(before);

      // A payment that came in since then is not overwritten, and the next correction starts afresh.
      await runRefundNotOwedMigration(pool);
      await pay(part, 200);
      expect(await undoRefundNotOwed(pool)).toEqual({ restored: [paid], left: [part] });
      expect(await stored(part)).toMatchObject({ amount_paid: '600.00', amount_due: '300.00', status: 'partial' });
      await runRefundNotOwedMigration(pool);
      expect((await all())[0]).toEqual(after[0]);
      expect(await stored(part)).toMatchObject({ amount_paid: '600.00', amount_due: '300.00' });
    });
  });
});
