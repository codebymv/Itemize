import type { DocumentStatusSummary } from '../common/document-summary';
import { eligibleOrganization } from '../launch/policy';
import { Inject, Injectable } from '@nestjs/common';
import { Pool, PoolClient } from 'pg';
import { clientEmailAllowance, recordEmailUsage } from '../billing/email-allowance';
import { paidEntitlementSql } from '../billing/paid-entitlement.sql';
import { PG_POOL } from '../database/database.module';
import { senderSettings } from './sender-settings';

export type InvoiceRow = {
  id: number;
  organization_id: number;
  invoice_number: string;
  contact_id: number | null;
  business_id: number | null;
  customer_name: string | null;
  customer_email: string | null;
  customer_phone: string | null;
  customer_address: string | null;
  issue_date: string;
  due_date: string;
  subtotal: string;
  tax_rate: string;
  tax_amount: string;
  discount_amount: string;
  discount_type: string | null;
  discount_value: string;
  total: string;
  amount_paid: string;
  amount_due: string;
  currency: string;
  status: string;
  payment_terms: string | null;
  payment_instructions: string | null;
  notes: string | null;
  terms_and_conditions: string | null;
  stripe_invoice_id: string | null;
  stripe_payment_intent_id: string | null;
  stripe_hosted_invoice_url: string | null;
  stripe_pdf_url: string | null;
  sent_at: Date | null;
  viewed_at: Date | null;
  paid_at: Date | null;
  is_recurring: boolean;
  recurring_interval: string | null;
  parent_invoice_id: number | null;
  is_recurring_source: boolean;
  recurring_template_id: number | null;
  recurring_source_template_id: number | null;
  custom_fields: Record<string, unknown> | null;
  created_by: number | null;
  created_at: Date;
  updated_at: Date;
  contact_first_name: string | null;
  contact_last_name: string | null;
  contact_email: string | null;
  business_name: string | null;
  business_email: string | null;
  business_phone: string | null;
  business_address: string | null;
  business_tax_id: string | null;
  business_logo_url: string | null;
};

export type InvoiceItemRow = {
  id: number;
  invoice_id: number;
  organization_id: number;
  product_id: number | null;
  name: string;
  description: string | null;
  quantity: string;
  unit_price: string;
  tax_rate: string;
  tax_amount: string;
  discount_amount: string;
  total: string;
  sort_order: number;
  product_name: string | null;
  created_at: Date;
};

export type InvoicePaymentRow = {
  id: number;
  amount: string;
  currency: string;
  payment_method: string;
  status: string;
  notes: string | null;
  paid_at: Date | null;
  created_at: Date;
};

export type InvoiceAggregate = {
  invoice: InvoiceRow;
  items: InvoiceItemRow[];
  payments: InvoicePaymentRow[];
};

export type InvoicePdfSnapshot = {
  invoice: Record<string, any>;
  settings: Record<string, any>;
};

export type InvoiceEmailPayload = {
  subject: string;
  message: string;
  ccEmails: string[];
  includePaymentLink: boolean;
  resend: boolean;
  invoice: Record<string, unknown>;
  settings: Record<string, unknown>;
};

export type InvoiceEmailDeliveryRow = {
  id: number;
  organization_id: number;
  invoice_id: number;
  requested_by_user_id: number | null;
  idempotency_key: string;
  recipient_email: string;
  subject: string;
  payload: InvoiceEmailPayload;
  payment_session_id: string | null;
  payment_url: string | null;
  status: string;
  attempt_count: number;
  next_attempt_at: Date;
  lease_expires_at: Date | null;
  claimed_by: string | null;
  provider_id: string | null;
  last_error: string | null;
  sent_at: Date | null;
  created_at: Date;
  updated_at: Date;
  provider_status?: string | null;
};

export type InvoiceEmailPreparation =
  | { kind: 'created'; delivery: InvoiceEmailDeliveryRow }
  | { kind: 'replayed'; delivery: InvoiceEmailDeliveryRow }
  | { kind: 'idempotency-conflict' }
  | { kind: 'delivery-in-progress' }
  | { kind: 'not-found' }
  | { kind: 'invalid-state' }
  | { kind: 'email-limit'; limit: number }
  | { kind: 'missing-email' };

export type InvoicePaymentLinkIntentRow = {
  id: number;
  organization_id: number;
  invoice_id: number;
  requested_by_user_id: number | null;
  idempotency_key: string;
  amount_due: string;
  currency: string;
  invoice_number: string;
  customer_name: string | null;
  customer_email: string | null;
  status: string;
  provider_session_id: string | null;
  payment_url: string | null;
  last_error: string | null;
  created_at: Date;
  updated_at: Date;
};

export type InvoicePaymentLinkPreparation =
  | { kind: 'created'; intent: InvoicePaymentLinkIntentRow }
  | { kind: 'replayed'; intent: InvoicePaymentLinkIntentRow }
  | { kind: 'idempotency-conflict' }
  | { kind: 'intent-in-progress' }
  | { kind: 'not-found' }
  | { kind: 'not-payable' };

export type InvoiceItemValues = {
  productId: number | null;
  name: string;
  description: string | null;
  quantity: string;
  unitPrice: string;
  taxRate: string;
};

export type InvoiceValues = {
  contactId: number | null;
  businessId: number | null;
  customerName: string | null;
  customerEmail: string | null;
  customerPhone: string | null;
  customerAddress: string | null;
  issueDate: string | null;
  dueDate: string | null;
  items: InvoiceItemValues[];
  discountType: string | null;
  discountValue: string;
  taxRate: string;
  notes: string | null;
  termsAndConditions: string | null;
  paymentTerms: string | null;
  /** Left out, the workspace's default currency applies. */
  currency?: string;
};

export type InvoiceUpdates = Partial<Omit<InvoiceValues, 'items'>> & {
  items?: InvoiceItemValues[];
};

/** All that may change once an invoice is overdue. */
const OVERDUE_FIELDS: ReadonlyArray<keyof InvoiceUpdates> = ['dueDate', 'notes'];

export type InvoiceCriteria = {
  organizationId: number;
  status?: string;
  contactId?: number;
  searchPattern?: string;
  pageSize: number;
  offset: number;
};

export type InvoiceWriteOutcome =
  | { kind: 'saved'; aggregate: InvoiceAggregate; replayed?: boolean }
  | { kind: 'not-found' }
  | { kind: 'not-editable' }
  | { kind: 'overdue-locked' }
  | { kind: 'contact-not-found' }
  | { kind: 'business-not-found' }
  | { kind: 'product-not-found' }
  | { kind: 'invalid-date-order' }
  | { kind: 'negative-total' }
  | { kind: 'currency-locked' };

