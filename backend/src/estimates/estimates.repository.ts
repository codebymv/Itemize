import { businessToday, deadlineDay } from '../common/business-day.sql';
import type { DocumentStatusSummary } from '../common/document-summary';
import { eligibleOrganization } from '../launch/policy';
import { approvalMethod, effectiveStatus } from './estimate-approval.sql';
import { Inject, Injectable } from '@nestjs/common';
import { Pool, PoolClient } from 'pg';
import { clientEmailAllowance, recordEmailUsage } from '../billing/email-allowance';
import { paidEntitlementSql } from '../billing/paid-entitlement.sql';
import { PG_POOL } from '../database/database.module';
import type { InvoicePdfSnapshot } from '../invoices/invoice-delivery.providers';
import { senderSettings } from '../invoices/sender-settings';
import { estimateDeliveryTokenHash } from './estimate-public.token';
import { documentTotals } from '../invoices/document-totals';

export type EstimateRow = {
  id: number;
  organization_id: number;
  estimate_number: string;
  contact_id: number | null;
  business_id: number | null;
  customer_name: string | null;
  customer_email: string | null;
  customer_phone: string | null;
  customer_address: string | null;
  issue_date: string;
  valid_until: string;
  as_of_date: string;
  subtotal: string;
  tax_amount: string;
  discount_amount: string;
  discount_type: string | null;
  discount_value: string;
  total: string;
  currency: string;
  approval_method?: string | null;
  terms_locked?: boolean;
  email_delivery_status?: string | null;
  status: string;
  notes: string | null;
  terms_and_conditions: string | null;
  sent_at: Date | null;
  viewed_at: Date | null;
  accepted_at: Date | null;
  declined_at: Date | null;
  converted_invoice_id: number | null;
  custom_fields: Record<string, unknown> | null;
  created_by: number | null;
  created_at: Date;
  updated_at: Date;
  contact_first_name: string | null;
  contact_last_name: string | null;
  contact_email: string | null;
};

export type EstimateItemRow = {
  id: number;
  estimate_id: number;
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
  updated_at: Date;
};

export type EstimateItemValues = {
  productId: number | null;
  name: string;
  description: string | null;
  quantity: string;
  unitPrice: string;
  taxRate: string;
};

export type EstimateValues = {
  contactId: number | null;
  customerName: string | null;
  customerEmail: string | null;
  customerPhone: string | null;
  customerAddress: string | null;
  validUntil: string | null;
  items: EstimateItemValues[];
  discountType: string | null;
  discountValue: string;
  notes: string | null;
  termsAndConditions: string | null;
  /** Left out, the workspace's default currency applies. */
  currency?: string;
};

export type EstimateUpdates = Partial<Omit<EstimateValues, 'items'>> & {
  items?: EstimateItemValues[];
};

/** Who an estimate says it is from: in its email, on the customer's page and in the window that sends it. */
export type EstimateSenderRow = { business_name: string; business_email: string | null; business_logo_url: string | null };

export type EstimateAggregate = {
  estimate: EstimateRow;
  items: EstimateItemRow[];
  sender?: EstimateSenderRow;
  emails?: { sentAt: Date; to: string }[];
};

export type EstimateWriteOutcome =
  | { kind: 'saved'; aggregate: EstimateAggregate; replayed?: boolean }
  | { kind: 'not-found' }
  | { kind: 'not-editable' }
  | { kind: 'contact-not-found' }
  | { kind: 'product-not-found' }
  | { kind: 'invalid-date-order' }
  | { kind: 'invalid-discount' }
  | { kind: 'negative-total' };

export type EstimateCreationOutcome = EstimateWriteOutcome
  | { kind: 'idempotency-conflict' }
  | { kind: 'result-unavailable' };

type EstimateCreationReceiptRow = {
  request_fingerprint: string;
  result_estimate_id: number | null;
};

export type EstimateConversionOutcome =
  | {
    kind: 'converted';
    invoiceId: number;
    invoiceNumber: string;
    replayed: boolean;
  }
  | { kind: 'not-found' }
  | { kind: 'invalid-state' };

export type EstimateEmailPayload = {
  subject: string;
  estimateNumber: string;
  customerName: string | null;
  issueDate: string;
  total: string;
  subtotal: string;
  taxAmount: string;
  discountAmount: string;
  currency: string;
  validUntil: string;
  businessName: string | null;
  businessEmail: string | null;
  businessLogoUrl?: string | null;
  /** It ran out without an answer and goes out once more, with another last day. */
  sentAgain?: boolean;
  notes: string | null;
  termsAndConditions: string | null;
  items: Array<{
    name: string;
    description: string | null;
    quantity: string;
    unitPrice: string;
    taxRate: string;
    taxAmount: string;
    total: string;
  }>;
};

export type EstimateResponseEmailPayload = {
  response: 'accepted' | 'declined';
  estimateNumber: string;
  customerName: string | null;
  total: string;
  currency: string;
  businessName: string;
  recipientName: string | null;
  respondedAt: string;
  notificationId?: string | null;
};

export type EstimateEmailDeliveryType =
  | 'estimate_sent'
  | 'estimate_accepted'
  | 'estimate_declined';

export type EstimateEmailDeliveryRow = {
  id: number;
  organization_id: number;
  estimate_id: number;
  requested_by_user_id: number | null;
  delivery_type: EstimateEmailDeliveryType;
  idempotency_key: string;
  recipient_email: string;
  subject: string;
  payload: EstimateEmailPayload | EstimateResponseEmailPayload;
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
};

export type EstimateEmailPreparation =
  | { kind: 'created'; delivery: EstimateEmailDeliveryRow }
  | { kind: 'replayed'; delivery: EstimateEmailDeliveryRow }
  | { kind: 'not-found' }
  | { kind: 'invalid-state' }
  | { kind: 'date-passed' }
  | { kind: 'not-run-out' }
  | { kind: 'email-limit'; limit: number }
  | { kind: 'missing-email' };

export type EstimateCriteria = {
  organizationId: number;
  status?: string;
  contactId?: number;
  searchPattern?: string;
  pageSize: number;
  offset: number;
};

