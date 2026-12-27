import { randomUUID } from 'node:crypto';
import { JwtService } from '@nestjs/jwt';
import { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import { Pool } from 'pg';
import request from 'supertest';
import Stripe from 'stripe';
import { AppModule } from '../../src/app.module';
import { configureApp } from '../../src/configure-app';
import { PG_POOL } from '../../src/database/database.module';
import { InvoiceJobsService } from '../../src/invoice-jobs/invoice-jobs.service';
import { MoneyDeskRepository } from '../../src/money-desk/money-desk.repository';
import { PaymentMethod } from '../../src/payments/payment.types';
import { PaymentsService } from '../../src/payments/payments.service';

const account = 'acct_MoneyDesk';
const secret = 'whsec_money_desk';
/** Two places 25 hours apart never share a date, so the same due date tells them apart at any hour. */
const FIRST = 'Pacific/Kiritimati';
const LAST = 'Pacific/Pago_Pago';

type Line = { name: string; quantity: string; unitPrice: string; taxRate?: string };
type Row = { id: number; currency: string; amountDue: string; total: string; status: string };
const cents = (amount: string | number) => Math.round(Number(amount) * 100);
const byCurrency = <T>(rows: (T & { currency: string })[], amount: (row: T) => string | number) =>
  rows.reduce<Record<string, number>>((sums, row) => (cents(amount(row)) === 0 ? sums
    : { ...sums, [row.currency]: (sums[row.currency] ?? 0) + cents(amount(row)) }), {});

/** The first screen adds up on the server. It must say what the invoice list and the payments page say. */
describe('The first screen', () => {
  let app: NestExpressApplication;
  let pool: Pool;
  let payments: PaymentsService;
  let userId: number;
  let token: string;
  let count = 0;
  let organizationId: number;
  const organizations: number[] = [];
  const run = `desk-${Date.now()}-${process.pid}`;
  const signer = new Stripe('sk_test_money_desk');
  const originalSecret = process.env.STRIPE_WEBHOOK_SECRET;

  const organization = async (settings: Record<string, unknown> = {}, columns: Record<string, unknown> = {}, role = 'owner') => {
    const values = { name: 'Desk Workspace', slug: `${run}-${++count}`, plan: 'starter', subscription_status: 'active', launch_legacy: true, settings: JSON.stringify(settings), ...columns };
    const id = Number((await pool.query(
      `INSERT INTO organizations (${Object.keys(values).join(', ')}) VALUES (${Object.keys(values).map((_, index) => `$${index + 1}`).join(', ')}) RETURNING id`,
      Object.values(values))).rows[0].id);
    organizations.push(id);
    await pool.query(`INSERT INTO organization_members (organization_id, user_id, role, joined_at) VALUES ($1, $2, $3, NOW())`, [id, userId, role]);
    return id;
  };
  const ask = async (query: string, variables: Record<string, unknown> = {}, id = organizationId) => (await request(app.getHttpServer()).post('/graphql')
    .set('Cookie', `itemize_auth=${token}; csrf-token=desk-csrf`)
    .set('x-csrf-token', 'desk-csrf').set('x-organization-id', String(id)).send({ query, variables })).body;
  const answer = async (query: string, variables: Record<string, unknown> = {}, id = organizationId) => {
    const body = await ask(query, variables, id);
    expect(body.errors).toBeUndefined();
    return body.data;
  };
  const desk = async (customers = 100, drafts = 100, id = organizationId) => (await answer(`query($customers: Int!, $drafts: Int!) {
    moneyDesk(customers: $customers, drafts: $drafts) {
      asOfDate hasInvoices totals { late currency owed customers }
      debtors { key late name phone currency owed invoices { id number dueDate daysLate owed emailReturned } }
      returnedEmails { invoiceId invoiceNumber name emailReturn { to cause reachedCustomer } }
      drafts { total rows { id name amount currency } }
    } }`, { customers, drafts }, id)).moneyDesk;
  const estimateDesk = async (limit = 100, id = organizationId) => (await answer(`query($limit: Int!) { estimateDesk(limit: $limit) {
    hasEstimates waitingSums { currency amount } approved { total rows { id name amount } } drafts { total rows { id name amount } } waiting { total rows { id name viewedAt sentAt } } ranOut { total rows { name validUntil } } } }`, { limit }, id)).estimateDesk;
  /** The invoice list that is live today, page by page. */
  const listed = async (status: string): Promise<Row[]> => {
    const rows: Row[] = [];
    for (let page = 1; ; page += 1) {
      const { invoices } = await answer(`query($status: String!, $page: Int!) { invoices(filter: { status: $status }, page: { page: $page, pageSize: 5 }) {
        nodes { id currency amountDue total status } pageInfo { totalPages } } }`, { status, page });
      rows.push(...invoices.nodes);
      if (page >= invoices.pageInfo.totalPages) return rows;
    }
  };

  const day = async (offset: number) => (await pool.query('SELECT (organization_deadline_day($1) + $2::int)::text AS day', [organizationId, offset])).rows[0].day;
  /** Made by the app itself, so its tax, discount and total are the real ones. */
  const invoice = async (due: number, items: Line[], extra: Record<string, unknown> = {}, status = 'sent') => {
    const { createInvoice } = await answer(`mutation($input: CreateInvoiceInput!, $key: String!) { createInvoice(input: $input, idempotencyKey: $key) { id total amountDue taxAmount discountAmount } }`, {
      input: { customerName: 'Dana Reyes', issueDate: await day(-60), dueDate: await day(due), items, ...extra }, key: randomUUID(),
    });
    await pool.query('UPDATE invoices SET status = $2::varchar, sent_at = CASE WHEN $2::varchar <> \'draft\' THEN NOW() END WHERE id = $1', [createInvoice.id, status]);
    return createInvoice as { id: number; total: string; amountDue: string; taxAmount: string; discountAmount: string };
  };
  const work = (price: string, taxRate = '0'): Line[] => [{ name: 'Work', quantity: '1', unitPrice: price, taxRate }];
  const pay = async (invoiceId: number, amount: string) => {
    const { payment } = await payments.recordInvoice(organizationId, userId, invoiceId, { amount, paymentMethod: PaymentMethod.STRIPE }, randomUUID());
    const reference = `pi_desk_${payment.id}`;
    await pool.query('UPDATE payments SET stripe_payment_intent_id = $2 WHERE id = $1', [payment.id, reference]);
    return reference;
  };
  const refund = async (reference: string, dollars: number) => {
    const payload = JSON.stringify({ id: `${run}-evt-${++count}`, type: 'refund.updated', account,
      data: { object: { id: `re_desk_${process.pid}_${count}`, payment_intent: reference, amount: Math.round(dollars * 100), currency: 'usd', status: 'succeeded' } } });
    await request(app.getHttpServer()).post('/api/invoices/webhook/stripe').set('Content-Type', 'application/json')
      .set('Stripe-Signature', signer.webhooks.generateTestHeaderString({ payload, secret })).send(payload).expect(200);
  };
  const comesBack = async (invoiceId: number, event = 'email.bounced', details: Record<string, unknown> = { bounceType: 'Permanent' }) => {
    const reference = `${run}-mail-${++count}`;
    const delivery = await pool.query(`INSERT INTO invoice_email_deliveries (organization_id, invoice_id, idempotency_key, recipient_email, subject, payload, status, provider_id, sent_at)
      VALUES ($1, $2, $3, 'greg@example.test', 'Invoice', '{"ccEmails":[]}', 'sent', $3, NOW()) RETURNING id`, [organizationId, invoiceId, reference]);
    await pool.query(`INSERT INTO delivery_provider_receipts (organization_id, source, delivery_id, idempotency_key, provider_id) VALUES ($1, 'invoice', $2, $3, $3)`, [organizationId, delivery.rows[0].id, reference]);
    await pool.query(`INSERT INTO email_webhook_events (svix_id, event_type, external_id, event_created_at, details, processing_status) VALUES ($1, $2, $1, NOW(), $3, 'processed')`, [reference, event, details]);
  };
  const contact = async (first: string, last: string, phone: string | null = null) => Number((await pool.query(
    `INSERT INTO contacts (organization_id, first_name, last_name, email, phone) VALUES ($1, $2, $3, $4, $5) RETURNING id`,
    [organizationId, first, last, `${first.toLowerCase()}@example.test`, phone])).rows[0].id);

  beforeAll(async () => {
    const connectionString = process.env.TEST_DATABASE_URL;
    if (!connectionString) throw new Error('TEST_DATABASE_URL is required for the first screen tests');
    process.env.JWT_SECRET ||= 'docker-integration-test-secret';
    process.env.DATABASE_URL ||= 'postgresql://unused/test';
    process.env.STRIPE_WEBHOOK_SECRET = secret;
    pool = new Pool({ connectionString, ssl: process.env.TEST_DATABASE_SSL === 'true' });
    userId = Number((await pool.query(`INSERT INTO users (email, name, provider, email_verified) VALUES ($1, 'Desk Owner', 'email', true) RETURNING id`, [`${run}@test.itemize`])).rows[0].id);
    token = await new JwtService().signAsync({ id: userId }, { secret: process.env.JWT_SECRET, expiresIn: '30m' });
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).overrideProvider(PG_POOL).useValue(pool).compile();
    app = moduleRef.createNestApplication<NestExpressApplication>({ bodyParser: false, logger: false });
    configureApp(app);
    await app.init();
    payments = app.get(PaymentsService);
  }, 60000);

  beforeEach(async () => { organizationId = await organization({ timezone: 'America/Phoenix' }); });

  afterAll(async () => {
    if (pool) {
      await pool.query(`DELETE FROM email_webhook_events WHERE svix_id LIKE $1`, [`${run}%`]);
      await pool.query(`DELETE FROM stripe_webhook_events WHERE event_id LIKE $1`, [`${run}%`]);
      await pool.query('DELETE FROM organizations WHERE id = ANY($1::int[])', [organizations]);
      await pool.query('DELETE FROM users WHERE id = $1', [userId]);
    }
    if (app) await app.close();
    if (originalSecret === undefined) delete process.env.STRIPE_WEBHOOK_SECRET;
    else process.env.STRIPE_WEBHOOK_SECRET = originalSecret;
  });

  it('agrees to the cent with the invoice list, its totals and the payments page', async () => {
    await pool.query(`INSERT INTO payment_settings (organization_id, stripe_account_id, stripe_connected) VALUES ($1, $2, true)`, [organizationId, account]);
    const mia = { customerName: 'Mia Stone', customerEmail: 'mia@example.test' };

    await invoice(-1, work('820.10'));
    const taxed = await invoice(-12, [...work('199.99', '8.7'), { name: 'Tile', quantity: '3', unitPrice: '33.33', taxRate: '8.7' }],
      { ...mia, discountType: 'fixed', discountValue: '50.05' });
    expect(cents(taxed.taxAmount)).toBeGreaterThan(0);
    expect(cents(taxed.discountAmount)).toBe(5005);
    await invoice(20, work('75.15', '5.6'), { ...mia, discountType: 'percent', discountValue: '10' });
    // Part-paid; part-paid and part of that given back; paid and part given back; paid and all given back.
    await pay((await invoice(-3, work('450.45'))).id, '200.20');
    const partly = await invoice(-30, work('1000.00'), { customerName: 'Tom Becker' });
    await refund(await pay(partly.id, '500.00'), 100);
    await refund(await pay((await invoice(-9, work('1050.00'), { customerName: 'Cora Lind' })).id, '1050.00'), 250);
    await refund(await pay((await invoice(-9, work('300.00'), { customerName: 'Cora Lind' })).id, '300.00'), 300);
    const returned = await invoice(9, work('1840.33'), { customerName: 'Greg Nolan' });
    await comesBack(returned.id);
    await invoice(0, work('60.06'), { customerName: 'Due Today' });
    await invoice(45, work('99.99'), { customerName: 'Due Later' });
    await invoice(-4, work('0'), { customerName: 'Nothing Asked' });
    await invoice(-2, work('700.70'), { customerName: 'Euro Customer', currency: 'EUR' });
    await invoice(-2, work('5000.00'), { customerName: 'Not Sent' }, 'draft');
    // The nightly job writes 'overdue' down for some of them. The figures don't move.
    const before = await desk();
    await app.get(InvoiceJobsService).runOverdueDetection();
    const now = await desk();
    expect(now).toEqual(before);

    const [unpaid, overdue, all] = [await listed('unpaid'), await listed('overdue'), await answer(`query { invoices(page: { pageSize: 100 }) { nodes { currency total status } }
      invoiceStatusSummary { status currency amount } paymentOverview(period: ALL_TIME) { currencies { currency grossAmount refundedAmount } } }`)];
    const owed = byCurrency(now.totals, (total: { owed: string }) => total.owed);
    const late = byCurrency(now.totals.filter((total: { late: boolean }) => total.late), (total: { owed: string }) => total.owed);
    // The invoice list: every unpaid one, and the ones it calls overdue.
    expect(owed).toEqual(byCurrency(unpaid, (row) => row.amountDue));
    expect(late).toEqual(byCurrency(overdue, (row) => row.amountDue));
    // The tiles above it.
    expect(late).toEqual(byCurrency(all.invoiceStatusSummary.filter((sum: { status: string }) => sum.status === 'overdue'), (sum: { amount: string }) => sum.amount));
    // The payments page: what was billed, minus everything that ever came in.
    const billed = byCurrency(all.invoices.nodes.filter((row: Row) => row.status !== 'draft'), (row: Row) => row.total);
    const received = byCurrency(all.paymentOverview.currencies, (sum: { grossAmount: string }) => sum.grossAmount);
    expect(cents(all.paymentOverview.currencies[0].refundedAmount)).toBe(65000);
    expect(owed).toEqual(Object.fromEntries(Object.entries(billed).map(([currency, amount]) => [currency, amount - (received[currency] ?? 0)])));
    // And the rows under the totals.
    for (const isLate of [true, false]) {
      const rows = now.debtors.filter((debtor: { late: boolean }) => debtor.late === isLate);
      expect(byCurrency(rows, (row: { owed: string }) => row.owed)).toEqual(byCurrency(now.totals.filter((total: { late: boolean }) => total.late === isLate), (total: { owed: string }) => total.owed));
    }
    for (const debtor of now.debtors) {
      expect(debtor.invoices.reduce((sum: number, line: { owed: string }) => sum + cents(line.owed), 0)).toBe(cents(debtor.owed));
    }
    expect(now.debtors.find((debtor: { name: string }) => debtor.name === 'Tom Becker')).toMatchObject({ late: true, owed: '500.00' });
    expect(now.debtors.map((debtor: { name: string }) => debtor.name)).not.toEqual(expect.arrayContaining(['Cora Lind']));
    expect(now.debtors.map((debtor: { name: string }) => debtor.name)).not.toEqual(expect.arrayContaining(['Nothing Asked']));
    expect(now.returnedEmails).toEqual([expect.objectContaining({ invoiceId: returned.id, name: 'Greg Nolan' })]);
    expect(now.debtors.find((debtor: { name: string }) => debtor.name === 'Greg Nolan').invoices).toEqual([expect.objectContaining({ owed: '1840.33', emailReturned: true })]);
    expect(now.drafts).toEqual({ total: 1, rows: [expect.objectContaining({ name: 'Not Sent', amount: '5000.00' })] });
  });

  it('covers every invoice in its totals, however few customers it lists', async () => {
    for (let index = 0; index < 4; index += 1) await invoice(-10 + index, work('10.01'), { customerName: `Late ${index}` });
    for (let index = 0; index < 3; index += 1) await invoice(5 + index, work('20.02'), { customerName: `Open ${index}` });
    const few = await desk(1, 1);
    expect(few.totals).toEqual([
      { late: true, currency: 'USD', owed: '40.04', customers: 4 }, { late: false, currency: 'USD', owed: '60.06', customers: 3 }]);
    // The one that has waited longest, and the one that is due first.
    expect(few.debtors.map((debtor: { name: string }) => debtor.name)).toEqual(['Late 0', 'Open 0']);
    expect((await desk(0, -5)).debtors).toHaveLength(2);
  });

  describe('the figures below it', () => {
    const figures = async (id = organizationId) => (await answer(`query { dashboardAnalytics { reportingTimezone contacts { newThisMonth newThisWeek }
      invoiceMetrics { countThisMonth paidThisMonth paidThisMonthByCurrency { currency amount } } } }`, {}, id)).dashboardAnalytics;
    const paidAt = (amount: number, moment: string, status = 'succeeded') => pool.query(
      `INSERT INTO payments (organization_id, amount, currency, payment_method, status, paid_at) VALUES ($1, $2, 'USD', 'cash', $3, ${moment}) RETURNING id`, [organizationId, amount, status]);
    /** The moment a month or a week began on the workspace's own calendar. */
    const began = (unit: string, zone: string) => `(DATE_TRUNC('${unit}', NOW() AT TIME ZONE '${zone}') AT TIME ZONE '${zone}')`;

    it('count the same payments and refunds as the revenue flow', async () => {
      await pool.query('DELETE FROM payment_settings WHERE stripe_account_id = $1', [account]);
      await pool.query(`INSERT INTO payment_settings (organization_id, stripe_account_id, stripe_connected) VALUES ($1, $2, true)`, [organizationId, account]);
      // Part paid and some of it back, paid and all of it back, paid in full, and one without an invoice.
      await refund(await pay((await invoice(-3, work('1000.00'))).id, '500.25'), 100);
      await refund(await pay((await invoice(-3, work('300.00'))).id, '300.00'), 300);
      await pay((await invoice(3, work('1050.10'))).id, '1050.10');
      await paidAt(40, 'NOW()');
      // Neither came in.
      await paidAt(900, 'NOW()', 'failed');
      await paidAt(800, 'NOW()', 'pending');
      expect((await pool.query('SELECT DISTINCT status FROM payments WHERE organization_id = $1 ORDER BY 1', [organizationId])).rows.map((row) => row.status))
        .toEqual(['failed', 'pending', 'refunded', 'succeeded']);
      const { revenueFlow } = await answer('query { revenueFlow(period: LAST_7_DAYS) { currencies { currency summary { grossReceived refunds netReceived } } } }');
      expect(revenueFlow.currencies).toEqual([{ currency: 'USD', summary: { grossReceived: '1890.35', refunds: '400.00', netReceived: '1490.35' } }]);
      expect((await figures()).invoiceMetrics).toMatchObject({ paidThisMonth: 1490.35, paidThisMonthByCurrency: [{ currency: 'USD', amount: 1490.35 }] });
    });

    it.each([FIRST, LAST])('begin every month and week on the workspace\'s own calendar, in %s', async (zone) => {
      organizationId = await organization({ timezone: zone });
      for (const [index, moment] of [began('month', zone), `${began('month', zone)} - INTERVAL '1 minute'`].entries()) {
        await paidAt(index === 0 ? 10 : 100, moment);
        const { id } = await invoice(5, work('1'));
        await pool.query(`UPDATE invoices SET created_at = ${moment} WHERE id = $1`, [id]);
        await pool.query(`INSERT INTO contacts (organization_id, first_name, email, created_at) VALUES ($1, 'Month', $2, ${moment})`, [organizationId, `month-${index}@example.test`]);
      }
      const seen = await figures();
      expect(seen).toMatchObject({ reportingTimezone: zone, contacts: { newThisMonth: 1 }, invoiceMetrics: { countThisMonth: 1, paidThisMonth: 10 } });
      await pool.query('DELETE FROM contacts WHERE organization_id = $1', [organizationId]);
      for (const [index, moment] of [began('week', zone), `${began('week', zone)} - INTERVAL '1 minute'`].entries()) {
        await pool.query(`INSERT INTO contacts (organization_id, first_name, email, created_at) VALUES ($1, 'Week', $2, ${moment})`, [organizationId, `week-${index}@example.test`]);
      }
      expect((await figures()).contacts.newThisWeek).toBe(1);
    });

    it('go below zero when more went back this month than came in', async () => {
      const { rows: [payment] } = await paidAt(500, `${began('month', 'America/Phoenix')} - INTERVAL '1 day'`);
      await paidAt(50, 'NOW()');
      await pool.query(`INSERT INTO payment_refunds (organization_id, payment_id, idempotency_key, amount, currency, status, completed_at) VALUES ($1, $2, $3, 200, 'USD', 'succeeded', NOW())`,
        [organizationId, payment.id, randomUUID()]);
      expect((await figures()).invoiceMetrics).toMatchObject({ paidThisMonth: -150, paidThisMonthByCurrency: [{ currency: 'USD', amount: -150 }] });
    });

    it('open to a new workspace, and to nobody who may not open its invoices and payments', async () => {
      const capabilities = process.env.ITEMIZE_DEFAULT_CAPABILITIES;
      try {
        const id = await organization({}, { launch_legacy: false }, 'viewer');
        process.env.ITEMIZE_DEFAULT_CAPABILITIES = 'private,settings,export,crm,estimates,invoices,manualPayments';
        expect((await figures(id)).invoiceMetrics).toEqual({ countThisMonth: 0, paidThisMonth: 0, paidThisMonthByCurrency: [] });
        expect((await ask('query { conversionRates { asOf } }', {}, id)).errors).toBeDefined();
        for (const without of ['private,crm,estimates,manualPayments', 'private,crm,estimates,invoices']) {
          process.env.ITEMIZE_DEFAULT_CAPABILITIES = without;
          const refused = await ask('query { dashboardAnalytics { invoiceMetrics { paidThisMonth } } }', {}, id);
          expect(refused.errors).toBeDefined();
          expect(refused.data?.dashboardAnalytics ?? null).toBeNull();
        }
      } finally {
        if (capabilities === undefined) delete process.env.ITEMIZE_DEFAULT_CAPABILITIES;
        else process.env.ITEMIZE_DEFAULT_CAPABILITIES = capabilities;
      }
    });
  });

  it('puts one customer together, keeps late and new apart, and never mixes strangers or currencies', async () => {
    const dana = await contact('Dana', 'Reyes', '(520) 555-0152');
    await invoice(-30, work('100'), { contactId: dana, customerName: 'Dana Reyes' });
    await invoice(-5, work('50'), { contactId: dana, customerName: 'Reyes Household', customerPhone: '1' });
    await invoice(14, work('25'), { contactId: dana, customerName: 'Dana Reyes' });
    await invoice(14, work('5'), { contactId: dana, customerName: 'Dana Reyes', currency: 'EUR' });
    // Not in the contacts: the same address is the same customer, however it is written.
    await invoice(-2, work('7'), { customerName: 'Ben', customerEmail: 'Ben@Example.test', customerPhone: '520 555 0190' });
    await invoice(-1, work('8'), { customerName: 'Ben Ito', customerEmail: 'ben@example.test' });
    const unnamed = [await invoice(-1, work('9')), await invoice(-1, work('9'))].map((row) => row.id);
    await pool.query('UPDATE invoices SET customer_name = NULL, customer_email = NULL WHERE id = ANY($1::int[])', [unnamed]);

    const { debtors } = await desk();
    expect(debtors.map((debtor: { late: boolean; name: string; phone: string; currency: string; owed: string; invoices: { daysLate: number }[] }) =>
      [debtor.late, debtor.name, debtor.phone, debtor.currency, debtor.owed, debtor.invoices.map((line) => line.daysLate)])).toEqual([
      [true, 'Dana Reyes', '(520) 555-0152', 'USD', '150.00', [30, 5]],
      [true, 'Ben', '520 555 0190', 'USD', '15.00', [2, 1]],
      [true, null, null, 'USD', '9.00', [1]],
      [true, null, null, 'USD', '9.00', [1]],
      [false, 'Dana Reyes', '(520) 555-0152', 'USD', '25.00', [0]],
      [false, 'Dana Reyes', '(520) 555-0152', 'EUR', '5.00', [0]],
    ]);
    expect(new Set(debtors.map((debtor: { key: string }) => debtor.key)).size).toBe(6);
  });

  it('names a returned email only while the customer may be without the invoice', async () => {
    const [bounced, opened, paid] = [await invoice(-5, work('10')), await invoice(-4, work('10')), await invoice(-3, work('10'))];
    await comesBack(bounced.id);
    await comesBack(opened.id);
    await comesBack(opened.id, 'email.opened', {});
    await comesBack(paid.id);
    await pay(paid.id, '10');
    expect((await desk()).returnedEmails.map((mail: { invoiceId: number }) => mail.invoiceId)).toEqual([bounced.id]);
  });

  it('lists estimates that wait for an invoice, for the owner to send them or for a yes, and none that is finished', async () => {
    const estimate = async (name: string, status: string, validIn: number, extra = '') => Number((await pool.query(
      `INSERT INTO estimates (organization_id, estimate_number, customer_name, customer_email, status, issue_date, valid_until, subtotal, total, sent_at, created_at ${extra && ', converted_invoice_id'})
       VALUES ($1, $2, $3, 'e@example.test', $4, CURRENT_DATE - 60, organization_deadline_day($1) + ${validIn}, 100, 100, NOW() - ($5 || ' days')::interval, NOW() ${extra && `, ${extra}`}) RETURNING id`,
      [organizationId, `DESK-${++count}`, name, status, String(count)])).rows[0].id);
    await estimate('Valid today', 'sent', 0);
    await estimate('Ran out yesterday', 'sent', -1);
    await estimate('Ran out 30 days ago', 'expired', -30);
    await estimate('Ran out before that', 'expired', -31);
    await estimate('Ran out last week', 'expired', -7);
    await estimate('Waits longest', 'sent', 30);
    const drafts = [await estimate('Draft', 'draft', 5), await estimate('Draft of last month', 'draft', -3)];
    await estimate('Said no', 'declined', 5);
    const [approved, unproven] = [await estimate('Approved', 'accepted', 5), await estimate('Marked without a record', 'accepted', 5)];
    await estimate('Invoiced already', 'accepted', 5, String((await invoice(5, work('1'))).id));
    const delivery = await pool.query(`INSERT INTO estimate_email_deliveries (organization_id, estimate_id, delivery_type, idempotency_key, recipient_email, subject, payload, status, sent_at)
      SELECT e.organization_id, e.id, 'estimate_sent', $2, e.customer_email, 'Estimate', jsonb_build_object('estimateNumber', e.estimate_number, 'customerName', e.customer_name,
        'issueDate', to_char(e.issue_date::timestamptz, 'YYYY-MM-DD'), 'validUntil', to_char(e.valid_until::timestamptz, 'YYYY-MM-DD'), 'currency', e.currency, 'total', e.total::text, 'subtotal', e.subtotal::text,
        'taxAmount', e.tax_amount::text, 'discountAmount', e.discount_amount::text, 'notes', e.notes, 'termsAndConditions', e.terms_and_conditions,
        'items', jsonb_build_array(jsonb_build_object('name', 'Work', 'description', NULL, 'quantity', '1.00', 'unitPrice', '100.00', 'taxRate', '0.00', 'taxAmount', '0.00', 'total', '100.00'))), 'sent', NOW()
      FROM estimates e WHERE e.id = $1 RETURNING id`, [approved, `${run}-estimate`]);
    await pool.query(`INSERT INTO estimate_items (estimate_id, organization_id, name, quantity, unit_price, tax_rate, tax_amount, total, sort_order) VALUES ($1, $2, 'Work', 1, 100, 0, 0, 100, 0)`, [approved, organizationId]);
    await pool.query(`INSERT INTO estimate_approvals (estimate_id, organization_id, delivery_id, method, approved_at) VALUES ($1, $2, $3, 'recipient', NOW())`, [approved, organizationId, delivery.rows[0].id]);

    const seen = await estimateDesk();
    expect(seen.waiting.rows.map((row: { name: string }) => row.name)).toEqual(['Waits longest', 'Valid today']);
    // They can still be sent again. The last to run out comes first, and after 30 days they are only in the list.
    expect(seen.ranOut).toEqual({ total: 3, rows: [
      { name: 'Ran out yesterday', validUntil: await day(-1) }, { name: 'Ran out last week', validUntil: await day(-7) }, { name: 'Ran out 30 days ago', validUntil: await day(-30) }] });
    // The estimate list and its button need the record of a yes; one without it can't be invoiced from here either.
    expect(seen.approved.rows.map((row: { id: number }) => row.id)).toEqual([approved]);
    expect(seen.approved.rows.map((row: { id: number }) => row.id)).not.toContain(unproven);
    // The newest first, like the invoices that were not sent. Nobody has seen these, so none of them ran out.
    expect(seen.drafts).toEqual({ total: 2, rows: [...drafts].reverse().map((id) => expect.objectContaining({ id, amount: '100.00' })) });
    const { draft, sent, accepted } = await answer(`query { draft: estimates(filter: { status: "draft" }) { nodes { id } } sent: estimates(filter: { status: "sent" }) { pageInfo { total } } accepted: estimates(filter: { status: "accepted" }) { nodes { id convertedInvoiceId } } }`);
    expect(seen.waiting.total).toBe(sent.pageInfo.total);
    expect(draft.nodes.map((row: { id: number }) => row.id).sort()).toEqual([...drafts].sort());
    expect(accepted.nodes.filter((row: { convertedInvoiceId: number | null }) => !row.convertedInvoiceId).map((row: { id: number }) => row.id)).toEqual([approved]);
    // The sum is of all of them, not of the rows asked for. Another currency is another sum.
    await pool.query(`UPDATE estimates SET currency = 'EUR' WHERE organization_id = $1 AND customer_name IN ('Valid today', 'Ran out yesterday')`, [organizationId]);
    await estimate('Waits too', 'sent', 20);
    expect((await estimateDesk(1)).waitingSums).toEqual([{ currency: 'USD', amount: '200.00' }, { currency: 'EUR', amount: '100.00' }]);
    await pool.query(`DELETE FROM estimates WHERE organization_id = $1 AND customer_name = 'Waits too'`, [organizationId]);
    expect(await estimateDesk(1)).toMatchObject({ drafts: { total: 2, rows: [{ name: 'Draft of last month' }] }, waiting: { total: 2, rows: [{ name: 'Waits longest' }] }, ranOut: { total: 3, rows: [{ name: 'Ran out yesterday' }] } });
  });

  describe('one clock', () => {
    it('calls an invoice late by the business\'s own day, like the list', async () => {
      const due = (await pool.query('SELECT (CURRENT_TIMESTAMP AT TIME ZONE $1)::date::text AS day', [LAST])).rows[0].day;
      for (const [zone, late] of [[FIRST, true], [LAST, false]] as const) {
        organizationId = await organization({ timezone: zone });
        const { id } = await invoice(0, work('100'));
        await pool.query('UPDATE invoices SET due_date = $2 WHERE id = $1', [id, due]);
        const seen = await desk();
        expect(seen.asOfDate).toBe((await day(0)));
        expect(seen.debtors).toEqual([expect.objectContaining({ late, invoices: [expect.objectContaining({ id, daysLate: late ? expect.any(Number) : 0 })] })]);
        expect(seen.debtors[0].invoices[0].daysLate > 0).toBe(late);
        expect((await listed('overdue')).map((row) => row.id)).toEqual(late ? [id] : []);
        await pool.query(`INSERT INTO estimates (organization_id, estimate_number, customer_name, status, issue_date, valid_until, subtotal, total) VALUES ($1, $2, 'Clock', 'sent', $3::date - 30, $3, 1, 1)`,
          [organizationId, `CLOCK-${++count}`, due]);
        expect(await estimateDesk()).toMatchObject({ waiting: { total: late ? 0 : 1 }, ranOut: { total: late ? 1 : 0 } });
      }
    });

    it('asks no other clock in any of its queries', async () => {
      const asked: string[] = [];
      const watched = { query: (sql: string, values: unknown[]) => { asked.push(sql); return pool.query(sql, values); } } as unknown as Pool;
      const repository = new MoneyDeskRepository(watched);
      await repository.money(organizationId, 8, 5);
      await repository.estimates(organizationId, 5);
      expect(asked).toHaveLength(2);
      for (const sql of asked) {
        const [, ...clocks] = sql.split('organization_deadline_day($1, CURRENT_TIMESTAMP)');
        expect(clocks.length).toBeGreaterThan(0);
        expect(sql.replaceAll('organization_deadline_day($1, CURRENT_TIMESTAMP)', '')).not.toMatch(/\b(CURRENT_DATE|CURRENT_TIMESTAMP|LOCALTIME\w*|NOW\s*\(|\w*_timestamp\s*\(|TIMEOFDAY)/i);
      }
    });
  });

  describe('who may see it', () => {
    it('is empty for a new account, and says that there is nothing at all', async () => {
      expect(await desk()).toMatchObject({ hasInvoices: false, totals: [], debtors: [], returnedEmails: [], drafts: { total: 0, rows: [] } });
      expect(await estimateDesk()).toEqual({ hasEstimates: false, approved: { total: 0, rows: [] }, drafts: { total: 0, rows: [] }, waiting: { total: 0, rows: [] }, ranOut: { total: 0, rows: [] }, waitingSums: [] });
      const { id } = await invoice(-1, work('10'));
      await pay(id, '10');
      expect(await desk()).toMatchObject({ hasInvoices: true, totals: [] });
    });

    it('has the first estimate somebody saved, before it was ever sent', async () => {
      const { createEstimate } = await answer('mutation($input: CreateEstimateInput!, $key: String!) { createEstimate(input: $input, idempotencyKey: $key) { id status } }', {
        input: { customerName: 'Iris Lam', items: [{ name: 'Paint the fence', quantity: '1', unitPrice: '480.50' }] }, key: randomUUID() });
      expect(createEstimate.status).toBe('draft');
      expect(await desk()).toMatchObject({ hasInvoices: false, totals: [], drafts: { total: 0 } });
      expect(await estimateDesk()).toEqual({ hasEstimates: true, approved: { total: 0, rows: [] }, waiting: { total: 0, rows: [] }, ranOut: { total: 0, rows: [] }, waitingSums: [],
        drafts: { total: 1, rows: [{ id: createEstimate.id, name: 'Iris Lam', amount: '480.50' }] } });
    });

    it('shows nothing of another workspace', async () => {
      await invoice(-1, work('10'));
      const other = await organization();
      expect((await desk(8, 5, other)).totals).toEqual([]);
      expect((await ask('query { moneyDesk { hasInvoices } }', {}, 2_000_000_000)).errors).toBeDefined();
    });

    it('stays readable for a read-only member and after a trial has ended', async () => {
      const capabilities = process.env.ITEMIZE_DEFAULT_CAPABILITIES;
      process.env.ITEMIZE_DEFAULT_CAPABILITIES = 'private,settings,export,crm,estimates,invoices,manualPayments';
      try {
        const ended = await organization({}, { launch_legacy: false, subscription_status: 'trialing', trial_ends_at: new Date(Date.now() - 86_400_000) });
        const viewer = await organization({}, { launch_legacy: false }, 'viewer');
        for (const id of [ended, viewer]) {
          await pool.query(`INSERT INTO invoices (organization_id, invoice_number, customer_name, status, issue_date, due_date, subtotal, total, amount_due) VALUES ($1, 'READ-1', 'Dana', 'sent', '2026-01-01', '2026-01-31', 5, 5, 5)`, [id]);
          expect((await desk(8, 5, id)).totals).toEqual([{ late: true, currency: 'USD', owed: '5.00', customers: 1 }]);
          await pool.query(`INSERT INTO estimates (organization_id, estimate_number, customer_name, status, issue_date, valid_until, subtotal, total) VALUES ($1, 'READ-2', 'Iris', 'draft', '2026-01-01', '2026-01-31', 5, 5)`, [id]);
          expect(await estimateDesk(5, id)).toMatchObject({ hasEstimates: true, drafts: { total: 1, rows: [{ name: 'Iris' }] } });
        }
      } finally {
        if (capabilities === undefined) delete process.env.ITEMIZE_DEFAULT_CAPABILITIES;
        else process.env.ITEMIZE_DEFAULT_CAPABILITIES = capabilities;
      }
    });
  });
});