export type InvoiceCreationOutcome = InvoiceWriteOutcome
  | { kind: 'idempotency-conflict' }
  | { kind: 'result-unavailable' };

type InvoiceCreationReceiptRow = {
  request_fingerprint: string;
  result_invoice_id: number | null;
};

const selection = `
  i.id, i.organization_id, i.invoice_number, i.contact_id, i.business_id,
  i.customer_name, i.customer_email, i.customer_phone, i.customer_address,
  i.issue_date::text, i.due_date::text, i.subtotal, i.tax_rate, i.tax_amount,
  i.discount_amount, i.discount_type, i.discount_value, i.total, i.amount_paid,
  i.amount_due, i.currency, i.status, i.payment_terms, i.payment_instructions,
  i.notes, i.terms_and_conditions, i.stripe_invoice_id,
  i.stripe_payment_intent_id, i.stripe_hosted_invoice_url, i.stripe_pdf_url,
  i.sent_at, i.viewed_at, i.paid_at, i.is_recurring, i.recurring_interval,
  i.parent_invoice_id, i.is_recurring_source, i.recurring_template_id,
  (SELECT recurring.id
   FROM recurring_invoice_templates recurring
   WHERE recurring.organization_id = i.organization_id
     AND recurring.source_invoice_id = i.id
   ORDER BY recurring.created_at DESC, recurring.id DESC
   LIMIT 1) AS recurring_source_template_id,
  i.custom_fields, i.created_by, i.created_at, i.updated_at,
  c.first_name AS contact_first_name, c.last_name AS contact_last_name,
  c.email AS contact_email, b.name AS business_name, b.email AS business_email,
  b.phone AS business_phone, b.address AS business_address,
  b.tax_id AS business_tax_id, b.logo_url AS business_logo_url`;

@Injectable()
export class InvoicesRepository {
  constructor(@Inject(PG_POOL) private readonly pool: Pool) {}

  async findConnectedStripeAccountId(organizationId: number): Promise<string | null> {
    const result = await this.pool.query<{ stripe_account_id: string | null }>(
      `SELECT stripe_account_id
       FROM payment_settings
       WHERE organization_id = $1
         AND stripe_connected = TRUE
         AND stripe_account_id IS NOT NULL
         AND stripe_account_id <> ''`,
      [organizationId],
    );
    const accountId = result.rows[0]?.stripe_account_id?.trim() ?? '';
    return /^acct_[A-Za-z0-9]+$/.test(accountId) ? accountId : null;
  }

  async statusSummary(organizationId: number): Promise<DocumentStatusSummary[]> {
    const result = await this.pool.query<DocumentStatusSummary>(
      `SELECT status, currency, COUNT(*)::int AS count, SUM(amount)::text AS amount
       FROM (
         SELECT CASE
                  WHEN status IN ('draft', 'paid') THEN status::text
                  WHEN status = 'overdue' OR due_date < CURRENT_DATE THEN 'overdue'
                  WHEN due_date <= CURRENT_DATE + 30 THEN 'dueWithin30'
                END AS status,
                currency, CASE WHEN status IN ('draft', 'paid') THEN total ELSE amount_due END AS amount
         FROM invoices
         WHERE organization_id = $1 AND status IN ('draft', 'paid', 'sent', 'viewed', 'partial', 'overdue')
       ) documents
       WHERE status IS NOT NULL
       GROUP BY status, currency ORDER BY status, currency`,
      [organizationId],
    );
    return result.rows;
  }

  async findPage(
    criteria: InvoiceCriteria,
  ): Promise<{ rows: InvoiceRow[]; total: number; asOfDate: string }> {
    const values: unknown[] = [criteria.organizationId];
    const clauses = ['i.organization_id = $1'];
    if (criteria.status === 'unpaid') {
      clauses.push("i.status IN ('sent', 'viewed', 'partial', 'overdue')");
    } else if (criteria.status !== undefined) {
      values.push(criteria.status);
      clauses.push(`i.status = $${values.length}`);
    }
    if (criteria.contactId !== undefined) {
      values.push(criteria.contactId);
      clauses.push(`i.contact_id = $${values.length}`);
    }
    if (criteria.searchPattern !== undefined) {
      values.push(criteria.searchPattern);
      clauses.push(
        `(i.invoice_number ILIKE $${values.length} ESCAPE '\\' OR ` +
        `i.customer_name ILIKE $${values.length} ESCAPE '\\' OR ` +
        `i.customer_email ILIKE $${values.length} ESCAPE '\\' OR ` +
        `EXISTS (SELECT 1 FROM contacts search_contact WHERE search_contact.organization_id = i.organization_id AND search_contact.id = i.contact_id AND concat_ws(' ', search_contact.first_name, search_contact.last_name) ILIKE $${values.length} ESCAPE '\\'))`,
      );
    }
    const where = clauses.join(' AND ');
    const count = await this.pool.query<{ total: string; today: string }>(
      `SELECT COUNT(*) AS total, CURRENT_DATE::text AS today FROM invoices i WHERE ${where}`,
      values,
    );
    values.push(criteria.pageSize, criteria.offset);
    const rows = await this.pool.query<InvoiceRow>(
      `SELECT ${selection}
       FROM invoices i
       LEFT JOIN contacts c
         ON c.id = i.contact_id AND c.organization_id = i.organization_id
       LEFT JOIN businesses b
         ON b.id = i.business_id AND b.organization_id = i.organization_id
       WHERE ${where}
       ORDER BY i.created_at DESC, i.id DESC
       LIMIT $${values.length - 1} OFFSET $${values.length}`,
      values,
    );
    return { rows: rows.rows, total: Number(count.rows[0].total), asOfDate: count.rows[0].today };
  }

  async findById(
    organizationId: number,
    invoiceId: number,
  ): Promise<InvoiceAggregate | null> {
    const client = await this.pool.connect();
    try {
      return await this.load(client, organizationId, invoiceId);
    } finally {
      client.release();
    }
  }