/** Its own business, the workspace's usual one, the invoice settings or the workspace's name, whichever comes first. */
const senderColumns = `COALESCE(NULLIF(b.name, ''), NULLIF(default_business.name, ''),
    NULLIF(settings.business_name, ''), NULLIF(organization.name, ''), 'Itemize workspace') AS business_name,
  COALESCE(NULLIF(b.email, ''), NULLIF(default_business.email, ''), NULLIF(settings.business_email, '')) AS business_email,
  -- One business's name never goes out under another's logo.
  COALESCE(NULLIF(CASE WHEN b.id IS NOT NULL THEN b.logo_url ELSE default_business.logo_url END, ''),
    NULLIF(settings.logo_url, '')) AS business_logo_url`;
const senderJoins = `JOIN organizations organization ON organization.id = e.organization_id
  LEFT JOIN businesses b ON b.id = e.business_id AND b.organization_id = e.organization_id
  LEFT JOIN businesses default_business ON default_business.organization_id = e.organization_id
    AND default_business.is_active = TRUE AND default_business.id = CASE
      WHEN organization.settings->>'defaultBusinessId' ~ '^[1-9][0-9]*$'
      THEN (organization.settings->>'defaultBusinessId')::integer
      ELSE NULL
    END
  LEFT JOIN payment_settings settings ON settings.organization_id = e.organization_id`;

/** For queries whose first parameter is the organization. */
export const estimateListStatus = `CASE WHEN e.status = 'sent' AND e.valid_until < ${deadlineDay('$1')}
  THEN 'expired' ELSE ${effectiveStatus('e')} END`;

const termsLocked = `e.status <> 'draft' OR EXISTS (
  SELECT 1 FROM estimate_email_deliveries d WHERE d.estimate_id=e.id
    AND d.organization_id=e.organization_id AND d.delivery_type='estimate_sent' AND d.status <> 'dead_letter')`;

/**
 * An email that is still waiting although its link has already ended. The customer couldn't open
 * it any more. One the mail service has taken is not waiting: it only has to be written down.
 */
const outdatedEmail = (delivery: string): string => `${delivery}.delivery_type = 'estimate_sent'
  AND EXISTS (SELECT 1 FROM estimate_public_capabilities link WHERE link.delivery_id = ${delivery}.id
    AND link.organization_id = ${delivery}.organization_id AND link.expires_at <= CURRENT_TIMESTAMP)
  AND NOT EXISTS (SELECT 1 FROM delivery_provider_receipts receipt WHERE receipt.source = 'estimate'
    AND receipt.delivery_id = ${delivery}.id AND receipt.organization_id = ${delivery}.organization_id
    AND receipt.provider_id IS NOT NULL)`;

const selection = `
  e.id, e.organization_id, e.estimate_number, e.contact_id, e.business_id,
  e.customer_name, e.customer_email, e.customer_phone, e.customer_address,
  e.issue_date::text, e.valid_until::text, organization_deadline_day(e.organization_id)::text AS as_of_date,
  e.subtotal, e.tax_amount,
  e.discount_amount, e.discount_type, e.discount_value, e.total, e.currency,
  ${effectiveStatus('e')} AS status, ${approvalMethod('e')} AS approval_method,
  (${termsLocked}) AS terms_locked, e.notes, e.terms_and_conditions, e.sent_at, e.viewed_at,
  e.accepted_at, e.declined_at, e.converted_invoice_id, e.custom_fields,
  e.created_by, e.created_at, e.updated_at,
  c.first_name AS contact_first_name, c.last_name AS contact_last_name,
  c.email AS contact_email,
  (SELECT receipt.provider_status FROM estimate_email_deliveries delivery
   LEFT JOIN delivery_provider_receipts receipt ON receipt.source='estimate'
     AND receipt.delivery_id=delivery.id AND receipt.organization_id=e.organization_id
   WHERE delivery.estimate_id=e.id AND delivery.organization_id=e.organization_id
     AND delivery.delivery_type='estimate_sent'
   ORDER BY delivery.created_at DESC,delivery.id DESC LIMIT 1) AS email_delivery_status`;

@Injectable()
export class EstimatesRepository {
  constructor(@Inject(PG_POOL) private readonly pool: Pool) {}

  async approvalDetails(organizationId: number, estimateId: number, viewerId: number) {
    const result = await this.pool.query<{ approvedAt: Date; recordedBy: number | null; recordedByName: string | null; reason: string | null }>(
      `SELECT a.approved_at AS "approvedAt", a.recorded_by AS "recordedBy", recorder.name AS "recordedByName", a.reason
         FROM estimate_approvals a
         JOIN estimate_matching_deliveries m USING (organization_id, estimate_id, delivery_id)
         JOIN organization_members member ON member.organization_id = a.organization_id
         LEFT JOIN users recorder ON recorder.id = a.recorded_by
        WHERE a.organization_id = $1 AND a.estimate_id = $2 AND member.user_id = $3
          AND member.role IN ('owner', 'admin') AND member.joined_at IS NOT NULL`,
      [organizationId, estimateId, viewerId],
    );
    return result.rows[0] ?? null;
  }

  async statusSummary(organizationId: number): Promise<DocumentStatusSummary[]> {
    const result = await this.pool.query<DocumentStatusSummary>(
      `SELECT status, currency, COUNT(*)::int AS count, SUM(amount)::text AS amount
       FROM (
         SELECT ${estimateListStatus} AS status, e.currency, e.total AS amount
         FROM estimates e WHERE e.organization_id = $1
       ) documents
       WHERE status IS NOT NULL
       GROUP BY status, currency ORDER BY status, currency`,
      [organizationId],
    );
    return result.rows;
  }

