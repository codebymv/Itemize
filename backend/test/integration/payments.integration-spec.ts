import { randomUUID } from 'node:crypto';
import { JwtService } from '@nestjs/jwt';
import { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import { Pool } from 'pg';
import request from 'supertest';
import { AppModule } from '../../src/app.module';
import { configureApp } from '../../src/configure-app';
import { PG_POOL } from '../../src/database/database.module';
import { creditInvoice, settleInvoice } from '../../src/common/invoice-balance';
import { PaymentsRepository } from '../../src/payments/payments.repository';
import { PaymentPeriod } from '../../src/payments/payment.types';

const { runInvoicePaidDayMigration } = require('../../../db/src/db_invoice_paid_day_migrations');

describe('Payment history GraphQL PostgreSQL contract', () => {
  let app: NestExpressApplication;
  let pool: Pool;
  let memberId: number;
  let outsiderId: number;
  let organizationId: number;
  let outsiderOrganizationId: number;
  let memberToken: string;
  let outsiderToken: string;
  let contactId: number;
  let invoiceId: number;
  const jwt = new JwtService();

  beforeAll(async () => {
    const connectionString = process.env.TEST_DATABASE_URL;
    if (!connectionString) {
      throw new Error('TEST_DATABASE_URL is required for payment tests');
    }
    process.env.JWT_SECRET ||= 'docker-integration-test-secret';
    process.env.DATABASE_URL ||= 'postgresql://unused/test';
    pool = new Pool({ connectionString });
    const suffix = `${Date.now()}-${process.pid}`;
    const users = await pool.query<{ id: number }>(
      `INSERT INTO users (email, name, provider, email_verified)
       VALUES ($1, 'Payment Member', 'email', true),
              ($2, 'Payment Outsider', 'email', true)
       RETURNING id`,
      [`payment-member-${suffix}@test.itemize`, `payment-outsider-${suffix}@test.itemize`],
    );
    [memberId, outsiderId] = users.rows.map((row) => Number(row.id));
    const organizations = await pool.query<{ id: number }>(
      `INSERT INTO organizations (name, slug)
       VALUES ('Payment Primary', $1), ('Payment Other', $2)
       RETURNING id`,
      [`payment-primary-${suffix}`, `payment-other-${suffix}`],
    );
    [organizationId, outsiderOrganizationId] = organizations.rows.map((row) =>
      Number(row.id),
    );
    await pool.query(
      `INSERT INTO organization_members (organization_id, user_id, role, joined_at)
       VALUES ($1, $3, 'owner', NOW()), ($2, $4, 'owner', NOW())`,
      [organizationId, outsiderOrganizationId, memberId, outsiderId],
    );
    await pool.query(
      `UPDATE users SET default_organization_id = CASE id
         WHEN $3 THEN $1 WHEN $4 THEN $2 ELSE default_organization_id END
       WHERE id = ANY($5::int[])`,
      [
        organizationId,
        outsiderOrganizationId,
        memberId,
        outsiderId,
        [memberId, outsiderId],
      ],
    );
    const contact = await pool.query<{ id: number }>(
      `INSERT INTO contacts (organization_id, first_name, last_name, email)
       VALUES ($1, 'Ada', 'Lovelace', $2) RETURNING id`,
      [organizationId, `ada-${suffix}@test.itemize`],
    );
    contactId = Number(contact.rows[0].id);
    const invoice = await pool.query<{ id: number }>(
      `INSERT INTO invoices (
         organization_id, invoice_number, customer_name, contact_id,
         issue_date, due_date, subtotal, total, amount_due, currency, status
       ) VALUES (
         $1, $2, 'Fallback Name', $3, CURRENT_DATE, CURRENT_DATE + 30,
         100, 100, 100, 'USD', 'sent'
       )
       RETURNING id`,
      [organizationId, `INV-${suffix}`, contactId],
    );
    invoiceId = Number(invoice.rows[0].id);
    await pool.query(
      `INSERT INTO payments (
         organization_id, invoice_id, contact_id, amount, currency,
         payment_method, status, paid_at, created_at
       ) VALUES
         ($1, $2, $3, 10.50, 'USD', 'card', 'succeeded', NOW(), NOW() - INTERVAL '1 minute'),
         ($1, $2, $3, 20.25, 'USD', 'bank_transfer', 'pending', NULL, NOW())`,
      [organizationId, invoiceId, contactId],
    );
    await pool.query(
       `INSERT INTO payments (
          organization_id, amount, currency, payment_method, status, paid_at
        ) VALUES ($1, 999, 'USD', 'cash', 'succeeded', NOW())`,
      [outsiderOrganizationId],
    );
    memberToken = await jwt.signAsync(
      { id: memberId },
      { secret: process.env.JWT_SECRET, expiresIn: '15m' },
    );
    outsiderToken = await jwt.signAsync(
      { id: outsiderId },
      { secret: process.env.JWT_SECRET, expiresIn: '15m' },
    );
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(PG_POOL)
      .useValue(pool)
      .compile();
    app = moduleRef.createNestApplication<NestExpressApplication>({
      bodyParser: false,
      logger: false,
    });
    configureApp(app);
    await app.init();
  });

  afterAll(async () => {
    if (pool && (organizationId || outsiderOrganizationId)) {
      await pool.query('DELETE FROM organizations WHERE id = ANY($1::int[])', [
        [organizationId, outsiderOrganizationId].filter(Boolean),
      ]);
    }
    if (pool && (memberId || outsiderId)) {
      await pool.query('DELETE FROM users WHERE id = ANY($1::int[])', [
        [memberId, outsiderId].filter(Boolean),
      ]);
    }
    if (app) await app.close();
  });

  const query = (token: string, orgId: number, variables = {}) =>
    request(app.getHttpServer())
      .post('/graphql')
      .set('Cookie', `itemize_auth=${token}`)
      .set('x-organization-id', String(orgId))
      .send({
        query: `query Payments(
          $page: PageInput,
          $period: PaymentPeriod,
          $status: PaymentStatus,
          $paymentMethod: PaymentMethod,
          $search: String
        ) {
          payments(
            page: $page,
            period: $period,
            status: $status,
            paymentMethod: $paymentMethod,
            search: $search
          ) {
            nodes {
              id organizationId invoiceNumber contactName amount currency
              paymentMethod status paidAt createdAt
            }
            pageInfo { page pageSize total totalPages }
          }
        }`,
        variables,
      });

  const overview = (token: string, orgId: number, period = 'ALL_TIME') =>
    request(app.getHttpServer())
      .post('/graphql')
      .set('Cookie', `itemize_auth=${token}`)
      .set('x-organization-id', String(orgId))
      .send({
        query: `query PaymentOverview($period: PaymentPeriod!) {
          paymentOverview(period: $period) {
            period startAt endAt timeZone
            currencies {
              currency failedAmount failedCount grossAmount grossCount
              inProgressAmount inProgressCount refundedAmount refundedCount netAmount
            }
          }
        }`,
        variables: { period },
      });

  const revenueFlow = (token: string, orgId: number, period = 'ALL_TIME') =>
    request(app.getHttpServer())
      .post('/graphql')
      .set('Cookie', `itemize_auth=${token}`)
      .set('x-organization-id', String(orgId))
      .send({
        query: `query RevenueFlow($period: PaymentPeriod!) {
          revenueFlow(period: $period) {
            period startAt endAt timeZone bucketUnit
            currencies {
              currency
              summary {
                bookedSales bookedDeals failedAmount failedCount
                grossReceived settledPayments inProgressAmount inProgressCount
                refunds refundedPayments netReceived
              }
              buckets {
                startAt bookedSales bookedDeals grossReceived settledPayments
                refunds refundedPayments netReceived
              }
              methods {
                paymentMethod grossReceived settledPayments
                refunds refundedPayments netReceived
              }
            }
          }
        }`,
        variables: { period },
      });

  const mutate = (
    token: string,
    orgId: number,
    document: string,
    variables: Record<string, unknown>,
    csrf = true,
  ) => {
    const call = request(app.getHttpServer())
      .post('/graphql')
      .set(
        'Cookie',
        csrf
          ? `itemize_auth=${token}; csrf-token=payment-csrf`
          : `itemize_auth=${token}`,
      )
      .set('x-organization-id', String(orgId));
    if (csrf) call.set('x-csrf-token', 'payment-csrf');
    return call.send({ query: document, variables });
  };

  const paymentFields = `
    payment {
      id organizationId invoiceId contactId amount currency
      paymentMethod status notes paidAt
    }
    invoice { amountPaid amountDue status }
  `;

  it('returns deterministic tenant-scoped history and joined display fields', async () => {
    const response = await query(memberToken, organizationId, {
      page: { page: 1, pageSize: 10 },
    }).expect(200);
    expect(response.body.errors).toBeUndefined();
    expect(response.body.data.payments.pageInfo.total).toBe(2);
    expect(response.body.data.payments.nodes).toMatchObject([
      {
        organizationId,
        contactName: 'Ada Lovelace',
        amount: '20.25',
        paymentMethod: 'BANK_TRANSFER',
        status: 'PENDING',
      },
      {
        organizationId,
        invoiceNumber: expect.stringContaining('INV-'),
        amount: '10.50',
      },
    ]);
  });

  it('applies typed filters, bounded pages, and selected-tenant isolation', async () => {
    const filtered = await query(memberToken, organizationId, {
      period: 'ALL_TIME',
      status: 'SUCCEEDED',
      paymentMethod: 'CARD',
      search: 'Ada',
    }).expect(200);
    expect(filtered.body.data.payments.pageInfo.total).toBe(1);
    expect(filtered.body.data.payments.nodes[0].amount).toBe('10.50');

    const invalid = await query(memberToken, organizationId, {
      page: { page: 1, pageSize: 101 },
    }).expect(200);
    expect(invalid.body.errors[0].extensions.code).toBe('BAD_USER_INPUT');

    const outsider = await query(
      outsiderToken,
      outsiderOrganizationId,
    ).expect(200);
    expect(outsider.body.data.payments.pageInfo.total).toBe(1);
    expect(outsider.body.data.payments.nodes[0].amount).toBe('999.00');
  });

  it('uses each current organization zone and PostgreSQL local midnight, with UTC for invalid settings', async () => {
    const repository = app.get(PaymentsRepository);
    const updateZone = (id: number, zone: string) => pool.query(
      "UPDATE organizations SET settings = jsonb_build_object('timezone', $2::text) WHERE id = $1",
      [id, zone],
    );
    await updateZone(organizationId, 'America/Phoenix');
    await updateZone(outsiderOrganizationId, 'Asia/Kathmandu');
    for (const [id, zone] of [[organizationId, 'America/Phoenix'], [outsiderOrganizationId, 'Asia/Kathmandu']] as const) {
      const range = await repository.periodRange(id, PaymentPeriod.LAST_7_DAYS);
      expect(range.timeZone).toBe(zone);
      const { rows } = await pool.query(
        'SELECT (($1::timestamptz AT TIME ZONE $2)::date - 6)::timestamp AT TIME ZONE $2 AS expected',
        [range.endAt, zone],
      );
      expect(range.startAt).toEqual(rows[0].expected);
    }
    await updateZone(organizationId, 'America/New_York');
    expect((await repository.periodRange(organizationId, PaymentPeriod.LAST_30_DAYS)).timeZone).toBe('America/New_York');
    await updateZone(organizationId, 'Invalid/Zone');
    expect((await repository.periodRange(organizationId, PaymentPeriod.ALL_TIME)).timeZone).toBe('UTC');
    await pool.query("UPDATE organizations SET settings = '{}' WHERE id = ANY($1::int[])", [[organizationId, outsiderOrganizationId]]);
    expect((await repository.periodRange(organizationId, PaymentPeriod.ALL_TIME)).timeZone).toBe('UTC');
  });

  it('returns period metadata and currency-safe authoritative totals', async () => {
    const response = await overview(memberToken, organizationId).expect(200);
    expect(response.body.errors).toBeUndefined();
    expect(response.body.data.paymentOverview).toMatchObject({
      period: 'ALL_TIME',
      timeZone: expect.any(String),
      startAt: null,
      currencies: [{
        currency: 'USD',
        failedAmount: '0.00',
        failedCount: 0,
        grossAmount: '10.50',
        grossCount: 1,
        inProgressAmount: '20.25',
        inProgressCount: 1,
        refundedAmount: '0.00',
        refundedCount: 0,
        netAmount: '10.50',
      }],
    });
  });

  it('returns zero-filled revenue buckets and reconciled payment methods', async () => {
    const response = await revenueFlow(memberToken, organizationId).expect(200);
    expect(response.body.errors).toBeUndefined();
    const flow = response.body.data.revenueFlow;
    expect(flow).toMatchObject({
      period: 'ALL_TIME',
      timeZone: expect.any(String),
      bucketUnit: expect.any(String),
      currencies: [{
        currency: 'USD',
        summary: {
          bookedSales: '0.00',
          bookedDeals: 0,
          failedAmount: '0.00',
          failedCount: 0,
          grossReceived: '10.50',
          settledPayments: 1,
          inProgressAmount: '20.25',
          inProgressCount: 1,
          refunds: '0.00',
          refundedPayments: 0,
          netReceived: '10.50',
        },
        methods: [{
          paymentMethod: 'CARD',
          grossReceived: '10.50',
          settledPayments: 1,
          refunds: '0.00',
          refundedPayments: 0,
          netReceived: '10.50',
        }],
      }],
    });
    expect(flow.startAt).toEqual(expect.any(String));
    expect(flow.endAt).toEqual(expect.any(String));
    expect(flow.currencies[0].buckets.length).toBeGreaterThan(0);
    expect(flow.currencies[0].buckets.reduce(
      (total: number, bucket: { grossReceived: string }) => total + Number(bucket.grossReceived),
      0,
    )).toBe(10.5);
  });

  it('records standalone and linked payments with validation and CSRF', async () => {
    const standalone = await mutate(
      memberToken,
      organizationId,
      `mutation Record($input: RecordPaymentInput!, $key: String!) {
        recordPayment(input: $input, idempotencyKey: $key) { ${paymentFields} }
      }`,
      {
        key: 'payment-record-standalone-0001',
        input: {
          contactId,
          amount: '12.34',
          currency: 'usd',
          paymentMethod: 'CHECK',
          status: 'PENDING',
          paymentDate: '2026-07-18',
          notes: ' Check 42 ',
        },
      },
    ).expect(200);
    expect(standalone.body.errors).toBeUndefined();
    expect(standalone.body.data.recordPayment).toMatchObject({
      payment: {
        organizationId,
        invoiceId: null,
        contactId,
        amount: '12.34',
        currency: 'USD',
        paymentMethod: 'CHECK',
        status: 'PENDING',
        notes: 'Check 42',
        paidAt: null,
      },
      invoice: null,
    });
    const standaloneReplay = await mutate(
      memberToken,
      organizationId,
      `mutation Record($input: RecordPaymentInput!, $key: String!) {
        recordPayment(input: $input, idempotencyKey: $key) { ${paymentFields} }
      }`,
      {
        key: 'payment-record-standalone-0001',
        input: {
          contactId,
          amount: '12.34',
          currency: 'usd',
          paymentMethod: 'CHECK',
          status: 'PENDING',
          paymentDate: '2026-07-18',
          notes: ' Check 42 ',
        },
      },
    ).expect(200);
    expect(standaloneReplay.body.errors).toBeUndefined();
    expect(standaloneReplay.body.data.recordPayment.payment.id)
      .toBe(standalone.body.data.recordPayment.payment.id);

    const failedLinked = await mutate(
      memberToken,
      organizationId,
      `mutation Record($input: RecordPaymentInput!, $key: String!) {
        recordPayment(input: $input, idempotencyKey: $key) { ${paymentFields} }
      }`,
      {
        key: 'payment-record-failed-0001',
        input: {
          invoiceId,
          amount: '5.00',
          paymentMethod: 'OTHER',
          status: 'FAILED',
        },
      },
    ).expect(200);
    expect(failedLinked.body.data.recordPayment.invoice).toBeNull();
    const unchanged = await pool.query<{
      amount_paid: string;
      amount_due: string;
      status: string;
    }>(
      `SELECT amount_paid, amount_due, status FROM invoices
       WHERE id = $1 AND organization_id = $2`,
      [invoiceId, organizationId],
    );
    expect(unchanged.rows[0]).toMatchObject({
      amount_paid: '0.00',
      amount_due: '100.00',
      status: 'sent',
    });

    const noCsrf = await mutate(
      memberToken,
      organizationId,
      `mutation Record($input: RecordPaymentInput!, $key: String!) {
        recordPayment(input: $input, idempotencyKey: $key) { payment { id } }
      }`,
      { key: 'payment-record-no-csrf-0001', input: { amount: '1.00' } },
      false,
    ).expect(200);
    expect(noCsrf.body.errors[0].extensions.code).toBe('FORBIDDEN');

    const foreignContact = await mutate(
      outsiderToken,
      outsiderOrganizationId,
      `mutation Record($input: RecordPaymentInput!, $key: String!) {
        recordPayment(input: $input, idempotencyKey: $key) { payment { id } }
      }`,
      {
        key: 'payment-record-foreign-contact-0001',
        input: { contactId, amount: '1.00' },
      },
    ).expect(200);
    expect(foreignContact.body.errors[0].extensions.code).toBe('NOT_FOUND');
  });

  it('coalesces concurrent payment retries and never recreates a missing result', async () => {
    const document = `mutation Record($input: RecordPaymentInput!, $key: String!) {
      recordPayment(input: $input, idempotencyKey: $key) { payment { id amount } }
    }`;
    const variables = {
      key: 'payment-record-concurrent-0001',
      input: { amount: '8.88', paymentMethod: 'CASH', status: 'PENDING' },
    };
    const [first, second] = await Promise.all([
      mutate(memberToken, organizationId, document, variables),
      mutate(memberToken, organizationId, document, variables),
    ]);
    expect(first.body.errors).toBeUndefined();
    expect(second.body.errors).toBeUndefined();
    expect(second.body.data.recordPayment.payment.id)
      .toBe(first.body.data.recordPayment.payment.id);
    const count = await pool.query<{ count: string }>(
      `SELECT COUNT(*) AS count FROM payments
       WHERE organization_id=$1 AND amount=8.88 AND invoice_id IS NULL`,
      [organizationId],
    );
    expect(Number(count.rows[0].count)).toBe(1);

    await pool.query(
      'DELETE FROM payments WHERE id=$1 AND organization_id=$2',
      [first.body.data.recordPayment.payment.id, organizationId],
    );
    const unavailable = await mutate(
      memberToken,
      organizationId,
      document,
      variables,
    ).expect(200);
    expect(unavailable.body.errors[0].extensions).toMatchObject({
      code: 'CONFLICT',
      reason: 'IDEMPOTENCY_RESULT_UNAVAILABLE',
    });
  });

  // The check dated January 1 has a day and no time. The card was charged at a moment.
  it.each([
    { zone: 'America/Phoenix', january: '9.00', december: '22.00' },
    { zone: 'Asia/Tokyo', january: '25.00', december: '6.00' },
    { zone: null, january: '25.00', december: '6.00' },
  ])('counts a payment dated by hand on that day in $zone, and a card payment at its moment', async ({ zone, january, december }) => {
    const repository = app.get(PaymentsRepository);
    const timeZone = zone ?? 'UTC';
    const { rows: [organization] } = await pool.query<{ id: number }>(
      `INSERT INTO organizations (name, slug, settings)
       VALUES ('Payment Days', $1, CASE WHEN $2::text IS NULL THEN '{}'::jsonb ELSE jsonb_build_object('timezone', $2::text) END) RETURNING id`,
      [`payment-days-${randomUUID()}`, zone]);
    try {
      const at = async (local: string) => (await pool.query<{ at: Date }>('SELECT $1::timestamp AT TIME ZONE $2 AS at', [local, timeZone])).rows[0].at;
      const pay = (amount: number, paidAt: Date, card = false) => pool.query(
        `INSERT INTO payments (organization_id, amount, currency, payment_method, status, paid_at, stripe_payment_intent_id)
         VALUES ($1, $2, 'USD', $3, 'succeeded', $4, $5)`,
        [organization.id, amount, card ? 'stripe' : 'check', paidAt, card ? `pi_${randomUUID()}` : null]);
      const written = (day: string) => new Date(`${day}T00:00:00.000Z`);
      await pay(1, written('2026-01-01'));
      await pay(2, written('2025-12-31'));
      await pay(4, await at('2025-12-31 23:30'), true);
      await pay(8, await at('2026-01-01 00:10'), true);
      // By chance on the second that a written day is kept as.
      await pay(16, written('2026-01-01'), true);

      const range = async (from: string, to: string, period = PaymentPeriod.LAST_12_MONTHS) =>
        ({ period, startAt: await at(from), endAt: await at(to), timeZone });
      const received = async (from: string, to: string) => {
        const asked = await range(from, to);
        const [sum] = await repository.overview(organization.id, asked);
        const flow = await repository.revenueFlow(organization.id, asked);
        const list = await repository.findPage(organization.id, { pageSize: 25, offset: 0, range: asked });
        const total = list.rows.reduce((whole, row) => whole + Number(row.amount), 0).toFixed(2);
        expect([flow.summaries[0].gross_received, flow.methods.reduce((whole, row) => whole + Number(row.gross_received), 0).toFixed(2), total])
          .toEqual([sum.gross_amount, sum.gross_amount, sum.gross_amount]);
        expect([Number(sum.gross_count), Number(flow.summaries[0].settled_payments), list.total]).toEqual(Array(3).fill(list.rows.length));
        return sum.gross_amount;
      };
      expect(await received('2026-01-01', '2026-02-01')).toBe(january);
      expect(await received('2025-12-01', '2026-01-01')).toBe(december);

      const chart = async (asked: Awaited<ReturnType<typeof range>> | (Omit<Awaited<ReturnType<typeof range>>, 'startAt'> & { startAt: null })) =>
        (await repository.revenueFlow(organization.id, asked)).buckets.map((bucket) => [bucket.start_at, bucket.gross_received]);
      expect(await chart(await range('2025-12-01', '2026-02-01'))).toEqual([[await at('2025-12-01'), december], [await at('2026-01-01'), january]]);
      // From the beginning: the earliest day is the 31st, and nothing stands before it.
      const all = await chart({ ...await range('2025-12-01', '2026-01-20', PaymentPeriod.ALL_TIME), startAt: null });
      expect(all.map(([day]) => day)).toEqual([await at('2025-12-31'), await at('2026-01-01')]);

      // Newest day first, as the list shows them.
      const order = (await repository.findPage(organization.id, { pageSize: 25, offset: 0, range: await range('2025-12-01', '2026-02-01') })).rows.map((row) => Number(row.amount));
      const inJanuary = (amount: number) => amount === 1 || amount === 8 || (amount === 16 && january === '25.00');
      expect(order.map(inJanuary)).toEqual([...order.map(inJanuary)].sort((a, b) => Number(b) - Number(a)));
    } finally {
      await pool.query('DELETE FROM organizations WHERE id = $1', [organization.id]);
    }
  });

  it('takes the later day as the day it was paid, also when the card was charged in the evening before', async () => {
    const { rows: [organization] } = await pool.query<{ id: number }>(
      `INSERT INTO organizations (name, slug, settings) VALUES ('Payment Evenings', $1, '{"timezone":"America/Phoenix"}') RETURNING id`,
      [`payment-evenings-${randomUUID()}`]);
    try {
      const { rows: [{ id }] } = await pool.query(
        `INSERT INTO invoices (organization_id, invoice_number, customer_name, issue_date, due_date, subtotal, total, amount_due, currency, status, sent_at)
         VALUES ($1, 'INV-EVENING', 'Dana Reyes', '2025-12-01', '2025-12-15', 100, 100, 100, 'USD', 'sent', '2025-12-01') RETURNING id`, [organization.id]);
      await pool.query(
        `INSERT INTO payments (organization_id, invoice_id, amount, currency, payment_method, status, paid_at, stripe_payment_intent_id)
         VALUES ($1, $2, 60, 'USD', 'stripe', 'succeeded', '2025-12-31T20:00:00-07', 'pi_evening'), ($1, $2, 40, 'USD', 'check', 'succeeded', '2026-01-01T00:00:00Z', NULL)`,
        [organization.id, id]);
      const written = new Date('2026-01-01T00:00:00.000Z');
      const paidAt = async () => (await pool.query('SELECT paid_at FROM invoices WHERE id = $1', [id])).rows[0].paid_at;
      const client = await pool.connect();
      try {
        await creditInvoice(client, organization.id, id, '100.00');
        expect(await paidAt()).toEqual(written);
        await pool.query('UPDATE invoices SET paid_at = NULL WHERE id = $1', [id]);
        await settleInvoice(client, organization.id, id);
        expect(await paidAt()).toEqual(written);
      } finally {
        client.release();
      }
      await pool.query("UPDATE invoices SET paid_at = '2026-01-09T12:00:00Z' WHERE id = $1", [id]);
      await runInvoicePaidDayMigration(pool);
      expect(await paidAt()).toEqual(written);
    } finally {
      await pool.query('DELETE FROM organizations WHERE id = $1', [organization.id]);
    }
  });

  it('is paid on the day of its last payment, in whatever order they were typed in', async () => {
    const { rows: [{ id }] } = await pool.query(
      `INSERT INTO invoices (organization_id, invoice_number, customer_name, issue_date, due_date, subtotal, total, amount_due, currency, status, sent_at)
       VALUES ($1, $2, 'Dana Reyes', '2026-07-01', '2026-07-15', 100, 100, 100, 'USD', 'sent', '2026-07-01') RETURNING id`,
      [organizationId, `INV-DAY-${Date.now()}`]);
    const pay = (amount: string, paymentDate: string) => mutate(memberToken, organizationId,
      `mutation Pay($id: Int!, $input: RecordInvoicePaymentInput!, $key: String!) {
        recordInvoicePayment(invoiceId: $id, input: $input, idempotencyKey: $key) { invoice { status } } }`,
      { id, key: `invoice-paid-day-${amount}-${paymentDate}`, input: { amount, paymentMethod: 'CHECK', paymentDate } });
    const paidAt = async () => (await pool.query("SELECT (paid_at AT TIME ZONE 'UTC')::date::text AS day FROM invoices WHERE id = $1", [id])).rows[0].day;
    expect((await pay('60.00', '2026-07-14')).body.data.recordInvoicePayment.invoice.status).toBe('partial');
    expect(await paidAt()).toBeNull();
    expect((await pay('40.00', '2026-07-09')).body.data.recordInvoicePayment.invoice.status).toBe('paid');
    expect(await paidAt()).toBe('2026-07-14');
  });

  it('gives an invoice that is already paid the day of its last payment, and leaves every other one alone', async () => {
    const typed = '2026-07-27T18:30:00.000Z';
    const invoice = async (status: string, payments: [amount: number, day: string, status?: string][], total = 100) => {
      const { rows: [{ id }] } = await pool.query(
        `INSERT INTO invoices (organization_id, invoice_number, customer_name, issue_date, due_date, subtotal, total, amount_paid, amount_due, currency, status, sent_at, paid_at)
         VALUES ($1, $2, 'Dana Reyes', '2026-07-01', '2026-07-15', $3, $3, $3, 0, 'USD', $4::varchar, '2026-07-01', CASE WHEN $4::varchar IN ('paid', 'cancelled') THEN $5::timestamptz END) RETURNING id`,
        [organizationId, `INV-OLD-${randomUUID()}`, total, status, typed]);
      for (const [amount, day, state = 'succeeded'] of payments) {
        await pool.query(`INSERT INTO payments (organization_id, invoice_id, amount, currency, payment_method, status, paid_at, created_at) VALUES ($1, $2, $3, 'USD', 'check', $4, $5, $6)`,
          [organizationId, id, amount, state, `${day}T00:00:00Z`, typed]);
      }
      return Number(id);
    };
    const check = await invoice('paid', [[60, '2026-07-14'], [40, '2026-07-09']]);
    const others = [
      // Half of it was paid before Itemize kept payments. When, nobody wrote down.
      await invoice('paid', [[50, '2026-07-09']]),
      await invoice('paid', []),
      // The payment of the 20th was never made.
      await invoice('partial', [[60, '2026-07-14'], [40, '2026-07-20', 'cancelled']]),
      await invoice('cancelled', [[100, '2026-07-14']]),
    ];
    const all = async () => (await pool.query('SELECT id, status, amount_paid, amount_due, paid_at, updated_at FROM invoices WHERE id = ANY($1::int[]) ORDER BY id', [[check, ...others]])).rows;
    const before = await all();
    await runInvoicePaidDayMigration(pool);
    const after = await all();
    expect(after[0]).toEqual({ ...before[0], paid_at: new Date('2026-07-14T00:00:00.000Z') });
    expect(after.slice(1)).toEqual(before.slice(1));
    await runInvoicePaidDayMigration(pool);
    expect(await all()).toEqual(after);
  });

  it('serializes invoice balances and emits invoice_paid exactly once', async () => {
    const document = `mutation Pay(
      $invoiceId: Int!,
      $input: RecordInvoicePaymentInput!,
      $key: String!
    ) {
      recordInvoicePayment(
        invoiceId: $invoiceId,
        input: $input,
        idempotencyKey: $key
      ) {
        ${paymentFields}
      }
    }`;
    const first = await mutate(
      memberToken,
      organizationId,
      document,
      {
        invoiceId,
        key: 'invoice-payment-record-first-0001',
        input: {
          amount: '40.00',
          paymentMethod: 'CASH',
          paymentDate: '2026-07-18',
          notes: 'Deposit',
        },
      },
    ).expect(200);
    expect(first.body.errors).toBeUndefined();
    expect(first.body.data.recordInvoicePayment).toMatchObject({
      payment: {
        invoiceId,
        contactId,
        amount: '40.00',
        status: 'SUCCEEDED',
      },
      invoice: {
        amountPaid: '40.00',
        amountDue: '60.00',
        status: 'partial',
      },
    });

    const [second, third] = await Promise.all([
      mutate(memberToken, organizationId, document, {
        invoiceId,
        key: 'invoice-payment-record-second-0001',
        input: { amount: '30.00', paymentMethod: 'CARD' },
      }),
      mutate(memberToken, organizationId, document, {
        invoiceId,
        key: 'invoice-payment-record-third-0001',
        input: { amount: '30.00', paymentMethod: 'BANK_TRANSFER' },
      }),
    ]);
    expect(second.status).toBe(200);
    expect(third.status).toBe(200);
    expect(second.body.errors).toBeUndefined();
    expect(third.body.errors).toBeUndefined();
    const final = await pool.query<{
      amount_paid: string;
      amount_due: string;
      status: string;
    }>(
      `SELECT amount_paid, amount_due, status FROM invoices
       WHERE id = $1 AND organization_id = $2`,
      [invoiceId, organizationId],
    );
    expect(final.rows[0]).toEqual({
      amount_paid: '100.00',
      amount_due: '0.00',
      status: 'paid',
    });
    const events = await pool.query<{ count: string }>(
      `SELECT COUNT(*) AS count FROM workflow_triggers
       WHERE organization_id = $1
         AND event_key = $2
         AND trigger_type = 'invoice_paid'`,
      [organizationId, `domain:invoice_paid:${invoiceId}`],
    );
    expect(Number(events.rows[0].count)).toBe(1);

    const countBeforeReplay = await pool.query<{ count: string }>(
      `SELECT COUNT(*) AS count FROM payments
       WHERE organization_id=$1 AND invoice_id=$2`,
      [organizationId, invoiceId],
    );

    const replay = await mutate(memberToken, organizationId, document, {
      invoiceId,
      key: 'invoice-payment-record-first-0001',
      input: {
        amount: '40.00',
        paymentMethod: 'CASH',
        paymentDate: '2026-07-18',
        notes: 'Deposit',
      },
    }).expect(200);
    expect(replay.body.errors).toBeUndefined();
    expect(replay.body.data.recordInvoicePayment.payment.id)
      .toBe(first.body.data.recordInvoicePayment.payment.id);
    expect(replay.body.data.recordInvoicePayment.invoice).toEqual({
      amountPaid: '100.00',
      amountDue: '0.00',
      status: 'paid',
    });
    const paymentCount = await pool.query<{ count: string }>(
      `SELECT COUNT(*) AS count FROM payments
       WHERE organization_id=$1 AND invoice_id=$2`,
      [organizationId, invoiceId],
    );
    expect(paymentCount.rows[0].count).toBe(countBeforeReplay.rows[0].count);

    const conflictingReplay = await mutate(memberToken, organizationId, document, {
      invoiceId,
      key: 'invoice-payment-record-first-0001',
      input: { amount: '1.00', paymentMethod: 'CASH' },
    }).expect(200);
    expect(conflictingReplay.body.errors[0].extensions).toMatchObject({
      code: 'CONFLICT',
      reason: 'IDEMPOTENCY_KEY_REUSED',
    });

    const foreignInvoice = await mutate(
      outsiderToken,
      outsiderOrganizationId,
      document,
      {
        invoiceId,
        key: 'invoice-payment-record-foreign-0001',
        input: { amount: '1.00', paymentMethod: 'OTHER' },
      },
    ).expect(200);
    expect(foreignInvoice.body.errors[0].extensions.code).toBe('NOT_FOUND');
  });
});