  async findPdfSnapshot(
    organizationId: number,
    invoiceId: number,
  ): Promise<InvoicePdfSnapshot | null> {
    const client = await this.pool.connect();
    try {
      const aggregate = await this.load(client, organizationId, invoiceId);
      if (!aggregate) return null;
      const settings = await senderSettings(client, organizationId);
      const row = aggregate.invoice;
      return {
        invoice: {
          ...row,
          items: aggregate.items,
          business: row.business_id === null ? null : {
            id: row.business_id,
            name: row.business_name,
            email: row.business_email,
            phone: row.business_phone,
            address: row.business_address,
            tax_id: row.business_tax_id,
            logo_url: row.business_logo_url,
          },
        },
        settings,
      };
    } finally {
      client.release();
    }
  }

  /** The name and logo an invoice email goes out under. */
  async emailSender(
    organizationId: number,
    businessId: number | null,
  ): Promise<{ name: string | null; logoUrl: string | null }> {
    const client = await this.pool.connect();
    try {
      const settings = await senderSettings(client, organizationId);
      const business = businessId === null ? undefined : (await client.query<{ name: string; logo_url: string | null }>(
        'SELECT name, logo_url FROM businesses WHERE id = $1 AND organization_id = $2',
        [businessId, organizationId],
      )).rows[0];
      return {
        name: business?.name || settings.business_name,
        logoUrl: business?.logo_url || settings.logo_url || null,
      };
    } finally {
      client.release();
    }
  }

  async create(
    organizationId: number,
    userId: number,
    values: InvoiceValues,
    idempotencyKey: string,
    requestFingerprint: string,
  ): Promise<InvoiceCreationOutcome> {
    return this.transaction(async (client) => {
      await client.query('SELECT id FROM organizations WHERE id=$1 FOR UPDATE', [organizationId]);
      const receipt = await client.query<InvoiceCreationReceiptRow>(
        `SELECT request_fingerprint,result_invoice_id
         FROM invoice_creation_receipts
         WHERE organization_id=$1 AND idempotency_key=$2 FOR UPDATE`,
        [organizationId, idempotencyKey],
      );
      const replay = receipt.rows[0];
      if (replay) {
        if (replay.request_fingerprint !== requestFingerprint) {
          return { kind: 'idempotency-conflict' };
        }
        if (replay.result_invoice_id === null) return { kind: 'result-unavailable' };
        const aggregate = await this.load(client, organizationId, replay.result_invoice_id);
        return aggregate
          ? { kind: 'saved', aggregate, replayed: true }
          : { kind: 'result-unavailable' };
      }
      const businessId = values.businessId ??
        await this.defaultBusinessId(client, organizationId);
      const effectiveValues = { ...values, businessId };
      const reference = await this.references(client, organizationId, effectiveValues);
      if (reference) return reference;
      const totals = await this.totals(
        client,
        values.items,
        values.taxRate,
        values.discountType,
        values.discountValue,
      );
      if (Number(totals.total) < 0) return { kind: 'negative-total' };
      const dates = await client.query<{ issue_date: string; due_date: string }>(
        `SELECT
           COALESCE($2::date, CURRENT_DATE)::text AS issue_date,
           COALESCE(
             $3::date,
             CURRENT_DATE + COALESCE(
               (SELECT default_payment_terms FROM payment_settings
                WHERE organization_id = $1),
               30
             )
           )::text AS due_date`,
        [organizationId, values.issueDate, values.dueDate],
      );
      if (dates.rows[0].due_date < dates.rows[0].issue_date) {
        return { kind: 'invalid-date-order' };
      }
      const allocation = await client.query<{
        invoice_prefix: string;
        allocated_number: string;
      }>(
        `INSERT INTO payment_settings (organization_id, next_invoice_number)
         VALUES ($1, 2)
         ON CONFLICT (organization_id) DO UPDATE SET
           next_invoice_number =
             GREATEST(COALESCE(payment_settings.next_invoice_number, 1), 1) + 1,
           updated_at = CURRENT_TIMESTAMP
         RETURNING COALESCE(invoice_prefix, 'INV-') AS invoice_prefix,
                   next_invoice_number - 1 AS allocated_number`,
        [organizationId],
      );
      const number =
        `${allocation.rows[0].invoice_prefix}` +
        `${allocation.rows[0].allocated_number}`.padStart(5, '0');
      const inserted = await client.query<{ id: number }>(
        `INSERT INTO invoices (
           organization_id, invoice_number, contact_id, business_id,
           customer_name, customer_email, customer_phone, customer_address,
           issue_date, due_date, subtotal, tax_rate, tax_amount,
           discount_amount, discount_type, discount_value, total, amount_due,
           notes, terms_and_conditions, payment_terms, created_by, currency
         ) VALUES (
           $1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14,
           $15, $16, $17, $17, $18, $19, $20, $21,
           COALESCE($22::varchar, (SELECT default_currency FROM payment_settings
             WHERE organization_id = $1), 'USD')
         ) RETURNING id`,
        [
          organizationId, number, effectiveValues.contactId,
          effectiveValues.businessId,
          values.customerName, values.customerEmail, values.customerPhone,
          values.customerAddress, dates.rows[0].issue_date,
          dates.rows[0].due_date, totals.subtotal, values.taxRate,
          totals.taxAmount, totals.discountAmount, values.discountType,
          values.discountValue, totals.total, values.notes,
          values.termsAndConditions, values.paymentTerms, userId,
          values.currency ?? null,
        ],
      );
      const invoiceId = Number(inserted.rows[0].id);
      await this.replaceItems(client, organizationId, invoiceId, values.items);
      await this.touchBusiness(client, organizationId, effectiveValues.businessId);
      const aggregate = await this.load(client, organizationId, invoiceId);
      if (!aggregate) throw new Error('Created invoice could not be reloaded');
      await client.query(
        `INSERT INTO invoice_creation_receipts (
           organization_id,requested_by_user_id,idempotency_key,
           request_fingerprint,result_invoice_id
         ) VALUES ($1,$2,$3,$4,$5)`,
        [organizationId, userId, idempotencyKey, requestFingerprint, invoiceId],
      );
      return { kind: 'saved', aggregate, replayed: false };
    });
  }