  async findPage(
    criteria: EstimateCriteria,
  ): Promise<{ rows: EstimateRow[]; total: number; asOfDate: string }> {
    const values: unknown[] = [criteria.organizationId];
    const clauses = ['e.organization_id = $1'];
    if (criteria.status !== undefined) {
      values.push(criteria.status);
      clauses.push(`${estimateListStatus} = $${values.length}`);
    }
    if (criteria.contactId !== undefined) {
      values.push(criteria.contactId);
      clauses.push(`e.contact_id = $${values.length}`);
    }
    if (criteria.searchPattern !== undefined) {
      values.push(criteria.searchPattern);
      clauses.push(
        `(e.estimate_number ILIKE $${values.length} ESCAPE '\\' OR ` +
        `e.customer_name ILIKE $${values.length} ESCAPE '\\' OR ` +
        `EXISTS (SELECT 1 FROM contacts search_contact WHERE search_contact.organization_id = e.organization_id AND search_contact.id = e.contact_id AND concat_ws(' ', search_contact.first_name, search_contact.last_name) ILIKE $${values.length} ESCAPE '\\'))`,
      );
    }
    const where = clauses.join(' AND ');
    const count = await this.pool.query<{ total: string; today: string }>(
      `SELECT COUNT(*) AS total, ${deadlineDay('$1')}::text AS today FROM estimates e WHERE ${where}`,
      values,
    );
    values.push(criteria.pageSize, criteria.offset);
    const rows = await this.pool.query<EstimateRow>(
      `SELECT ${selection}
       FROM estimates e
       LEFT JOIN contacts c
         ON c.id = e.contact_id AND c.organization_id = e.organization_id
       WHERE ${where}
       ORDER BY e.created_at DESC, e.id DESC
       LIMIT $${values.length - 1} OFFSET $${values.length}`,
      values,
    );
    return { rows: rows.rows, total: Number(count.rows[0].total), asOfDate: count.rows[0].today };
  }

  async findById(
    organizationId: number,
    estimateId: number,
  ): Promise<EstimateAggregate | null> {
    const client = await this.pool.connect();
    try {
      return await this.load(client, organizationId, estimateId);
    } finally {
      client.release();
    }
  }

  /** The estimate in the shape the document renderer draws, under the same sender its email names. */
  async findPdfSnapshot(
    organizationId: number,
    estimateId: number,
  ): Promise<InvoicePdfSnapshot | null> {
    const client = await this.pool.connect();
    try {
      const aggregate = await this.load(client, organizationId, estimateId);
      if (!aggregate) return null;
      const business = await client.query<Record<string, unknown>>(
        `SELECT business.name, business.email, business.phone, business.address,
                business.tax_id, business.logo_url
         FROM estimates e
         JOIN organizations organization ON organization.id = e.organization_id
         JOIN businesses business
           ON business.organization_id = e.organization_id
          AND (business.id = e.business_id OR (business.is_active = TRUE AND business.id = CASE
            WHEN organization.settings->>'defaultBusinessId' ~ '^[1-9][0-9]*$'
            THEN (organization.settings->>'defaultBusinessId')::integer
            ELSE NULL
          END))
         WHERE e.id = $1 AND e.organization_id = $2
         ORDER BY (business.id = e.business_id) DESC NULLS LAST
         LIMIT 1`,
        [estimateId, organizationId],
      );
      const { estimate, items } = aggregate;
      return {
        kind: 'estimate',
        invoice: {
          ...estimate,
          invoice_number: estimate.estimate_number,
          due_date: estimate.valid_until,
          items,
          business: business.rows[0] ?? null,
        },
        settings: await senderSettings(client, organizationId),
      };
    } finally {
      client.release();
    }
  }

  async create(
    organizationId: number,
    userId: number,
    values: EstimateValues,
    idempotencyKey: string,
    requestFingerprint: string,
  ): Promise<EstimateCreationOutcome> {
    return this.transaction(async (client) => {
      await client.query(
        'SELECT id FROM organizations WHERE id=$1 FOR UPDATE',
        [organizationId],
      );
      const receipt = await client.query<EstimateCreationReceiptRow>(
        `SELECT request_fingerprint, result_estimate_id
         FROM estimate_creation_receipts
         WHERE organization_id=$1 AND idempotency_key=$2
         FOR UPDATE`,
        [organizationId, idempotencyKey],
      );
      const replay = receipt.rows[0];
      if (replay) {
        if (replay.request_fingerprint !== requestFingerprint) {
          return { kind: 'idempotency-conflict' };
        }
        if (replay.result_estimate_id === null) {
          return { kind: 'result-unavailable' };
        }
        const aggregate = await this.load(
          client,
          organizationId,
          replay.result_estimate_id,
        );
        return aggregate
          ? { kind: 'saved', aggregate, replayed: true }
          : { kind: 'result-unavailable' };
      }
      const reference = await this.references(client, organizationId, values);
      if (reference) return reference;
      const totals = await documentTotals(client, values.items, values);
      if (Number(totals.total) < 0) return { kind: 'negative-total' };
      const dates = await client.query<{ issue_date: string; valid_until: string }>(
        `SELECT ${businessToday('$2')}::text AS issue_date,
                COALESCE($1::date, ${businessToday('$2')} + 30)::text AS valid_until`,
        [values.validUntil, organizationId],
      );
      if (dates.rows[0].valid_until < dates.rows[0].issue_date) {
        return { kind: 'invalid-date-order' };
      }
      const estimateNumber = await this.allocateNumber(client, organizationId);
      const inserted = await client.query<{ id: number }>(
        `INSERT INTO estimates (
           organization_id, estimate_number, contact_id, business_id, customer_name,
           customer_email, customer_phone, customer_address, valid_until,
           subtotal, tax_amount, discount_amount, discount_type,
           discount_value, total, notes, terms_and_conditions, created_by, currency, issue_date
         ) VALUES (
           $1, $2, $3,
           (
             SELECT business.id
             FROM organizations organization
             JOIN businesses business
               ON business.organization_id = organization.id
              AND business.is_active = TRUE
              AND business.id = CASE
                WHEN organization.settings->>'defaultBusinessId' ~ '^[1-9][0-9]*$'
                THEN (organization.settings->>'defaultBusinessId')::integer
                ELSE NULL
              END
             WHERE organization.id = $1
           ),
           $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14,
           $15, $16, $17,
           COALESCE($18::varchar, (SELECT default_currency FROM payment_settings
             WHERE organization_id = $1), 'USD'), $19
         ) RETURNING id`,
        [
          organizationId, estimateNumber, values.contactId,
          values.customerName, values.customerEmail, values.customerPhone,
          values.customerAddress, dates.rows[0].valid_until, totals.subtotal,
          totals.taxAmount, totals.discountAmount, values.discountType,
          values.discountValue, totals.total, values.notes,
          values.termsAndConditions, userId, values.currency ?? null, dates.rows[0].issue_date,
        ],
      );
      const estimateId = Number(inserted.rows[0].id);
      await this.replaceItems(client, organizationId, estimateId, values.items);
      const aggregate = await this.load(client, organizationId, estimateId);
      if (!aggregate) throw new Error('Created estimate could not be reloaded');
      await client.query(
        `INSERT INTO estimate_creation_receipts (
           organization_id, requested_by_user_id, idempotency_key,
           request_fingerprint, result_estimate_id
         ) VALUES ($1,$2,$3,$4,$5)`,
        [organizationId, userId, idempotencyKey, requestFingerprint, estimateId],
      );
      return { kind: 'saved', aggregate, replayed: false };
    });
  }

