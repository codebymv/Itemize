import { Inject, Injectable } from '@nestjs/common';
import { Pool } from 'pg';
import { itemizeGraphqlError } from '../common/graphql-error';
import { PG_POOL } from '../database/database.module';
import { PaymentHold, ResolvePaymentHoldInput } from './payment-holds.types';

type Row = {
  id: string; status: string; reason: string; amount: string; currency: string;
  organization_id: number | null; organization_name: string | null;
  invoice_id: number | null; invoice_number: string | null; own_account: boolean;
  stripe_account_id: string | null; payment_reference: string; provider_session_id: string;
  created_at: Date; resolution: string | null; resolution_note: string | null; resolved_at: Date | null;
};

const STATUSES = ['open', 'resolved', 'all'];
/**
 * How a hold ends. None of them moves money or changes an invoice:
 *   recorded   the workspace recorded the payment against the invoice by hand
 *   refunded   the payment was returned to the payer at the provider
 *   dismissed  it was never a payment for this product, or it is a duplicate
 */
const RESOLUTIONS = ['recorded', 'refunded', 'dismissed'];

const SELECT = `
  SELECT hold.id::text, hold.status, hold.reason, hold.amount::text, hold.currency,
         hold.organization_id, organization.name AS organization_name,
         hold.invoice_id, invoice.invoice_number,
         COALESCE(hold.stripe_account_id IS NOT NULL
           AND hold.stripe_account_id = settings.stripe_account_id, FALSE) AS own_account,
         hold.stripe_account_id, hold.payment_reference, hold.provider_session_id,
         hold.created_at, hold.resolution, hold.resolution_note, hold.resolved_at
  FROM invoice_payment_holds hold
  LEFT JOIN organizations organization ON organization.id = hold.organization_id
  LEFT JOIN invoices invoice ON invoice.id = hold.invoice_id
  LEFT JOIN payment_settings settings ON settings.organization_id = hold.organization_id`;

@Injectable()
export class PaymentHoldsService {
  constructor(@Inject(PG_POOL) private readonly pool: Pool) {}

  async list(status: string): Promise<PaymentHold[]> {
    if (!STATUSES.includes(status)) {
      throw itemizeGraphqlError('Status must be open, resolved or all', 'BAD_USER_INPUT', { field: 'status' });
    }
    const { rows } = await this.pool.query<Row>(
      `${SELECT}
       WHERE $1 = 'all' OR hold.status = $1
       ORDER BY (hold.status = 'open') DESC, hold.created_at DESC, hold.id DESC
       LIMIT 200`,
      [status],
    );
    return rows.map(this.map);
  }

  /** Closes a hold. It records the decision and who made it, and does nothing else. */
  async resolve(actorUserId: number, input: ResolvePaymentHoldInput): Promise<PaymentHold> {
    if (!/^[1-9]\d{0,17}$/.test(input.id)) {
      throw itemizeGraphqlError('Held payment not found', 'NOT_FOUND');
    }
    if (!RESOLUTIONS.includes(input.resolution)) {
      throw itemizeGraphqlError('Resolution must be recorded, refunded or dismissed', 'BAD_USER_INPUT', { field: 'resolution' });
    }
    const note = input.note.trim();
    const length = Array.from(note).length;
    if (length < 8 || length > 1000) {
      throw itemizeGraphqlError('Say what was done in 8 to 1000 characters', 'BAD_USER_INPUT', { field: 'note' });
    }
    const updated = await this.pool.query(
      `UPDATE invoice_payment_holds
       SET status = 'resolved', resolution = $2, resolution_note = $3,
           resolved_by = $4, resolved_at = CURRENT_TIMESTAMP
       WHERE id = $1 AND status = 'open'`,
      [input.id, input.resolution, note, actorUserId],
    );
    const { rows } = await this.pool.query<Row>(`${SELECT} WHERE hold.id = $1`, [input.id]);
    if (!rows[0]) throw itemizeGraphqlError('Held payment not found', 'NOT_FOUND');
    if (updated.rowCount !== 1) {
      throw itemizeGraphqlError('This held payment was already closed', 'CONFLICT', { reason: 'PAYMENT_HOLD_CLOSED' });
    }
    return this.map(rows[0]);
  }

  private map = (row: Row): PaymentHold => ({
    id: row.id,
    status: row.status,
    reason: row.reason,
    amount: row.amount,
    currency: row.currency,
    organizationId: row.organization_id === null ? null : Number(row.organization_id),
    organizationName: row.organization_name,
    invoiceId: row.invoice_id === null ? null : Number(row.invoice_id),
    invoiceNumber: row.invoice_number,
    ownAccount: row.own_account,
    stripeAccountId: row.stripe_account_id,
    paymentReference: row.payment_reference,
    providerSessionId: row.provider_session_id,
    createdAt: row.created_at,
    resolution: row.resolution,
    resolutionNote: row.resolution_note,
    resolvedAt: row.resolved_at,
  });
}