  async update(
    organizationId: number,
    invoiceId: number,
    values: InvoiceUpdates,
  ): Promise<InvoiceWriteOutcome> {
    return this.transaction(async (client) => {
      const locked = await client.query<{
        status: string;
        tax_rate: string;
        discount_type: string | null;
        discount_value: string;
        amount_paid: string;
        currency: string;
        issue_date: string;
        due_date: string;
        late: boolean;
      }>(
        `SELECT status, tax_rate, discount_type, discount_value, amount_paid,
                currency, issue_date::text, due_date::text,
                due_date < CURRENT_DATE AND amount_due > 0 AS late
         FROM invoices
         WHERE id = $1 AND organization_id = $2
         FOR UPDATE`,
        [invoiceId, organizationId],
      );
      if (!locked.rows[0]) return { kind: 'not-found' };
      const { status, late } = locked.rows[0];
      // The nightly job marks an invoice overdue, so one that has only just run late still has its old status.
      const overdue = status === 'overdue' || (late && ['viewed', 'partial'].includes(status));
      if (!overdue && !['draft', 'sent'].includes(status)) {
        return { kind: 'not-editable' };
      }
      if (overdue && Object.entries(values).some(([key, value]) =>
        value !== undefined && !OVERDUE_FIELDS.includes(key as keyof InvoiceUpdates))) {
        return { kind: 'overdue-locked' };
      }
      if (
        values.currency !== undefined &&
        values.currency !== locked.rows[0].currency &&
        Number(locked.rows[0].amount_paid) > 0
      ) {
        return { kind: 'currency-locked' };
      }
      const effectiveIssueDate =
        values.issueDate ?? locked.rows[0].issue_date;
      const effectiveDueDate = values.dueDate ?? locked.rows[0].due_date;
      if (effectiveDueDate < effectiveIssueDate) {
        return { kind: 'invalid-date-order' };
      }
      const reference = await this.references(client, organizationId, values);
      if (reference) return reference;
      const assignments: string[] = [];
      const parameters: unknown[] = [invoiceId, organizationId];
      const set = (column: string, value: unknown) => {
        parameters.push(value);
        assignments.push(`${column} = $${parameters.length}`);
      };
      const fields: Array<[keyof InvoiceUpdates, string]> = [
        ['contactId', 'contact_id'], ['businessId', 'business_id'],
        ['customerName', 'customer_name'], ['customerEmail', 'customer_email'],
        ['customerPhone', 'customer_phone'],
        ['customerAddress', 'customer_address'], ['issueDate', 'issue_date'],
        ['dueDate', 'due_date'], ['discountType', 'discount_type'],
        ['discountValue', 'discount_value'], ['taxRate', 'tax_rate'],
        ['notes', 'notes'], ['termsAndConditions', 'terms_and_conditions'],
        ['paymentTerms', 'payment_terms'], ['currency', 'currency'],
      ];
      for (const [key, column] of fields) {
        if (values[key] !== undefined) set(column, values[key]);
      }
      if (status === 'overdue' && values.dueDate) {
        // With more time to pay it goes back to where it was before it ran late.
        parameters.push(values.dueDate);
        assignments.push(`status = CASE
          WHEN $${parameters.length}::date < CURRENT_DATE THEN status
          WHEN amount_paid > 0 THEN 'partial'
          WHEN viewed_at IS NOT NULL THEN 'viewed'
          ELSE 'sent' END`);
      }
      if (values.items !== undefined) {
        const totals = await this.totals(
          client,
          values.items,
          values.taxRate ?? locked.rows[0].tax_rate,
          values.discountType === undefined
            ? locked.rows[0].discount_type
            : values.discountType,
          values.discountValue ?? locked.rows[0].discount_value,
        );
        if (Number(totals.total) < 0) return { kind: 'negative-total' };
        set('subtotal', totals.subtotal);
        set('tax_amount', totals.taxAmount);
        set('discount_amount', totals.discountAmount);
        set('total', totals.total);
        set(
          'amount_due',
          await this.amountDue(client, totals.total, locked.rows[0].amount_paid),
        );
        await this.replaceItems(client, organizationId, invoiceId, values.items);
      }
      if (assignments.length > 0) {
        await client.query(
          `UPDATE invoices SET ${assignments.join(', ')},
             updated_at = CURRENT_TIMESTAMP
           WHERE id = $1 AND organization_id = $2`,
          parameters,
        );
      }
      await this.touchBusiness(client, organizationId, values.businessId);
      const aggregate = await this.load(client, organizationId, invoiceId);
      if (!aggregate) return { kind: 'not-found' };
      return { kind: 'saved', aggregate };
    });
  }

  async delete(
    organizationId: number,
    invoiceId: number,
  ): Promise<{ id: number; invoice_number: string } | null> {
    const result = await this.pool.query<{ id: number; invoice_number: string }>(
      `DELETE FROM invoices
       WHERE id = $1 AND organization_id = $2
       RETURNING id, invoice_number`,
      [invoiceId, organizationId],
    );
    return result.rows[0] ?? null;
  }

  async preparePaymentLink(
    organizationId: number,
    userId: number,
    invoiceId: number,
    idempotencyKey: string,
  ): Promise<InvoicePaymentLinkPreparation> {
    return this.transaction(async (client) => {
      const locked = await client.query<{
        amount_due: string;
        currency: string;
        invoice_number: string;
        customer_name: string | null;
        customer_email: string | null;
        status: string;
      }>(
        `SELECT amount_due, currency, invoice_number, customer_name,
                customer_email, status
         FROM invoices
         WHERE id = $1 AND organization_id = $2 FOR UPDATE`,
        [invoiceId, organizationId],
      );
      const invoice = locked.rows[0];
      if (!invoice) return { kind: 'not-found' };
      if (
        !['draft', 'sent', 'viewed', 'partial', 'overdue'].includes(invoice.status) ||
        Number(invoice.amount_due) <= 0
      ) {
        return { kind: 'not-payable' };
      }
      const existing = await client.query<InvoicePaymentLinkIntentRow>(
        `SELECT * FROM invoice_payment_link_intents
         WHERE organization_id = $1 AND invoice_id = $2
           AND idempotency_key = $3`,
        [organizationId, invoiceId, idempotencyKey],
      );
      if (existing.rows[0]) {
        const intent = existing.rows[0];
        const matches = Number(intent.amount_due) === Number(invoice.amount_due) &&
          intent.currency.toUpperCase() === invoice.currency.toUpperCase() &&
          intent.invoice_number === invoice.invoice_number;
        return matches
          ? { kind: 'replayed', intent }
          : { kind: 'idempotency-conflict' };
      }
      const active = await client.query(
        `SELECT 1 FROM invoice_payment_link_intents
         WHERE organization_id = $1 AND invoice_id = $2
           AND status IN ('processing', 'reconciliation_required')
         LIMIT 1`,
        [organizationId, invoiceId],
      );
      if (active.rows[0]) return { kind: 'intent-in-progress' };
      const inserted = await client.query<InvoicePaymentLinkIntentRow>(
        `INSERT INTO invoice_payment_link_intents (
           organization_id, invoice_id, requested_by_user_id,
           idempotency_key, amount_due, currency, invoice_number,
           customer_name, customer_email
         ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
         RETURNING *`,
        [organizationId, invoiceId, userId, idempotencyKey,
          invoice.amount_due, invoice.currency.toUpperCase(),
          invoice.invoice_number, invoice.customer_name, invoice.customer_email],
      );
      return { kind: 'created', intent: inserted.rows[0] };
    });
  }