  async update(
    organizationId: number,
    estimateId: number,
    values: EstimateUpdates,
  ): Promise<EstimateWriteOutcome> {
    return this.transaction(async (client) => {
      const locked = await client.query<{
        status: string;
        issue_date: string;
        valid_until: string;
        discount_type: string | null;
        discount_value: string;
      }>(
        `SELECT status, issue_date::text, valid_until::text,
                discount_type, discount_value
         FROM estimates
         WHERE id = $1 AND organization_id = $2
         FOR UPDATE`,
        [estimateId, organizationId],
      );
      const current = locked.rows[0];
      if (!current) return { kind: 'not-found' };
      if (current.status !== 'draft' || await this.hasDelivery(client, organizationId, estimateId)) {
        return { kind: 'not-editable' };
      }
      const validUntil = values.validUntil ?? current.valid_until;
      if (validUntil < current.issue_date) return { kind: 'invalid-date-order' };
      const discountType = values.discountType === undefined
        ? current.discount_type
        : values.discountType;
      const discountValue = values.discountValue ?? current.discount_value;
      if (discountType === 'percent' && Number(discountValue) > 100) {
        return { kind: 'invalid-discount' };
      }
      const reference = await this.references(client, organizationId, values);
      if (reference) return reference;

      const assignments: string[] = [];
      const parameters: unknown[] = [estimateId, organizationId];
      const set = (column: string, value: unknown) => {
        parameters.push(value);
        assignments.push(`${column} = $${parameters.length}`);
      };
      const fields: Array<[keyof EstimateUpdates, string]> = [
        ['contactId', 'contact_id'], ['customerName', 'customer_name'],
        ['customerEmail', 'customer_email'], ['customerPhone', 'customer_phone'],
        ['customerAddress', 'customer_address'], ['validUntil', 'valid_until'],
        ['discountType', 'discount_type'], ['discountValue', 'discount_value'],
        ['notes', 'notes'], ['termsAndConditions', 'terms_and_conditions'],
        ['currency', 'currency'],
      ];
      for (const [key, column] of fields) {
        if (values[key] !== undefined) set(column, values[key]);
      }
      if (values.items !== undefined) {
        const totals = await documentTotals(client, values.items, { discountType, discountValue });
        if (Number(totals.total) < 0) return { kind: 'negative-total' };
        set('subtotal', totals.subtotal);
        set('tax_amount', totals.taxAmount);
        set('discount_amount', totals.discountAmount);
        set('total', totals.total);
        await this.replaceItems(client, organizationId, estimateId, values.items);
      }
      if (assignments.length > 0) {
        await client.query(
          `UPDATE estimates SET ${assignments.join(', ')},
             updated_at = CURRENT_TIMESTAMP
           WHERE id = $1 AND organization_id = $2`,
          parameters,
        );
      }
      const aggregate = await this.load(client, organizationId, estimateId);
      if (!aggregate) return { kind: 'not-found' };
      return { kind: 'saved', aggregate };
    });
  }

  async delete(
    organizationId: number,
    estimateId: number,
  ): Promise<{ id: number; estimate_number: string } | null> {
    return this.transaction(async (client) => {
      const locked = await client.query(
        `SELECT id FROM estimates WHERE id=$1 AND organization_id=$2 AND converted_invoice_id IS NULL FOR UPDATE`,
        [estimateId, organizationId],
      );
      if (!locked.rowCount) return null;
      // A decision can have committed while we waited for the estimate.
      // Check its durable row in a fresh statement, even for unmatched terms.
      const result = await client.query<{ id: number; estimate_number: string }>(
        `DELETE FROM estimates WHERE id=$1 AND organization_id=$2 AND converted_invoice_id IS NULL
           AND NOT EXISTS (SELECT 1 FROM estimate_approvals WHERE estimate_id=$1)
         RETURNING id, estimate_number`,
        [estimateId, organizationId],
      );
      return result.rows[0] ?? null;
    });
  }

  // Check after obtaining the estimate lock. A concurrent sender may have
  // committed a delivery while we waited, without changing the draft row.
  private async hasDelivery(client: PoolClient, organizationId: number, estimateId: number) {
    const result = await client.query(
      `SELECT 1 FROM estimate_email_deliveries
       WHERE estimate_id=$1 AND organization_id=$2 AND delivery_type='estimate_sent' AND status <> 'dead_letter' LIMIT 1`,
      [estimateId, organizationId],
    );
    return Boolean(result.rowCount);
  }

