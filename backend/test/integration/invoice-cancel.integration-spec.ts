import { randomUUID } from 'node:crypto';
import { JwtService } from '@nestjs/jwt';
import { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import { Pool } from 'pg';
import request from 'supertest';
import { workerSummaries, saveHeartbeats } from '../../src/admin-operations/worker-health';
import { AppModule } from '../../src/app.module';
import { AccountDataExportRepository } from '../../src/auth/account-data-export.repository';
import { configureApp } from '../../src/configure-app';
import { PG_POOL } from '../../src/database/database.module';
import { InvoiceJobsService } from '../../src/invoice-jobs/invoice-jobs.service';
import { INVOICE_EMAIL_PROVIDER, INVOICE_PDF_RENDERER } from '../../src/invoices/invoice-delivery.providers';
import { InvoiceEmailDeliveryService } from '../../src/invoices/invoice-email-delivery.service';
import { InvoicePaymentPageService } from '../../src/invoices/invoice-payment-page.service';
import { InvoicesRepository } from '../../src/invoices/invoices.repository';

const { runInvoiceCancelMigration } = require('../../../db/src/db_invoice_cancel_migrations');

/** Calling an invoice off, and a payment that was never made. Both stay on record and ask for or count nothing. */
describe('Cancelling an invoice, and a payment entered by mistake', () => {
  let app: NestExpressApplication;
  let pool: Pool;
  let ownerId: number;
  let partnerId: number;
  let organizationId: number;
  let count = 0;
  const organizations: number[] = [];
  const tokens = new Map<number, string>();
  const run = `cancel-${Date.now()}-${process.pid}`;
  const mail = { send: jest.fn() };

  const organization = async (role = 'owner') => {
    const id = Number((await pool.query(
      `INSERT INTO organizations (name, slug, plan, subscription_status, launch_legacy, settings)
       VALUES ('Cancel Workspace', $1, 'starter', 'active', true, '{"timezone":"America/Phoenix"}') RETURNING id`, [`${run}-${++count}`])).rows[0].id);
    organizations.push(id);
    await pool.query(`INSERT INTO organization_members (organization_id, user_id, role, joined_at) VALUES ($1, $2, $3, NOW()), ($1, $4, 'member', NOW())`,
      [id, ownerId, role, partnerId]);
    return id;
  };
  const send = async (query: string, variables: Record<string, unknown> = {}, userId = ownerId, id = organizationId) =>
    (await request(app.getHttpServer()).post('/graphql')
      .set('Cookie', `itemize_auth=${tokens.get(userId)}; csrf-token=cancel-csrf`)
      .set('x-csrf-token', 'cancel-csrf').set('x-organization-id', String(id)).send({ query, variables })).body;
  const ask = async (query: string, variables: Record<string, unknown> = {}, userId = ownerId) => {
    const body = await send(query, variables, userId);
    expect(body.errors).toBeUndefined();
    return body.data;
  };
  const refused = async (query: string, variables: Record<string, unknown> = {}, userId = ownerId, id = organizationId) => {
    const { errors } = await send(query, variables, userId, id);
    expect(errors).toHaveLength(1);
    const { message, extensions: { code, reason } } = errors[0];
    return { message, code, reason };
  };

  const FACTS = `id invoiceNumber status total amountPaid amountRefunded amountDue paidAt cancelledAt cancelledByName deletable
    payments { id amount status notes cancelledAt cancelledByName }`;
  const show = async (id: number) => (await ask(`query($id: Int!) { invoice(id: $id) { ${FACTS} } }`, { id })).invoice;
  const CANCEL = `mutation($id: Int!) { cancelInvoice(id: $id) { ${FACTS} } }`;
  const REOPEN = `mutation($id: Int!) { reopenInvoice(id: $id) { ${FACTS} } }`;
  const DELETE = 'mutation($id: Int!) { deleteInvoice(id: $id) { success } }';
  const MISTAKE = `mutation($id: Int!) { cancelRecordedPayment(paymentId: $id) {
    payment { id status amount refundableAmount cancelledAt cancelledByName } invoice { amountPaid amountDue status } } }`;
  const cancel = async (id: number, userId = ownerId) => (await ask(CANCEL, { id }, userId)).cancelInvoice;
  const reopen = async (id: number) => (await ask(REOPEN, { id })).reopenInvoice;
  const mistake = async (id: number, userId = ownerId) => (await ask(MISTAKE, { id }, userId)).cancelRecordedPayment;

  /** `due` is the number of days from today in this business's own calendar. */
  const invoice = async (total: number, { due = 20, status = 'sent', viewed = false, contactId = null as number | null } = {}) => Number((await pool.query(
    `INSERT INTO invoices (organization_id, invoice_number, contact_id, customer_name, customer_email, subtotal, total,
       amount_paid, amount_due, currency, status, issue_date, due_date, sent_at, viewed_at, created_by)
     VALUES ($1, $2, $3, 'Dana Reyes', 'dana@reyes.test', $4, $4, 0, $4, 'USD', $5::varchar,
       organization_deadline_day($1) - 40, organization_deadline_day($1) + $6::int,
       CASE WHEN $5::varchar <> 'draft' THEN NOW() - INTERVAL '40 days' END, CASE WHEN $7 THEN NOW() END, $8) RETURNING id`,
    [organizationId, `C-${++count}`, contactId, total, status, due, viewed, ownerId])).rows[0].id);
  const RECORD = `mutation($id: Int!, $input: RecordInvoicePaymentInput!, $key: String!) {
    recordInvoicePayment(invoiceId: $id, input: $input, idempotencyKey: $key) { payment { id } invoice { status } } }`;
  const record = async (id: number, amount: string, extra: Record<string, unknown> = {}) => Number((await ask(RECORD,
    { id, input: { amount, paymentMethod: 'CHECK', ...extra }, key: randomUUID() })).recordInvoicePayment.payment.id);
  const stored = async (id: number) => (await pool.query(
    'SELECT status, amount_paid, amount_due, paid_at, cancelled_at, cancelled_by FROM invoices WHERE id = $1', [id])).rows[0];
  const contact = async () => Number((await pool.query(
    `INSERT INTO contacts (organization_id, first_name, last_name, email) VALUES ($1, 'Dana', 'Reyes', 'dana@reyes.test') RETURNING id`, [organizationId])).rows[0].id);
  /** The nightly job goes over every business, so only this one's are looked at. */
  const lateTonight = async () => (await app.get(InvoiceJobsService).runOverdueDetection())
    .filter((row) => Number(row.organization_id) === organizationId).map((row) => Number(row.id));

  beforeAll(async () => {
    const connectionString = process.env.TEST_DATABASE_URL;
    if (!connectionString) throw new Error('TEST_DATABASE_URL is required for the cancelling tests');
    process.env.JWT_SECRET ||= 'docker-integration-test-secret';
    process.env.DATABASE_URL ||= 'postgresql://unused/test';
    pool = new Pool({ connectionString, ssl: process.env.TEST_DATABASE_SSL === 'true' });
    const person = async (name: string) => {
      const id = Number((await pool.query(`INSERT INTO users (email, name, provider, email_verified) VALUES ($1, $2, 'email', true) RETURNING id`,
        [`${run}-${name.toLowerCase()}@test.itemize`, name])).rows[0].id);
      tokens.set(id, await new JwtService().signAsync({ id }, { secret: process.env.JWT_SECRET, expiresIn: '30m' }));
      return id;
    };
    ownerId = await person('Rosa');
    partnerId = await person('Emil');
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(PG_POOL).useValue(pool)
      .overrideProvider(INVOICE_EMAIL_PROVIDER).useValue(mail)
      .overrideProvider(INVOICE_PDF_RENDERER).useValue({ render: async () => Buffer.from('%PDF-1.4 stands in') })
      .compile();
    app = moduleRef.createNestApplication<NestExpressApplication>({ bodyParser: false, logger: false });
    configureApp(app);
    await app.init();
  }, 60000);

  beforeEach(async () => {
    mail.send.mockReset().mockImplementation(async () => ({ kind: 'accepted', providerId: `${run}-mail-${++count}` }));
    organizationId = await organization();
  });

  afterAll(async () => {
    if (pool) {
      await pool.query('DELETE FROM organizations WHERE id = ANY($1::int[])', [organizations]);
      await pool.query('DELETE FROM users WHERE id = ANY($1::int[])', [[ownerId, partnerId].filter(Boolean)]);
    }
    if (app) await app.close();
  });

  describe('an invoice that is cancelled', () => {
    /** Everything that says what is still to come in, in this business. */
    const asked = async () => {
      const { moneyDesk, dashboardAnalytics, ...lists } = await ask(`query {
        moneyDesk(customers: 50, drafts: 50) { totals { late currency owed } debtors { invoices { id } } }
        dashboardAnalytics { invoiceMetrics { pending overdue } }
        late: invoices(filter: { status: "overdue" }) { nodes { id } }
        unpaid: invoices(filter: { status: "unpaid" }) { nodes { id } }
      }`);
      return {
        totals: moneyDesk.totals,
        debtors: moneyDesk.debtors.flatMap((debtor: { invoices: { id: number }[] }) => debtor.invoices.map(({ id }) => id)),
        metrics: dashboardAnalytics.invoiceMetrics,
        late: lists.late.nodes.map(({ id }: { id: number }) => id),
        unpaid: lists.unpaid.nodes.map(({ id }: { id: number }) => id).sort((a: number, b: number) => a - b),
        sums: (await app.get(InvoicesRepository).statusSummary(organizationId)).map(({ status, amount }) => `${status} ${amount}`),
      };
    };
    const NOTHING = { totals: [], debtors: [], metrics: { pending: 0, overdue: 0 }, late: [], unpaid: [], sums: [] };

    it('asks for nothing any more, anywhere, and keeps its number and its payments', async () => {
      const id = await invoice(1500, { due: -12 });
      const paymentId = await record(id, '500', { notes: 'Deposit, check 1041' });
      expect(await asked()).toMatchObject({
        totals: [{ late: true, currency: 'USD', owed: '1000.00' }], debtors: [id], metrics: { pending: 0, overdue: 1 }, late: [id], unpaid: [id], sums: ['overdue 1000.00'],
      });
      const { invoiceNumber } = await show(id);

      const after = await cancel(id);
      expect(after).toEqual({
        id, invoiceNumber, status: 'cancelled', total: '1500.00', amountPaid: '500.00', amountRefunded: '0.00', amountDue: '0.00',
        paidAt: null, cancelledAt: expect.any(String), cancelledByName: 'Rosa', deletable: false,
        payments: [{ id: paymentId, amount: '500.00', status: 'succeeded', notes: 'Deposit, check 1041', cancelledAt: null, cancelledByName: null }],
      });
      expect(await asked()).toEqual(NOTHING);
      expect(await lateTonight()).toEqual([]);
      expect((await stored(id)).status).toBe('cancelled');
      expect((await ask('query { invoices(filter: { status: "cancelled" }) { nodes { id amountDue } } }')).invoices.nodes).toEqual([{ id, amountDue: '0.00' }]);
      // Nothing was given back by it: the 500 that came in still counts as money that came in.
      expect((await ask('query { dashboardAnalytics { invoiceMetrics { paidThisMonth } } }')).dashboardAnalytics.invoiceMetrics.paidThisMonth).toBe(500);
    });

    it('is cancelled once, by whoever was first, also when two do it at the same moment', async () => {
      const id = await invoice(300);
      const both = await Promise.all([cancel(id), cancel(id, partnerId)]);
      expect(both[0].cancelledByName).toBe(both[1].cancelledByName);
      const first = await stored(id);
      expect(await cancel(id, partnerId)).toEqual(await cancel(id));
      expect(await stored(id)).toEqual(first);
    });

    it('is refused for a draft and for what is paid or refunded, and says why', async () => {
      const at = async (status: string) => {
        const id = await invoice(200);
        await pool.query(`UPDATE invoices SET status = $2::varchar, sent_at = CASE WHEN $2::varchar <> 'draft' THEN sent_at END WHERE id = $1`, [id, status]);
        const { invoiceNumber } = await show(id);
        const { message, ...rest } = await refused(CANCEL, { id });
        expect(rest).toEqual({ code: 'CONFLICT', reason: 'INVOICE_NOT_CANCELLABLE' });
        expect((await stored(id)).status).toBe(status);
        return message.replace(invoiceNumber, 'It');
      };
      expect(await at('draft')).toBe('It was never sent, so there is nothing to cancel. Delete it instead');
      expect(await at('paid')).toBe('It is paid, so there is nothing to cancel');
      expect(await at('refunded')).toBe('It is refunded, so there is nothing to cancel');
    });

    it('is not for somebody who may only look, nor for another business', async () => {
      const id = await invoice(200);
      const elsewhere = await organization();
      expect(await refused(CANCEL, { id }, ownerId, elsewhere)).toMatchObject({ code: 'NOT_FOUND' });
      expect(await refused(REOPEN, { id }, ownerId, elsewhere)).toMatchObject({ code: 'NOT_FOUND' });
      const paymentId = await record(id, '50');
      expect(await refused(MISTAKE, { id: paymentId }, ownerId, elsewhere)).toMatchObject({ code: 'NOT_FOUND' });
      await pool.query(`UPDATE organization_members SET role = 'viewer' WHERE organization_id = $1 AND user_id = $2`, [organizationId, partnerId]);
      const attempts = [[CANCEL, id], [REOPEN, id], [MISTAKE, paymentId], [DELETE, id]] as const;
      const look = () => Promise.all(attempts.map(([query, target]) => refused(query, { id: target }, partnerId)));
      const no = { message: 'You can look at this workspace, but not change it', code: 'FORBIDDEN', reason: 'READ_ONLY_MEMBER' };
      expect(await look()).toEqual([no, no, no, no]);
      // The same in a workspace that is new enough to have the launch policy, which lets every member stop and remove things.
      const capabilities = process.env.ITEMIZE_DEFAULT_CAPABILITIES;
      await pool.query('UPDATE organizations SET launch_legacy = false WHERE id = $1', [organizationId]);
      process.env.ITEMIZE_DEFAULT_CAPABILITIES = 'private,settings,crm,estimates,invoices,manualPayments';
      try {
        expect((await look()).map(({ code }) => code)).toEqual(['FORBIDDEN', 'FORBIDDEN', 'FORBIDDEN', 'FORBIDDEN']);
        expect(await stored(id)).toMatchObject({ status: 'partial', amount_paid: '50.00' });
        // Everybody else can, there as well.
        expect((await mistake(paymentId)).invoice.status).toBe('sent');
        expect((await cancel(id)).status).toBe('cancelled');
        expect((await reopen(id)).status).toBe('sent');
      } finally {
        if (capabilities === undefined) delete process.env.ITEMIZE_DEFAULT_CAPABILITIES;
        else process.env.ITEMIZE_DEFAULT_CAPABILITIES = capabilities;
      }
    });

    it('takes no payment by hand until it is open again, so a full one can\'t turn it into a paid one', async () => {
      const id = await invoice(200);
      await cancel(id);
      const { invoiceNumber } = await show(id);
      const input = { amount: '200', paymentMethod: 'CASH' };
      expect(await refused(RECORD, { id, input, key: randomUUID() })).toEqual({
        message: `${invoiceNumber} is cancelled. Open it again first, then record the payment`, code: 'CONFLICT', reason: 'INVOICE_CANCELLED',
      });
      expect(await show(id)).toMatchObject({ status: 'cancelled', amountPaid: '0.00', payments: [] });
      await reopen(id);
      await record(id, '200');
      expect(await show(id)).toMatchObject({ status: 'paid', amountPaid: '200.00', amountDue: '0.00' });
    });

    it('tells the customer so on their link, and asks them for nothing', async () => {
      const id = await invoice(552, { due: -3 });
      const pages = app.get(InvoicePaymentPageService);
      const { url } = await pages.issue({ organizationId, invoiceId: id, deliveryId: null, requestKey: randomUUID(), amountDue: '552.00', currency: 'USD' });
      const token = url.split('/').pop() as string;
      await cancel(id);
      expect(await pages.open(token)).toMatchObject({ state: 'cancelled', invoice: { total: '552.00', amountDue: '0.00' } });
      await reopen(id);
      expect(await pages.open(token)).toMatchObject({ state: 'due_no_card', invoice: { amountDue: '552.00' } });
    });

    describe('its emails', () => {
      const SEND = `mutation($id: Int!, $input: SendInvoiceInput!) { sendInvoice(id: $id, input: $input) { emailSent status deliveryId } }`;
      const again = (key = randomUUID()) => ({ subject: 'Reminder', message: 'Hello', ccEmails: [], includePaymentLink: false, resend: true, idempotencyKey: key });
      const waiting = async (id: number, status: string, lease: string | null = null) => Number((await pool.query(
        `INSERT INTO invoice_email_deliveries (organization_id, invoice_id, idempotency_key, recipient_email, subject, payload, status, next_attempt_at, lease_expires_at, attempt_count)
         VALUES ($1, $2, $3, 'dana@reyes.test', 'Reminder', $4, $5, to_timestamp(0), NOW() + $6::interval, 1) RETURNING id`,
        [organizationId, id, randomUUID(), JSON.stringify({ subject: 'Reminder', message: 'Hello', ccEmails: [], includePaymentLink: false, resend: true, invoice: { invoice_number: 'C', items: [] }, settings: {} }), status, lease])).rows[0].id);
      const state = async (delivery: number) => (await pool.query('SELECT status FROM invoice_email_deliveries WHERE id = $1', [delivery])).rows[0].status;
      const deliveries = () => app.get(InvoiceEmailDeliveryService);

      it('don\'t go out when they still waited, and count as no fault', async () => {
        const [queued, retry, stuck] = [await invoice(10), await invoice(20), await invoice(30)];
        const ids = [await waiting(queued, 'queued'), await waiting(retry, 'retry'), await waiting(stuck, 'processing', '-1 minute')];
        for (const id of [queued, retry, stuck]) await cancel(id);
        await deliveries().runDue(100);
        expect(mail.send).not.toHaveBeenCalled();
        expect(await Promise.all(ids.map(state))).toEqual(['cancelled', 'cancelled', 'cancelled']);
        const before = process.env.INVOICE_EMAIL_RECOVERY_ENABLED;
        process.env.INVOICE_EMAIL_RECOVERY_ENABLED = 'true';
        try {
          await saveHeartbeats(pool);
          const worker = (await workerSummaries(pool)).find(({ owner }) => owner === 'INVOICE_EMAIL_RECOVERY_ENABLED');
          expect(worker).toMatchObject({ due: null, held: 0, dead: 0, expired: 0 });
        } finally {
          if (before === undefined) delete process.env.INVOICE_EMAIL_RECOVERY_ENABLED; else process.env.INVOICE_EMAIL_RECOVERY_ENABLED = before;
        }
      });

      it('that were on their way are told as sent, and no new one can be written until it is open again', async () => {
        const id = await invoice(80);
        mail.send.mockImplementationOnce(async () => {
          await cancel(id);
          return { kind: 'accepted', providerId: `${run}-mail-late` };
        });
        const { sendInvoice } = await ask(SEND, { id, input: again() });
        expect(sendInvoice).toMatchObject({ emailSent: true, status: 'SENT' });
        expect((await stored(id)).status).toBe('cancelled');
        expect((await refused(SEND, { id, input: again() })).code).toBe('CONFLICT');
        expect(mail.send).toHaveBeenCalledTimes(1);
        await reopen(id);
        expect((await ask(SEND, { id, input: again() })).sendInvoice.emailSent).toBe(true);
      });
    });

    describe('and opened again', () => {
      it.each([
        ['sent', { due: 5 }, null, '900.00'],
        ['viewed', { due: 5, viewed: true, status: 'viewed' }, null, '900.00'],
        ['partial', { due: 0 }, '400', '500.00'],
        ['overdue', { due: -1 }, null, '900.00'],
        ['overdue', { due: -30, viewed: true, status: 'viewed' }, '400', '500.00'],
      ])('is %s again: %j, paid %s', async (status, setup, paid, due) => {
        const id = await invoice(900, setup);
        if (paid) await record(id, paid);
        await lateTonight();
        const { cancelledAt: _at, cancelledByName: _by, ...before } = await show(id);
        await cancel(id);
        const { cancelledAt, cancelledByName, ...after } = await reopen(id);
        expect(after).toEqual(before);
        expect(after).toMatchObject({ status, amountDue: due });
        expect([cancelledAt, cancelledByName]).toEqual([null, null]);
        // Pressed once more it changes nothing, and it can be cancelled again.
        expect(await reopen(id)).toEqual(await show(id));
        expect((await cancel(id)).status).toBe('cancelled');
      });

      it('is late when its day passed while it was cancelled, and is told so by the nightly job only once', async () => {
        const id = await invoice(70, { due: 0 });
        await cancel(id);
        await pool.query('UPDATE invoices SET due_date = due_date - 9 WHERE id = $1', [id]);
        expect((await reopen(id)).status).toBe('overdue');
        expect(await lateTonight()).toEqual([]);
      });

      it('keeps what an older invoice was paid without a payment on record', async () => {
        const id = await invoice(600);
        await pool.query(`UPDATE invoices SET amount_paid = 150, amount_due = 450, status = 'partial' WHERE id = $1`, [id]);
        await cancel(id);
        expect(await reopen(id)).toMatchObject({ status: 'partial', amountPaid: '150.00', amountDue: '450.00' });
      });
    });

    it('can be deleted only if it never had a payment, and a sent one can\'t at all', async () => {
      const [sent, off, deposit, taken] = [await invoice(100), await invoice(100), await invoice(100), await invoice(100)];
      await record(deposit, '40');
      const paymentId = await record(taken, '40');
      await mistake(paymentId);
      expect(await show(taken)).toMatchObject({ status: 'sent', amountPaid: '0.00', amountDue: '100.00', deletable: false });
      expect(await refused(DELETE, { id: sent })).toMatchObject({ code: 'CONFLICT', reason: 'INVOICE_WAS_SENT' });
      // It had a payment once, whatever became of it since.
      expect(await refused(DELETE, { id: taken })).toMatchObject({ code: 'CONFLICT', reason: 'INVOICE_HAS_PAYMENT' });
      for (const id of [off, deposit, taken]) await cancel(id);
      expect(await Promise.all([off, deposit, taken].map(async (id) => (await show(id)).deletable))).toEqual([true, false, false]);
      expect((await ask(DELETE, { id: off })).deleteInvoice.success).toBe(true);
      for (const id of [deposit, taken]) {
        expect(await refused(DELETE, { id })).toMatchObject({ code: 'CONFLICT', reason: 'INVOICE_HAS_PAYMENT' });
        expect((await stored(id)).status).toBe('cancelled');
      }
    });
  });

  it('looks at each invoice by itself when several are deleted at once', async () => {
    const [draft, sent, off, paid] = [await invoice(10, { status: 'draft' }), await invoice(20), await invoice(30), await invoice(40)];
    await cancel(off);
    await record(paid, '40');
    const answers = await Promise.all([draft, sent, off, paid].map((id) => send(DELETE, { id })));
    expect(answers.map(({ data, errors }) => errors?.[0].extensions.reason ?? data.deleteInvoice.success))
      .toEqual([true, 'INVOICE_WAS_SENT', true, 'INVOICE_HAS_PAYMENT']);
    const left = async () => (await pool.query('SELECT id FROM invoices WHERE organization_id = $1 ORDER BY id', [organizationId])).rows.map(({ id }) => Number(id));
    expect(await left()).toEqual([sent, paid]);
    // The same in one request: it stops at the first one that has to stay.
    const another = await invoice(50, { status: 'draft' });
    const { errors } = await send(`mutation($a: Int!, $b: Int!, $c: Int!) {
      a: deleteInvoice(id: $a) { success } b: deleteInvoice(id: $b) { success } c: deleteInvoice(id: $c) { success } }`, { a: another, b: sent, c: paid });
    expect(errors.map(({ path, extensions }: { path: string[]; extensions: { reason: string } }) => [path[0], extensions.reason])).toEqual([['b', 'INVOICE_WAS_SENT']]);
    expect(await left()).toEqual([sent, paid]);
  });

  describe('a payment entered by mistake', () => {
    /** Every place that adds up or lists payments, read the way the app reads it. */
    const everywhere = async (invoiceId: number, contactId: number, token: string) => {
      const data = await ask(`query($contact: Int!, $invoice: Int!) {
        dashboardAnalytics { invoiceMetrics { pending overdue paidThisMonth } }
        moneyDesk(customers: 50, drafts: 50) { totals { late owed } }
        paymentOverview(period: LAST_30_DAYS) { currencies { grossAmount grossCount netAmount failedAmount inProgressAmount } }
        revenueFlow(period: LAST_30_DAYS) { currencies { summary { grossReceived settledPayments netReceived } buckets { grossReceived } methods { paymentMethod grossReceived } } }
        allTime: revenueFlow(period: ALL_TIME) { startAt currencies { currency } }
        revenueTrends(period: MONTHS_6) { currencies { summary { totalCollectedRevenue totalPayments } } }
        contactProfile(contactId: $contact) { payments { total nodes { amount } } }
        succeeded: payments(status: SUCCEEDED) { nodes { id } }
        invoice(id: $invoice) { status amountPaid amountDue paidAt }
        invoices { nodes { id status amountPaid amountDue } }
        moneyDocumentSuggestions(query: "C-") { entityType }
      }`, { contact: contactId, invoice: invoiceId });
      const { state, invoice: page } = await app.get(InvoicePaymentPageService).open(token);
      const own = JSON.stringify((await app.get(AccountDataExportRepository).exportForUser(ownerId)))
        .match(/"payments": ?(\[[^\]]*\])/g) ?? [];
      return {
        ...data,
        moneyDocumentSuggestions: data.moneyDocumentSuggestions.filter(({ entityType }: { entityType: string }) => entityType === 'payment'),
        sums: await app.get(InvoicesRepository).statusSummary(organizationId),
        customer: { state, ...page },
        export: own.filter((list) => !/\[\]$/.test(list)).length,
      };
    };

    it('counts nowhere, and its invoice is what it was, late again', async () => {
      const contactId = await contact();
      const id = await invoice(1000, { due: -8, contactId });
      const { url } = await app.get(InvoicePaymentPageService)
        .issue({ organizationId, invoiceId: id, deliveryId: null, requestKey: randomUUID(), amountDue: '1000.00', currency: 'USD' });
      const token = url.split('/').pop() as string;
      await lateTonight();
      const before = await everywhere(id, contactId, token);
      const paymentId = await record(id, '1000', { notes: 'Check 88' });
      const during = await everywhere(id, contactId, token);
      // Each of them did see the payment, so that they are the same again below says something.
      for (const key of Object.keys(before) as (keyof typeof before)[]) expect([key, during[key]]).not.toEqual([key, before[key]]);
      expect(during.invoice.status).toBe('paid');

      expect(await mistake(paymentId)).toEqual({
        payment: { id: paymentId, status: 'CANCELLED', amount: '1000.00', refundableAmount: '0.00', cancelledAt: expect.any(String), cancelledByName: 'Rosa' },
        invoice: { amountPaid: '0.00', amountDue: '1000.00', status: 'overdue' },
      });
      expect(await everywhere(id, contactId, token)).toEqual(before);

      // It is still there to be seen, with who and when.
      const line = { id: paymentId, amount: '1000.00', cancelledAt: expect.any(String), cancelledByName: 'Rosa' };
      expect((await show(id)).payments).toEqual([{ ...line, status: 'cancelled', notes: 'Check 88' }]);
      expect((await ask('query { payments(status: CANCELLED) { nodes { id amount cancelledAt cancelledByName } } }')).payments.nodes).toEqual([line]);
      const own = JSON.stringify(await app.get(AccountDataExportRepository).exportForUser(ownerId));
      expect(own).toContain('"payments_entered_by_mistake":[{"id":' + paymentId);
      // And the right one can be written down afterwards.
      await record(id, '1000');
      expect((await stored(id)).status).toBe('paid');
    });

    it.each([
      ['sent', { due: 5 }], ['viewed', { due: 5, viewed: true }], ['overdue', { due: -2 }], ['draft', { due: 5, status: 'draft' }],
    ])('leaves the invoice %s, as it was before, with no payment day', async (status, setup) => {
      const id = await invoice(250, setup);
      const paymentId = await record(id, '250');
      expect(await stored(id)).toMatchObject({ status: 'paid', paid_at: expect.any(Date) });
      await mistake(paymentId);
      expect(await stored(id)).toMatchObject({ status, amount_paid: '0.00', amount_due: '250.00', paid_at: null });
    });

    it('leaves the other payments of the invoice alone, and the older sum nobody has a payment for', async () => {
      const id = await invoice(1000);
      await pool.query(`UPDATE invoices SET amount_paid = 100, amount_due = 900, status = 'partial' WHERE id = $1`, [id]);
      await record(id, '300', { paymentDate: '2026-11-02' });
      const twice = await record(id, '600');
      expect(await stored(id)).toMatchObject({ status: 'paid', amount_paid: '1000.00' });
      await mistake(twice);
      expect(await stored(id)).toMatchObject({ status: 'partial', amount_paid: '400.00', amount_due: '600.00', paid_at: null });
    });

    it('counts once, pressed twice and by two people at the same moment, and keeps who was first', async () => {
      const id = await invoice(900);
      await record(id, '300');
      const wrong = await record(id, '300');
      const [one, two] = await Promise.all([mistake(wrong), mistake(wrong, partnerId)]);
      expect(one.payment).toEqual(two.payment);
      expect(await stored(id)).toMatchObject({ status: 'partial', amount_paid: '300.00', amount_due: '600.00' });
      expect((await mistake(wrong, partnerId)).payment).toEqual(one.payment);
      expect(await stored(id)).toMatchObject({ status: 'partial', amount_paid: '300.00', amount_due: '600.00' });
    });

    it('is never a card payment, and never one that failed', async () => {
      const id = await invoice(900);
      const card = await record(id, '100', { paymentMethod: 'STRIPE' });
      const linked = await record(id, '100');
      await pool.query('UPDATE payments SET stripe_payment_intent_id = $2 WHERE id = $1', [linked, `pi_${run}`]);
      for (const paymentId of [card, linked]) {
        expect(await refused(MISTAKE, { id: paymentId })).toEqual({
          message: 'A card payment came in through Stripe, so it can only be refunded', code: 'CONFLICT', reason: 'PAYMENT_BY_CARD',
        });
      }
      const failed = await record(id, '100');
      await pool.query(`UPDATE payments SET status = 'failed' WHERE id = $1`, [failed]);
      expect(await refused(MISTAKE, { id: failed })).toMatchObject({ code: 'CONFLICT', reason: 'PAYMENT_NOT_COUNTED' });
      expect(await stored(id)).toMatchObject({ status: 'partial', amount_paid: '300.00' });
    });

    it('stops what was to follow the payment, and the real one starts it again', async () => {
      const waiting = async (id: number) => Number((await pool.query(
        `SELECT COUNT(*) FROM workflow_triggers WHERE organization_id = $1 AND event_key = $2 AND status = 'queued'`, [organizationId, `domain:invoice_paid:${id}`])).rows[0].count);
      const id = await invoice(120);
      const paymentId = await record(id, '120');
      expect(await waiting(id)).toBe(1);
      await mistake(paymentId);
      expect(await waiting(id)).toBe(0);
      await record(id, '120');
      expect(await waiting(id)).toBe(1);
    });

    it('leaves a cancelled invoice cancelled, with what is left on it', async () => {
      const id = await invoice(800, { due: -4 });
      await record(id, '100');
      const wrong = await record(id, '200');
      await cancel(id);
      expect((await mistake(wrong)).invoice).toEqual({ amountPaid: '100.00', amountDue: '0.00', status: 'cancelled' });
      expect(await reopen(id)).toMatchObject({ status: 'overdue', amountPaid: '100.00', amountDue: '700.00' });
    });

    it('can be one that belongs to no invoice', async () => {
      const { recordPayment } = await ask(`mutation($input: RecordPaymentInput!, $key: String!) { recordPayment(input: $input, idempotencyKey: $key) { payment { id } } }`,
        { input: { contactId: await contact(), amount: '75', paymentMethod: 'CASH' }, key: randomUUID() });
      expect(await mistake(recordPayment.payment.id)).toMatchObject({ payment: { status: 'CANCELLED' }, invoice: null });
      // Not even an empty row for its currency is left.
      expect((await ask('query { paymentOverview(period: LAST_30_DAYS) { currencies { grossAmount } } }')).paymentOverview.currencies).toEqual([]);
    });
  });

  it('only adds to the database: running the migration again changes nothing', async () => {
    const id = await invoice(100);
    await cancel(id);
    const before = await stored(id);
    await runInvoiceCancelMigration(pool);
    expect(await stored(id)).toEqual(before);
    await expect(pool.query(`UPDATE invoice_email_deliveries SET status = 'nonsense' WHERE FALSE`)).resolves.toBeDefined();
    const { rows } = await pool.query(`SELECT pg_get_constraintdef(oid) AS rule FROM pg_constraint WHERE conname = 'invoice_email_deliveries_status_check'`);
    expect(rows).toHaveLength(1);
    expect(rows[0].rule).toContain('cancelled');
  });
});