  async completePaymentLink(
    organizationId: number,
    intentId: number,
    sessionId: string,
    paymentUrl: string,
    stripeAccountId: string | null = null,
  ): Promise<InvoicePaymentLinkIntentRow> {
    return this.transaction(async (client) => {
      const locked = await client.query<InvoicePaymentLinkIntentRow>(
        `SELECT * FROM invoice_payment_link_intents
         WHERE id = $1 AND organization_id = $2 FOR UPDATE`,
        [intentId, organizationId],
      );
      const intent = locked.rows[0];
      if (!intent) throw new Error('Invoice payment-link intent not found');
      if (intent.status === 'ready') return intent;
      const invoice = await client.query<{
        amount_due: string; currency: string; status: string;
      }>(
        `SELECT amount_due, currency, status FROM invoices
         WHERE id = $1 AND organization_id = $2 FOR UPDATE`,
        [intent.invoice_id, organizationId],
      );
      const current = invoice.rows[0];
      const unchanged = current &&
        ['draft', 'sent', 'viewed', 'partial', 'overdue'].includes(current.status) &&
        Number(current.amount_due) === Number(intent.amount_due) &&
        current.currency.toUpperCase() === intent.currency.toUpperCase();
      if (!unchanged) {
        const reconciled = await client.query<InvoicePaymentLinkIntentRow>(
          `UPDATE invoice_payment_link_intents
           SET status = 'reconciliation_required',
               provider_session_id = $3, payment_url = $4, stripe_account_id = $5,
               last_error = 'Invoice balance or state changed after Stripe creation',
               updated_at = CURRENT_TIMESTAMP
           WHERE id = $1 AND organization_id = $2 RETURNING *`,
          [intentId, organizationId, sessionId, paymentUrl, stripeAccountId],
        );
        return reconciled.rows[0];
      }
      await client.query(
        `UPDATE invoices
         SET stripe_payment_intent_id = $3, stripe_hosted_invoice_url = $4,
             updated_at = CURRENT_TIMESTAMP
         WHERE id = $1 AND organization_id = $2`,
        [intent.invoice_id, organizationId, sessionId, paymentUrl],
      );
      const completed = await client.query<InvoicePaymentLinkIntentRow>(
        `UPDATE invoice_payment_link_intents
         SET status = 'ready', provider_session_id = $3, payment_url = $4,
             stripe_account_id = $5, last_error = NULL, updated_at = CURRENT_TIMESTAMP
         WHERE id = $1 AND organization_id = $2 RETURNING *`,
        [intentId, organizationId, sessionId, paymentUrl, stripeAccountId],
      );
      return completed.rows[0];
    });
  }

  async failPaymentLink(
    organizationId: number,
    intentId: number,
    error: string,
    ambiguous: boolean,
  ): Promise<InvoicePaymentLinkIntentRow> {
    const result = await this.pool.query<InvoicePaymentLinkIntentRow>(
      `UPDATE invoice_payment_link_intents
       SET status = CASE WHEN $3::boolean THEN 'reconciliation_required'
                         ELSE 'rejected' END,
           last_error = LEFT($4, 2000), updated_at = CURRENT_TIMESTAMP
       WHERE id = $1 AND organization_id = $2 AND status = 'processing'
       RETURNING *`,
      [intentId, organizationId, ambiguous, error],
    );
    if (result.rows[0]) return result.rows[0];
    const current = await this.pool.query<InvoicePaymentLinkIntentRow>(
      `SELECT * FROM invoice_payment_link_intents
       WHERE id = $1 AND organization_id = $2`,
      [intentId, organizationId],
    );
    if (!current.rows[0]) throw new Error('Invoice payment-link intent not found');
    return current.rows[0];
  }

  async prepareEmailDelivery(
    organizationId: number,
    userId: number,
    invoiceId: number,
    idempotencyKey: string,
    options: Pick<InvoiceEmailPayload, 'subject' | 'message' | 'ccEmails' | 'includePaymentLink' | 'resend'>,
  ): Promise<InvoiceEmailPreparation> {
    return this.transaction(async (client) => {
      const locked = await client.query<{ status: string }>(
        `SELECT status FROM invoices
         WHERE id = $1 AND organization_id = $2 FOR UPDATE`,
        [invoiceId, organizationId],
      );
      if (!locked.rows[0]) return { kind: 'not-found' };
      const existing = await client.query<InvoiceEmailDeliveryRow>(
        `SELECT * FROM invoice_email_deliveries
         WHERE organization_id = $1 AND invoice_id = $2
           AND idempotency_key = $3`,
        [organizationId, invoiceId, idempotencyKey],
      );
      if (existing.rows[0]) {
        const prior = existing.rows[0].payload;
        const matches = prior.subject === options.subject &&
          prior.message === options.message &&
          prior.includePaymentLink === options.includePaymentLink &&
          prior.resend === options.resend &&
          JSON.stringify(prior.ccEmails) === JSON.stringify(options.ccEmails);
        return matches
          ? { kind: 'replayed', delivery: existing.rows[0] }
          : { kind: 'idempotency-conflict' };
      }
      const active = await client.query(
        `SELECT 1 FROM invoice_email_deliveries
         WHERE organization_id = $1 AND invoice_id = $2
           AND status IN ('queued', 'processing', 'retry', 'reconciliation_required')
         LIMIT 1`,
        [organizationId, invoiceId],
      );
      if (active.rows[0]) return { kind: 'delivery-in-progress' };
      const allowed = options.resend
        ? ['draft', 'sent', 'viewed', 'partial', 'overdue']
        : ['draft'];
      if (!allowed.includes(locked.rows[0].status)) return { kind: 'invalid-state' };
      const aggregate = await this.load(client, organizationId, invoiceId);
      if (!aggregate) return { kind: 'not-found' };
      const recipient = aggregate.invoice.customer_email?.trim();
      if (!recipient) return { kind: 'missing-email' };
      const copies = 1 + options.ccEmails.length;
      const allowance = await clientEmailAllowance(client, organizationId, copies);
      if (!allowance.allowed) return { kind: 'email-limit', limit: allowance.limit };
      const settings = await senderSettings(client, organizationId);
      const row = aggregate.invoice;
      const payload: InvoiceEmailPayload = {
        ...options,
        invoice: {
          ...row,
          items: aggregate.items,
          business: row.business_id === null ? null : {
            id: row.business_id,
            name: row.business_name,
            email: row.business_email,
            phone: row.business_phone,
            address: row.business_address,
            tax_id: row.business_tax_id,
            logo_url: row.business_logo_url,
          },
        },
        settings,
      };
      const inserted = await client.query<InvoiceEmailDeliveryRow>(
        `INSERT INTO invoice_email_deliveries (
           organization_id, invoice_id, requested_by_user_id,
           idempotency_key, recipient_email, subject, payload
         ) VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb)
         RETURNING *`,
        [organizationId, invoiceId, userId, idempotencyKey, recipient,
          options.subject, JSON.stringify(payload)],
      );
      if (allowance.metered) await recordEmailUsage(client, organizationId, 'invoice', Number(inserted.rows[0].id), copies);
      return { kind: 'created', delivery: inserted.rows[0] };
    });
  }