  async recordManualApproval(
    organizationId: number, estimateId: number, userId: number, reason: string,
  ): Promise<'forbidden' | 'conflict' | 'recorded'> {
    return this.transaction(async (client) => {
      const authority = await client.query(
        `SELECT 1 FROM organization_members WHERE organization_id=$1 AND user_id=$2
          AND joined_at IS NOT NULL AND role IN ('owner','admin') FOR SHARE`,
        [organizationId, userId],
      );
      if (!authority.rowCount) return 'forbidden';
      const locked = await client.query(
        `SELECT id FROM estimates WHERE id=$1 AND organization_id=$2
          AND status='sent' AND converted_invoice_id IS NULL FOR UPDATE`,
        [estimateId, organizationId],
      );
      if (!locked.rowCount) return 'conflict';
      const recorded = await client.query(
        `INSERT INTO estimate_approvals
          (estimate_id, organization_id, delivery_id, method, approved_at, recorded_by, reason)
         SELECT c.estimate_id, c.organization_id, c.delivery_id, 'manual', clock_timestamp(), $3, $4
           FROM estimate_public_capabilities c
           JOIN estimate_matching_deliveries m USING (organization_id, estimate_id, delivery_id)
          WHERE c.estimate_id=$1 AND c.organization_id=$2
            AND c.revoked_at IS NULL AND c.expires_at > clock_timestamp()
          ORDER BY c.id DESC LIMIT 1 FOR UPDATE OF c`,
        [estimateId, organizationId, userId, reason],
      );
      if (!recorded.rowCount) return 'conflict';
      await client.query(
        `UPDATE estimates SET status='accepted', updated_at=CURRENT_TIMESTAMP
          WHERE id=$1 AND organization_id=$2`, [estimateId, organizationId],
      );
      await client.query(
        `UPDATE estimate_public_capabilities SET revoked_at=CURRENT_TIMESTAMP
          WHERE estimate_id=$1 AND organization_id=$2 AND revoked_at IS NULL`,
        [estimateId, organizationId],
      );
      return 'recorded';
    });
  }

