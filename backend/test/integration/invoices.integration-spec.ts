import { sendDurableEmail, deliveryTag } from '../../src/common/durable-email';
import { DeliveryReconciliationService } from '../../src/admin-operations/delivery-reconciliation.service';
import { JwtService } from '@nestjs/jwt';
import { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import { Pool } from 'pg';
import request from 'supertest';
import { PdfLibInvoiceRenderer } from '../../src/invoices/invoice-pdf.renderer';
import { InvoicePdfBrandAssets } from '../../src/invoices/invoice-pdf-brand-assets';
import { InvoicesRepository } from '../../src/invoices/invoices.repository';
import { EstimatesRepository } from '../../src/estimates/estimates.repository';
import { emailUsageSql } from '../../src/billing/email-allowance';
import { AppModule } from '../../src/app.module';
import { configureApp } from '../../src/configure-app';
import { PG_POOL } from '../../src/database/database.module';
import { EstimateEmailDeliveryService } from '../../src/estimates/estimate-email-delivery.service';
import { ESTIMATE_EMAIL_PROVIDER } from '../../src/estimates/estimate-email.provider';
import { RecurringInvoicesService } from '../../src/recurring-invoices/recurring-invoices.service';
import {
  INVOICE_EMAIL_PROVIDER,
  INVOICE_PAYMENT_LINK_PROVIDER,
  INVOICE_PDF_RENDERER,
  InvoicePdfUnavailableError,
} from '../../src/invoices/invoice-delivery.providers';

describe('Core invoice GraphQL PostgreSQL contract', () => {
  let app: NestExpressApplication;
  let pool: Pool;
  let memberId: number;
  let outsiderId: number;
  let organizationId: number;
  let outsiderOrganizationId: number;
  let memberToken: string;
  let outsiderToken: string;
  let memberEmail: string;
  let contactId: number;
  let outsiderContactId: number;
  let businessId: number;
  let productId: number;
  let recurringInvoicesService: RecurringInvoicesService;
  let estimateEmailDeliveryService: EstimateEmailDeliveryService;
  const estimateEmailProvider = { send: jest.fn() };
  const invoiceEmailProvider = { send: jest.fn() };
  const invoicePaymentLinkProvider = { getOrCreate: jest.fn() };
  const invoicePdfRenderer = { render: jest.fn() };
  const jwt = new JwtService();

  beforeAll(async () => {
    const connectionString = process.env.TEST_DATABASE_URL;
    if (!connectionString) {
      throw new Error('TEST_DATABASE_URL is required for invoice tests');
    }
    process.env.JWT_SECRET ||= 'docker-integration-test-secret';
    process.env.DATABASE_URL ||= 'postgresql://unused/test';
    pool = new Pool({
      connectionString,
      ssl: process.env.TEST_DATABASE_SSL === 'true',
    });
    const suffix = `${Date.now()}-${process.pid}`;
    memberEmail = `invoice-member-${suffix}@test.itemize`;
    const users = await pool.query<{ id: number }>(
      `INSERT INTO users (email, name, provider, email_verified)
       VALUES ($1, 'Invoice Member', 'email', true),
              ($2, 'Invoice Outsider', 'email', true)
       RETURNING id`,
      [
        memberEmail,
        `invoice-outsider-${suffix}@test.itemize`,
      ],
    );
    [memberId, outsiderId] = users.rows.map((row) => Number(row.id));
    const organizations = await pool.query<{ id: number }>(
      // These tests take the database's date for today, so the businesses keep its time zone.
      `INSERT INTO organizations (name, slug, plan, subscription_status, settings)
       SELECT name, slug, 'starter', 'active', jsonb_build_object('timezone', current_setting('TimeZone'))
       FROM (VALUES (1, 'Invoice Primary', $1), (2, 'Invoice Other', $2)) AS business(position, name, slug)
       ORDER BY position
       RETURNING id`,
      [`invoice-primary-${suffix}`, `invoice-other-${suffix}`],
    );
    [organizationId, outsiderOrganizationId] = organizations.rows.map((row) =>
      Number(row.id),
    );
    await pool.query(
      `INSERT INTO organization_members (
         organization_id, user_id, role, joined_at
       ) VALUES ($1, $3, 'owner', NOW()), ($2, $4, 'owner', NOW())`,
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
    const contacts = await pool.query<{ id: number }>(
      `INSERT INTO contacts (
         organization_id, first_name, last_name, email, created_by
       ) VALUES
         ($1, 'Ada', 'Lovelace', $3, $5),
         ($2, 'Grace', 'Hopper', $4, $6)
       RETURNING id`,
      [
        organizationId,
        outsiderOrganizationId,
        `ada-${suffix}@test.itemize`,
        `grace-${suffix}@test.itemize`,
        memberId,
        outsiderId,
      ],
    );
    [contactId, outsiderContactId] = contacts.rows.map((row) => Number(row.id));
    businessId = Number((await pool.query<{ id: number }>(
      `INSERT INTO businesses (organization_id, name)
       VALUES ($1, 'Primary Business') RETURNING id`,
      [organizationId],
    )).rows[0].id);
    productId = Number((await pool.query<{ id: number }>(
      `INSERT INTO products (
         organization_id, name, price, currency, product_type, created_by
       ) VALUES ($1, 'Consulting', 12.50, 'USD', 'one_time', $2)
       RETURNING id`,
      [organizationId, memberId],
    )).rows[0].id);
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
      .overrideProvider(ESTIMATE_EMAIL_PROVIDER)
      .useValue(estimateEmailProvider)
      .overrideProvider(INVOICE_EMAIL_PROVIDER)
      .useValue(invoiceEmailProvider)
      .overrideProvider(INVOICE_PAYMENT_LINK_PROVIDER)
      .useValue(invoicePaymentLinkProvider)
      .overrideProvider(INVOICE_PDF_RENDERER)
      .useValue(invoicePdfRenderer)
      .compile();
    app = moduleRef.createNestApplication<NestExpressApplication>({
      bodyParser: false,
      logger: false,
    });
    recurringInvoicesService = moduleRef.get(RecurringInvoicesService);
    estimateEmailDeliveryService = moduleRef.get(EstimateEmailDeliveryService);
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

  let automaticInvoiceCreateKey = 0;
  let automaticEstimateCreateKey = 0;
  let automaticRecurringInvoiceCreateKey = 0;
  const graphql = (
    token: string,
    orgId: number,
    document: string,
    variables: Record<string, unknown> = {},
    csrf = true,
  ) => {
    const call = request(app.getHttpServer())
      .post('/graphql')
      .set(
        'Cookie',
        csrf
          ? `itemize_auth=${token}; csrf-token=invoice-csrf`
          : `itemize_auth=${token}`,
      )
      .set('x-organization-id', String(orgId));
    if (csrf) call.set('x-csrf-token', 'invoice-csrf');
    let effectiveVariables = variables;
    if (
      document.includes('createInvoice(input: $input') &&
      !Object.prototype.hasOwnProperty.call(effectiveVariables, 'idempotencyKey')
    ) {
      effectiveVariables = {
        ...effectiveVariables,
        idempotencyKey: `invoice-integration-${++automaticInvoiceCreateKey}`,
      };
    }
    if (
      document.includes('createEstimate(input: $input') &&
      !Object.prototype.hasOwnProperty.call(effectiveVariables, 'idempotencyKey')
    ) {
      effectiveVariables = {
        ...effectiveVariables,
        idempotencyKey: `estimate-integration-${++automaticEstimateCreateKey}`,
      };
    }
    if (
      (
        document.includes('createRecurringInvoice(input: $input') ||
        document.includes('createRecurringInvoiceFromInvoice(')
      ) &&
      !Object.prototype.hasOwnProperty.call(effectiveVariables, 'idempotencyKey')
    ) {
      effectiveVariables = {
        ...effectiveVariables,
        idempotencyKey:
          `recurring-integration-${++automaticRecurringInvoiceCreateKey}`,
      };
    }
    return call.send({ query: document, variables: effectiveVariables });
  };

  const createMutation = `
    mutation Create($input: CreateInvoiceInput!, $idempotencyKey: String!) {
      createInvoice(input: $input, idempotencyKey: $idempotencyKey) {
        id organizationId invoiceNumber contactId businessId status
        subtotal taxRate taxAmount discountAmount total amountDue
        issueDate dueDate
        items {
          id productId name quantity unitPrice taxRate taxAmount total sortOrder
        }
      }
    }
  `;

  const input = () => ({
    contactId,
    businessId,
    customerName: 'Ada Lovelace',
    customerEmail: 'ada@example.com',
    issueDate: '2026-07-18',
    dueDate: '2026-08-17',
    taxRate: '8.25',
    discountType: 'fixed',
    discountValue: '1.00',
    items: [
      {
        productId,
        name: 'Consulting',
        quantity: '2',
        unitPrice: '12.50',
        taxRate: '5',
      },
    ],
  });

  const sendInvoiceMutation = `
    mutation SendInvoice($id: Int!, $input: SendInvoiceInput!) {
      sendInvoice(id: $id, input: $input) {
        success emailSent replayed deliveryId status
      }
    }
  `;

  const sendInput = (key: string) => ({
    idempotencyKey: key,
    subject: 'Your invoice',
    message: 'Please review and pay this invoice.',
    ccEmails: ['owner@example.com'],
    includePaymentLink: true,
    resend: false,
  });

  const paymentLinkMutation = `
    mutation CreateInvoicePaymentLink(
      $id: Int!, $input: CreateInvoicePaymentLinkInput!
    ) {
      createInvoicePaymentLink(id: $id, input: $input) {
        success replayed intentId status url sessionId
      }
    }
  `;

  it('searches past the first page and summarizes each currency across the organization', async () => {
    await pool.query(
      `INSERT INTO invoices (organization_id, invoice_number, due_date, status, amount_due, currency)
       SELECT $1, 'PAGE-' || n, CURRENT_DATE, CASE WHEN n=1 THEN 'overdue' ELSE 'draft' END,
              CASE WHEN n=1 THEN 125 ELSE 0 END, 'USD' FROM generate_series(1,51) n`, [organizationId]);
    await pool.query(
      `INSERT INTO invoices (organization_id, invoice_number, due_date, status, amount_due, currency)
       VALUES ($1, 'PAGE-EUR', CURRENT_DATE - 1, 'partial', 15, 'EUR'),
              ($2, 'PAGE-OTHER', CURRENT_DATE - 1, 'sent', 999, 'USD')`, [organizationId, outsiderOrganizationId]);
    await pool.query(
      `INSERT INTO estimates (organization_id, estimate_number, valid_until, status, total)
       SELECT $1, 'PAGE-' || n, CURRENT_DATE - 1, CASE WHEN n=1 THEN 'sent' ELSE 'draft' END,
              CASE WHEN n=1 THEN 125 ELSE 0 END FROM generate_series(1,21) n`, [organizationId]);
    try {
      const { rows: [clock] } = await pool.query<{ today: string }>(
        'SELECT CURRENT_DATE::text AS today');
      await pool.query(
        `INSERT INTO estimates (organization_id, estimate_number, valid_until, status, total)
         VALUES ($1, 'PAGE-TODAY', CURRENT_DATE, 'sent', 35)`, [organizationId]);
      const result = await graphql(memberToken, organizationId, `{
        current: estimates(filter: {status:"sent", search:"PAGE-TODAY"}) { asOfDate nodes { validUntil } }
        invoices(filter: {status:"unpaid", search:"PAGE-1"}) { asOfDate nodes { invoiceNumber } }
        estimates(filter: {status:"expired", search:"PAGE-1"}) { nodes { estimateNumber } }
        invoiceStatusSummary { status count currency amount }
        estimateStatusSummary { status count currency amount }
      }`).expect(200);
      expect(result.body.errors).toBeUndefined();
      const data = result.body.data;
      expect(data.invoices.asOfDate).toBe(clock.today);
      expect(data.current).toEqual({ asOfDate: clock.today, nodes: [{ validUntil: clock.today }] });
      expect(data.estimateStatusSummary).toContainEqual(
        { status: 'sent', count: 1, currency: 'USD', amount: '35.00' });
      expect(data.invoices.nodes).toEqual([{ invoiceNumber: 'PAGE-1' }]);
      expect(data.estimates.nodes).toEqual([{ estimateNumber: 'PAGE-1' }]);
      expect(data.invoiceStatusSummary).toEqual(expect.arrayContaining([
        { status: 'overdue', count: 1, currency: 'USD', amount: '125.00' },
        { status: 'overdue', count: 1, currency: 'EUR', amount: '15.00' },
      ]));
      expect(data.estimateStatusSummary).toContainEqual(
        { status: 'expired', count: 1, currency: 'USD', amount: '125.00' });
    } finally {
      await pool.query("DELETE FROM invoices WHERE organization_id IN ($1,$2) AND invoice_number LIKE 'PAGE-%'",
        [organizationId, outsiderOrganizationId]);
      await pool.query("DELETE FROM estimates WHERE organization_id = $1 AND estimate_number LIKE 'PAGE-%'", [organizationId]);
    }
  });

  it('creates atomically, calculates decimals in PostgreSQL, and interoperates with REST', async () => {
    const createVariables = {
      input: input(),
      idempotencyKey: 'invoice-create-atomic-1',
    };
    const created = await graphql(
      memberToken,
      organizationId,
      createMutation,
      createVariables,
    ).expect(200);
    expect(created.body.errors).toBeUndefined();
    expect(created.body.data.createInvoice).toMatchObject({
      organizationId,
      contactId,
      businessId,
      status: 'draft',
      subtotal: '25.00',
      taxRate: '8.25',
      taxAmount: '1.98',
      discountAmount: '1.00',
      total: '25.98',
      amountDue: '25.98',
      items: [{
        productId,
        quantity: '2.00',
        unitPrice: '12.50',
        taxAmount: '1.25',
        total: '26.25',
        sortOrder: 0,
      }],
    });
    const replay = await graphql(
      memberToken, organizationId, createMutation, createVariables,
    ).expect(200);
    expect(replay.body.errors).toBeUndefined();
    expect(replay.body.data.createInvoice.id).toBe(created.body.data.createInvoice.id);
    expect(replay.body.data.createInvoice.invoiceNumber)
      .toBe(created.body.data.createInvoice.invoiceNumber);
    const conflict = await graphql(memberToken, organizationId, createMutation, {
      ...createVariables,
      input: { ...createVariables.input, customerName: 'Different customer' },
    }).expect(200);
    expect(conflict.body.errors[0].extensions).toMatchObject({
      code: 'CONFLICT', reason: 'IDEMPOTENCY_KEY_REUSED',
    });
    const id = Number(created.body.data.createInvoice.id);
    const persisted = await pool.query<{
      id: number;
      invoice_number: string;
      total: string;
    }>(
      `SELECT id, invoice_number, total::text
       FROM invoices
       WHERE id = $1 AND organization_id = $2`,
      [id, organizationId],
    );
    expect(persisted.rows[0]).toMatchObject({
      id,
      invoice_number: created.body.data.createInvoice.invoiceNumber,
      total: '25.98',
    });

    const listed = await graphql(
      memberToken,
      organizationId,
      `query List($filter: InvoiceFilterInput, $page: PageInput) {
        invoices(filter: $filter, page: $page) {
          nodes { id invoiceNumber total }
          pageInfo { page pageSize total totalPages }
        }
      }`,
      {
        filter: { status: 'draft', search: 'Ada' },
        page: { page: 1, pageSize: 10 },
      },
      false,
    ).expect(200);
    expect(listed.body.errors).toBeUndefined();
    expect(listed.body.data.invoices.nodes.map(
      (row: { id: number }) => Number(row.id),
    )).toContain(id);

    const updated = await graphql(
      memberToken,
      organizationId,
      `mutation Update($id: Int!, $input: UpdateInvoiceInput!) {
        updateInvoice(id: $id, input: $input) {
          id notes subtotal total items { name sortOrder }
        }
      }`,
      {
        id,
        input: {
          notes: 'Repriced',
          taxRate: '0',
          discountType: null,
          discountValue: '0',
          items: [{
            name: 'Repriced service',
            quantity: '3',
            unitPrice: '10',
            taxRate: '0',
          }],
        },
      },
    ).expect(200);
    expect(updated.body.errors).toBeUndefined();
    expect(updated.body.data.updateInvoice).toMatchObject({
      notes: 'Repriced',
      subtotal: '30.00',
      total: '30.00',
      items: [{ name: 'Repriced service', sortOrder: 0 }],
    });

    const deleted = await graphql(
      memberToken,
      organizationId,
      `mutation Delete($id: Int!) {
        deleteInvoice(id: $id) { success deletedId invoiceNumber }
      }`,
      { id },
    ).expect(200);
    expect(deleted.body.errors).toBeUndefined();
    expect(deleted.body.data.deleteInvoice).toMatchObject({
      success: true,
      deletedId: id,
    });
    const unavailable = await graphql(
      memberToken, organizationId, createMutation, createVariables,
    ).expect(200);
    expect(unavailable.body.errors[0].extensions).toMatchObject({
      code: 'CONFLICT', reason: 'IDEMPOTENCY_RESULT_UNAVAILABLE',
    });
  });

  it('applies the organization default business when an invoice omits one', async () => {
    await pool.query(
      `UPDATE organizations
       SET settings = jsonb_set(
         COALESCE(settings, '{}'::jsonb),
         '{defaultBusinessId}',
         to_jsonb($2::int)
       )
       WHERE id = $1`,
      [organizationId, businessId],
    );
    const { businessId: _omitted, ...withoutBusiness } = input();
    const created = await graphql(
      memberToken,
      organizationId,
      createMutation,
      { input: withoutBusiness },
    ).expect(200);
    expect(created.body.errors).toBeUndefined();
    expect(created.body.data.createInvoice.businessId).toBe(businessId);
    await pool.query(
      `DELETE FROM invoices WHERE id = $1 AND organization_id = $2`,
      [Number(created.body.data.createInvoice.id), organizationId],
    );
    await pool.query(
      `UPDATE organizations SET settings = settings - 'defaultBusinessId'
       WHERE id = $1`,
      [organizationId],
    );
  });

  it('serves tenant-scoped invoice PDFs over retained authenticated HTTP', async () => {
    invoicePdfRenderer.render.mockReset();
    const created = await graphql(
      memberToken,
      organizationId,
      createMutation,
      { input: input() },
    ).expect(200);
    const invoice = created.body.data.createInvoice;
    const id = Number(invoice.id);

    const unauthenticated = await request(app.getHttpServer())
      .get(`/api/invoices/${id}/pdf`)
      .set('x-organization-id', String(organizationId))
      .expect(401);
    expect(unauthenticated.body.code).toBe('UNAUTHENTICATED');

    const invalid = await request(app.getHttpServer())
      .get('/api/invoices/not-an-id/pdf')
      .set('Cookie', `itemize_auth=${memberToken}`)
      .set('x-organization-id', String(organizationId))
      .expect(404);
    expect(invalid.body.code).toBe('NOT_FOUND');

    const isolated = await request(app.getHttpServer())
      .get(`/api/invoices/${id}/pdf`)
      .set('Cookie', `itemize_auth=${outsiderToken}`)
      .set('x-organization-id', String(outsiderOrganizationId))
      .expect(404);
    expect(isolated.body.code).toBe('NOT_FOUND');
    expect(invoicePdfRenderer.render).not.toHaveBeenCalled();

    const pdf = Buffer.from('%PDF-1.7\nintegration-pdf');
    invoicePdfRenderer.render.mockResolvedValueOnce(pdf);
    const downloaded = await request(app.getHttpServer())
      .get(`/api/invoices/${id}/pdf`)
      .set('Cookie', `itemize_auth=${memberToken}`)
      .set('x-organization-id', String(organizationId))
      .expect(200);
    expect(downloaded.headers).toMatchObject({
      'cache-control': 'private, no-store',
      'content-disposition': `attachment; filename="${invoice.invoiceNumber}.pdf"`,
      'content-security-policy': 'sandbox',
      'content-type': 'application/pdf',
      'x-content-type-options': 'nosniff',
    });
    expect(Number(downloaded.headers['content-length'])).toBe(pdf.length);
    expect(Buffer.from(downloaded.body)).toEqual(pdf);
    expect(invoicePdfRenderer.render).toHaveBeenCalledWith(
      expect.objectContaining({
        invoice: expect.objectContaining({
          id,
          organization_id: organizationId,
          invoice_number: invoice.invoiceNumber,
          items: [expect.objectContaining({ name: 'Consulting' })],
          business: expect.objectContaining({
            id: businessId,
            name: 'Primary Business',
          }),
        }),
        settings: expect.objectContaining({ organization_id: organizationId }),
      }),
    );

    invoicePdfRenderer.render.mockResolvedValueOnce(Buffer.from('not-a-pdf'));
    const invalidOutput = await request(app.getHttpServer())
      .get(`/api/invoices/${id}/pdf`)
      .set('Cookie', `itemize_auth=${memberToken}`)
      .set('x-organization-id', String(organizationId))
      .expect(500);
    expect(invalidOutput.body.code).toBe('INTERNAL_SERVER_ERROR');

    invoicePdfRenderer.render.mockRejectedValueOnce(
      new InvoicePdfUnavailableError(),
    );
    const unavailable = await request(app.getHttpServer())
      .get(`/api/invoices/${id}/pdf`)
      .set('Cookie', `itemize_auth=${memberToken}`)
      .set('x-organization-id', String(organizationId))
      .expect(503);
    expect(unavailable.body.code).toBe('SERVICE_UNAVAILABLE');
  });

  it('sends invoices durably and leaves every unconfirmed delivery unsent', async () => {
    invoiceEmailProvider.send.mockReset();
    invoicePaymentLinkProvider.getOrCreate.mockReset();
    invoicePdfRenderer.render.mockReset();
    invoicePaymentLinkProvider.getOrCreate.mockResolvedValue({
      kind: 'ready', sessionId: 'cs_invoice_send', url: 'https://pay.test/invoice',
    });
    invoicePdfRenderer.render.mockResolvedValue(Buffer.from('invoice-pdf'));
    invoiceEmailProvider.send.mockResolvedValue({ kind: 'sent', providerId: 'email-1' });

    const created = await graphql(
      memberToken, organizationId, createMutation, { input: input() },
    ).expect(200);
    const id = Number(created.body.data.createInvoice.id);

    const noCsrf = await graphql(
      memberToken, organizationId, sendInvoiceMutation,
      { id, input: sendInput('invoice-no-csrf') }, false,
    ).expect(200);
    expect(noCsrf.body.errors[0].extensions.code).toBe('FORBIDDEN');

    const hidden = await graphql(
      outsiderToken, outsiderOrganizationId, sendInvoiceMutation,
      { id, input: sendInput('invoice-hidden') },
    ).expect(200);
    expect(hidden.body.errors[0].extensions.code).toBe('NOT_FOUND');

    const sent = await graphql(
      memberToken, organizationId, sendInvoiceMutation,
      { id, input: sendInput('invoice-success') },
    ).expect(200);
    expect(sent.body.errors).toBeUndefined();
    expect(sent.body.data.sendInvoice).toMatchObject({
      success: true, emailSent: true, replayed: false, status: 'SENT',
    });
    expect(invoicePaymentLinkProvider.getOrCreate).toHaveBeenCalledWith(
      expect.objectContaining({ invoiceId: id, amountDue: '25.98' }),
    );
    expect(invoiceEmailProvider.send).toHaveBeenCalledWith(expect.objectContaining({
      to: 'ada@example.com',
      cc: ['owner@example.com'],
      html: expect.stringContaining('https://pay.test/invoice'),
      filename: expect.stringMatching(/^.+\.pdf$/),
      pdf: Buffer.from('invoice-pdf'),
    }));
    expect(invoiceEmailProvider.send.mock.calls[0][0].html)
      .toContain('Your invoice');
    expect(invoiceEmailProvider.send.mock.calls[0][0].html)
      .not.toContain(created.body.data.createInvoice.invoiceNumber);
    expect(invoiceEmailProvider.send.mock.calls[0][0].html)
      .not.toContain('border-radius:999px');
    const committed = await pool.query(
      `SELECT i.status, i.sent_at IS NOT NULL AS sent,
              i.stripe_payment_intent_id, i.stripe_hosted_invoice_url,
              d.status AS delivery_status, d.provider_id
       FROM invoices i JOIN invoice_email_deliveries d ON d.invoice_id = i.id
       WHERE i.id = $1 AND i.organization_id = $2`,
      [id, organizationId],
    );
    expect(committed.rows[0]).toMatchObject({
      status: 'sent', sent: true, stripe_payment_intent_id: 'cs_invoice_send',
      stripe_hosted_invoice_url: 'https://pay.test/invoice',
      delivery_status: 'sent', provider_id: 'email-1',
    });

    const replay = await graphql(
      memberToken, organizationId, sendInvoiceMutation,
      { id, input: sendInput('invoice-success') },
    ).expect(200);
    expect(replay.body.data.sendInvoice).toMatchObject({
      success: true, emailSent: true, replayed: true, status: 'SENT',
    });
    expect(invoiceEmailProvider.send).toHaveBeenCalledTimes(1);
    const conflictingReplay = await graphql(
      memberToken, organizationId, sendInvoiceMutation,
      { id, input: { ...sendInput('invoice-success'), subject: 'Different request' } },
    ).expect(200);
    expect(conflictingReplay.body.errors[0].extensions).toMatchObject({
      code: 'CONFLICT', reason: 'INVOICE_SEND_IDEMPOTENCY_CONFLICT',
    });
    expect(invoiceEmailProvider.send).toHaveBeenCalledTimes(1);

    const rejectedCreate = await graphql(
      memberToken, organizationId, createMutation, { input: input() },
    ).expect(200);
    const rejectedId = Number(rejectedCreate.body.data.createInvoice.id);
    invoiceEmailProvider.send.mockResolvedValueOnce({
      kind: 'rejected', message: 'provider rejected',
    });
    const rejected = await graphql(
      memberToken, organizationId, sendInvoiceMutation,
      { id: rejectedId, input: { ...sendInput('invoice-rejected'), includePaymentLink: false } },
    ).expect(200);
    expect(rejected.body.data.sendInvoice).toMatchObject({
      success: false, emailSent: false, status: 'RETRY',
    });
    expect((await pool.query(
      'SELECT status, sent_at FROM invoices WHERE id = $1', [rejectedId],
    )).rows[0]).toEqual({ status: 'draft', sent_at: null });

    const pdfCreate = await graphql(
      memberToken, organizationId, createMutation, { input: input() },
    ).expect(200);
    const pdfId = Number(pdfCreate.body.data.createInvoice.id);
    invoicePdfRenderer.render.mockRejectedValueOnce(new Error('renderer failed'));
    const callsBeforePdfFailure = invoiceEmailProvider.send.mock.calls.length;
    const pdfFailed = await graphql(
      memberToken, organizationId, sendInvoiceMutation,
      { id: pdfId, input: { ...sendInput('invoice-pdf-failed'), includePaymentLink: false } },
    ).expect(200);
    expect(pdfFailed.body.data.sendInvoice.status).toBe('RETRY');
    expect(invoiceEmailProvider.send).toHaveBeenCalledTimes(callsBeforePdfFailure);
    expect((await pool.query(
      'SELECT status, sent_at FROM invoices WHERE id = $1', [pdfId],
    )).rows[0]).toEqual({ status: 'draft', sent_at: null });

    const ambiguousCreate = await graphql(
      memberToken, organizationId, createMutation, { input: input() },
    ).expect(200);
    const ambiguousId = Number(ambiguousCreate.body.data.createInvoice.id);
    invoiceEmailProvider.send.mockRejectedValueOnce(new Error('connection reset'));
    const ambiguous = await graphql(
      memberToken, organizationId, sendInvoiceMutation,
      { id: ambiguousId, input: { ...sendInput('invoice-ambiguous'), includePaymentLink: false } },
    ).expect(200);
    expect(ambiguous.body.data.sendInvoice.status).toBe('RECONCILIATION_REQUIRED');
    expect((await pool.query(
      'SELECT status, sent_at FROM invoices WHERE id = $1', [ambiguousId],
    )).rows[0]).toEqual({ status: 'draft', sent_at: null });
    const bypass = await graphql(
      memberToken, organizationId, sendInvoiceMutation,
      { id: ambiguousId, input: { ...sendInput('invoice-bypass'), includePaymentLink: false } },
    ).expect(200);
    expect(bypass.body.errors[0].extensions).toMatchObject({
      code: 'CONFLICT', reason: 'INVOICE_DELIVERY_IN_PROGRESS',
    });
  });

  it('fences expired invoice email attempts from replacing a newer claim or sent receipt', async () => {
    const created = await graphql(memberToken, organizationId, createMutation, { input: input() }).expect(200);
    const invoiceId = Number(created.body.data.createInvoice.id);
    const repository = app.get(InvoicesRepository);
    const prepared = await repository.prepareEmailDelivery(organizationId, memberId, invoiceId, 'lease-fence', sendInput('lease-fence'));
    if (prepared.kind !== 'created') throw new Error('Expected a new delivery');
    const deliveryId = Number(prepared.delivery.id);
    const previous = process.env.ITEMIZE_DISABLED_CAPABILITIES;
    try {
      process.env.ITEMIZE_DISABLED_CAPABILITIES = 'connect';
      expect(await repository.dueEmailDeliveryIds(100)).not.toContainEqual({ id: deliveryId, organizationId });
      expect(await repository.claimEmailDelivery(organizationId, deliveryId)).toBeNull();
    } finally {
      if (previous === undefined) delete process.env.ITEMIZE_DISABLED_CAPABILITIES;
      else process.env.ITEMIZE_DISABLED_CAPABILITIES = previous;
    }
    const first = (await repository.claimEmailDelivery(organizationId, deliveryId))!;
    expect(first).not.toBeNull();
    expect(await repository.claimEmailDelivery(organizationId, deliveryId)).toBeNull();
    await pool.query("UPDATE invoice_email_deliveries SET lease_expires_at=NOW()-INTERVAL '1 second' WHERE id=$1", [deliveryId]);
    const second = (await repository.claimEmailDelivery(organizationId, deliveryId))!;
    expect(second.attempt_count).toBe(first.attempt_count + 1);
    expect(await repository.recordPaymentLink(organizationId, deliveryId, 'stale-session', 'https://pay.test/stale', first.attempt_count)).toBeNull();
    expect((await repository.failEmailDelivery(organizationId, deliveryId, 'stale timeout', true, first.attempt_count)).status).toBe('processing');
    expect((await repository.completeEmailDelivery(organizationId, deliveryId, 'stale-provider', first.attempt_count)).status).toBe('processing');
    expect((await pool.query('SELECT status FROM invoices WHERE id=$1', [invoiceId])).rows[0].status).toBe('draft');
    await repository.recordPaymentLink(organizationId, deliveryId, 'current-session', 'https://pay.test/current', second.attempt_count);
    const completed = await repository.completeEmailDelivery(organizationId, deliveryId, 'current-provider', second.attempt_count);
    expect(completed.status).toBe('sent');
    const late = await repository.failEmailDelivery(organizationId, deliveryId, 'late timeout', true, first.attempt_count);
    expect(late).toMatchObject({status:'sent',provider_id:'current-provider',payment_session_id:'current-session'});
    expect(await repository.claimEmailDelivery(organizationId, deliveryId)).toBeNull();
  });

  it('sends an invoice under the workspace name until a business name is saved', async () => {
    const repository = app.get(InvoicesRepository);
    const id = Number((await graphql(memberToken, organizationId, createMutation, { input: { ...input(), businessId: null } }).expect(200)).body.data.createInvoice.id);
    const saved = (await pool.query('SELECT business_name FROM payment_settings WHERE organization_id=$1', [organizationId])).rows[0]?.business_name ?? null;
    const save = (name: string | null) => pool.query(
      `INSERT INTO payment_settings (organization_id, business_name) VALUES ($1, $2)
       ON CONFLICT (organization_id) DO UPDATE SET business_name = EXCLUDED.business_name`, [organizationId, name]);
    try {
      await save('  ');
      expect((await repository.findPdfSnapshot(organizationId, id))?.settings.business_name).toBe('Invoice Primary');
      const prepared = await repository.prepareEmailDelivery(organizationId, memberId, id, 'sender-name', sendInput('sender-name'));
      expect(prepared).toMatchObject({ kind: 'created', delivery: { payload: { settings: { business_name: 'Invoice Primary' } } } });
      await save('Northside Plumbing');
      expect((await repository.findPdfSnapshot(organizationId, id))?.settings.business_name).toBe('Northside Plumbing');
    } finally {
      await save(saved);
      await pool.query(`UPDATE invoice_email_deliveries SET status='dead_letter' WHERE idempotency_key='sender-name'`);
    }
  });

  it('counts client emails toward the plan and stops at its monthly limit, except for a workspace that predates it', async () => {
    const invoices = app.get(InvoicesRepository);
    const estimates = app.get(EstimatesRepository);
    const newInvoice = async () => Number((await graphql(memberToken, organizationId, createMutation, { input: input() }).expect(200)).body.data.createInvoice.id);
    const newEstimate = async () => Number((await graphql(memberToken, organizationId, estimateMutation, {
      input: { ...estimateInput(), customerEmail: 'metered@example.com' } }).expect(200)).body.data.createEstimate.id);
    const [firstInvoice, secondInvoice, legacyInvoice, estimate, secondEstimate] = [
      await newInvoice(), await newInvoice(), await newInvoice(), await newEstimate(), await newEstimate()];
    const reservations = async () => (await pool.query(
      'SELECT source, amount FROM email_usage_reservations WHERE organization_id=$1 ORDER BY reserved_at, source', [organizationId])).rows;
    const before = (await pool.query('SELECT launch_legacy, emails_limit FROM organizations WHERE id=$1', [organizationId])).rows[0];
    const capabilities = process.env.ITEMIZE_DEFAULT_CAPABILITIES;
    try {
      process.env.ITEMIZE_DEFAULT_CAPABILITIES = 'estimates,invoices';
      const used = Number((await pool.query(`SELECT ${emailUsageSql('$1::int')} AS used`, [organizationId])).rows[0].used);
      await pool.query('UPDATE organizations SET launch_legacy=false, emails_limit=$2 WHERE id=$1', [organizationId, used + 3]);
      const counted = (await reservations()).length;

      // One recipient and one CC.
      expect((await invoices.prepareEmailDelivery(organizationId, memberId, firstInvoice, 'meter-1', sendInput('meter-1'))).kind).toBe('created');
      expect((await invoices.prepareEmailDelivery(organizationId, memberId, firstInvoice, 'meter-1', sendInput('meter-1'))).kind).toBe('replayed');
      expect((await estimates.prepareEmailDelivery(organizationId, memberId, estimate, 'meter-2')).kind).toBe('created');
      expect((await reservations()).slice(counted)).toEqual([{ source: 'invoice', amount: 2 }, { source: 'estimate', amount: 1 }]);

      expect(await invoices.prepareEmailDelivery(organizationId, memberId, secondInvoice, 'meter-3', sendInput('meter-3')))
        .toEqual({ kind: 'email-limit', limit: used + 3 });
      expect(await estimates.prepareEmailDelivery(organizationId, memberId, secondEstimate, 'meter-4'))
        .toEqual({ kind: 'email-limit', limit: used + 3 });
      expect((await pool.query('SELECT 1 FROM invoice_email_deliveries WHERE invoice_id=$1', [secondInvoice])).rowCount).toBe(0);

      await pool.query('UPDATE organizations SET launch_legacy=true WHERE id=$1', [organizationId]);
      expect((await invoices.prepareEmailDelivery(organizationId, memberId, legacyInvoice, 'meter-5', sendInput('meter-5'))).kind).toBe('created');
      expect(await reservations()).toHaveLength(counted + 2);
    } finally {
      process.env.ITEMIZE_DEFAULT_CAPABILITIES = capabilities;
      await pool.query('UPDATE organizations SET launch_legacy=$2, emails_limit=$3 WHERE id=$1', [organizationId, before.launch_legacy, before.emails_limit]);
      await pool.query(`UPDATE invoice_email_deliveries SET status='dead_letter' WHERE idempotency_key LIKE 'meter-%'`);
      await pool.query(`UPDATE estimate_email_deliveries SET status='dead_letter' WHERE idempotency_key LIKE 'meter-%'`);
    }
  });

  it('retains encrypted immutable provider requests, expires retries, and reconciles verified evidence', async () => {
    const originalFetch=global.fetch;
    const originalKey=process.env.RESEND_API_KEY;
    process.env.RESEND_API_KEY='re_test';
    try {
      const created=await graphql(memberToken,organizationId,createMutation,{input:input()}).expect(200);
      const invoiceId=Number(created.body.data.createInvoice.id);
      const repository=app.get(InvoicesRepository);
      const prepared=await repository.prepareEmailDelivery(organizationId,memberId,invoiceId,'durable-recovery',sendInput('durable-recovery'));
      if(prepared.kind!=='created') throw new Error('Expected delivery');
      const deliveryId=Number(prepared.delivery.id);
      const identity={organizationId,source:'invoice' as const,deliveryId};
      const key=`invoice-email:${organizationId}:${deliveryId}`;
      const payload={to:['qa@example.invalid'],subject:'Immutable invoice',html:'private signing capability',attachments:[{content:'first-pdf'}]};
      const fetchMock=jest.fn().mockRejectedValue(new Error('lost response'));
      global.fetch=fetchMock as typeof fetch;
      await expect(sendDurableEmail(pool,identity,key,payload,'re_test')).rejects.toMatchObject({providerOutcomeUnknown:true});
      await expect(sendDurableEmail(pool,identity,key,{...payload,html:'changed',attachments:[{content:'different-pdf'}]},'re_test')).rejects.toMatchObject({providerOutcomeUnknown:true});
      expect(fetchMock.mock.calls[0][1].body).toBe(fetchMock.mock.calls[1][1].body);
      const saved=(await pool.query('SELECT request_body FROM delivery_provider_receipts WHERE source=$1 AND delivery_id=$2',['invoice',deliveryId])).rows[0];
      expect(saved.request_body).not.toContain('private signing capability');
      expect(saved.request_body).not.toContain('first-pdf');
      await pool.query("UPDATE invoice_email_deliveries SET status='reconciliation_required' WHERE id=$1",[deliveryId]);
      expect(await repository.emailDeliveryCanRetry(organizationId,deliveryId)).toBe(true);
      expect((await repository.retryEmailDelivery(organizationId,deliveryId))?.status).toBe('retry');
      expect((await repository.retryEmailDelivery(organizationId,deliveryId))?.status).toBe('retry');
      expect(await repository.retryEmailDelivery(outsiderOrganizationId,deliveryId)).toBeNull();
      await pool.query("UPDATE invoice_email_deliveries SET status='reconciliation_required' WHERE id=$1",[deliveryId]);
      await pool.query("UPDATE delivery_provider_receipts SET first_attempt_at=NOW()-INTERVAL '24 hours' WHERE source='invoice' AND delivery_id=$1",[deliveryId]);
      expect(await repository.emailDeliveryCanRetry(organizationId,deliveryId)).toBe(false);
      expect(await repository.retryEmailDelivery(organizationId,deliveryId)).toBeNull();
      await expect(sendDurableEmail(pool,identity,key,payload,'re_test')).rejects.toMatchObject({retryable:false,providerOutcomeUnknown:true});
      expect(fetchMock).toHaveBeenCalledTimes(2);
      const providerId='11111111-2222-4333-8444-555555555555';
      fetchMock.mockResolvedValue({ok:true,json:async()=>({id:providerId,to:payload.to,subject:payload.subject,tags:[]})});
      const reconcile=app.get(DeliveryReconciliationService);
      await expect(reconcile.reconcile(memberId,'invoice',deliveryId,providerId)).rejects.toMatchObject({extensions:{code:'CONFLICT'}});
      fetchMock.mockResolvedValue({ok:true,json:async()=>({id:providerId,to:payload.to,subject:payload.subject,last_event:'delivered',tags:[{name:'itemize_delivery',value:deliveryTag(key)}]})});
      await expect(reconcile.reconcile(memberId,'invoice',deliveryId,providerId)).resolves.toBe(true);
      await expect(reconcile.reconcile(memberId,'invoice',deliveryId,providerId)).resolves.toBe(true);
      expect((await repository.findEmailDelivery(organizationId,deliveryId))?.status).toBe('sent');
      expect((await pool.query('SELECT COUNT(*)::int AS n FROM delivery_reconciliation_audit WHERE source=$1 AND delivery_id=$2',['invoice',deliveryId])).rows[0].n).toBe(1);
      const calls=fetchMock.mock.calls.length;
      await expect(sendDurableEmail(pool,identity,key,payload,'re_test')).resolves.toEqual({providerId});
      expect(fetchMock).toHaveBeenCalledTimes(calls);
      const hidden=await graphql(outsiderToken,outsiderOrganizationId,'query($id:Int!){invoiceDeliveryStatus(id:$id){deliveryId status canRetry}}',{id:invoiceId}).expect(200);
      expect(hidden.body.data.invoiceDeliveryStatus).toBeNull();
      const forbidden=await graphql(memberToken,organizationId,'mutation($source:String!,$deliveryId:Int!,$providerId:String!){reconcileEmailDelivery(source:$source,deliveryId:$deliveryId,providerId:$providerId)}',{source:'invoice',deliveryId,providerId}).expect(200);
      expect(forbidden.body.errors[0].extensions.code).toBe('FORBIDDEN');
    } finally { global.fetch=originalFetch; if(originalKey===undefined) delete process.env.RESEND_API_KEY; else process.env.RESEND_API_KEY=originalKey; }
  });

  it('creates replay-safe payment links and fences stale or ambiguous outcomes', async () => {
    invoicePaymentLinkProvider.getOrCreate.mockReset();
    invoicePaymentLinkProvider.getOrCreate.mockResolvedValue({
      kind: 'ready', sessionId: 'cs_payment_link', url: 'https://pay.test/ready',
    });
    const created = await graphql(
      memberToken, organizationId, createMutation, { input: input() },
    ).expect(200);
    const id = Number(created.body.data.createInvoice.id);

    const noCsrf = await graphql(
      memberToken, organizationId, paymentLinkMutation,
      { id, input: { idempotencyKey: 'payment-no-csrf' } }, false,
    ).expect(200);
    expect(noCsrf.body.errors[0].extensions.code).toBe('FORBIDDEN');

    const hidden = await graphql(
      outsiderToken, outsiderOrganizationId, paymentLinkMutation,
      { id, input: { idempotencyKey: 'payment-hidden' } },
    ).expect(200);
    expect(hidden.body.errors[0].extensions.code).toBe('NOT_FOUND');

    const ready = await graphql(
      memberToken, organizationId, paymentLinkMutation,
      { id, input: { idempotencyKey: 'payment-ready' } },
    ).expect(200);
    expect(ready.body.errors).toBeUndefined();
    expect(ready.body.data.createInvoicePaymentLink).toMatchObject({
      success: true, replayed: false, status: 'READY',
      url: 'https://pay.test/ready', sessionId: 'cs_payment_link',
    });
    expect(invoicePaymentLinkProvider.getOrCreate).toHaveBeenCalledWith(
      expect.objectContaining({
        invoiceId: id, organizationId, amountDue: '25.98',
        existingSessionId: null,
      }),
    );
    const replay = await graphql(
      memberToken, organizationId, paymentLinkMutation,
      { id, input: { idempotencyKey: 'payment-ready' } },
    ).expect(200);
    expect(replay.body.data.createInvoicePaymentLink).toMatchObject({
      success: true, replayed: true, status: 'READY',
      url: 'https://pay.test/ready', sessionId: 'cs_payment_link',
    });
    expect(invoicePaymentLinkProvider.getOrCreate).toHaveBeenCalledTimes(1);
    expect((await pool.query(
      `SELECT stripe_payment_intent_id, stripe_hosted_invoice_url
       FROM invoices WHERE id = $1`, [id],
    )).rows[0]).toEqual({
      stripe_payment_intent_id: 'cs_payment_link',
      stripe_hosted_invoice_url: 'https://pay.test/ready',
    });

    await pool.query(
      'UPDATE invoices SET amount_due = amount_due - 1 WHERE id = $1', [id],
    );
    const staleReplay = await graphql(
      memberToken, organizationId, paymentLinkMutation,
      { id, input: { idempotencyKey: 'payment-ready' } },
    ).expect(200);
    expect(staleReplay.body.errors[0].extensions).toMatchObject({
      code: 'CONFLICT', reason: 'INVOICE_PAYMENT_LINK_IDEMPOTENCY_CONFLICT',
    });

    const paidCreate = await graphql(
      memberToken, organizationId, createMutation, { input: input() },
    ).expect(200);
    const paidId = Number(paidCreate.body.data.createInvoice.id);
    await pool.query(
      `UPDATE invoices SET status = 'paid', amount_due = 0 WHERE id = $1`,
      [paidId],
    );
    const callsBeforePaid = invoicePaymentLinkProvider.getOrCreate.mock.calls.length;
    const paid = await graphql(
      memberToken, organizationId, paymentLinkMutation,
      { id: paidId, input: { idempotencyKey: 'payment-paid' } },
    ).expect(200);
    expect(paid.body.errors[0].extensions).toMatchObject({
      code: 'CONFLICT', reason: 'INVOICE_NOT_PAYABLE',
    });
    expect(invoicePaymentLinkProvider.getOrCreate).toHaveBeenCalledTimes(callsBeforePaid);

    const rejectedCreate = await graphql(
      memberToken, organizationId, createMutation, { input: input() },
    ).expect(200);
    const rejectedId = Number(rejectedCreate.body.data.createInvoice.id);
    invoicePaymentLinkProvider.getOrCreate.mockResolvedValueOnce({
      kind: 'rejected', message: 'Stripe rejected the request',
    });
    const rejected = await graphql(
      memberToken, organizationId, paymentLinkMutation,
      { id: rejectedId, input: { idempotencyKey: 'payment-rejected' } },
    ).expect(200);
    expect(rejected.body.data.createInvoicePaymentLink).toMatchObject({
      success: false, status: 'REJECTED', url: null, sessionId: null,
    });
    invoicePaymentLinkProvider.getOrCreate.mockResolvedValueOnce({
      kind: 'ready', sessionId: 'cs_retry', url: 'https://pay.test/retry',
    });
    const retried = await graphql(
      memberToken, organizationId, paymentLinkMutation,
      { id: rejectedId, input: { idempotencyKey: 'payment-retry' } },
    ).expect(200);
    expect(retried.body.data.createInvoicePaymentLink).toMatchObject({
      success: true, status: 'READY', sessionId: 'cs_retry',
    });

    const ambiguousCreate = await graphql(
      memberToken, organizationId, createMutation, { input: input() },
    ).expect(200);
    const ambiguousId = Number(ambiguousCreate.body.data.createInvoice.id);
    invoicePaymentLinkProvider.getOrCreate.mockRejectedValueOnce(
      new Error('connection reset after request'),
    );
    const ambiguous = await graphql(
      memberToken, organizationId, paymentLinkMutation,
      { id: ambiguousId, input: { idempotencyKey: 'payment-ambiguous' } },
    ).expect(200);
    expect(ambiguous.body.data.createInvoicePaymentLink).toMatchObject({
      success: false, status: 'RECONCILIATION_REQUIRED',
      url: null, sessionId: null,
    });
    const bypass = await graphql(
      memberToken, organizationId, paymentLinkMutation,
      { id: ambiguousId, input: { idempotencyKey: 'payment-bypass' } },
    ).expect(200);
    expect(bypass.body.errors[0].extensions).toMatchObject({
      code: 'CONFLICT', reason: 'INVOICE_PAYMENT_LINK_IN_PROGRESS',
    });

    const racedCreate = await graphql(
      memberToken, organizationId, createMutation, { input: input() },
    ).expect(200);
    const racedId = Number(racedCreate.body.data.createInvoice.id);
    invoicePaymentLinkProvider.getOrCreate.mockImplementationOnce(async () => {
      await pool.query(
        'UPDATE invoices SET amount_due = amount_due - 1 WHERE id = $1',
        [racedId],
      );
      return {
        kind: 'ready', sessionId: 'cs_stale_race',
        url: 'https://pay.test/stale-race',
      };
    });
    const raced = await graphql(
      memberToken, organizationId, paymentLinkMutation,
      { id: racedId, input: { idempotencyKey: 'payment-stale-race' } },
    ).expect(200);
    expect(raced.body.data.createInvoicePaymentLink).toMatchObject({
      success: false, status: 'RECONCILIATION_REQUIRED',
      url: null, sessionId: null,
    });
    expect((await pool.query(
      `SELECT stripe_payment_intent_id, stripe_hosted_invoice_url
       FROM invoices WHERE id = $1`, [racedId],
    )).rows[0]).toEqual({
      stripe_payment_intent_id: null, stripe_hosted_invoice_url: null,
    });
  });

  it('enforces CSRF, tenant-hidden references, and locked edit states', async () => {
    const noCsrf = await graphql(
      memberToken,
      organizationId,
      createMutation,
      { input: input() },
      false,
    ).expect(200);
    expect(noCsrf.body.errors[0].extensions.code).toBe('FORBIDDEN');

    const foreignReference = await graphql(
      memberToken,
      organizationId,
      createMutation,
      { input: { ...input(), contactId: outsiderContactId } },
    ).expect(200);
    expect(foreignReference.body.errors[0].extensions.code).toBe('NOT_FOUND');

    const invalidDates = await graphql(
      memberToken,
      organizationId,
      createMutation,
      {
        input: {
          ...input(),
          issueDate: '2026-02-02',
          dueDate: '2026-02-01',
        },
      },
    ).expect(200);
    expect(invalidDates.body.errors[0].extensions).toMatchObject({
      code: 'BAD_USER_INPUT',
      reason: 'INVALID_INVOICE_DATE_ORDER',
    });

    const created = await graphql(
      memberToken,
      organizationId,
      createMutation,
      { input: input() },
    ).expect(200);
    const id = Number(created.body.data.createInvoice.id);
    await pool.query(
      `UPDATE invoices SET status = 'paid'
       WHERE id = $1 AND organization_id = $2`,
      [id, organizationId],
    );
    const locked = await graphql(
      memberToken,
      organizationId,
      `mutation Update($id: Int!, $input: UpdateInvoiceInput!) {
        updateInvoice(id: $id, input: $input) { id }
      }`,
      { id, input: { notes: 'Forbidden edit' } },
    ).expect(200);
    expect(locked.body.errors[0].extensions).toMatchObject({
      code: 'CONFLICT',
      reason: 'NOT_EDITABLE',
    });
    const hidden = await graphql(
      outsiderToken,
      outsiderOrganizationId,
      `query Invoice($id: Int!) { invoice(id: $id) { id } }`,
      { id },
      false,
    ).expect(200);
    expect(hidden.body.errors[0].extensions.code).toBe('NOT_FOUND');
  });

  describe('an overdue invoice', () => {
    const day = (offset: number) => new Date(Date.now() + offset * 86_400_000).toISOString().slice(0, 10);
    const overdue = async (columns: Record<string, unknown> = {}) => {
      const created = await graphql(memberToken, organizationId, createMutation, {
        input: { ...input(), issueDate: day(-40), dueDate: day(-10) },
      }).expect(200);
      const id = Number(created.body.data.createInvoice.id);
      const all: Record<string, unknown> = { status: 'overdue', ...columns };
      const names = Object.keys(all);
      await pool.query(
        `UPDATE invoices SET ${names.map((name, index) => `${name} = $${index + 3}`).join(', ')}
         WHERE id = $1 AND organization_id = $2`,
        [id, organizationId, ...names.map((name) => all[name])],
      );
      return id;
    };
    const change = async (id: number, updates: Record<string, unknown>) => (await graphql(
      memberToken, organizationId,
      `mutation Update($id: Int!, $input: UpdateInvoiceInput!) {
        updateInvoice(id: $id, input: $input) { id status dueDate notes total customerName }
      }`,
      { id, input: updates },
    ).expect(200)).body;
    const stored = async (id: number) => (await pool.query(
      `SELECT to_jsonb(i) - 'updated_at' AS row FROM invoices i WHERE id = $1`, [id])).rows[0].row;

    it.each([
      [{}, 'sent'],
      [{ viewed_at: new Date() }, 'viewed'],
      [{ viewed_at: new Date(), amount_paid: 1 }, 'partial'],
    ])('takes a later due date and new notes, and goes back to where it was: %j', async (columns, status) => {
      const id = await overdue(columns);
      const before = await stored(id);
      const saved = await change(id, { dueDate: day(14), notes: 'Agreed by phone' });
      expect(saved.errors).toBeUndefined();
      expect(saved.data.updateInvoice).toMatchObject({ status, notes: 'Agreed by phone' });
      // Nothing else on the record moves.
      expect(await stored(id)).toEqual({ ...before, status, due_date: day(14), notes: 'Agreed by phone' });
    });

    it('stays overdue while the date is still past, or when only the notes change', async () => {
      const id = await overdue();
      expect((await change(id, { dueDate: day(-2) })).data.updateInvoice.status).toBe('overdue');
      expect((await change(id, { notes: null })).data.updateInvoice).toMatchObject({ status: 'overdue', notes: null });
    });

    it.each([
      { customerName: 'Someone else' }, { taxRate: '5', items: [{ name: 'X', quantity: '1', unitPrice: '1' }] },
      { items: [{ name: 'X', quantity: '1', unitPrice: '1' }] }, { issueDate: day(-5) }, { currency: 'EUR' },
      { termsAndConditions: 'New terms' }, { paymentTerms: '60' }, { businessId: null }, { contactId: null },
      { customerEmail: 'new@example.test' }, { discountValue: '5', items: [{ name: 'X', quantity: '1', unitPrice: '1' }] },
    ])('refuses anything else, even beside a new due date: %j', async (extra) => {
      const id = await overdue();
      const before = await stored(id);
      const refused = await change(id, { dueDate: day(14), ...extra });
      expect(refused.errors[0].extensions).toMatchObject({ code: 'CONFLICT', reason: 'OVERDUE_LOCKED' });
      expect(await stored(id)).toEqual(before);
    });

    it('still refuses a due date before the issue date', async () => {
      const id = await overdue();
      expect((await change(id, { dueDate: day(-60) })).errors[0].extensions.code).toBe('BAD_USER_INPUT');
    });

    it('covers one that ran late today, and no other opened or part paid invoice', async () => {
      const late = await overdue({ status: 'partial', amount_paid: 1 });
      expect((await change(late, { dueDate: day(14) })).data.updateInvoice.status).toBe('partial');
      expect((await change(late, { dueDate: day(20) })).errors[0].extensions.reason).toBe('NOT_EDITABLE');
    });

    it('is out of reach of another workspace', async () => {
      const id = await overdue();
      const hidden = await graphql(outsiderToken, outsiderOrganizationId,
        `mutation Update($id: Int!, $input: UpdateInvoiceInput!) { updateInvoice(id: $id, input: $input) { id } }`,
        { id, input: { dueDate: day(14) } }).expect(200);
      expect(hidden.body.errors[0].extensions.code).toBe('NOT_FOUND');
    });
  });

  it('allocates unique invoice numbers for concurrent creates', async () => {
    const [first, second] = await Promise.all([
      graphql(memberToken, organizationId, createMutation, { input: input() }),
      graphql(memberToken, organizationId, createMutation, { input: input() }),
    ]);
    expect(first.body.errors).toBeUndefined();
    expect(second.body.errors).toBeUndefined();
    expect(first.body.data.createInvoice.invoiceNumber)
      .not.toBe(second.body.data.createInvoice.invoiceNumber);
  });

  it('updates invoice settings safely and serializes against number allocation', async () => {
    await pool.query(
      `INSERT INTO payment_settings (
         organization_id, invoice_prefix, next_invoice_number,
         default_payment_terms, default_tax_rate, default_currency, logo_url
       ) VALUES (
         $1, 'SET-', 900, 30, 10, 'USD',
         '/uploads/logos/settings-authoritative.png'
       )
       ON CONFLICT (organization_id) DO UPDATE SET
         invoice_prefix = EXCLUDED.invoice_prefix,
         next_invoice_number = EXCLUDED.next_invoice_number,
         default_payment_terms = EXCLUDED.default_payment_terms,
         default_tax_rate = EXCLUDED.default_tax_rate,
         default_currency = EXCLUDED.default_currency,
         logo_url = EXCLUDED.logo_url`,
      [organizationId],
    );
    await pool.query(
      `INSERT INTO payment_settings (
         organization_id, invoice_prefix, next_invoice_number
       ) VALUES ($1, 'OTHER-', 33)
       ON CONFLICT (organization_id) DO UPDATE SET
         invoice_prefix = EXCLUDED.invoice_prefix,
         next_invoice_number = EXCLUDED.next_invoice_number`,
      [outsiderOrganizationId],
    );
    const settingsFields = `
      id organizationId stripeAccountId stripeConnected invoicePrefix
      nextInvoiceNumber defaultPaymentTerms defaultNotes defaultTerms
      defaultTaxRate taxId businessName businessAddress businessPhone
      businessEmail logoUrl defaultCurrency createdAt updatedAt
    `;
    const settingsQuery = `query Settings { invoiceSettings { ${settingsFields} } }`;
    const initial = await graphql(
      memberToken,
      organizationId,
      settingsQuery,
      {},
      false,
    ).expect(200);
    expect(initial.body.data.invoiceSettings).toMatchObject({
      organizationId,
      invoicePrefix: 'SET-',
      nextInvoiceNumber: 900,
      defaultTaxRate: '10.00',
    });
    const outsider = await graphql(
      outsiderToken,
      outsiderOrganizationId,
      settingsQuery,
      {},
      false,
    ).expect(200);
    expect(outsider.body.data.invoiceSettings).toMatchObject({
      organizationId: outsiderOrganizationId,
      invoicePrefix: 'OTHER-',
      nextInvoiceNumber: 33,
    });

    const updateSettings = `
      mutation UpdateSettings($input: UpdateInvoiceSettingsInput!) {
        updateInvoiceSettings(input: $input) { ${settingsFields} }
      }
    `;
    const settingsInput = {
      invoicePrefix: 'SET-',
      nextInvoiceNumber: 901,
      defaultPaymentTerms: 14,
      defaultNotes: null,
      defaultTerms: 'Net 14',
      defaultTaxRate: '8.25',
      taxId: 'TAX-123',
      businessName: 'Settings Studio',
      businessAddress: 'Phoenix, AZ',
      businessPhone: '555-0100',
      businessEmail: 'billing@example.com',
      defaultCurrency: 'usd',
    };
    const noCsrf = await graphql(
      memberToken,
      organizationId,
      updateSettings,
      { input: settingsInput },
      false,
    ).expect(200);
    expect(noCsrf.body.errors[0].extensions.code).toBe('FORBIDDEN');
    const updated = await graphql(
      memberToken,
      organizationId,
      updateSettings,
      { input: settingsInput },
    ).expect(200);
    expect(updated.body.errors).toBeUndefined();
    expect(updated.body.data.updateInvoiceSettings).toMatchObject({
      organizationId,
      invoicePrefix: 'SET-',
      nextInvoiceNumber: 901,
      defaultPaymentTerms: 14,
      defaultNotes: null,
      defaultTerms: 'Net 14',
      defaultTaxRate: '8.25',
      businessEmail: 'billing@example.com',
      defaultCurrency: 'USD',
    });
    const persisted = await pool.query<{
      invoice_prefix: string;
      next_invoice_number: number;
      default_payment_terms: number;
      default_tax_rate: string;
      business_email: string | null;
      default_currency: string;
      logo_url: string | null;
    }>(
      `SELECT invoice_prefix, next_invoice_number, default_payment_terms,
              default_tax_rate::text, business_email, default_currency,
              logo_url
       FROM payment_settings
       WHERE organization_id = $1`,
      [organizationId],
    );
    expect(persisted.rows[0]).toMatchObject({
      invoice_prefix: 'SET-',
      next_invoice_number: 901,
      default_payment_terms: 14,
      business_email: 'billing@example.com',
      default_currency: 'USD',
      logo_url: '/uploads/logos/settings-authoritative.png',
    });
    expect(Number(persisted.rows[0].default_tax_rate)).toBe(8.25);
    expect(updated.body.data.updateInvoiceSettings).toMatchObject({
      logoUrl: '/uploads/logos/settings-authoritative.png',
    });

    const regression = await graphql(
      memberToken,
      organizationId,
      updateSettings,
      { input: { nextInvoiceNumber: 900 } },
    ).expect(200);
    expect(regression.body.errors[0].extensions).toMatchObject({
      code: 'CONFLICT',
      reason: 'INVOICE_COUNTER_REGRESSION',
      current: 901,
    });
    await pool.query(
      `INSERT INTO invoices (
         organization_id, invoice_number, due_date, total, amount_due, created_by
       ) VALUES ($1, 'SET-00902', CURRENT_DATE, 0, 0, $2)`,
      [organizationId, memberId],
    );
    const collision = await graphql(
      memberToken,
      organizationId,
      updateSettings,
      { input: { nextInvoiceNumber: 902 } },
    ).expect(200);
    expect(collision.body.errors[0].extensions).toMatchObject({
      code: 'CONFLICT',
      reason: 'INVOICE_NUMBER_ALREADY_EXISTS',
    });

    const [settingsRace, invoiceRace] = await Promise.all([
      graphql(
        memberToken,
        organizationId,
        updateSettings,
        { input: { nextInvoiceNumber: 950 } },
      ),
      graphql(memberToken, organizationId, createMutation, { input: input() }),
    ]);
    expect(settingsRace.body.errors).toBeUndefined();
    expect(invoiceRace.body.errors).toBeUndefined();
    const allocated = invoiceRace.body.data.createInvoice.invoiceNumber;
    expect(['SET-00901', 'SET-00950']).toContain(allocated);
    const final = await pool.query<{
      next_invoice_number: number;
      invoice_count: number;
    }>(
      `SELECT ps.next_invoice_number,
              (SELECT COUNT(*) FROM invoices i
               WHERE i.organization_id = ps.organization_id
                 AND i.invoice_number = $2)::int AS invoice_count
       FROM payment_settings ps
       WHERE ps.organization_id = $1`,
      [organizationId, allocated],
    );
    expect(Number(final.rows[0].next_invoice_number)).toBe(
      allocated === 'SET-00950' ? 951 : 950,
    );
    expect(final.rows[0].invoice_count).toBe(1);
  });

  it('removes only the selected tenant settings logo and records durable cleanup', async () => {
    await pool.query(
      `UPDATE payment_settings
       SET logo_url = CASE organization_id
         WHEN $1 THEN '/uploads/logos/settings-primary.png'
         WHEN $2 THEN '/uploads/logos/settings-outsider.png'
       END
       WHERE organization_id = ANY($3::int[])`,
      [
        organizationId,
        outsiderOrganizationId,
        [organizationId, outsiderOrganizationId],
      ],
    );
    const mutation = `mutation {
      removeInvoiceSettingsLogo { success cleanupQueued }
    }`;
    const noCsrf = await graphql(
      memberToken,
      organizationId,
      mutation,
      {},
      false,
    ).expect(200);
    expect(noCsrf.body.errors[0].extensions.code).toBe('FORBIDDEN');

    const outsider = await graphql(
      outsiderToken,
      outsiderOrganizationId,
      mutation,
    ).expect(200);
    expect(outsider.body.data.removeInvoiceSettingsLogo).toEqual({
      success: true,
      cleanupQueued: true,
    });
    const isolated = await pool.query<{
      organization_id: number;
      logo_url: string | null;
    }>(
      `SELECT organization_id, logo_url FROM payment_settings
       WHERE organization_id = ANY($1::int[]) ORDER BY organization_id`,
      [[organizationId, outsiderOrganizationId]],
    );
    expect(isolated.rows.find(
      (row) => Number(row.organization_id) === organizationId,
    )?.logo_url).toBe('/uploads/logos/settings-primary.png');
    expect(isolated.rows.find(
      (row) => Number(row.organization_id) === outsiderOrganizationId,
    )?.logo_url).toBeNull();

    const removed = await graphql(
      memberToken,
      organizationId,
      mutation,
    ).expect(200);
    expect(removed.body.errors).toBeUndefined();
    expect(removed.body.data.removeInvoiceSettingsLogo).toEqual({
      success: true,
      cleanupQueued: true,
    });
    const queued = await pool.query<{ logo_url: string; status: string }>(
      `SELECT logo_url, status FROM invoice_logo_deletion_jobs
       WHERE organization_id = $1 AND scope = 'settings'`,
      [organizationId],
    );
    expect(queued.rows).toEqual([
      {
        logo_url: '/uploads/logos/settings-primary.png',
        status: 'queued',
      },
    ]);

    const replay = await graphql(
      memberToken,
      organizationId,
      mutation,
    ).expect(200);
    expect(replay.body.data.removeInvoiceSettingsLogo).toEqual({
      success: true,
      cleanupQueued: false,
    });
  });

  it('previews invoice email as bounded inert HTML behind tenant and CSRF guards', async () => {
    const mutation = `
      mutation PreviewInvoiceEmail($input: PreviewInvoiceEmailInput!) {
        previewInvoiceEmail(input: $input) { html }
      }
    `;
    const input = {
      message: 'Hello Ada,\nYour invoice is attached.',
      subject: 'Invoice SET-00950',
      includePaymentLink: true,
    };
    const noCsrf = await graphql(
      memberToken,
      organizationId,
      mutation,
      { input },
      false,
    ).expect(200);
    expect(noCsrf.body.errors[0].extensions.code).toBe('FORBIDDEN');
    const foreignOrganization = await graphql(
      memberToken,
      outsiderOrganizationId,
      mutation,
      { input },
    ).expect(200);
    expect(foreignOrganization.body.errors[0].extensions.code).toBe('FORBIDDEN');

    const preview = await graphql(
      memberToken,
      organizationId,
      mutation,
      { input },
    ).expect(200);
    expect(preview.body.errors).toBeUndefined();
    expect(preview.body.data.previewInvoiceEmail.html)
      .toContain('Hello Ada,\nYour invoice is attached.');
    expect(preview.body.data.previewInvoiceEmail.html).toContain('Pay now');
    expect(preview.body.data.previewInvoiceEmail.html)
      .not.toContain('Unsubscribe');

    const hostile = await graphql(
      memberToken,
      organizationId,
      mutation,
      {
        input: {
          message: '<script>window.opener.pwned=true</script>',
          subject: '</title><script>alert(1)</script>',
          includePaymentLink: true,
        },
      },
    ).expect(200);
    expect(hostile.body.errors).toBeUndefined();
    const html = hostile.body.data.previewInvoiceEmail.html;
    expect(html).toContain('&lt;script&gt;window.opener.pwned=true&lt;/script&gt;');
    expect(html).toContain('&lt;/title&gt;&lt;script&gt;alert(1)&lt;/script&gt;');
    expect(html).not.toContain('<script>alert(1)</script>');
    expect(html).toContain('Pay now');
    expect(html).not.toContain('Unsubscribe');

    const empty = await graphql(
      memberToken,
      organizationId,
      mutation,
      { input: { message: '   ' } },
    ).expect(200);
    expect(empty.body.errors[0].extensions).toMatchObject({
      code: 'BAD_USER_INPUT',
      field: 'message',
      reason: 'EMPTY_INVOICE_EMAIL_MESSAGE',
    });
  });

  const estimateMutation = `
    mutation CreateEstimate($input: CreateEstimateInput!, $idempotencyKey: String!) {
      createEstimate(input: $input, idempotencyKey: $idempotencyKey) {
        id organizationId estimateNumber contactId status issueDate validUntil
        subtotal taxAmount discountAmount total
        items { productId quantity unitPrice taxRate taxAmount total sortOrder }
      }
    }
  `;

  const estimateInput = () => ({
    contactId,
    customerName: 'Ada Estimate',
    customerEmail: 'ada@example.com',
    validUntil: new Date(Date.now() + 30 * 86_400_000).toISOString().slice(0, 10),
    discountType: 'fixed',
    discountValue: '1.00',
    items: [{
      productId,
      name: 'Consulting',
      quantity: '2',
      unitPrice: '12.50',
      taxRate: '8',
    }],
  });

  it('supports estimate CRUD with exact per-line tax and GraphQL detail parity', async () => {
    const creationKey = 'estimate-crud-create';
    const creationInput = estimateInput();
    const created = await graphql(
      memberToken,
      organizationId,
      estimateMutation,
      { input: creationInput, idempotencyKey: creationKey },
    ).expect(200);
    expect(created.body.errors).toBeUndefined();
    expect(created.body.data.createEstimate).toMatchObject({
      organizationId,
      contactId,
      status: 'draft',
      subtotal: '25.00',
      taxAmount: '1.92',
      discountAmount: '1.00',
      total: '25.92',
      items: [{ productId, taxAmount: '2.00', total: '27.00' }],
    });
    const id = Number(created.body.data.createEstimate.id);
    const replayed = await graphql(
      memberToken,
      organizationId,
      estimateMutation,
      { input: creationInput, idempotencyKey: creationKey },
    ).expect(200);
    expect(replayed.body.errors).toBeUndefined();
    expect(replayed.body.data.createEstimate).toEqual(created.body.data.createEstimate);
    const conflict = await graphql(
      memberToken,
      organizationId,
      estimateMutation,
      {
        input: { ...creationInput, customerName: 'Changed creation intent' },
        idempotencyKey: creationKey,
      },
    ).expect(200);
    expect(conflict.body.errors[0].extensions).toMatchObject({
      code: 'CONFLICT',
      reason: 'IDEMPOTENCY_KEY_REUSED',
    });
    const detail = await graphql(
      memberToken,
      organizationId,
      `query Estimate($id: Int!) {
        estimate(id: $id) {
          estimateNumber total
          items { productId taxAmount total sortOrder }
        }
      }`,
      { id },
      false,
    ).expect(200);
    expect(detail.body.errors).toBeUndefined();
    expect(detail.body.data.estimate).toMatchObject({
      estimateNumber: created.body.data.createEstimate.estimateNumber,
      total: '25.92',
      items: [{ productId, taxAmount: '2.00', total: '27.00' }],
    });
    const updated = await graphql(
      memberToken,
      organizationId,
      `mutation UpdateEstimate($id: Int!, $input: UpdateEstimateInput!) {
        updateEstimate(id: $id, input: $input) {
          id customerName subtotal taxAmount total items { name sortOrder }
        }
      }`,
      {
        id,
        input: {
          customerName: 'Updated Estimate',
          discountType: null,
          discountValue: '0',
          items: [{
            name: 'Repriced',
            quantity: '3',
            unitPrice: '10',
            taxRate: '5',
          }],
        },
      },
    ).expect(200);
    expect(updated.body.data.updateEstimate).toMatchObject({
      customerName: 'Updated Estimate',
      subtotal: '30.00',
      taxAmount: '1.50',
      total: '31.50',
      items: [{ name: 'Repriced', sortOrder: 0 }],
    });
    const deleted = await graphql(
      memberToken,
      organizationId,
      `mutation DeleteEstimate($id: Int!) {
        deleteEstimate(id: $id) { success deletedId estimateNumber }
      }`,
      { id },
    ).expect(200);
    expect(deleted.body.data.deleteEstimate).toMatchObject({
      success: true,
      deletedId: id,
    });
    const unavailable = await graphql(
      memberToken,
      organizationId,
      estimateMutation,
      { input: creationInput, idempotencyKey: creationKey },
    ).expect(200);
    expect(unavailable.body.errors[0].extensions).toMatchObject({
      code: 'CONFLICT',
      reason: 'IDEMPOTENCY_RESULT_UNAVAILABLE',
    });
  });

  it('enforces estimate CSRF, tenant references, dates, and edit states', async () => {
    const noCsrf = await graphql(
      memberToken, organizationId, estimateMutation,
      { input: estimateInput() }, false,
    ).expect(200);
    expect(noCsrf.body.errors[0].extensions.code).toBe('FORBIDDEN');
    const foreign = await graphql(
      memberToken, organizationId, estimateMutation,
      { input: { ...estimateInput(), contactId: outsiderContactId } },
    ).expect(200);
    expect(foreign.body.errors[0].extensions.code).toBe('NOT_FOUND');
    const invalidDate = await graphql(
      memberToken, organizationId, estimateMutation,
      { input: { ...estimateInput(), validUntil: '2020-01-01' } },
    ).expect(200);
    expect(invalidDate.body.errors[0].extensions).toMatchObject({
      code: 'BAD_USER_INPUT',
      reason: 'INVALID_DATE_ORDER',
    });
    const fixedDiscount = await graphql(
      memberToken,
      organizationId,
      estimateMutation,
      {
        input: {
          ...estimateInput(),
          discountValue: '101',
          items: [{
            name: 'Taxed service',
            quantity: '2',
            unitPrice: '100',
            taxRate: '100',
          }],
        },
      },
    ).expect(200);
    const invalidEffectiveDiscount = await graphql(
      memberToken,
      organizationId,
      `mutation UpdateEstimate($id: Int!, $input: UpdateEstimateInput!) {
        updateEstimate(id: $id, input: $input) { id }
      }`,
      {
        id: Number(fixedDiscount.body.data.createEstimate.id),
        input: {
          discountType: 'percent',
          items: [{
            name: 'Taxed service',
            quantity: '2',
            unitPrice: '100',
            taxRate: '100',
          }],
        },
      },
    ).expect(200);
    expect(invalidEffectiveDiscount.body.errors[0].extensions).toMatchObject({
      code: 'BAD_USER_INPUT',
      reason: 'INVALID_DISCOUNT',
    });
    const created = await graphql(
      memberToken, organizationId, estimateMutation,
      { input: estimateInput() },
    ).expect(200);
    const id = Number(created.body.data.createEstimate.id);
    await pool.query(
      `UPDATE estimates SET status = 'accepted'
       WHERE id = $1 AND organization_id = $2`,
      [id, organizationId],
    );
    const locked = await graphql(
      memberToken,
      organizationId,
      `mutation UpdateEstimate($id: Int!, $input: UpdateEstimateInput!) {
        updateEstimate(id: $id, input: $input) { id }
      }`,
      { id, input: { notes: 'Forbidden' } },
    ).expect(200);
    expect(locked.body.errors[0].extensions).toMatchObject({
      code: 'CONFLICT',
      reason: 'NOT_EDITABLE',
    });
    const hidden = await graphql(
      outsiderToken,
      outsiderOrganizationId,
      `query Estimate($id: Int!) { estimate(id: $id) { id } }`,
      { id },
      false,
    ).expect(200);
    expect(hidden.body.errors[0].extensions.code).toBe('NOT_FOUND');
  });

  it('keeps the chosen currency, falls back to the workspace default, and locks it once money arrives', async () => {
    const invoiceCurrency = async (extra: Record<string, unknown>) => {
      const id = Number((await graphql(memberToken, organizationId, createMutation, {
        input: { ...input(), ...extra } }).expect(200)).body.data.createInvoice.id);
      return { id, ...(await pool.query('SELECT currency FROM invoices WHERE id=$1', [id])).rows[0] };
    };
    const estimateCurrency = async (extra: Record<string, unknown>) => {
      const id = Number((await graphql(memberToken, organizationId, estimateMutation, {
        input: { ...estimateInput(), ...extra } }).expect(200)).body.data.createEstimate.id);
      return { id, ...(await pool.query('SELECT currency FROM estimates WHERE id=$1', [id])).rows[0] };
    };
    const update = (kind: 'Invoice' | 'Estimate', id: number, currency: string) => graphql(
      memberToken, organizationId,
      `mutation Update($id: Int!, $input: Update${kind}Input!) { update${kind}(id: $id, input: $input) { currency } }`,
      { id, input: { currency } },
    ).expect(200);
    const saved = (await pool.query('SELECT default_currency FROM payment_settings WHERE organization_id=$1', [organizationId])).rows[0];
    await pool.query("UPDATE payment_settings SET default_currency='GBP' WHERE organization_id=$1", [organizationId]);
    try {
      expect((await invoiceCurrency({})).currency).toBe('GBP');
      expect((await estimateCurrency({})).currency).toBe('GBP');
      const estimate = await estimateCurrency({ currency: 'cad' });
      expect(estimate.currency).toBe('CAD');
      expect((await update('Estimate', estimate.id, 'AUD')).body.data.updateEstimate.currency).toBe('AUD');

      const invoice = await invoiceCurrency({ currency: 'EUR' });
      expect(invoice.currency).toBe('EUR');
      expect((await update('Invoice', invoice.id, 'usd')).body.data.updateInvoice.currency).toBe('USD');
      expect((await update('Invoice', invoice.id, 'euros')).body.errors[0].extensions)
        .toMatchObject({ code: 'BAD_USER_INPUT', reason: 'INVALID_CURRENCY' });
      await pool.query('UPDATE invoices SET amount_paid=5 WHERE id=$1', [invoice.id]);
      expect((await update('Invoice', invoice.id, 'USD')).body.errors).toBeUndefined();
      expect((await update('Invoice', invoice.id, 'EUR')).body.errors[0].extensions)
        .toMatchObject({ code: 'CONFLICT', reason: 'CURRENCY_LOCKED' });
    } finally {
      await pool.query('UPDATE payment_settings SET default_currency=$2 WHERE organization_id=$1',
        [organizationId, saved.default_currency]);
    }
  });

  it('serves an estimate as a PDF to its own workspace only', async () => {
    const created = (await graphql(memberToken, organizationId, estimateMutation, { input: estimateInput() })
      .expect(200)).body.data.createEstimate;
    const download = (id: unknown, token = memberToken, org = organizationId) => request(app.getHttpServer())
      .get(`/api/estimates/${id}/pdf`)
      .set('Cookie', `itemize_auth=${token}`)
      .set('x-organization-id', String(org));
    invoicePdfRenderer.render.mockReset().mockResolvedValue(Buffer.from('%PDF-1.7\nestimate'));
    await request(app.getHttpServer()).get(`/api/estimates/${created.id}/pdf`).expect(401);
    for (const id of ['nope', '99999999999']) {
      expect((await download(id).expect(404)).body.code).toBe('NOT_FOUND');
    }
    await download(created.id, outsiderToken, outsiderOrganizationId).expect(404);
    expect(invoicePdfRenderer.render).not.toHaveBeenCalled();

    const response = await download(created.id).expect(200);
    expect(response.headers).toMatchObject({
      'content-type': 'application/pdf',
      'content-disposition': `attachment; filename="${created.estimateNumber}.pdf"`,
      'cache-control': 'private, no-store',
    });
    expect(invoicePdfRenderer.render).toHaveBeenCalledWith(expect.objectContaining({
      kind: 'estimate',
      invoice: expect.objectContaining({
        invoice_number: created.estimateNumber,
        due_date: created.validUntil,
        items: [expect.objectContaining({ name: 'Consulting' })],
      }),
    }));
  });

  it('allocates unique estimate numbers for concurrent creates', async () => {
    const [first, second] = await Promise.all([
      graphql(memberToken, organizationId, estimateMutation, { input: estimateInput() }),
      graphql(memberToken, organizationId, estimateMutation, { input: estimateInput() }),
    ]);
    expect(first.body.errors).toBeUndefined();
    expect(second.body.errors).toBeUndefined();
    expect(first.body.data.createEstimate.estimateNumber)
      .not.toBe(second.body.data.createEstimate.estimateNumber);
  });

  const deliver = async (id: number, key = 'first') => {
    estimateEmailProvider.send.mockReset().mockResolvedValue({ kind: 'sent', providerId: 'fixture' });
    const sent = await graphql(memberToken, organizationId, sendEstimateMutation, {
      id, idempotencyKey: `terms-${key}-${id}`,
    });
    expect(sent.body.errors).toBeUndefined();
    const token = /\/estimate\/([A-Za-z0-9_-]{32,128})/.exec(
      String(estimateEmailProvider.send.mock.calls[0][0].html),
    )?.[1];
    expect(token).toBeTruthy();
    return `/api/public/estimates/${token}`;
  };
  const makeDraft = async () => {
    const result = await graphql(memberToken, organizationId, estimateMutation, { input: estimateInput() });
    return Number(result.body.data.createEstimate.id);
  };
  const manual = (id: number, reason = 'Signed copy received in person') =>
    graphql(memberToken, organizationId, `mutation Manual($id: Int!, $reason: String!) {
      recordManualEstimateApproval(id: $id, reason: $reason) { status approvalMethod }
    }`, { id, reason });
  const convert = (id: number) => graphql(memberToken, organizationId,
    `mutation Convert($id: Int!) { convertEstimateToInvoice(id: $id) { invoiceId } }`, { id });
  const reprice = (id: number) => graphql(memberToken, organizationId,
    `mutation Reprice($id: Int!, $input: UpdateEstimateInput!) {
       updateEstimate(id: $id, input: $input) { total }
    }`, { id, input: { discountType: null, discountValue: '0',
      items: [{ name: 'Repriced', quantity: '3', unitPrice: '10', taxRate: '5' }] } });

  const withdraw = (id: number) => graphql(memberToken, organizationId,
    'mutation Withdraw($id: Int!) { deleteEstimate(id: $id) { deletedId } }', { id });
  const rejectedDraft = async () => {
    const id = await makeDraft();
    estimateEmailProvider.send.mockReset().mockResolvedValue({ kind: 'rejected', message: 'Rejected' });
    const variables = { id, idempotencyKey: 'reject-' + id };
    for (let attempt = 1; attempt <= 5; attempt++) {
      await pool.query('UPDATE estimate_email_deliveries SET next_attempt_at=NOW() WHERE estimate_id=$1', [id]);
      const response = await graphql(memberToken, organizationId, sendEstimateMutation, variables);
      expect(response.body.data.sendEstimate.status).toBe(attempt === 5 ? 'DEAD_LETTER' : 'RETRY');
      const view = await graphql(memberToken, organizationId,
        'query View($id:Int!){ estimate(id:$id) { status termsLocked } }', { id });
      expect(view.body.data.estimate).toEqual({ status: 'draft', termsLocked: attempt < 5 });
    }
    const token = /\/estimate\/([A-Za-z0-9_-]{32,128})/.exec(
      String(estimateEmailProvider.send.mock.calls[0][0].html),
    )?.[1];
    expect(token).toBeTruthy();
    return { id, old: '/api/public/estimates/' + token };
  };

  it('unlocks a rejected draft and accepts only a new delivery of the amended terms', async () => {
    const { id, old } = await rejectedDraft();
    await request(app.getHttpServer()).post(old + '/accept').expect(404);
    expect((await reprice(id)).body.errors).toBeUndefined();
    const link = await deliver(id, 'corrected');
    const { rows } = await pool.query(`SELECT status, payload->'items'->0->>'name' AS item
      FROM estimate_email_deliveries WHERE estimate_id=$1 ORDER BY id`, [id]);
    expect(rows).toEqual([{ status: 'dead_letter', item: 'Consulting' }, { status: 'sent', item: 'Repriced' }]);
    await request(app.getHttpServer()).post(old + '/accept').expect(404);
    await request(app.getHttpServer()).post(link + '/accept').expect(200);
    expect((await withdraw(id)).body.errors[0].extensions.code).toBe('NOT_FOUND');
    expect((await convert(id)).body.errors).toBeUndefined();
    expect((await withdraw(id)).body.errors[0].extensions.code).toBe('NOT_FOUND');
  });

  it('allows deletion after terminal rejection', async () => {
    const { id, old } = await rejectedDraft();
    expect((await withdraw(id)).body.data.deleteEstimate.deletedId).toBe(id);
    await request(app.getHttpServer()).get(old).expect(404);
  });

  it.each(['sent', 'declined', 'expired'])('withdraws %s offers and tombstones the creation key', async status => {
    const id = await makeDraft();
    const link = await deliver(id);
    if (status === 'declined') await request(app.getHttpServer()).post(link + '/decline').expect(200);
    if (status === 'expired') await pool.query("UPDATE estimates SET status='expired' WHERE id=$1", [id]);
    const receipt = await pool.query('SELECT idempotency_key FROM estimate_creation_receipts WHERE result_estimate_id=$1', [id]);
    const related = () => pool.query(`SELECT
      EXISTS(SELECT 1 FROM estimate_email_deliveries WHERE estimate_id=$1) AS delivery,
      EXISTS(SELECT 1 FROM estimate_public_capabilities WHERE estimate_id=$1) AS link,
      (SELECT result_estimate_id FROM estimate_creation_receipts
         WHERE organization_id=$2 AND idempotency_key=$3) AS result`,
      [id, organizationId, receipt.rows[0].idempotency_key]);
    expect((await related()).rows[0]).toEqual({ delivery: true, link: true, result: id });
    expect((await withdraw(id)).body.data.deleteEstimate.deletedId).toBe(id);
    expect((await related()).rows[0]).toEqual({ delivery: false, link: false, result: null });
    const tombstone = await pool.query(`SELECT result_estimate_id FROM estimate_creation_receipts
      WHERE organization_id=$1 AND idempotency_key=$2`, [organizationId, receipt.rows[0].idempotency_key]);
    expect(tombstone.rows).toEqual([{ result_estimate_id: null }]);
    await request(app.getHttpServer()).get(link).expect(404);
    await request(app.getHttpServer()).post(link + '/accept').expect(404);
  });

  it('serializes acceptance and withdrawal with exactly one winner', async () => {
    const id = await makeDraft();
    const link = await deliver(id);
    const [accepted, deleted] = await Promise.all([
      request(app.getHttpServer()).post(link + '/accept'), withdraw(id),
    ]);
    expect(deleted.status).toBe(200);
    expect([200, 404]).toContain(accepted.status);
    const winner = accepted.status === 200;
    if (winner) expect(deleted.body.errors[0].extensions.code).toBe('NOT_FOUND');
    else expect(deleted.body.data.deleteEstimate.deletedId).toBe(id);
    const { rows } = await pool.query(`SELECT
      EXISTS(SELECT 1 FROM estimates WHERE id=$1) AS estimate,
      EXISTS(SELECT 1 FROM estimate_approvals WHERE estimate_id=$1) AS approval`, [id]);
    expect(rows[0]).toEqual({ estimate: winner, approval: winner });
  });

  it('validates manual approval length in Unicode code points before writing', async () => {
    const id = await makeDraft();
    await deliver(id);
    for (const n of [4, 7, 501]) {
      expect((await manual(id, '\u{1F44D}'.repeat(n))).body.errors[0].extensions.code).toBe('BAD_USER_INPUT');
    }
    expect((await manual(id, '\u{1F44D}'.repeat(8))).body.errors).toBeUndefined();
    expect((await withdraw(id)).body.errors[0].extensions.code).toBe('NOT_FOUND');
  });

  it('rejects superseded links, expired and declined offers and unsupported historical approvals', async () => {
    const id = await makeDraft();
    const old = await deliver(id);
    const current = await deliver(id, 'resend');
    await request(app.getHttpServer()).post(old + '/accept').expect(404);
    await request(app.getHttpServer()).post(current + '/decline').expect(200);
    expect((await convert(id)).body.errors[0].extensions.code).toBe('CONFLICT');
    expect((await manual(id)).body.errors[0].extensions.code).toBe('CONFLICT');
    const expired = await makeDraft();
    const link = await deliver(expired);
    await pool.query(`UPDATE estimate_public_capabilities SET expires_at=NOW()-interval '1 second'
      WHERE estimate_id=$1`, [expired]);
    await request(app.getHttpServer()).post(link + '/accept').expect(404);
    expect((await manual(expired)).body.errors[0].extensions.code).toBe('CONFLICT');
    expect((await convert(expired)).body.errors[0].extensions.code).toBe('CONFLICT');
    const legacy = await makeDraft();
    await pool.query("UPDATE estimates SET status='accepted' WHERE id=$1", [legacy]);
    const result = await graphql(memberToken, organizationId,
      'query Estimate($id: Int!) { estimate(id:$id) { status approvalMethod } }', { id: legacy });
    expect(result.body.data.estimate).toEqual({ status: 'unknown', approvalMethod: null });
    expect((await convert(legacy)).body.errors[0].extensions.code).toBe('CONFLICT');
  });

  it('requires an authorized, attributed manual decision and invalidates the public link', async () => {
    const id = await makeDraft();
    const link = await deliver(id);
    expect((await manual(id, ' ')).body.errors[0].extensions.code).toBe('BAD_USER_INPUT');
    const roleSql = 'UPDATE organization_members SET role=$3 WHERE organization_id=$1 AND user_id=$2';
    await pool.query(roleSql, [organizationId, memberId, 'member']);
    try {
      expect((await manual(id)).body.errors[0].extensions.code).toBe('FORBIDDEN');
    } finally {
      await pool.query(roleSql, [organizationId, memberId, 'owner']);
    }
    expect((await manual(id)).body.data.recordManualEstimateApproval)
      .toEqual({ status: 'accepted', approvalMethod: 'manual' });
    const record = await pool.query('SELECT recorded_by, reason FROM estimate_approvals WHERE estimate_id=$1', [id]);
    expect(record.rows).toEqual([{ recorded_by: memberId, reason: 'Signed copy received in person' }]);
    const read = async () => (await graphql(memberToken, organizationId,
      'query Approval($id: Int!) { estimate(id:$id) { approvalDetails { approvedAt recordedBy reason } } }', { id })).body.data.estimate.approvalDetails;
    const details = { approvedAt: expect.any(String), recordedBy: memberId, reason: 'Signed copy received in person' };
    expect(await read()).toEqual(details);
    try {
      for (const role of ['admin', 'member', 'viewer']) {
        await pool.query(roleSql, [organizationId, memberId, role]);
        expect(await read()).toEqual(role === 'admin' ? details : null);
      }
    } finally {
      await pool.query(roleSql, [organizationId, memberId, 'owner']);
    }
    await request(app.getHttpServer()).post(link + '/accept').expect(404);
    expect((await convert(id)).body.errors).toBeUndefined();
  });

  it('refuses an older snapshot if terms changed before the freeze was introduced', async () => {
    const id = await makeDraft();
    const link = await deliver(id);
    await pool.query("UPDATE estimate_items SET name='Different work' WHERE estimate_id=$1", [id]);
    await request(app.getHttpServer()).post(link + '/accept').expect(404);
    expect((await manual(id)).body.errors[0].extensions.code).toBe('CONFLICT');
    expect((await convert(id)).body.errors[0].extensions.code).toBe('CONFLICT');
  });

  it('keeps the tax a client accepted when the converted invoice is edited', async () => {
    const source = await graphql(memberToken, organizationId, estimateMutation, { input: {
      ...estimateInput(), discountType: null, discountValue: '0',
      items: [
        { name: 'Deck repair', quantity: '1', unitPrice: '1000.00', taxRate: '10' },
        { name: 'Permit', quantity: '1', unitPrice: '80.00', taxRate: '0' },
      ],
    } });
    expect(source.body.errors).toBeUndefined();
    const estimateId = Number(source.body.data.createEstimate.id);
    await request(app.getHttpServer()).post(await deliver(estimateId, 'line-tax') + '/accept').expect(200);
    const converted = await convert(estimateId);
    expect(converted.body.errors).toBeUndefined();
    const id = Number(converted.body.data.convertEstimateToInvoice.invoiceId);
    const totals = 'subtotal taxRate taxAmount total amountDue items { name taxRate taxAmount }';
    const agreed = {
      subtotal: '1080.00', taxAmount: '100.00', total: '1180.00', amountDue: '1180.00',
      items: [{ name: 'Deck repair', taxAmount: '100.00' }, { name: 'Permit', taxAmount: '0.00' }],
    };
    const before = await graphql(memberToken, organizationId,
      `query View($id: Int!) { invoice(id: $id) { ${totals} } }`, { id }, false);
    expect(before.body.data.invoice).toMatchObject(agreed);

    // What the editor sends when only the phone number changed.
    const saved = await graphql(memberToken, organizationId,
      `mutation Update($id: Int!, $input: UpdateInvoiceInput!) { updateInvoice(id: $id, input: $input) { ${totals} } }`,
      { id, input: {
        customerPhone: '555-0199', taxRate: '0', discountType: 'fixed', discountValue: '0',
        items: [
          { name: 'Deck repair', quantity: '1', unitPrice: '1000', taxRate: '10' },
          { name: 'Permit', quantity: '1', unitPrice: '80', taxRate: '0' },
        ],
      } });
    expect(saved.body.errors).toBeUndefined();
    expect(saved.body.data.updateInvoice).toMatchObject(agreed);
  });

  it('taxes what is left after a discount, the same on an estimate, its invoice and a repeat invoice', async () => {
    const totals = 'subtotal discountAmount taxAmount total';
    // Only the $100 repair is taxed, and half of the $50 comes off it.
    const work = {
      discountType: 'fixed', discountValue: '50',
      items: [
        { name: 'Repair', quantity: '1', unitPrice: '100', taxRate: '10' },
        { name: 'Permit', quantity: '1', unitPrice: '100', taxRate: '0' },
      ],
    };
    const agreed = { subtotal: '200.00', discountAmount: '50.00', taxAmount: '7.50', total: '157.50' };
    const source = await graphql(memberToken, organizationId, estimateMutation, { input: { ...estimateInput(), ...work } });
    expect(source.body.data.createEstimate).toMatchObject(agreed);
    const estimateId = Number(source.body.data.createEstimate.id);
    await request(app.getHttpServer()).post(await deliver(estimateId, 'discount-tax') + '/accept').expect(200);
    const id = Number((await convert(estimateId)).body.data.convertEstimateToInvoice.invoiceId);
    const save = (input: object) => graphql(memberToken, organizationId,
      `mutation Update($id: Int!, $input: UpdateInvoiceInput!) { updateInvoice(id: $id, input: $input) { ${totals} } }`,
      { id, input: { ...work, ...input } });
    expect((await save({ taxRate: '0' })).body.data.updateInvoice).toEqual(agreed);
    // With a rate of its own, the invoice taxes all of the $150 that is left.
    expect((await save({ taxRate: '10' })).body.data.updateInvoice).toEqual({ ...agreed, taxAmount: '15.00', total: '165.00' });
    // A free job owes no tax, and a discount can't be more than the work.
    expect((await save({ taxRate: '10', discountType: 'percent', discountValue: '100' })).body.data.updateInvoice)
      .toEqual({ subtotal: '200.00', discountAmount: '200.00', taxAmount: '0.00', total: '0.00' });
    expect((await save({ taxRate: '10', discountValue: '201' })).body.errors[0].message)
      .toBe('Discount cannot make the invoice total negative');

    const repeat = await graphql(memberToken, organizationId, recurringMutation, { input: { ...recurringInput(), ...work } });
    expect(repeat.body.data.createRecurringInvoice).toMatchObject(agreed);
  });

  it('converts an estimate once and converges concurrent retries on one invoice', async () => {
    await pool.query(
      `INSERT INTO payment_settings (
         organization_id, invoice_prefix, next_invoice_number
       ) VALUES ($1, 'CONV-', 51)
       ON CONFLICT (organization_id) DO UPDATE SET
         invoice_prefix = EXCLUDED.invoice_prefix,
         next_invoice_number = EXCLUDED.next_invoice_number`,
      [organizationId],
    );
    const source = await graphql(
      memberToken,
      organizationId,
      estimateMutation,
      {
        input: {
          ...estimateInput(),
          customerPhone: '555-0100',
          customerAddress: '123 Test Way',
          notes: 'Converted notes',
          termsAndConditions: 'Converted terms',
        },
      },
    ).expect(200);
    expect(source.body.errors).toBeUndefined();
    const estimateId = Number(source.body.data.createEstimate.id);
    const conversionMutation = `mutation ConvertEstimate($id: Int!) {
      convertEstimateToInvoice(id: $id) {
        success invoiceId invoiceNumber replayed
      }
    }`;

    const noCsrf = await graphql(
      memberToken,
      organizationId,
      conversionMutation,
      { id: estimateId },
      false,
    ).expect(200);
    expect(noCsrf.body.errors[0].extensions.code).toBe('FORBIDDEN');
    const hidden = await graphql(
      outsiderToken,
      outsiderOrganizationId,
      conversionMutation,
      { id: estimateId },
    ).expect(200);
    expect(hidden.body.errors[0].extensions).toMatchObject({
      code: 'NOT_FOUND',
      reason: 'ESTIMATE_NOT_FOUND',
    });

    expect((await convert(estimateId)).body.errors[0].extensions.code).toBe('CONFLICT');
    const link = await deliver(estimateId);
    expect((await convert(estimateId)).body.errors[0].extensions.code).toBe('CONFLICT');
    expect((await reprice(estimateId)).body.errors[0].extensions.code).toBe('CONFLICT');
    const [edit, accepted] = await Promise.all([
      reprice(estimateId), request(app.getHttpServer()).post(link + '/accept').expect(200),
    ]);
    expect(edit.body.errors[0].extensions.code).toBe('CONFLICT');
    expect(accepted.body.data.estimate.total).toBe('25.92');
    const [first, second] = await Promise.all([
      graphql(
        memberToken, organizationId, conversionMutation, { id: estimateId },
      ),
      graphql(
        memberToken, organizationId, conversionMutation, { id: estimateId },
      ),
    ]);
    expect(first.body.errors).toBeUndefined();
    expect(second.body.errors).toBeUndefined();
    const results = [
      first.body.data.convertEstimateToInvoice,
      second.body.data.convertEstimateToInvoice,
    ];
    expect(results.map((result) => result.replayed).sort()).toEqual([false, true]);
    expect(new Set(results.map((result) => Number(result.invoiceId))).size).toBe(1);
    expect(new Set(results.map((result) => result.invoiceNumber))).toEqual(
      new Set(['CONV-00051']),
    );
    const invoiceId = Number(results[0].invoiceId);

    const state = await pool.query(
      `SELECT
         e.status AS estimate_status, e.converted_invoice_id,
         i.invoice_number, i.contact_id, i.customer_name, i.customer_email,
         i.customer_phone, i.customer_address, i.issue_date = CURRENT_DATE AS issued_today,
         i.due_date = CURRENT_DATE + 30 AS due_in_thirty_days,
         i.subtotal::text, i.tax_amount::text, i.discount_amount::text,
         i.discount_type, i.discount_value::text, i.total::text,
         i.amount_due::text, i.notes, i.terms_and_conditions, i.created_by
       FROM estimates e
       JOIN invoices i
         ON i.id = e.converted_invoice_id
        AND i.organization_id = e.organization_id
       WHERE e.id = $1 AND e.organization_id = $2`,
      [estimateId, organizationId],
    );
    expect(state.rows[0]).toMatchObject({
      estimate_status: 'accepted',
      converted_invoice_id: invoiceId,
      invoice_number: 'CONV-00051',
      contact_id: contactId,
      customer_name: 'Ada Estimate',
      customer_email: 'ada@example.com',
      customer_phone: '555-0100',
      customer_address: '123 Test Way',
      issued_today: true,
      due_in_thirty_days: true,
      subtotal: '25.00',
      tax_amount: '1.92',
      discount_amount: '1.00',
      discount_type: 'fixed',
      discount_value: '1.00',
      total: '25.92',
      amount_due: '25.92',
      notes: 'Converted notes',
      terms_and_conditions: 'Converted terms',
      created_by: memberId,
    });
    const items = await pool.query(
      `SELECT product_id, name, quantity::text, unit_price::text,
              tax_rate::text, tax_amount::text, total::text, sort_order
       FROM invoice_items
       WHERE invoice_id = $1 AND organization_id = $2
       ORDER BY sort_order, id`,
      [invoiceId, organizationId],
    );
    expect(items.rows).toEqual([{
      product_id: productId,
      name: 'Consulting',
      quantity: '2.00',
      unit_price: '12.50',
      tax_rate: '8.00',
      tax_amount: '2.00',
      total: '27.00',
      sort_order: 0,
    }]);
    const allocation = await pool.query<{ next_invoice_number: number }>(
      `SELECT next_invoice_number FROM payment_settings
       WHERE organization_id = $1`,
      [organizationId],
    );
    expect(Number(allocation.rows[0].next_invoice_number)).toBe(52);

    const replay = await graphql(
      memberToken, organizationId, conversionMutation, { id: estimateId },
    ).expect(200);
    expect(replay.body.errors).toBeUndefined();
    expect(replay.body.data.convertEstimateToInvoice).toEqual({
      success: true,
      invoiceId,
      invoiceNumber: 'CONV-00051',
      replayed: true,
    });
    const persistedInvoice = await pool.query<{
      id: number;
      invoice_number: string;
      total: string;
    }>(
      `SELECT id, invoice_number, total::text
       FROM invoices
       WHERE id = $1 AND organization_id = $2`,
      [invoiceId, organizationId],
    );
    expect(persistedInvoice.rows[0]).toMatchObject({
      id: invoiceId,
      invoice_number: 'CONV-00051',
      total: '25.92',
    });

    const assets = new InvoicePdfBrandAssets();
    jest.spyOn(assets, 'itemize').mockResolvedValue({ icon: null, wordmark: null });
    jest.spyOn(assets, 'businessLogo').mockResolvedValue(null);
    const renderer = new PdfLibInvoiceRenderer(assets);
    invoicePdfRenderer.render.mockReset().mockImplementationOnce(snapshot => renderer.render(snapshot));
    const pdf = await request(app.getHttpServer()).get(`/api/invoices/${invoiceId}/pdf`)
      .set('Cookie', `itemize_auth=${memberToken}`).set('x-organization-id', String(organizationId)).expect(200);
    expect(Buffer.from(pdf.body).subarray(0, 5).toString()).toBe('%PDF-');
    const printed = invoicePdfRenderer.render.mock.calls[0][0].invoice;
    expect(Number(printed.total)).toBe(Number(accepted.body.data.estimate.total));
    expect(Number(printed.subtotal)).toBe(25);
    expect(Number(printed.tax_amount)).toBe(1.92);
    expect(Number(printed.discount_amount)).toBe(1);
    expect(printed.items[0].name).toBe('Consulting');
    expect(Number(printed.items[0].unit_price)).toBe(12.5);
    expect(Number(printed.items[0].quantity)).toBe(2);
    expect(printed.terms_and_conditions).toBe('Converted terms');

    const corruptedSource = await graphql(
      memberToken,
      organizationId,
      estimateMutation,
      { input: estimateInput() },
    ).expect(200);
    const corruptedEstimateId = Number(
      corruptedSource.body.data.createEstimate.id,
    );
    const foreignInvoice = await pool.query<{ id: number }>(
      `INSERT INTO invoices (
         organization_id, invoice_number, due_date, total, amount_due, created_by
       ) VALUES ($1, $2, CURRENT_DATE + 30, 0, 0, $3)
       RETURNING id`,
      [
        outsiderOrganizationId,
        `FOREIGN-CONVERSION-${corruptedEstimateId}`,
        outsiderId,
      ],
    );
    await pool.query(
      `UPDATE estimates SET converted_invoice_id = $3
       WHERE id = $1 AND organization_id = $2`,
      [
        corruptedEstimateId,
        organizationId,
        Number(foreignInvoice.rows[0].id),
      ],
    );
    const corrupted = await graphql(
      memberToken,
      organizationId,
      conversionMutation,
      { id: corruptedEstimateId },
    ).expect(200);
    expect(corrupted.body.errors[0].extensions).toMatchObject({
      code: 'CONFLICT',
      reason: 'ESTIMATE_CONVERSION_INVALID_STATE',
    });

    const rollbackSource = await graphql(
      memberToken,
      organizationId,
      estimateMutation,
      { input: estimateInput() },
    ).expect(200);
    const rollbackEstimateId = Number(rollbackSource.body.data.createEstimate.id);
    const rollbackLink = await deliver(rollbackEstimateId);
    await request(app.getHttpServer()).post(rollbackLink + '/accept').expect(200);
    await pool.query(
      `UPDATE estimates SET total = 100000000.00
       WHERE id = $1 AND organization_id = $2`,
      [rollbackEstimateId, organizationId],
    );
    const failed = await graphql(
      memberToken,
      organizationId,
      conversionMutation,
      { id: rollbackEstimateId },
    ).expect(200);
    expect(failed.body.errors[0].extensions.code).toBe('CONFLICT');
    // Also exercise rollback after allocation. The unchanged approved snapshot
    // exceeds the narrower invoice column and must leave the counter untouched.
    const oversized = await makeDraft();
    await pool.query('UPDATE estimates SET total=100000000.00 WHERE id=$1', [oversized]);
    const oversizedLink = await deliver(oversized);
    await request(app.getHttpServer()).post(oversizedLink + '/accept').expect(200);
    expect((await convert(oversized)).body.errors[0].extensions.code).toBe('INTERNAL_SERVER_ERROR');
    const rolledBack = await pool.query(
      `SELECT status, converted_invoice_id
       FROM estimates
       WHERE id = $1 AND organization_id = $2`,
      [rollbackEstimateId, organizationId],
    );
    expect(rolledBack.rows[0]).toEqual({
      status: 'accepted',
      converted_invoice_id: null,
    });
    const allocationAfterFailures = await pool.query<{
      next_invoice_number: number;
    }>(
      `SELECT next_invoice_number FROM payment_settings
       WHERE organization_id = $1`,
      [organizationId],
    );
    expect(Number(allocationAfterFailures.rows[0].next_invoice_number)).toBe(52);
    await estimateEmailDeliveryService.runDue(10);
  });

  const sendEstimateMutation = `mutation SendEstimate(
    $id: Int!, $idempotencyKey: String!
  ) {
    sendEstimate(id: $id, idempotencyKey: $idempotencyKey) {
      success emailSent replayed deliveryId status
    }
  }`;

  it('sends an estimate once, persists evidence, and replays the request key', async () => {
    estimateEmailProvider.send.mockReset();
    estimateEmailProvider.send.mockResolvedValue({
      kind: 'sent', providerId: 'email-provider-1',
    });
    const created = await graphql(
      memberToken, organizationId, estimateMutation,
      {
        input: {
          ...estimateInput(),
          customerName: 'Ada <script>alert(1)</script>',
          customerEmail: 'send@example.com',
        },
      },
    ).expect(200);
    const id = Number(created.body.data.createEstimate.id);
    const variables = { id, idempotencyKey: `estimate-send-${id}` };

    const noCsrf = await graphql(
      memberToken, organizationId, sendEstimateMutation, variables, false,
    ).expect(200);
    expect(noCsrf.body.errors[0].extensions.code).toBe('FORBIDDEN');
    const hidden = await graphql(
      outsiderToken, outsiderOrganizationId, sendEstimateMutation, variables,
    ).expect(200);
    expect(hidden.body.errors[0].extensions.code).toBe('NOT_FOUND');
    expect(estimateEmailProvider.send).not.toHaveBeenCalled();

    const sent = await graphql(
      memberToken, organizationId, sendEstimateMutation, variables,
    ).expect(200);
    expect(sent.body.errors).toBeUndefined();
    expect(sent.body.data.sendEstimate).toMatchObject({
      success: true, emailSent: true, replayed: false, status: 'SENT',
    });
    expect(estimateEmailProvider.send).toHaveBeenCalledTimes(1);
    expect(estimateEmailProvider.send.mock.calls[0][0]).toMatchObject({
      to: 'send@example.com',
      idempotencyKey: `estimate-email:${organizationId}:${sent.body.data.sendEstimate.deliveryId}`,
    });
    expect(estimateEmailProvider.send.mock.calls[0][0].html)
      .toContain('A new estimate');
    expect(estimateEmailProvider.send.mock.calls[0][0].subject)
      .toBe('Your estimate');
    expect(estimateEmailProvider.send.mock.calls[0][0].html)
      .not.toContain(created.body.data.createEstimate.estimateNumber);
    // The client hears from the business, so its name leads and Itemize signs off.
    expect(estimateEmailProvider.send.mock.calls[0][0].fromName).toBe('Settings Studio');
    expect(estimateEmailProvider.send.mock.calls[0][0].html).not.toContain('cover.png');
    expect(estimateEmailProvider.send.mock.calls[0][0].html).toContain('Sent with Itemize');
    expect(estimateEmailProvider.send.mock.calls[0][0].html)
      .toContain('Ada &lt;script&gt;alert(1)&lt;/script&gt;');
    expect(estimateEmailProvider.send.mock.calls[0][0].html)
      .not.toContain('<script>');

    const replay = await graphql(
      memberToken, organizationId, sendEstimateMutation, variables,
    ).expect(200);
    expect(replay.body.data.sendEstimate).toMatchObject({
      success: true, emailSent: true, replayed: true, status: 'SENT',
      deliveryId: sent.body.data.sendEstimate.deliveryId,
    });
    expect(estimateEmailProvider.send).toHaveBeenCalledTimes(1);
    const state = await pool.query(
      `SELECT e.status, e.sent_at IS NOT NULL AS has_sent_at,
              d.status AS delivery_status, d.provider_id, d.attempt_count
       FROM estimates e
       JOIN estimate_email_deliveries d
         ON d.estimate_id = e.id AND d.organization_id = e.organization_id
       WHERE e.id = $1 AND e.organization_id = $2`,
      [id, organizationId],
    );
    expect(state.rows[0]).toEqual({
      status: 'sent', has_sent_at: true, delivery_status: 'sent',
      provider_id: 'email-provider-1', attempt_count: 1,
    });

    const html = String(estimateEmailProvider.send.mock.calls[0][0].html);
    const publicToken = /\/estimate\/([A-Za-z0-9_-]{32,128})/.exec(html)?.[1];
    expect(publicToken).toBeTruthy();
    const opened = await request(app.getHttpServer())
      .get(`/api/public/estimates/${publicToken}`)
      .expect(200);
    expect(opened.headers['cache-control']).toBe('private, no-store');
    expect(opened.body.data).toMatchObject({
      estimate: {
        number: created.body.data.createEstimate.estimateNumber,
        status: 'sent',
        total: '25.92',
      },
      customer: { name: 'Ada <script>alert(1)</script>' },
      business: { name: 'Settings Studio' },
      items: [expect.objectContaining({ name: 'Consulting' })],
    });
    expect(JSON.stringify(opened.body.data)).not.toContain('organization_id');
    expect(JSON.stringify(opened.body.data)).not.toContain('customer_email');

    const accepted = await request(app.getHttpServer())
      .post(`/api/public/estimates/${publicToken}/accept`)
      .expect(200);
    expect(accepted.body.data.estimate.status).toBe('accepted');
    await request(app.getHttpServer())
      .post(`/api/public/estimates/${publicToken}/accept`)
      .expect(200);
    const rejectedOpposite = await request(app.getHttpServer())
      .post(`/api/public/estimates/${publicToken}/decline`)
      .expect(409);
    expect(rejectedOpposite.body.error.reason).toBe('ESTIMATE_RESPONSE_FINALIZED');
    const recipientState = await pool.query(
      `SELECT status, viewed_at IS NOT NULL AS viewed,
              accepted_at IS NOT NULL AS accepted, declined_at
       FROM estimates WHERE id = $1 AND organization_id = $2`,
      [id, organizationId],
    );
    expect(recipientState.rows[0]).toEqual({
      status: 'accepted', viewed: true, accepted: true, declined_at: null,
    });
    const queuedNotice = await pool.query<{
      delivery_type: string; recipient_email: string; status: string;
      requested_by_user_id: number; payload: Record<string, unknown>;
    }>(
      `SELECT delivery_type,recipient_email,status,requested_by_user_id,payload
       FROM estimate_email_deliveries
       WHERE organization_id=$1 AND estimate_id=$2
         AND delivery_type='estimate_accepted'`,
      [organizationId, id],
    );
    expect(queuedNotice.rows).toHaveLength(1);
    expect(queuedNotice.rows[0]).toMatchObject({
      delivery_type: 'estimate_accepted',
      recipient_email: memberEmail,
      status: 'queued',
      requested_by_user_id: memberId,
      payload: {
        response: 'accepted',
        estimateNumber: created.body.data.createEstimate.estimateNumber,
        customerName: 'Ada <script>alert(1)</script>',
        total: '25.92',
        currency: 'USD',
        businessName: 'Settings Studio',
        recipientName: 'Invoice Member',
      },
    });
    await pool.query(
      `UPDATE organizations SET subscription_status='none'
       WHERE id=$1`,
      [organizationId],
    );
    try {
      await estimateEmailDeliveryService.runDue(10);
    } finally {
      await pool.query(
        `UPDATE organizations SET subscription_status='active'
         WHERE id=$1`,
        [organizationId],
      );
    }
    expect(estimateEmailProvider.send).toHaveBeenCalledTimes(2);
    expect(estimateEmailProvider.send.mock.calls[1][0]).toMatchObject({
      to: memberEmail,
      subject: 'Your estimate was accepted',
    });
    expect(estimateEmailProvider.send.mock.calls[1][0].html)
      .toContain('Estimate accepted');
    expect(estimateEmailProvider.send.mock.calls[1][0].html)
      .not.toContain(created.body.data.createEstimate.estimateNumber);
    expect(estimateEmailProvider.send.mock.calls[1][0].html)
      .not.toContain('border-radius:999px');
    expect(estimateEmailProvider.send.mock.calls[1][0].html)
      .toContain('https://itemize.cloud/cover.png');
    expect(estimateEmailProvider.send.mock.calls[1][0].html)
      .toContain('/estimates/');
    expect(estimateEmailProvider.send.mock.calls[1][0].html)
      .not.toContain(`/estimate/${publicToken}`);
    const deliveredNotice = await pool.query<{ status: string; provider_id: string }>(
      `SELECT status,provider_id FROM estimate_email_deliveries
       WHERE organization_id=$1 AND estimate_id=$2
         AND delivery_type='estimate_accepted'`,
      [organizationId, id],
    );
    expect(deliveredNotice.rows[0]).toEqual({
      status: 'sent', provider_id: 'email-provider-1',
    });
  });

  it('queues and delivers one declined-estimate notification', async () => {
    estimateEmailProvider.send.mockReset();
    estimateEmailProvider.send.mockResolvedValue({
      kind: 'sent', providerId: 'email-provider-declined',
    });
    const created = await graphql(
      memberToken, organizationId, estimateMutation,
      { input: { ...estimateInput(), customerEmail: 'decline@example.com' } },
    ).expect(200);
    const id = Number(created.body.data.createEstimate.id);
    await graphql(
      memberToken,
      organizationId,
      sendEstimateMutation,
      { id, idempotencyKey: `estimate-decline-${id}` },
    ).expect(200);
    const html = String(estimateEmailProvider.send.mock.calls[0][0].html);
    const publicToken = /\/estimate\/([A-Za-z0-9_-]{32,128})/.exec(html)?.[1];
    expect(publicToken).toBeTruthy();

    await request(app.getHttpServer())
      .post(`/api/public/estimates/${publicToken}/decline`)
      .expect(200);
    await request(app.getHttpServer())
      .post(`/api/public/estimates/${publicToken}/decline`)
      .expect(200);
    const notices = await pool.query<{ status: string }>(
      `SELECT status FROM estimate_email_deliveries
       WHERE organization_id=$1 AND estimate_id=$2
         AND delivery_type='estimate_declined'`,
      [organizationId, id],
    );
    expect(notices.rows).toEqual([{ status: 'queued' }]);

    await estimateEmailDeliveryService.runDue(10);
    expect(estimateEmailProvider.send).toHaveBeenCalledTimes(2);
    expect(estimateEmailProvider.send.mock.calls[1][0]).toMatchObject({
      to: memberEmail,
      subject: 'Your estimate was declined',
    });
    expect(estimateEmailProvider.send.mock.calls[1][0].html)
      .toContain('Estimate declined');
    expect(estimateEmailProvider.send.mock.calls[1][0].html)
      .not.toContain(created.body.data.createEstimate.estimateNumber);
    expect(estimateEmailProvider.send.mock.calls[1][0].html)
      .not.toContain('border-radius:999px');
    expect(estimateEmailProvider.send.mock.calls[1][0].html)
      .toContain('https://itemize.cloud/cover.png');
  });

  it('keeps a recorded response when its notification retries', async () => {
    estimateEmailProvider.send.mockReset();
    estimateEmailProvider.send
      .mockResolvedValueOnce({ kind: 'sent', providerId: 'email-provider-response-source' })
      .mockResolvedValueOnce({ kind: 'rejected', message: 'Provider unavailable' })
      .mockResolvedValueOnce({ kind: 'sent', providerId: 'email-provider-response-retry' });
    const created = await graphql(
      memberToken, organizationId, estimateMutation,
      { input: { ...estimateInput(), customerEmail: 'response-retry@example.com' } },
    ).expect(200);
    const id = Number(created.body.data.createEstimate.id);
    await graphql(
      memberToken,
      organizationId,
      sendEstimateMutation,
      { id, idempotencyKey: `estimate-response-retry-${id}` },
    ).expect(200);
    const html = String(estimateEmailProvider.send.mock.calls[0][0].html);
    const publicToken = /\/estimate\/([A-Za-z0-9_-]{32,128})/.exec(html)?.[1];
    expect(publicToken).toBeTruthy();

    await request(app.getHttpServer())
      .post(`/api/public/estimates/${publicToken}/accept`)
      .expect(200);
    await estimateEmailDeliveryService.runDue(10);
    const failed = await pool.query<{
      estimate_status: string; delivery_status: string; attempt_count: number;
    }>(
      `SELECT estimate.status AS estimate_status,
              delivery.status AS delivery_status,delivery.attempt_count
       FROM estimates estimate
       JOIN estimate_email_deliveries delivery
         ON delivery.estimate_id=estimate.id
        AND delivery.organization_id=estimate.organization_id
       WHERE estimate.id=$1 AND estimate.organization_id=$2
         AND delivery.delivery_type='estimate_accepted'`,
      [id, organizationId],
    );
    expect(failed.rows[0]).toEqual({
      estimate_status: 'accepted', delivery_status: 'retry', attempt_count: 1,
    });

    await pool.query(
      `UPDATE estimate_email_deliveries SET next_attempt_at=CURRENT_TIMESTAMP
       WHERE organization_id=$1 AND estimate_id=$2
         AND delivery_type='estimate_accepted'`,
      [organizationId, id],
    );
    await estimateEmailDeliveryService.runDue(10);
    const retried = await pool.query<{ status: string; attempt_count: number }>(
      `SELECT status,attempt_count FROM estimate_email_deliveries
       WHERE organization_id=$1 AND estimate_id=$2
         AND delivery_type='estimate_accepted'`,
      [organizationId, id],
    );
    expect(retried.rows[0]).toEqual({ status: 'sent', attempt_count: 2 });
  });

  it('keeps failed and ambiguous estimate deliveries honest and retryable', async () => {
    estimateEmailProvider.send.mockReset();
    estimateEmailProvider.send.mockResolvedValueOnce({
      kind: 'rejected', message: 'Provider unavailable',
    });
    const created = await graphql(
      memberToken, organizationId, estimateMutation,
      { input: { ...estimateInput(), customerEmail: 'retry@example.com' } },
    ).expect(200);
    const id = Number(created.body.data.createEstimate.id);
    const variables = { id, idempotencyKey: `estimate-retry-${id}` };
    const failed = await graphql(
      memberToken, organizationId, sendEstimateMutation, variables,
    ).expect(200);
    expect(failed.body.data.sendEstimate).toMatchObject({
      success: false, emailSent: false, replayed: false, status: 'RETRY',
    });
    const unchanged = await pool.query(
      `SELECT status, sent_at FROM estimates
       WHERE id = $1 AND organization_id = $2`,
      [id, organizationId],
    );
    expect(unchanged.rows[0]).toEqual({ status: 'draft', sent_at: null });
    expect((await reprice(id)).body.errors[0].extensions.code).toBe('CONFLICT');

    await pool.query(
      `UPDATE estimate_email_deliveries SET next_attempt_at = CURRENT_TIMESTAMP
       WHERE estimate_id = $1 AND organization_id = $2`,
      [id, organizationId],
    );
    estimateEmailProvider.send.mockResolvedValueOnce({
      kind: 'sent', providerId: 'email-provider-retry',
    });
    await expect(estimateEmailDeliveryService.runDue(10)).resolves.toEqual(
      expect.objectContaining({ sent: expect.any(Number) }),
    );
    const retried = await pool.query(
      `SELECT e.status, d.status AS delivery_status, d.attempt_count
       FROM estimates e JOIN estimate_email_deliveries d
         ON d.estimate_id = e.id AND d.organization_id = e.organization_id
       WHERE e.id = $1 AND e.organization_id = $2`,
      [id, organizationId],
    );
    expect(retried.rows[0]).toEqual({
      status: 'sent', delivery_status: 'sent', attempt_count: 2,
    });

    const ambiguousSource = await graphql(
      memberToken, organizationId, estimateMutation,
      { input: { ...estimateInput(), customerEmail: 'ambiguous@example.com' } },
    ).expect(200);
    const ambiguousId = Number(ambiguousSource.body.data.createEstimate.id);
    estimateEmailProvider.send.mockRejectedValueOnce(new Error('Request timed out'));
    const ambiguous = await graphql(
      memberToken,
      organizationId,
      sendEstimateMutation,
      { id: ambiguousId, idempotencyKey: `estimate-ambiguous-${ambiguousId}` },
    ).expect(200);
    expect(ambiguous.body.data.sendEstimate).toMatchObject({
      success: false,
      emailSent: false,
      status: 'RECONCILIATION_REQUIRED',
    });
    const quarantined = await pool.query(
      `SELECT e.status, d.status AS delivery_status
       FROM estimates e JOIN estimate_email_deliveries d
         ON d.estimate_id = e.id AND d.organization_id = e.organization_id
       WHERE e.id = $1 AND e.organization_id = $2`,
      [ambiguousId, organizationId],
    );
    expect(quarantined.rows[0]).toEqual({
      status: 'draft', delivery_status: 'reconciliation_required',
    });
  });

  it('validates estimate send keys, recipient presence, and terminal state', async () => {
    const missingEmail = await graphql(
      memberToken, organizationId, estimateMutation,
      { input: { ...estimateInput(), customerEmail: null } },
    ).expect(200);
    const missingId = Number(missingEmail.body.data.createEstimate.id);
    const missing = await graphql(
      memberToken, organizationId, sendEstimateMutation,
      { id: missingId, idempotencyKey: 'missing-email' },
    ).expect(200);
    expect(missing.body.errors[0].extensions).toMatchObject({
      code: 'BAD_USER_INPUT', reason: 'ESTIMATE_CUSTOMER_EMAIL_REQUIRED',
    });
    const invalid = await graphql(
      memberToken, organizationId, sendEstimateMutation,
      { id: missingId, idempotencyKey: 'invalid key' },
    ).expect(200);
    expect(invalid.body.errors[0].extensions).toMatchObject({
      code: 'BAD_USER_INPUT', reason: 'INVALID_IDEMPOTENCY_KEY',
    });
    await pool.query(
      `UPDATE estimates SET status = 'accepted'
       WHERE id = $1 AND organization_id = $2`,
      [missingId, organizationId],
    );
    const terminal = await graphql(
      memberToken, organizationId, sendEstimateMutation,
      { id: missingId, idempotencyKey: 'terminal-estimate' },
    ).expect(200);
    expect(terminal.body.errors[0].extensions).toMatchObject({
      code: 'CONFLICT', reason: 'ESTIMATE_SEND_INVALID_STATE',
    });
  });

  const recurringMutation = `
    mutation CreateRecurringInvoice(
      $input: CreateRecurringInvoiceInput!, $idempotencyKey: String!
    ) {
      createRecurringInvoice(input: $input, idempotencyKey: $idempotencyKey) {
        id organizationId templateName contactId frequency status
        startDate endDate nextRunDate subtotal taxAmount discountAmount total
        items { productId name quantity unitPrice taxRate }
      }
    }
  `;

  const recurringInput = () => ({
    templateName: 'Monthly Consulting',
    contactId,
    customerName: 'Ada Recurring',
    customerEmail: 'ada@example.com',
    frequency: 'monthly',
    startDate: '2026-07-20',
    endDate: '2026-10-20',
    discountType: 'fixed',
    discountValue: '1.00',
    items: [{
      productId,
      name: 'Consulting',
      quantity: '2',
      unitPrice: '12.50',
      taxRate: '8',
    }],
  });

  it('supports recurring CRUD and recalculates stored items', async () => {
    const creationKey = 'recurring-crud-create';
    const creationInput = recurringInput();
    const created = await graphql(
      memberToken, organizationId, recurringMutation,
      { input: creationInput, idempotencyKey: creationKey },
    ).expect(200);
    expect(created.body.errors).toBeUndefined();
    expect(created.body.data.createRecurringInvoice).toMatchObject({
      organizationId,
      contactId,
      status: 'active',
      nextRunDate: '2026-07-20',
      subtotal: '25.00',
      taxAmount: '1.92',
      discountAmount: '1.00',
      total: '25.92',
      items: [{ productId, unitPrice: '12.50', taxRate: '8' }],
    });
    const id = Number(created.body.data.createRecurringInvoice.id);
    const replayed = await graphql(
      memberToken,
      organizationId,
      recurringMutation,
      { input: creationInput, idempotencyKey: creationKey },
    ).expect(200);
    expect(replayed.body.errors).toBeUndefined();
    expect(replayed.body.data.createRecurringInvoice)
      .toEqual(created.body.data.createRecurringInvoice);
    const conflict = await graphql(
      memberToken,
      organizationId,
      recurringMutation,
      {
        input: { ...creationInput, templateName: 'Changed creation intent' },
        idempotencyKey: creationKey,
      },
    ).expect(200);
    expect(conflict.body.errors[0].extensions).toMatchObject({
      code: 'CONFLICT',
      reason: 'IDEMPOTENCY_KEY_REUSED',
    });
    const detail = await graphql(
      memberToken,
      organizationId,
      `query RecurringInvoice($id: Int!) {
        recurringInvoice(id: $id) { id templateName }
      }`,
      { id },
      false,
    ).expect(200);
    expect(detail.body.data.recurringInvoice).toEqual({
      id,
      templateName: 'Monthly Consulting',
    });
    const updated = await graphql(
      memberToken,
      organizationId,
      `mutation UpdateRecurringInvoice(
        $id: Int!, $input: UpdateRecurringInvoiceInput!
      ) {
        updateRecurringInvoice(id: $id, input: $input) {
          id templateName frequency subtotal taxAmount discountAmount total
        }
      }`,
      {
        id,
        input: {
          templateName: 'Weekly Consulting',
          frequency: 'weekly',
          discountType: 'percent',
          discountValue: '10',
        },
      },
    ).expect(200);
    expect(updated.body.data.updateRecurringInvoice).toMatchObject({
      templateName: 'Weekly Consulting',
      frequency: 'weekly',
      subtotal: '25.00',
      taxAmount: '1.80',
      discountAmount: '2.50',
      total: '24.30',
    });
    const pause = await graphql(
      memberToken,
      organizationId,
      `mutation PauseRecurringInvoice($id: Int!) {
        pauseRecurringInvoice(id: $id) { id status }
      }`,
      { id },
    ).expect(200);
    expect(pause.body.data.pauseRecurringInvoice).toEqual({
      id,
      status: 'paused',
    });
    const paused = await graphql(
      memberToken,
      organizationId,
      `query RecurringInvoices($filter: RecurringInvoiceFilterInput) {
        recurringInvoices(filter: $filter) {
          nodes { id status }
          pageInfo { total }
        }
      }`,
      { filter: { status: 'paused' } },
      false,
    ).expect(200);
    expect(paused.body.data.recurringInvoices.nodes).toContainEqual({ id, status: 'paused' });
    const deleted = await graphql(
      memberToken,
      organizationId,
      `mutation DeleteRecurringInvoice($id: Int!) {
        deleteRecurringInvoice(id: $id) { success deletedId templateName }
      }`,
      { id },
    ).expect(200);
    expect(deleted.body.data.deleteRecurringInvoice).toMatchObject({
      success: true,
      deletedId: id,
      templateName: 'Weekly Consulting',
    });
    const unavailable = await graphql(
      memberToken,
      organizationId,
      recurringMutation,
      { input: creationInput, idempotencyKey: creationKey },
    ).expect(200);
    expect(unavailable.body.errors[0].extensions).toMatchObject({
      code: 'CONFLICT',
      reason: 'IDEMPOTENCY_RESULT_UNAVAILABLE',
    });
  });

  it('supports recurring lifecycle transitions and bounded generated-invoice history', async () => {
    const created = await graphql(
      memberToken, organizationId, recurringMutation,
      { input: { ...recurringInput(), endDate: null } },
    ).expect(200);
    const id = Number(created.body.data.createRecurringInvoice.id);
    const inserted = await pool.query<{ id: number; invoice_number: string }>(
      `INSERT INTO invoices (
         organization_id, invoice_number, due_date, total, amount_due,
         status, recurring_template_id, created_by, created_at
       ) VALUES
         ($1, $2, CURRENT_DATE, 10, 10, 'draft', $4, $5, NOW() - INTERVAL '1 day'),
         ($1, $3, CURRENT_DATE, 20, 20, 'sent', $4, $5, NOW())
       RETURNING id, invoice_number`,
      [
        organizationId,
        `INV-HISTORY-${id}-1`,
        `INV-HISTORY-${id}-2`,
        id,
        memberId,
      ],
    );
    const history = await graphql(
      memberToken,
      organizationId,
      `query RecurringInvoiceHistory($id: Int!, $page: PageInput) {
        recurringInvoiceHistory(id: $id, page: $page) {
          nodes { id invoiceNumber total status createdAt }
          pageInfo { page pageSize total totalPages hasNextPage }
        }
      }`,
      { id, page: { page: 1, pageSize: 1 } },
      false,
    ).expect(200);
    expect(history.body.errors).toBeUndefined();
    expect(history.body.data.recurringInvoiceHistory).toMatchObject({
      nodes: [{
        id: Number(inserted.rows[1].id),
        invoiceNumber: `INV-HISTORY-${id}-2`,
        total: '20.00',
        status: 'sent',
      }],
      pageInfo: {
        page: 1,
        pageSize: 1,
        total: 2,
        totalPages: 2,
        hasNextPage: true,
      },
    });
    const noCsrf = await graphql(
      memberToken,
      organizationId,
      `mutation PauseRecurringInvoice($id: Int!) {
        pauseRecurringInvoice(id: $id) { id }
      }`,
      { id },
      false,
    ).expect(200);
    expect(noCsrf.body.errors[0].extensions.code).toBe('FORBIDDEN');
    const paused = await graphql(
      memberToken,
      organizationId,
      `mutation PauseRecurringInvoice($id: Int!) {
        pauseRecurringInvoice(id: $id) { id status nextRunDate }
      }`,
      { id },
    ).expect(200);
    expect(paused.body.data.pauseRecurringInvoice).toMatchObject({
      id,
      status: 'paused',
    });
    const pauseReplay = await graphql(
      memberToken,
      organizationId,
      `mutation PauseRecurringInvoice($id: Int!) {
        pauseRecurringInvoice(id: $id) { id }
      }`,
      { id },
    ).expect(200);
    expect(pauseReplay.body.errors[0].extensions).toMatchObject({
      code: 'CONFLICT',
      reason: 'RECURRING_INVOICE_NOT_ACTIVE',
      actualStatus: 'paused',
    });
    await pool.query(
      `UPDATE recurring_invoice_templates
       SET next_run_date = CURRENT_DATE - INTERVAL '40 days'
       WHERE id = $1 AND organization_id = $2`,
      [id, organizationId],
    );
    const resumed = await graphql(
      memberToken,
      organizationId,
      `mutation ResumeRecurringInvoice($id: Int!) {
        resumeRecurringInvoice(id: $id) { id status nextRunDate }
      }`,
      { id },
    ).expect(200);
    expect(resumed.body.errors).toBeUndefined();
    expect(resumed.body.data.resumeRecurringInvoice).toMatchObject({
      id,
      status: 'active',
    });
    const dateCheck = await pool.query<{ future: boolean }>(
      `SELECT next_run_date > CURRENT_DATE AS future
       FROM recurring_invoice_templates
       WHERE id = $1 AND organization_id = $2`,
      [id, organizationId],
    );
    expect(dateCheck.rows[0].future).toBe(true);
    const detail = await graphql(
      memberToken,
      organizationId,
      `query RecurringInvoice($id: Int!) {
        recurringInvoice(id: $id) { id status nextRunDate }
      }`,
      { id },
      false,
    ).expect(200);
    expect(detail.body.data.recurringInvoice).toMatchObject({
      id,
      status: 'active',
    });
    expect(detail.body.data.recurringInvoice.nextRunDate)
      .toBe(resumed.body.data.resumeRecurringInvoice.nextRunDate);
    const resumeReplay = await graphql(
      memberToken,
      organizationId,
      `mutation ResumeRecurringInvoice($id: Int!) {
        resumeRecurringInvoice(id: $id) { id }
      }`,
      { id },
    ).expect(200);
    expect(resumeReplay.body.errors[0].extensions).toMatchObject({
      code: 'CONFLICT',
      reason: 'RECURRING_INVOICE_NOT_PAUSED',
      actualStatus: 'active',
    });
    const hidden = await graphql(
      outsiderToken,
      outsiderOrganizationId,
      `query RecurringInvoiceHistory($id: Int!) {
        recurringInvoiceHistory(id: $id) { nodes { id } }
      }`,
      { id },
      false,
    ).expect(200);
    expect(hidden.body.errors[0].extensions.code).toBe('NOT_FOUND');
  });

  it('previews without reserving and clones a tenant-owned invoice transactionally', async () => {
    await pool.query(
      `INSERT INTO payment_settings (
         organization_id, invoice_prefix, next_invoice_number
       ) VALUES ($1, 'REC-', 37)
       ON CONFLICT (organization_id) DO UPDATE SET
         invoice_prefix = EXCLUDED.invoice_prefix,
         next_invoice_number = EXCLUDED.next_invoice_number`,
      [organizationId],
    );
    const previewDocument = `query PreviewRecurringInvoiceNumber {
      previewRecurringInvoiceNumber
    }`;
    const firstPreview = await graphql(
      memberToken, organizationId, previewDocument, {}, false,
    ).expect(200);
    const secondPreview = await graphql(
      memberToken, organizationId, previewDocument, {}, false,
    ).expect(200);
    expect(firstPreview.body.data.previewRecurringInvoiceNumber).toBe('REC-00037');
    expect(secondPreview.body.data.previewRecurringInvoiceNumber).toBe('REC-00037');
    const unreserved = await pool.query<{ next_invoice_number: number }>(
      `SELECT next_invoice_number FROM payment_settings
       WHERE organization_id = $1`,
      [organizationId],
    );
    expect(Number(unreserved.rows[0].next_invoice_number)).toBe(37);

    const source = await graphql(
      memberToken,
      organizationId,
      createMutation,
      {
        input: {
          ...input(),
          notes: 'Copied source notes',
          paymentTerms: '14',
        },
      },
    ).expect(200);
    expect(source.body.errors).toBeUndefined();
    const sourceId = Number(source.body.data.createInvoice.id);
    expect(source.body.data.createInvoice.invoiceNumber).toBe('REC-00037');
    const sourceBefore = await pool.query(
      `SELECT total::text, amount_due::text, status, is_recurring_source,
              (SELECT COUNT(*) FROM invoice_items ii
               WHERE ii.invoice_id = invoices.id
                 AND ii.organization_id = invoices.organization_id)::int AS item_count
       FROM invoices
       WHERE id = $1 AND organization_id = $2`,
      [sourceId, organizationId],
    );

    const cloneMutation = `mutation CreateRecurringInvoiceFromInvoice(
      $invoiceId: Int!, $input: CreateRecurringInvoiceFromInvoiceInput!,
      $idempotencyKey: String!
    ) {
      createRecurringInvoiceFromInvoice(
        invoiceId: $invoiceId,
        input: $input,
        idempotencyKey: $idempotencyKey
      ) {
        id organizationId templateName sourceInvoiceId sourceInvoiceNumber
        contactId frequency startDate endDate nextRunDate status
        subtotal taxAmount discountAmount discountType discountValue total
        notes paymentTerms
        items { productId name description quantity unitPrice taxRate }
      }
    }`;
    const cloneInput = {
      templateName: 'Copied monthly invoice',
      frequency: 'monthly',
      startDate: '2026-07-21',
      endDate: '2026-12-21',
    };
    const noCsrf = await graphql(
      memberToken,
      organizationId,
      cloneMutation,
      { invoiceId: sourceId, input: cloneInput },
      false,
    ).expect(200);
    expect(noCsrf.body.errors[0].extensions.code).toBe('FORBIDDEN');
    const cloned = await graphql(
      memberToken,
      organizationId,
      cloneMutation,
      {
        invoiceId: sourceId,
        input: cloneInput,
        idempotencyKey: 'recurring-clone-source',
      },
    ).expect(200);
    expect(cloned.body.errors).toBeUndefined();
    expect(cloned.body.data.createRecurringInvoiceFromInvoice).toMatchObject({
      organizationId,
      templateName: 'Copied monthly invoice',
      sourceInvoiceId: sourceId,
      sourceInvoiceNumber: 'REC-00037',
      contactId,
      frequency: 'monthly',
      startDate: '2026-07-21',
      endDate: '2026-12-21',
      nextRunDate: '2026-07-21',
      status: 'active',
      subtotal: '25.00',
      taxAmount: '1.98',
      discountAmount: '1.00',
      discountType: 'fixed',
      discountValue: '1.00',
      total: '25.98',
      notes: 'Copied source notes',
      paymentTerms: '14',
      items: [{
        productId,
        name: 'Consulting',
        quantity: '2.00',
        unitPrice: '12.50',
        taxRate: '8.25',
      }],
    });
    const replayedClone = await graphql(
      memberToken,
      organizationId,
      cloneMutation,
      {
        invoiceId: sourceId,
        input: cloneInput,
        idempotencyKey: 'recurring-clone-source',
      },
    ).expect(200);
    expect(replayedClone.body.errors).toBeUndefined();
    expect(replayedClone.body.data.createRecurringInvoiceFromInvoice)
      .toEqual(cloned.body.data.createRecurringInvoiceFromInvoice);
    const cloneConflict = await graphql(
      memberToken,
      organizationId,
      cloneMutation,
      {
        invoiceId: sourceId,
        input: { ...cloneInput, frequency: 'quarterly' },
        idempotencyKey: 'recurring-clone-source',
      },
    ).expect(200);
    expect(cloneConflict.body.errors[0].extensions).toMatchObject({
      code: 'CONFLICT',
      reason: 'IDEMPOTENCY_KEY_REUSED',
    });
    const templateId = Number(
      cloned.body.data.createRecurringInvoiceFromInvoice.id,
    );
    const sourceAfter = await pool.query(
      `SELECT total::text, amount_due::text, status, is_recurring_source,
              (SELECT COUNT(*) FROM invoice_items ii
               WHERE ii.invoice_id = invoices.id
                 AND ii.organization_id = invoices.organization_id)::int AS item_count
       FROM invoices
       WHERE id = $1 AND organization_id = $2`,
      [sourceId, organizationId],
    );
    expect(sourceAfter.rows[0]).toEqual({
      ...sourceBefore.rows[0],
      is_recurring_source: true,
    });
    const allocation = await pool.query<{ next_invoice_number: number }>(
      `SELECT next_invoice_number FROM payment_settings
       WHERE organization_id = $1`,
      [organizationId],
    );
    expect(Number(allocation.rows[0].next_invoice_number)).toBe(38);
    const detail = await graphql(
      memberToken,
      organizationId,
      `query RecurringInvoice($id: Int!) {
        recurringInvoice(id: $id) {
          id sourceInvoiceId total
        }
      }`,
      { id: templateId },
      false,
    ).expect(200);
    expect(detail.body.data.recurringInvoice).toMatchObject({
      id: templateId,
      sourceInvoiceId: sourceId,
      total: '25.98',
    });
    const hidden = await graphql(
      outsiderToken,
      outsiderOrganizationId,
      cloneMutation,
      { invoiceId: sourceId, input: cloneInput },
    ).expect(200);
    expect(hidden.body.errors[0].extensions).toMatchObject({
      code: 'NOT_FOUND',
      reason: 'SOURCE_INVOICE_NOT_FOUND',
    });
    await pool.query(
      `UPDATE invoices SET status = 'cancelled'
       WHERE id = $1 AND organization_id = $2`,
      [sourceId, organizationId],
    );
    const cancelled = await graphql(
      memberToken,
      organizationId,
      cloneMutation,
      { invoiceId: sourceId, input: cloneInput },
    ).expect(200);
    expect(cancelled.body.errors[0].extensions).toMatchObject({
      code: 'BAD_USER_INPUT',
      reason: 'SOURCE_INVOICE_NOT_CONVERTIBLE',
      actualStatus: 'cancelled',
    });
  });

  it('generates recurring invoices once for concurrent idempotent requests', async () => {
    await pool.query(
      `INSERT INTO payment_settings (
         organization_id, invoice_prefix, next_invoice_number
       ) VALUES ($1, 'GEN-', 100)
       ON CONFLICT (organization_id) DO UPDATE SET
         invoice_prefix = EXCLUDED.invoice_prefix,
         next_invoice_number = EXCLUDED.next_invoice_number`,
      [organizationId],
    );
    const created = await graphql(
      memberToken,
      organizationId,
      recurringMutation,
      { input: { ...recurringInput(), endDate: null } },
    ).expect(200);
    const templateId = Number(created.body.data.createRecurringInvoice.id);
    const generationMutation = `mutation GenerateRecurringInvoiceNow(
      $id: Int!, $idempotencyKey: String!
    ) {
      generateRecurringInvoiceNow(
        id: $id, idempotencyKey: $idempotencyKey
      ) {
        invoiceId invoiceNumber nextRunDate templateStatus replayed
      }
    }`;
    const variables = {
      id: templateId,
      idempotencyKey: `recurring-generation-${templateId}`,
    };
    const noCsrf = await graphql(
      memberToken,
      organizationId,
      generationMutation,
      variables,
      false,
    ).expect(200);
    expect(noCsrf.body.errors[0].extensions.code).toBe('FORBIDDEN');
    const invalidKey = await graphql(
      memberToken,
      organizationId,
      generationMutation,
      { id: templateId, idempotencyKey: 'invalid key' },
    ).expect(200);
    expect(invalidKey.body.errors[0].extensions).toMatchObject({
      code: 'BAD_USER_INPUT',
      reason: 'INVALID_IDEMPOTENCY_KEY',
    });
    const hidden = await graphql(
      outsiderToken,
      outsiderOrganizationId,
      generationMutation,
      variables,
    ).expect(200);
    expect(hidden.body.errors[0].extensions.code).toBe('NOT_FOUND');

    const [first, second] = await Promise.all([
      graphql(
        memberToken, organizationId, generationMutation, variables,
      ),
      graphql(
        memberToken, organizationId, generationMutation, variables,
      ),
    ]);
    expect(first.body.errors).toBeUndefined();
    expect(second.body.errors).toBeUndefined();
    const outcomes = [
      first.body.data.generateRecurringInvoiceNow,
      second.body.data.generateRecurringInvoiceNow,
    ];
    expect(outcomes[0]).toMatchObject({
      invoiceNumber: 'GEN-00100',
      nextRunDate: '2026-08-20',
      templateStatus: 'active',
    });
    expect(outcomes[1]).toMatchObject({
      invoiceId: outcomes[0].invoiceId,
      invoiceNumber: 'GEN-00100',
      nextRunDate: '2026-08-20',
      templateStatus: 'active',
    });
    expect(outcomes.map((outcome) => outcome.replayed).sort())
      .toEqual([false, true]);

    const persisted = await pool.query<{
      id: number;
      invoice_number: string;
      due_date_matches: boolean;
      item_count: number;
      item_tax: string;
      item_total: string;
      idempotency_key: string;
    }>(
      `SELECT i.id, i.invoice_number,
              i.due_date = CURRENT_DATE + 30 AS due_date_matches,
              COUNT(ii.id)::int AS item_count,
              MIN(ii.tax_amount)::text AS item_tax,
              MIN(ii.total)::text AS item_total,
              i.custom_fields #>>
                '{_itemize,recurringGeneration,idempotencyKey}'
                AS idempotency_key
       FROM invoices i
       LEFT JOIN invoice_items ii
         ON ii.invoice_id = i.id AND ii.organization_id = i.organization_id
       WHERE i.organization_id = $1 AND i.recurring_template_id = $2
       GROUP BY i.id`,
      [organizationId, templateId],
    );
    expect(persisted.rows).toEqual([expect.objectContaining({
      id: Number(outcomes[0].invoiceId),
      invoice_number: 'GEN-00100',
      due_date_matches: true,
      item_count: 1,
      item_tax: '2.00',
      item_total: '27.00',
      idempotency_key: variables.idempotencyKey,
    })]);
    const schedule = await pool.query<{
      next_run_date: string;
      generated: boolean;
      next_invoice_number: number;
    }>(
      `SELECT r.next_run_date::text,
              r.last_generated_at IS NOT NULL AS generated,
              ps.next_invoice_number
       FROM recurring_invoice_templates r
       JOIN payment_settings ps
         ON ps.organization_id = r.organization_id
       WHERE r.id = $1 AND r.organization_id = $2`,
      [templateId, organizationId],
    );
    expect(schedule.rows[0]).toMatchObject({
      next_run_date: '2026-08-20',
      generated: true,
      next_invoice_number: 101,
    });

    await pool.query(
      `UPDATE recurring_invoice_templates SET status = 'completed'
       WHERE id = $1 AND organization_id = $2`,
      [templateId, organizationId],
    );
    const replay = await graphql(
      memberToken,
      organizationId,
      generationMutation,
      variables,
    ).expect(200);
    expect(replay.body.data.generateRecurringInvoiceNow).toMatchObject({
      invoiceId: outcomes[0].invoiceId,
      invoiceNumber: 'GEN-00100',
      nextRunDate: '2026-08-20',
      templateStatus: 'active',
      replayed: true,
    });
    const completed = await graphql(
      memberToken,
      organizationId,
      generationMutation,
      { id: templateId, idempotencyKey: `${variables.idempotencyKey}-new` },
    ).expect(200);
    expect(completed.body.errors[0].extensions).toMatchObject({
      code: 'CONFLICT',
      reason: 'RECURRING_INVOICE_COMPLETED',
      actualStatus: 'completed',
    });
    const finalCounter = await pool.query<{ next_invoice_number: number }>(
      `SELECT next_invoice_number FROM payment_settings
       WHERE organization_id = $1`,
      [organizationId],
    );
    expect(Number(finalCounter.rows[0].next_invoice_number)).toBe(101);
  });

  it('runs scheduled recurring generation once per due date and rolls failures back', async () => {
    await pool.query(
      `UPDATE recurring_invoice_templates SET status = 'paused'
       WHERE status = 'active' AND next_run_date <= CURRENT_DATE`,
    );
    await pool.query(
      `INSERT INTO payment_settings (
         organization_id, invoice_prefix, next_invoice_number
       ) VALUES ($1, 'JOB-', 500)
       ON CONFLICT (organization_id) DO UPDATE SET
         invoice_prefix = EXCLUDED.invoice_prefix,
         next_invoice_number = EXCLUDED.next_invoice_number`,
      [organizationId],
    );
    const createTemplate = async (templateName: string) => {
      const created = await graphql(
        memberToken,
        organizationId,
        recurringMutation,
        {
          input: {
            ...recurringInput(),
            templateName,
            frequency: 'weekly',
            endDate: null,
          },
        },
      ).expect(200);
      expect(created.body.errors).toBeUndefined();
      return Number(created.body.data.createRecurringInvoice.id);
    };
    const dueId = await createTemplate('Scheduled due template');
    const terminalId = await createTemplate('Scheduled terminal template');
    const futureId = await createTemplate('Scheduled future template');
    await pool.query(
      `UPDATE recurring_invoice_templates
       SET next_run_date = CASE id
             WHEN $1 THEN CURRENT_DATE - 1
             WHEN $2 THEN CURRENT_DATE
             WHEN $3 THEN CURRENT_DATE + 1
           END,
           end_date = CASE WHEN id = $2 THEN CURRENT_DATE ELSE NULL END
       WHERE id = ANY($4::int[]) AND organization_id = $5`,
      [dueId, terminalId, futureId, [dueId, terminalId, futureId], organizationId],
    );

    const workerResults = await Promise.all([
      recurringInvoicesService.generateDue(100),
      recurringInvoicesService.generateDue(100),
    ]);
    expect(workerResults.reduce(
      (total, result) => total + result.generated.length,
      0,
    )).toBe(2);
    expect(workerResults.every((result) => result.failures.length === 0)).toBe(true);
    const generated = await pool.query<{
      recurring_template_id: number;
      invoice_count: number;
      scheduled_key: string;
    }>(
      `SELECT recurring_template_id, COUNT(*)::int AS invoice_count,
              MIN(custom_fields #>>
                '{_itemize,recurringGeneration,idempotencyKey}') AS scheduled_key
       FROM invoices
       WHERE organization_id = $1
         AND recurring_template_id = ANY($2::int[])
       GROUP BY recurring_template_id
       ORDER BY recurring_template_id`,
      [organizationId, [dueId, terminalId, futureId]],
    );
    expect(generated.rows).toEqual([
      {
        recurring_template_id: dueId,
        invoice_count: 1,
        scheduled_key: expect.stringMatching(`^scheduled-${dueId}-`),
      },
      {
        recurring_template_id: terminalId,
        invoice_count: 1,
        scheduled_key: expect.stringMatching(`^scheduled-${terminalId}-`),
      },
    ]);
    const schedules = await pool.query<{
      id: number;
      status: string;
      is_future: boolean;
      generated: boolean;
    }>(
      `SELECT id, status, next_run_date > CURRENT_DATE AS is_future,
              last_generated_at IS NOT NULL AS generated
       FROM recurring_invoice_templates
       WHERE id = ANY($1::int[]) AND organization_id = $2
       ORDER BY id`,
      [[dueId, terminalId, futureId], organizationId],
    );
    expect(schedules.rows).toEqual([
      { id: dueId, status: 'active', is_future: true, generated: true },
      { id: terminalId, status: 'completed', is_future: false, generated: true },
      { id: futureId, status: 'active', is_future: true, generated: false },
    ]);
    const counterAfterSuccess = await pool.query<{ next_invoice_number: number }>(
      `SELECT next_invoice_number FROM payment_settings WHERE organization_id = $1`,
      [organizationId],
    );
    expect(Number(counterAfterSuccess.rows[0].next_invoice_number)).toBe(502);

    const rollbackId = await createTemplate('Scheduled rollback template');
    await pool.query(
      `UPDATE recurring_invoice_templates
       SET next_run_date = CURRENT_DATE, end_date = NULL
       WHERE id = $1 AND organization_id = $2`,
      [rollbackId, organizationId],
    );
    await pool.query(
      `UPDATE payment_settings
       SET invoice_prefix = 'ROLL-', next_invoice_number = 700
       WHERE organization_id = $1`,
      [organizationId],
    );
    await pool.query(
      `INSERT INTO invoices (
         organization_id, invoice_number, due_date, total, amount_due, created_by
       ) VALUES ($1, 'ROLL-00700', CURRENT_DATE, 0, 0, $2)`,
      [organizationId, memberId],
    );
    const failed = await recurringInvoicesService.generateDue(1);
    expect(failed.failures).toEqual([{
      templateId: rollbackId,
      organizationId,
      reason: 'DATABASE_ERROR',
    }]);
    const rollback = await pool.query<{
      next_invoice_number: number;
      next_run_unchanged: boolean;
      generated: boolean;
      generated_invoices: number;
    }>(
      `SELECT ps.next_invoice_number,
              r.next_run_date = CURRENT_DATE AS next_run_unchanged,
              r.last_generated_at IS NOT NULL AS generated,
              (SELECT COUNT(*) FROM invoices i
               WHERE i.organization_id = r.organization_id
                 AND i.recurring_template_id = r.id)::int AS generated_invoices
       FROM recurring_invoice_templates r
       JOIN payment_settings ps ON ps.organization_id = r.organization_id
       WHERE r.id = $1 AND r.organization_id = $2`,
      [rollbackId, organizationId],
    );
    expect(rollback.rows[0]).toEqual({
      next_invoice_number: 700,
      next_run_unchanged: true,
      generated: false,
      generated_invoices: 0,
    });
  });

  it('enforces recurring CSRF, tenant references, dates, and private misses', async () => {
    const noCsrf = await graphql(
      memberToken, organizationId, recurringMutation,
      { input: recurringInput() }, false,
    ).expect(200);
    expect(noCsrf.body.errors[0].extensions.code).toBe('FORBIDDEN');
    const foreign = await graphql(
      memberToken, organizationId, recurringMutation,
      { input: { ...recurringInput(), contactId: outsiderContactId } },
    ).expect(200);
    expect(foreign.body.errors[0].extensions.code).toBe('NOT_FOUND');
    const invalidDate = await graphql(
      memberToken, organizationId, recurringMutation,
      { input: { ...recurringInput(), endDate: '2026-07-19' } },
    ).expect(200);
    expect(invalidDate.body.errors[0].extensions).toMatchObject({
      code: 'BAD_USER_INPUT',
      reason: 'INVALID_DATE_ORDER',
    });
    const created = await graphql(
      memberToken, organizationId, recurringMutation,
      { input: recurringInput() },
    ).expect(200);
    const id = Number(created.body.data.createRecurringInvoice.id);
    const hidden = await graphql(
      outsiderToken,
      outsiderOrganizationId,
      `query RecurringInvoice($id: Int!) { recurringInvoice(id: $id) { id } }`,
      { id },
      false,
    ).expect(200);
    expect(hidden.body.errors[0].extensions.code).toBe('NOT_FOUND');
  });

  it('exports owner estimate and invoice lines and a scoped payment ledger without processor details', async () => {
    // The recurring rollback test deliberately leaves a duplicate invoice number.
    await pool.query(
      `INSERT INTO payment_settings (organization_id, invoice_prefix, next_invoice_number)
       VALUES ($1, 'EXPORT-', 1)
       ON CONFLICT (organization_id) DO UPDATE SET
         invoice_prefix = EXCLUDED.invoice_prefix,
         next_invoice_number = EXCLUDED.next_invoice_number`,
      [organizationId],
    );
    const estimateId = await makeDraft();
    const link = await deliver(estimateId, 'export');
    await request(app.getHttpServer()).post(link + '/accept').expect(200);
    const converted = await convert(estimateId);
    expect(converted.body.errors).toBeUndefined();
    const invoiceId = Number(converted.body.data.convertEstimateToInvoice.invoiceId);

    for (const amount of ['10.00', '15.92']) {
      const paid = await graphql(memberToken, organizationId, `mutation Pay(
        $id: Int!, $input: RecordInvoicePaymentInput!, $key: String!
      ) { recordInvoicePayment(invoiceId: $id, input: $input, idempotencyKey: $key) {
        payment { id }
      } }`, {
        id: invoiceId,
        key: `owner-export-payment-${invoiceId}-${amount.split('.')[0]}`,
        input: { amount, paymentMethod: 'CASH', notes: 'private-payment-note' },
      });
      expect(paid.body.errors).toBeUndefined();
    }
    await pool.query(
      `UPDATE payments SET receipt_url = 'https://example.invalid/private-receipt',
         stripe_charge_id = 'private-charge', card_last4 = '4242'
       WHERE organization_id = $1 AND invoice_id = $2`,
      [organizationId, invoiceId],
    );

    const snapshot = async (token: string, org: number) => {
      const result = await graphql(token, org, 'query { viewerDataExport { data } }');
      expect(result.body.errors).toBeUndefined();
      const workspaces = result.body.data.viewerDataExport.data.ownedWorkspaceData;
      expect(workspaces).toHaveLength(1);
      expect(workspaces[0].organization.id).toBe(org);
      return workspaces[0];
    };
    const workspace = await snapshot(memberToken, organizationId);
    const estimate = workspace.estimates.find((row: { id: number }) => row.id === estimateId);
    const invoice = workspace.invoices.find((row: { id: number }) => row.id === invoiceId);
    expect(estimate.approval.method).toBeTruthy();
    expect(estimate.items).toEqual([expect.objectContaining({
      name: 'Consulting', quantity: 2, unit_price: 12.5, tax_amount: 2, total: 27,
    })]);
    expect(invoice.items).toEqual(estimate.items);
    expect(invoice).toMatchObject({ total: 25.92, amount_paid: 25.92, amount_due: 0 });
    expect(invoice.payments).toEqual([10, 15.92].map(amount => ({
      id: expect.any(Number),
      amount,
      currency: 'USD',
      payment_method: 'cash',
      status: 'succeeded',
      paid_at: expect.any(String),
      refund_amount: 0,
      refunded_at: null,
    })));
    expect(JSON.stringify(invoice)).not.toMatch(/private-payment-note|private-receipt|private-charge|card_last4/);

    const other = await snapshot(outsiderToken, outsiderOrganizationId);
    expect(other.invoices).not.toContainEqual(expect.objectContaining({ id: invoiceId }));
    expect(other.estimates).not.toContainEqual(expect.objectContaining({ id: estimateId }));
  });
});