  async emailDeliveryCanRetry(organizationId: number, deliveryId: number): Promise<boolean> {
    const result = await this.pool.query(`SELECT 1 FROM delivery_provider_receipts receipt
      JOIN invoice_email_deliveries delivery ON delivery.id=receipt.delivery_id AND delivery.organization_id=receipt.organization_id
      WHERE receipt.source='invoice' AND receipt.delivery_id=$1 AND receipt.organization_id=$2
        AND delivery.status IN ('dead_letter','reconciliation_required')
        AND (receipt.provider_id IS NOT NULL OR (NOT receipt.review_required AND receipt.request_body IS NOT NULL
          AND receipt.first_attempt_at>CURRENT_TIMESTAMP-INTERVAL '23 hours'))`,[deliveryId,organizationId]);
    return result.rows.length>0;
  }

  async retryEmailDelivery(organizationId: number, deliveryId: number): Promise<InvoiceEmailDeliveryRow | null> {
    const result = await this.pool.query<InvoiceEmailDeliveryRow>(`UPDATE invoice_email_deliveries delivery
      SET status='retry',next_attempt_at=CURRENT_TIMESTAMP,updated_at=CURRENT_TIMESTAMP
      FROM delivery_provider_receipts receipt
      WHERE delivery.organization_id=$1 AND delivery.id=$2
        AND delivery.status IN ('dead_letter','reconciliation_required')
        AND receipt.source='invoice' AND receipt.delivery_id=delivery.id AND receipt.organization_id=$1
        AND (receipt.provider_id IS NOT NULL OR (NOT receipt.review_required AND receipt.request_body IS NOT NULL
          AND receipt.first_attempt_at>CURRENT_TIMESTAMP-INTERVAL '23 hours')) RETURNING delivery.*`,[organizationId,deliveryId]);
    if (result.rows[0]) return result.rows[0];
    const current=await this.findEmailDelivery(organizationId,deliveryId);
    return current && ['retry','processing','sent'].includes(current.status) ? current : null;
  }

  async latestEmailDelivery(organizationId: number, invoiceId: number): Promise<InvoiceEmailDeliveryRow | null> {
    const result = await this.pool.query<InvoiceEmailDeliveryRow>(
      `SELECT delivery.*,receipt.provider_status FROM invoice_email_deliveries delivery
       LEFT JOIN delivery_provider_receipts receipt ON receipt.source='invoice'
         AND receipt.delivery_id=delivery.id AND receipt.organization_id=delivery.organization_id
       WHERE delivery.organization_id=$1 AND delivery.invoice_id=$2 ORDER BY delivery.id DESC LIMIT 1`,
      [organizationId,invoiceId]);
    return result.rows[0] ?? null;
  }

  async findEmailDelivery(
    organizationId: number,
    deliveryId: number,
  ): Promise<InvoiceEmailDeliveryRow | null> {
    const result = await this.pool.query<InvoiceEmailDeliveryRow>(
      `SELECT * FROM invoice_email_deliveries
       WHERE id = $1 AND organization_id = $2`,
      [deliveryId, organizationId],
    );
    return result.rows[0] ?? null;
  }

  async dueEmailDeliveryIds(
    limit: number,
  ): Promise<Array<{ id: number; organizationId: number }>> {
    const result = await this.pool.query<{ id: number; organization_id: number }>(
      `SELECT delivery.id, delivery.organization_id FROM invoice_email_deliveries delivery
       JOIN organizations organization ON organization.id=delivery.organization_id
       WHERE ${eligibleOrganization('organization.id', 'invoiceDelivery')} AND ${paidEntitlementSql('organization')}
         AND (delivery.payload->>'includePaymentLink' IS DISTINCT FROM 'true' OR ${eligibleOrganization('organization.id', 'connect')})
         AND (
         (delivery.status IN ('queued', 'retry') AND delivery.next_attempt_at <= CURRENT_TIMESTAMP)
         OR (delivery.status = 'processing' AND delivery.lease_expires_at <= CURRENT_TIMESTAMP)
       ) ORDER BY delivery.next_attempt_at, delivery.id LIMIT $1`,
      [limit],
    );
    return result.rows.map((row) => ({
      id: Number(row.id), organizationId: Number(row.organization_id),
    }));
  }

  async claimEmailDelivery(
    organizationId: number,
    deliveryId: number,
  ): Promise<InvoiceEmailDeliveryRow | null> {
    const result = await this.pool.query<InvoiceEmailDeliveryRow>(
      `UPDATE invoice_email_deliveries delivery
       SET status = 'processing', attempt_count = attempt_count + 1,
           lease_expires_at = CURRENT_TIMESTAMP + INTERVAL '60 seconds',
           claimed_by = $3, updated_at = CURRENT_TIMESTAMP
       FROM organizations organization
       WHERE delivery.id = $1 AND delivery.organization_id = $2
         AND organization.id=delivery.organization_id AND ${eligibleOrganization('organization.id', 'invoiceDelivery')} AND ${paidEntitlementSql('organization')}
         AND (delivery.payload->>'includePaymentLink' IS DISTINCT FROM 'true' OR ${eligibleOrganization('organization.id', 'connect')})
         AND ((delivery.status IN ('queued', 'retry') AND delivery.next_attempt_at <= CURRENT_TIMESTAMP)
           OR (delivery.status = 'processing' AND delivery.lease_expires_at <= CURRENT_TIMESTAMP))
       RETURNING delivery.*`,
      [deliveryId, organizationId, `nest:${process.pid}`],
    );
    return result.rows[0] ?? null;
  }