  async convertToInvoice(
    organizationId: number,
    estimateId: number,
    userId: number,
  ): Promise<EstimateConversionOutcome> {
    return this.transaction(async (client) => {
      const locked = await client.query<{
        contact_id: number | null;
        customer_name: string | null;
        customer_email: string | null;
        customer_phone: string | null;
        customer_address: string | null;
        subtotal: string;
        tax_amount: string;
        discount_amount: string;
        discount_type: string | null;
        discount_value: string;
        total: string;
        notes: string | null;
        terms_and_conditions: string | null;
        status: string;
        currency: string;
        business_id: number | null;
        converted_invoice_id: number | null;
      }>(
        `SELECT
           CASE WHEN c.id IS NULL THEN NULL ELSE e.contact_id END AS contact_id,
           e.customer_name, e.customer_email, e.customer_phone,
           e.customer_address, e.subtotal, e.tax_amount, e.discount_amount,
           e.discount_type, e.discount_value, e.total, e.notes,
           e.terms_and_conditions, e.status, e.converted_invoice_id, e.currency, e.business_id
         FROM estimates e
         LEFT JOIN contacts c
           ON c.id = e.contact_id AND c.organization_id = e.organization_id
         WHERE e.id = $1 AND e.organization_id = $2
         FOR UPDATE OF e`,
        [estimateId, organizationId],
      );
      const estimate = locked.rows[0];
      if (!estimate) return { kind: 'not-found' };

      if (estimate.converted_invoice_id !== null) {
        const existing = await client.query<{
          id: number;
          invoice_number: string;
        }>(
          `SELECT id, invoice_number
           FROM invoices
           WHERE id = $1 AND organization_id = $2`,
          [estimate.converted_invoice_id, organizationId],
        );
        if (!existing.rows[0]) return { kind: 'invalid-state' };
        return {
          kind: 'converted',
          invoiceId: Number(existing.rows[0].id),
          invoiceNumber: existing.rows[0].invoice_number,
          replayed: true,
        };
      }

      const approval = await client.query(
        `SELECT ${approvalMethod('e')} AS method FROM estimates e WHERE e.id=$1 AND e.organization_id=$2`,
        [estimateId, organizationId],
      );
      if (estimate.status !== 'accepted' || !approval.rows[0]?.method) {
        return { kind: 'invalid-state' };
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
      const invoiceNumber =
        `${allocation.rows[0].invoice_prefix}` +
        `${allocation.rows[0].allocated_number}`.padStart(5, '0');
      const inserted = await client.query<{ id: number }>(
        `INSERT INTO invoices (
           organization_id, invoice_number, contact_id,
           customer_name, customer_email, customer_phone, customer_address,
           issue_date, due_date, subtotal, tax_amount, discount_amount, discount_type,
           discount_value, total, amount_due, notes, terms_and_conditions,
           created_by, currency, business_id
         ) VALUES (
           $1, $2, $3, $4, $5, $6, $7, ${businessToday('$1')}, ${businessToday('$1')} + 30, $8, $9, $10,
           $11, $12, $13, $13, $14, $15, $16, $17, $18
         )
         RETURNING id`,
        [
          organizationId, invoiceNumber, estimate.contact_id,
          estimate.customer_name, estimate.customer_email,
          estimate.customer_phone, estimate.customer_address,
          estimate.subtotal, estimate.tax_amount, estimate.discount_amount,
          estimate.discount_type, estimate.discount_value, estimate.total,
          estimate.notes, estimate.terms_and_conditions, userId, estimate.currency, estimate.business_id,
        ],
      );
      const invoiceId = Number(inserted.rows[0].id);
      await client.query(
        `INSERT INTO invoice_items (
           invoice_id, organization_id, product_id, name, description,
           quantity, unit_price, tax_rate, tax_amount, total, sort_order
         )
         SELECT $3, ei.organization_id,
                CASE WHEN p.id IS NULL THEN NULL ELSE ei.product_id END,
                ei.name, ei.description, ei.quantity, ei.unit_price,
                ei.tax_rate, ei.tax_amount, ei.total, ei.sort_order
         FROM estimate_items ei
         LEFT JOIN products p
           ON p.id = ei.product_id AND p.organization_id = ei.organization_id
         WHERE ei.estimate_id = $1 AND ei.organization_id = $2
         ORDER BY ei.sort_order, ei.id`,
        [estimateId, organizationId, invoiceId],
      );
      await client.query(
        `UPDATE estimates
         SET converted_invoice_id = $3,
             updated_at = CURRENT_TIMESTAMP
         WHERE id = $1 AND organization_id = $2`,
        [estimateId, organizationId, invoiceId],
      );
      return {
        kind: 'converted',
        invoiceId,
        invoiceNumber,
        replayed: false,
      };
    });
  }

  async prepareEmailDelivery(
    organizationId: number,
    userId: number,
    estimateId: number,
    idempotencyKey: string,
    newDay?: string,
  ): Promise<EstimateEmailPreparation> {
    return this.transaction(async (client) => {
      const estimateResult = await client.query<{
        estimate_number: string;
        customer_name: string | null;
        customer_email: string | null;
        issue_date: string;
        valid_until: string;
        subtotal: string;
        tax_amount: string;
        discount_amount: string;
        total: string;
        currency: string;
        status: string;
        notes: string | null;
        terms_and_conditions: string | null;
        business_name: string | null;
        business_email: string | null;
        business_logo_url: string | null;
        date_passed: boolean;
        today: string;
      }>(
        `SELECT e.estimate_number, e.customer_name, e.customer_email,
                e.valid_until < ${deadlineDay('$2')} AS date_passed, ${deadlineDay('$2')}::text AS today,
                e.issue_date::text, e.valid_until::text, e.subtotal,
                e.tax_amount, e.discount_amount, e.total, e.currency, e.status,
                e.notes, e.terms_and_conditions,
                ${senderColumns}
         FROM estimates e ${senderJoins}
         WHERE e.id = $1 AND e.organization_id = $2
         FOR UPDATE OF e`,
        [estimateId, organizationId],
      );
      const estimate = estimateResult.rows[0];
      if (!estimate) return { kind: 'not-found' };

      const existing = await client.query<EstimateEmailDeliveryRow & { never_opened: boolean }>(
        `SELECT delivery.*, delivery.status IN ('queued', 'retry', 'dead_letter')
           AND ${outdatedEmail('delivery')} AS never_opened
         FROM estimate_email_deliveries delivery
         WHERE delivery.organization_id = $1 AND delivery.estimate_id = $2
           AND delivery.delivery_type = 'estimate_sent' AND delivery.idempotency_key = $3`,
        [organizationId, estimateId, idempotencyKey],
      );
      if (existing.rows[0] && !(estimate.date_passed && existing.rows[0].never_opened)) {
        return { kind: 'replayed', delivery: existing.rows[0] };
      }
      const sentAgain = newDay !== undefined;
      if (sentAgain) {
        if (!['sent', 'expired'].includes(estimate.status)) return { kind: 'invalid-state' };
        if (!estimate.date_passed) return { kind: 'not-run-out' };
        // Somebody else just pressed it, or that email is still being tried. The customer gets one.
        const underWay = await client.query<EstimateEmailDeliveryRow>(
          `SELECT delivery.* FROM estimate_email_deliveries delivery
           WHERE delivery.organization_id = $1 AND delivery.estimate_id = $2 AND delivery.delivery_type = 'estimate_sent'
             AND delivery.status IN ('queued', 'processing', 'retry') AND NOT (${outdatedEmail('delivery')})
           ORDER BY delivery.id DESC LIMIT 1`,
          [organizationId, estimateId],
        );
        if (underWay.rows[0]) return { kind: 'replayed', delivery: underWay.rows[0] };
      } else if (!['draft', 'sent'].includes(estimate.status)) {
        return { kind: 'invalid-state' };
      }
      const validUntil = newDay ?? estimate.valid_until;
      // Its link would end before the customer could open it.
      if (sentAgain ? validUntil < estimate.today : estimate.date_passed) {
        await this.dropOutdatedEmails(client, organizationId, 'estimate_id', estimateId);
        return { kind: 'date-passed' };
      }
      if (!estimate.customer_email?.trim()) return { kind: 'missing-email' };
      const allowance = await clientEmailAllowance(client, organizationId, 1);
      if (!allowance.allowed) return { kind: 'email-limit', limit: allowance.limit };

      const businessName = estimate.business_name || 'Itemize workspace';
      const subject = 'Your estimate';
      const items = await client.query<{
        name: string;
        description: string | null;
        quantity: string;
        unit_price: string;
        tax_rate: string;
        tax_amount: string;
        total: string;
      }>(
        `SELECT name, description, quantity, unit_price, tax_rate, tax_amount, total
         FROM estimate_items
         WHERE estimate_id = $1 AND organization_id = $2
         ORDER BY sort_order, id`,
        [estimateId, organizationId],
      );
      const payload: EstimateEmailPayload = {
        subject,
        estimateNumber: estimate.estimate_number,
        customerName: estimate.customer_name,
        issueDate: estimate.issue_date,
        total: estimate.total,
        subtotal: estimate.subtotal,
        taxAmount: estimate.tax_amount,
        discountAmount: estimate.discount_amount,
        currency: estimate.currency,
        validUntil,
        ...(sentAgain ? { sentAgain } : {}),
        businessName,
        businessEmail: estimate.business_email,
        businessLogoUrl: estimate.business_logo_url,
        notes: estimate.notes,
        termsAndConditions: estimate.terms_and_conditions,
        items: items.rows.map((item) => ({
          name: item.name,
          description: item.description,
          quantity: item.quantity,
          unitPrice: item.unit_price,
          taxRate: item.tax_rate,
          taxAmount: item.tax_amount,
          total: item.total,
        })),
      };
      const inserted = await client.query<EstimateEmailDeliveryRow>(
        `INSERT INTO estimate_email_deliveries (
           organization_id, estimate_id, requested_by_user_id,
           delivery_type, idempotency_key, recipient_email, subject, payload
         ) VALUES ($1, $2, $3, 'estimate_sent', $4, $5, $6, $7::jsonb)
         RETURNING *`,
        [
          organizationId, estimateId, userId, idempotencyKey,
          estimate.customer_email.trim(), subject, JSON.stringify(payload),
        ],
      );
      if (allowance.metered) await recordEmailUsage(client, organizationId, 'estimate', Number(inserted.rows[0].id));
      await client.query(
        `INSERT INTO estimate_public_capabilities (
           organization_id, estimate_id, delivery_id, token_hash, expires_at
         ) VALUES ($1, $2, $3, $4, organization_day_end($1, $5::date))`,
        [
          organizationId,
          estimateId,
          inserted.rows[0].id,
          estimateDeliveryTokenHash(organizationId, estimateId, idempotencyKey),
          validUntil,
        ],
      );
      return { kind: 'created', delivery: inserted.rows[0] };
    });
  }

  async findEmailDelivery(
    organizationId: number,
    deliveryId: number,
  ): Promise<EstimateEmailDeliveryRow | null> {
    const result = await this.pool.query<EstimateEmailDeliveryRow>(
      `SELECT * FROM estimate_email_deliveries
       WHERE id = $1 AND organization_id = $2`,
      [deliveryId, organizationId],
    );
    return result.rows[0] ?? null;
  }

  async dueEmailDeliveryIds(
    limit: number,
  ): Promise<Array<{ id: number; organizationId: number }>> {
    const result = await this.pool.query<{ id: number; organization_id: number }>(
      `SELECT delivery.id, delivery.organization_id
       FROM estimate_email_deliveries delivery
       JOIN organizations organization ON organization.id=delivery.organization_id
       WHERE (
         delivery.delivery_type <> 'estimate_sent'
         OR (${eligibleOrganization('organization.id', 'estimateDelivery')} AND ${paidEntitlementSql('organization')})
       ) AND ((
         delivery.status IN ('queued', 'retry') AND delivery.next_attempt_at <= CURRENT_TIMESTAMP
       ) OR (
         delivery.status = 'processing' AND delivery.lease_expires_at <= CURRENT_TIMESTAMP
       ))
       ORDER BY delivery.next_attempt_at, delivery.id
       LIMIT $1`,
      [limit],
    );
    return result.rows.map((row) => ({
      id: Number(row.id), organizationId: Number(row.organization_id),
    }));
  }

  async claimEmailDelivery(
    organizationId: number,
    deliveryId: number,
  ): Promise<EstimateEmailDeliveryRow | null> {
    const result = await this.pool.query<EstimateEmailDeliveryRow>(
      `UPDATE estimate_email_deliveries delivery
       SET status = 'processing',
           attempt_count = attempt_count + 1,
           lease_expires_at = CURRENT_TIMESTAMP + INTERVAL '30 seconds',
           claimed_by = $3,
           updated_at = CURRENT_TIMESTAMP
       FROM organizations organization
       WHERE delivery.id = $1 AND delivery.organization_id = $2
         AND organization.id=delivery.organization_id
         AND (
           delivery.delivery_type <> 'estimate_sent'
           OR (${eligibleOrganization('organization.id', 'estimateDelivery')} AND ${paidEntitlementSql('organization')})
         )
         AND (
           (delivery.status IN ('queued', 'retry') AND delivery.next_attempt_at <= CURRENT_TIMESTAMP)
           OR (delivery.status = 'processing' AND delivery.lease_expires_at <= CURRENT_TIMESTAMP)
         )
         AND NOT (${outdatedEmail('delivery')})
       RETURNING delivery.*`,
      [deliveryId, organizationId, `nest:${process.pid}`],
    );
    if (!result.rows[0]) await this.dropOutdatedEmails(this.pool, organizationId, 'id', deliveryId);
    return result.rows[0] ?? null;
  }

  /** Whether an interrupted attempt went out nobody knows, so that one is left for a person to look at. */
  private async dropOutdatedEmails(
    client: Pool | PoolClient, organizationId: number, column: 'id' | 'estimate_id', id: number,
  ): Promise<void> {
    await client.query(
      `UPDATE estimate_email_deliveries delivery
       SET status = CASE WHEN delivery.status = 'processing' THEN 'reconciliation_required' ELSE 'dead_letter' END,
           last_error = 'The estimate was valid until a day that has passed',
           lease_expires_at = NULL, claimed_by = NULL, updated_at = CURRENT_TIMESTAMP
       WHERE delivery.organization_id = $1 AND delivery.${column} = $2
         AND (delivery.status IN ('queued', 'retry')
           OR (delivery.status = 'processing' AND delivery.lease_expires_at <= CURRENT_TIMESTAMP))
         AND ${outdatedEmail('delivery')}`,
      [organizationId, id],
    );
  }

  async completeEmailDelivery(
    organizationId: number,
    deliveryId: number,
    providerId: string | null,
    attemptCount: number,
  ): Promise<EstimateEmailDeliveryRow> {
    return this.transaction(async (client) => {
      // Withdrawal cascades from the estimate to its deliveries. Take the
      // parent lock first here too, including for a concurrent resend.
      const estimate = await client.query<{ status: string }>(
        `SELECT e.status FROM estimates e JOIN estimate_email_deliveries d
           ON d.estimate_id=e.id AND d.organization_id=e.organization_id
         WHERE d.id=$1 AND d.organization_id=$2 FOR UPDATE OF e`,
        [deliveryId, organizationId],
      );
      const locked = await client.query<EstimateEmailDeliveryRow>(
        `SELECT * FROM estimate_email_deliveries
         WHERE id = $1 AND organization_id = $2
         FOR UPDATE`,
        [deliveryId, organizationId],
      );
      const delivery = locked.rows[0];
      if (!delivery) throw new Error('Estimate email delivery not found');
      // A reclaimed or completed delivery belongs to a different worker outcome.
      if (delivery.status !== 'processing' || delivery.attempt_count !== attemptCount) return delivery;
      if (delivery.delivery_type !== 'estimate_sent') {
        const completed = await client.query<EstimateEmailDeliveryRow>(
          `UPDATE estimate_email_deliveries
           SET status = 'sent', provider_id = $3, sent_at = CURRENT_TIMESTAMP,
               lease_expires_at = NULL, claimed_by = NULL, last_error = NULL,
               updated_at = CURRENT_TIMESTAMP
           WHERE id = $1 AND organization_id = $2
           RETURNING *`,
          [deliveryId, organizationId, providerId],
        );
        return completed.rows[0];
      }
      const { sentAgain, validUntil } = delivery.payload as EstimateEmailPayload;
      if (!estimate.rows[0] || !(sentAgain ? ['sent', 'expired'] : ['draft', 'sent']).includes(estimate.rows[0].status)) {
        const reconciled = await client.query<EstimateEmailDeliveryRow>(
          `UPDATE estimate_email_deliveries
           SET status = 'reconciliation_required', provider_id = $3,
               last_error = 'Estimate changed state after provider delivery',
               lease_expires_at = NULL, claimed_by = NULL,
               updated_at = CURRENT_TIMESTAMP
           WHERE id = $1 AND organization_id = $2
           RETURNING *`,
          [deliveryId, organizationId, providerId],
        );
        return reconciled.rows[0];
      }
      // One that ran out gets its new last day only now that the email is out. Until then it stays as it was.
      // Nobody has opened what went out just now.
      await client.query(
        `UPDATE estimates
         SET status = 'sent', ${sentAgain
          ? 'valid_until = $3::date, sent_at = CURRENT_TIMESTAMP, viewed_at = NULL'
          : 'sent_at = COALESCE(sent_at, CURRENT_TIMESTAMP)'},
             updated_at = CURRENT_TIMESTAMP
         WHERE id = $1 AND organization_id = $2`,
        [delivery.estimate_id, organizationId, ...(sentAgain ? [validUntil] : [])],
      );
      await client.query(
        `UPDATE estimate_public_capabilities
         SET revoked_at = CURRENT_TIMESTAMP
         WHERE estimate_id = $1 AND organization_id = $2
           AND delivery_id <> $3 AND revoked_at IS NULL`,
        [delivery.estimate_id, organizationId, deliveryId],
      );
      const completed = await client.query<EstimateEmailDeliveryRow>(
        `UPDATE estimate_email_deliveries
         SET status = 'sent', provider_id = $3, sent_at = CURRENT_TIMESTAMP,
             lease_expires_at = NULL, claimed_by = NULL, last_error = NULL,
             updated_at = CURRENT_TIMESTAMP
         WHERE id = $1 AND organization_id = $2
         RETURNING *`,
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
  ): Promise<EstimateEmailDeliveryRow> {
    const result = await this.pool.query<EstimateEmailDeliveryRow>(
      `UPDATE estimate_email_deliveries
       SET status = CASE
             WHEN $3::boolean THEN 'reconciliation_required'
             WHEN attempt_count >= 5 THEN 'dead_letter'
             ELSE 'retry'
           END,
           next_attempt_at = CURRENT_TIMESTAMP +
             (LEAST(300, POWER(2, GREATEST(attempt_count - 1))) * INTERVAL '1 second'),
           last_error = LEFT($4, 2000), lease_expires_at = NULL,
           claimed_by = NULL, updated_at = CURRENT_TIMESTAMP
       WHERE id = $1 AND organization_id = $2 AND status = 'processing'
         AND attempt_count = $5
       RETURNING *`,
      [deliveryId, organizationId, ambiguous, error, attemptCount],
    );
    const current = result.rows[0] ?? await this.findEmailDelivery(organizationId, deliveryId);
    if (!current) throw new Error('Estimate email delivery not found');
    return current;
  }

  private async references(
    client: PoolClient,
    organizationId: number,
    values: Partial<EstimateValues>,
  ): Promise<EstimateWriteOutcome | null> {
    if (values.contactId !== undefined && values.contactId !== null) {
      const contact = await client.query(
        'SELECT 1 FROM contacts WHERE id = $1 AND organization_id = $2',
        [values.contactId, organizationId],
      );
      if (!contact.rows[0]) return { kind: 'contact-not-found' };
    }
    const productIds = [...new Set(
      (values.items ?? [])
        .map((item) => item.productId)
        .filter((id): id is number => id !== null),
    )];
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

  private async allocateNumber(
    client: PoolClient,
    organizationId: number,
  ): Promise<string> {
    await client.query(
      "SELECT pg_advisory_xact_lock(hashtext('estimate_number'), $1::integer)",
      [organizationId],
    );
    const result = await client.query<{ next_num: string }>(
      `SELECT COALESCE(MAX(
         CAST(REGEXP_REPLACE(estimate_number, '[^0-9]', '', 'g') AS INTEGER)
       ), 0) + 1 AS next_num
       FROM estimates
       WHERE organization_id = $1`,
      [organizationId],
    );
    return `EST-${String(Number(result.rows[0].next_num)).padStart(5, '0')}`;
  }

  private async replaceItems(
    client: PoolClient,
    organizationId: number,
    estimateId: number,
    items: EstimateItemValues[],
  ): Promise<void> {
    await client.query(
      `DELETE FROM estimate_items
       WHERE estimate_id = $1 AND organization_id = $2`,
      [estimateId, organizationId],
    );
    for (const [index, item] of items.entries()) {
      await client.query(
        `INSERT INTO estimate_items (
           estimate_id, organization_id, product_id, name, description,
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
          estimateId, organizationId, item.productId, item.name,
          item.description, item.quantity, item.unitPrice, item.taxRate, index,
        ],
      );
    }
  }

  private async load(
    client: PoolClient,
    organizationId: number,
    estimateId: number,
  ): Promise<EstimateAggregate | null> {
    const estimate = await client.query<EstimateRow>(
      `SELECT ${selection}
       FROM estimates e
       LEFT JOIN contacts c
         ON c.id = e.contact_id AND c.organization_id = e.organization_id
       WHERE e.id = $1 AND e.organization_id = $2`,
      [estimateId, organizationId],
    );
    if (!estimate.rows[0]) return null;
    const items = await client.query<EstimateItemRow>(
      `SELECT ei.id, ei.estimate_id, ei.organization_id, ei.product_id,
              ei.name, ei.description, ei.quantity, ei.unit_price,
              ei.tax_rate, ei.tax_amount, ei.discount_amount, ei.total,
              ei.sort_order, p.name AS product_name,
              ei.created_at, ei.updated_at
       FROM estimate_items ei
       LEFT JOIN products p
         ON p.id = ei.product_id AND p.organization_id = ei.organization_id
       WHERE ei.estimate_id = $1 AND ei.organization_id = $2
       ORDER BY ei.sort_order, ei.id`,
      [estimateId, organizationId],
    );
    const sender = await client.query<EstimateSenderRow>(
      `SELECT ${senderColumns} FROM estimates e ${senderJoins} WHERE e.id = $1 AND e.organization_id = $2`,
      [estimateId, organizationId],
    );
    const emails = await client.query<{ sentAt: Date; to: string }>(
      `SELECT sent_at AS "sentAt", recipient_email AS "to" FROM estimate_email_deliveries
       WHERE estimate_id = $1 AND organization_id = $2 AND delivery_type = 'estimate_sent' AND sent_at IS NOT NULL
       ORDER BY sent_at, id`,
      [estimateId, organizationId],
    );
    return { estimate: estimate.rows[0], items: items.rows, sender: sender.rows[0], emails: emails.rows };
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