  async recordPaymentLink(
    organizationId: number,
    deliveryId: number,
    sessionId: string,
    paymentUrl: string,
    attemptCount: number,
    stripeAccountId: string | null = null,
  ): Promise<InvoiceEmailDeliveryRow | null> {
    return this.transaction(async (client) => {
      const delivery = await client.query<InvoiceEmailDeliveryRow>(
        `UPDATE invoice_email_deliveries
         SET payment_session_id = $3, payment_url = $4, payment_account_id = $6,
             updated_at = CURRENT_TIMESTAMP
         WHERE id = $1 AND organization_id = $2 AND status = 'processing' AND attempt_count = $5
         RETURNING *`,
        [deliveryId, organizationId, sessionId, paymentUrl, attemptCount, stripeAccountId],
      );
      if (!delivery.rows[0]) return null;
      await client.query(
        `UPDATE invoices
         SET stripe_payment_intent_id = $3, stripe_hosted_invoice_url = $4,
             updated_at = CURRENT_TIMESTAMP
         WHERE id = $1 AND organization_id = $2`,
        [delivery.rows[0].invoice_id, organizationId, sessionId, paymentUrl],
      );
      return delivery.rows[0];
    });
  }

  async completeEmailDelivery(
    organizationId: number,
    deliveryId: number,
    providerId: string | null,
    attemptCount: number,
  ): Promise<InvoiceEmailDeliveryRow> {
    return this.transaction(async (client) => {
      const locked = await client.query<InvoiceEmailDeliveryRow>(
        `SELECT * FROM invoice_email_deliveries
         WHERE id = $1 AND organization_id = $2 FOR UPDATE`,
        [deliveryId, organizationId],
      );
      const delivery = locked.rows[0];
      if (!delivery) throw new Error('Invoice email delivery not found');
      // An expired worker must never replace a newer attempt or a terminal outcome.
      if (delivery.status !== 'processing' || delivery.attempt_count !== attemptCount) return delivery;
      const invoice = await client.query<{ status: string }>(
        `SELECT status FROM invoices
         WHERE id = $1 AND organization_id = $2 FOR UPDATE`,
        [delivery.invoice_id, organizationId],
      );
      const allowed = delivery.payload.resend
        ? ['draft', 'sent', 'viewed', 'partial', 'overdue']
        : ['draft'];
      if (!invoice.rows[0] || !allowed.includes(invoice.rows[0].status)) {
        const reconciled = await client.query<InvoiceEmailDeliveryRow>(
          `UPDATE invoice_email_deliveries
           SET status = 'reconciliation_required', provider_id = $3,
               last_error = 'Invoice changed state after provider delivery',
               lease_expires_at = NULL, claimed_by = NULL,
               updated_at = CURRENT_TIMESTAMP
           WHERE id = $1 AND organization_id = $2 RETURNING *`,
          [deliveryId, organizationId, providerId],
        );
        return reconciled.rows[0];
      }
      await client.query(
        `UPDATE invoices
         SET status = CASE WHEN status = 'draft' THEN 'sent' ELSE status END,
             sent_at = COALESCE(sent_at, CURRENT_TIMESTAMP),
             updated_at = CURRENT_TIMESTAMP
         WHERE id = $1 AND organization_id = $2`,
        [delivery.invoice_id, organizationId],
      );
      const completed = await client.query<InvoiceEmailDeliveryRow>(
        `UPDATE invoice_email_deliveries
         SET status = 'sent', provider_id = $3, sent_at = CURRENT_TIMESTAMP,
             lease_expires_at = NULL, claimed_by = NULL, last_error = NULL,
             updated_at = CURRENT_TIMESTAMP
         WHERE id = $1 AND organization_id = $2 RETURNING *`,
        [deliveryId, organizationId, providerId],
      );
      return completed.rows[0];
    });
  }

  async failEmailDelivery(
    organizationId: number,
    deliveryId: number,
    error: string,
    ambiguous: boolean,
    attemptCount: number,
  ): Promise<InvoiceEmailDeliveryRow> {
    const result = await this.pool.query<InvoiceEmailDeliveryRow>(
      `UPDATE invoice_email_deliveries
       SET status = CASE
             WHEN $3::boolean THEN 'reconciliation_required'
             WHEN attempt_count >= 5 THEN 'dead_letter' ELSE 'retry' END,
           next_attempt_at = CURRENT_TIMESTAMP +
             (LEAST(300, POWER(2, GREATEST(attempt_count - 1))) * INTERVAL '1 second'),
           last_error = LEFT($4, 2000), lease_expires_at = NULL,
           claimed_by = NULL, updated_at = CURRENT_TIMESTAMP
       WHERE id = $1 AND organization_id = $2 AND status = 'processing'
         AND attempt_count = $5 RETURNING *`,
      [deliveryId, organizationId, ambiguous, error, attemptCount],
    );
    const current = result.rows[0] ?? await this.findEmailDelivery(organizationId, deliveryId);
    if (!current) throw new Error('Invoice email delivery not found');
    return current;
  }

  private async references(
    client: PoolClient,
    organizationId: number,
    values: Partial<InvoiceValues>,
  ): Promise<InvoiceWriteOutcome | null> {
    if (values.contactId !== undefined && values.contactId !== null) {
      const contact = await client.query(
        'SELECT 1 FROM contacts WHERE id = $1 AND organization_id = $2',
        [values.contactId, organizationId],
      );
      if (!contact.rows[0]) return { kind: 'contact-not-found' };
    }
    if (values.businessId !== undefined && values.businessId !== null) {
      const business = await client.query(
        `SELECT 1 FROM businesses
         WHERE id = $1 AND organization_id = $2 AND is_active = true`,
        [values.businessId, organizationId],
      );
      if (!business.rows[0]) return { kind: 'business-not-found' };
    }
    const productIds = [
      ...new Set(
        (values.items ?? [])
          .map((item) => item.productId)
          .filter((id): id is number => id !== null),
      ),
    ];
    if (productIds.length > 0) {
      const products = await client.query<{ id: number }>(
        `SELECT id FROM products
         WHERE organization_id = $1 AND id = ANY($2::int[])`,
        [organizationId, productIds],
      );
      if (products.rows.length !== productIds.length) {
        return { kind: 'product-not-found' };
      }
    }
    return null;
  }

  private async defaultBusinessId(
    client: PoolClient,
    organizationId: number,
  ): Promise<number | null> {
    const result = await client.query<{ id: number }>(
      `SELECT b.id
       FROM organizations o
       JOIN businesses b
         ON b.organization_id = o.id
        AND b.is_active = TRUE
        AND b.id = CASE
          WHEN o.settings->>'defaultBusinessId' ~ '^[1-9][0-9]*$'
            THEN (o.settings->>'defaultBusinessId')::int
          ELSE NULL
        END
       WHERE o.id = $1`,
      [organizationId],
    );
    return result.rows[0] ? Number(result.rows[0].id) : null;
  }

  /**
   * A line is taxed at the invoice's own rate when it has one, otherwise at the
   * line's. Converted estimates and repeat invoices carry their tax on the lines.
   */
  private async totals(
    client: PoolClient,
    items: InvoiceItemValues[],
    taxRate: string,
    discountType: string | null,
    discountValue: string,
  ) {
    const result = await client.query<{
      subtotal: string;
      tax_amount: string;
      discount_amount: string;
      total: string;
    }>(
      `WITH lines AS (
         SELECT COALESCE(SUM(
           (item->>'quantity')::numeric * (item->>'unitPrice')::numeric
         ), 0)::numeric AS subtotal,
         COALESCE(SUM(
           (item->>'quantity')::numeric * (item->>'unitPrice')::numeric *
           CASE WHEN $2::numeric > 0 THEN $2::numeric
                ELSE COALESCE((item->>'taxRate')::numeric, 0) END / 100
         ), 0)::numeric AS tax_amount
         FROM jsonb_array_elements($1::jsonb) item
       ), amounts AS (
         SELECT
           ROUND(subtotal, 2) AS subtotal,
           ROUND(tax_amount, 2) AS tax_amount,
           ROUND(CASE
             WHEN $3::text = 'percent'
               THEN subtotal * $4::numeric / 100
             WHEN $3::text = 'fixed' THEN $4::numeric
             ELSE 0
           END, 2) AS discount_amount
         FROM lines
       )
       SELECT subtotal::text, tax_amount::text, discount_amount::text,
              ROUND(subtotal + tax_amount - discount_amount, 2)::text AS total
       FROM amounts`,
      [JSON.stringify(items), taxRate, discountType, discountValue],
    );
    return {
      subtotal: result.rows[0].subtotal,
      taxAmount: result.rows[0].tax_amount,
      discountAmount: result.rows[0].discount_amount,
      total: result.rows[0].total,
    };
  }

  private async amountDue(
    client: PoolClient,
    total: string,
    amountPaid: string,
  ): Promise<string> {
    const result = await client.query<{ amount_due: string }>(
      `SELECT GREATEST($1::numeric - $2::numeric, 0)::text AS amount_due`,
      [total, amountPaid],
    );
    return result.rows[0].amount_due;
  }

  private async replaceItems(
    client: PoolClient,
    organizationId: number,
    invoiceId: number,
    items: InvoiceItemValues[],
  ): Promise<void> {
    await client.query(
      `DELETE FROM invoice_items
       WHERE invoice_id = $1 AND organization_id = $2`,
      [invoiceId, organizationId],
    );
    for (const [index, item] of items.entries()) {
      await client.query(
        `INSERT INTO invoice_items (
           invoice_id, organization_id, product_id, name, description,
           quantity, unit_price, tax_rate, tax_amount, total, sort_order
         ) VALUES (
           $1, $2, $3, $4, $5, $6, $7, $8,
           ROUND($6::numeric * $7::numeric * $8::numeric / 100, 2),
           ROUND(
             ($6::numeric * $7::numeric) +
             ($6::numeric * $7::numeric * $8::numeric / 100),
             2
           ),
           $9
         )`,
        [
          invoiceId, organizationId, item.productId, item.name,
          item.description, item.quantity, item.unitPrice, item.taxRate, index,
        ],
      );
    }
  }

  private async touchBusiness(
    client: PoolClient,
    organizationId: number,
    businessId: number | null | undefined,
  ): Promise<void> {
    if (businessId === undefined || businessId === null) return;
    await client.query(
      `UPDATE businesses SET last_used_at = CURRENT_TIMESTAMP
       WHERE id = $1 AND organization_id = $2`,
      [businessId, organizationId],
    );
  }

  private async load(
    client: PoolClient,
    organizationId: number,
    invoiceId: number,
  ): Promise<InvoiceAggregate | null> {
    const invoice = await client.query<InvoiceRow>(
      `SELECT ${selection}
       FROM invoices i
       LEFT JOIN contacts c
         ON c.id = i.contact_id AND c.organization_id = i.organization_id
       LEFT JOIN businesses b
         ON b.id = i.business_id AND b.organization_id = i.organization_id
       WHERE i.id = $1 AND i.organization_id = $2`,
      [invoiceId, organizationId],
    );
    if (!invoice.rows[0]) return null;
    const items = await client.query<InvoiceItemRow>(
      `SELECT ii.id, ii.invoice_id, ii.organization_id, ii.product_id,
              ii.name, ii.description, ii.quantity, ii.unit_price,
              ii.tax_rate, ii.tax_amount, ii.discount_amount, ii.total,
              ii.sort_order, p.name AS product_name, ii.created_at
       FROM invoice_items ii
       LEFT JOIN products p
         ON p.id = ii.product_id AND p.organization_id = ii.organization_id
       WHERE ii.invoice_id = $1 AND ii.organization_id = $2
       ORDER BY ii.sort_order, ii.id`,
      [invoiceId, organizationId],
    );
    const payments = await client.query<InvoicePaymentRow>(
      `SELECT id, amount, currency, payment_method, status, notes,
              paid_at, created_at
       FROM payments
       WHERE invoice_id = $1 AND organization_id = $2
       ORDER BY created_at DESC, id DESC`,
      [invoiceId, organizationId],
    );
    return {
      invoice: invoice.rows[0],
      items: items.rows,
      payments: payments.rows,
    };
  }

  private async transaction<T>(
    work: (client: PoolClient) => Promise<T>,
  ): Promise<T> {
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      const result = await work(client);
      await client.query('COMMIT');
      return result;
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    } finally {
      client.release();
    }
  }
}
