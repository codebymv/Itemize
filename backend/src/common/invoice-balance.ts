import { PoolClient } from 'pg';
import { businessZone, deadlineDay, paidMoment } from './business-day.sql';

/**
 * What an invoice still asks for.
 *
 * Money that was given back is never owed again: a paid invoice stays settled, and a
 * part-paid one asks only for the part that was never paid. So `amount_paid` says what the
 * business has now, and what is due is worked out from everything that ever came in.
 */
export type InvoiceBalance = { amount_paid: string; amount_due: string; status: string };

const COUNTED = `('succeeded', 'refunded')`;

/** SQL: latest first, by the days they were made on. */
const latestPaid = (payment: string, organization: string): string =>
  `COALESCE(${paidMoment(payment, businessZone(organization))}, ${payment}.created_at) DESC, ${payment}.id DESC`;

/** SQL: the part of what one invoice was paid that went back to the customer. */
export const givenBack = (invoice: string): string => `COALESCE((
  SELECT SUM(LEAST(COALESCE(given.refund_amount, 0), given.amount)) FROM payments given
  WHERE given.invoice_id = ${invoice}.id AND given.organization_id = ${invoice}.organization_id
    AND given.status IN ${COUNTED}), 0)::numeric(14,2)`;

/**
 * SQL: why a card payment is held that reached the business's own account, the ones a customer
 * causes by paying an older page. A stranger can cause the others, for any invoice they name.
 */
export const HELD_FOR_THE_BUSINESS =
  `('link_retired', 'invoice_closed', 'currency_mismatch', 'amount_mismatch', 'exceeds_balance')`;

/**
 * SQL: whether money ever came in for one invoice, also when it went back since, waits for
 * review or was never confirmed. Its record belongs to the invoice, so the two stay together.
 */
export const hadPayment = (invoice: string): string => `(COALESCE(${invoice}.amount_paid, 0) > 0
  OR EXISTS (
    SELECT 1 FROM payments ever
    WHERE ever.invoice_id = ${invoice}.id AND ever.organization_id = ${invoice}.organization_id)
  OR EXISTS (
    SELECT 1 FROM invoice_payment_holds held
    WHERE held.invoice_id = ${invoice}.id AND held.organization_id = ${invoice}.organization_id
      AND held.reason IN ${HELD_FOR_THE_BUSINESS} AND held.resolution IS DISTINCT FROM 'dismissed'))`;

/**
 * SQL: whether an invoice can be deleted. A draft can, and a cancelled one that never had a
 * payment. What a customer has, and what money was ever written down for, stays on record.
 */
export const deletable = (invoice: string): string =>
  `(${invoice}.status IN ('draft', 'cancelled') AND NOT ${hadPayment(invoice)})`;

/** Adds a payment to its invoice. The caller holds the invoice's lock. */
export async function creditInvoice(
  client: PoolClient,
  organizationId: number,
  invoiceId: number,
  amount: string,
): Promise<InvoiceBalance | null> {
  const { rows } = await client.query<InvoiceBalance>(
    `UPDATE invoices invoice
     SET amount_paid = COALESCE(invoice.amount_paid, 0) + $1::numeric,
         amount_due = GREATEST(0, unpaid.amount),
         status = CASE WHEN unpaid.amount <= 0 THEN 'paid' ELSE 'partial' END,
         -- The day of the payment, not of the evening it was typed in.
         paid_at = CASE WHEN unpaid.amount <= 0 THEN COALESCE((
           SELECT COALESCE(last.paid_at, last.created_at) FROM payments last
           WHERE last.invoice_id = invoice.id AND last.organization_id = invoice.organization_id
             AND last.status IN ${COUNTED}
           ORDER BY ${latestPaid('last', '$3')} LIMIT 1), CURRENT_TIMESTAMP) ELSE invoice.paid_at END,
         updated_at = CURRENT_TIMESTAMP
     FROM (SELECT owed.total - COALESCE(owed.amount_paid, 0) - ${givenBack('owed')} - $1::numeric AS amount
           FROM invoices owed WHERE owed.id = $2) unpaid
     WHERE invoice.id = $2 AND invoice.organization_id = $3
     RETURNING invoice.amount_paid, invoice.amount_due, invoice.status`,
    [amount, invoiceId, organizationId],
  );
  return rows[0] ?? null;
}

/**
 * Brings a payment and its invoice in line with the refunds on record. A refund that failed
 * no longer counts, so this also puts back what an earlier one took away. The caller holds
 * the payment's lock.
 */
export async function settleRefunds(
  client: PoolClient,
  organizationId: number,
  paymentId: number,
): Promise<InvoiceBalance | null> {
  const payment = await client.query<{ invoice_id: number | null }>(
    `UPDATE payments payment
     SET refund_amount = summary.refunded,
         stripe_refund_id = summary.latest_refund_id,
         refund_reason = summary.latest_reason,
         refunded_at = CASE WHEN summary.refunded > 0 THEN summary.latest_completed_at ELSE NULL END,
         status = CASE WHEN summary.refunded >= payment.amount THEN 'refunded' ELSE 'succeeded' END,
         updated_at = CURRENT_TIMESTAMP
     FROM (
       SELECT COALESCE(SUM(amount) FILTER (WHERE status = 'succeeded'), 0) AS refunded,
              (ARRAY_AGG(stripe_refund_id ORDER BY completed_at DESC NULLS LAST, id DESC)
                FILTER (WHERE status = 'succeeded'))[1] AS latest_refund_id,
              (ARRAY_AGG(reason ORDER BY completed_at DESC NULLS LAST, id DESC)
                FILTER (WHERE status = 'succeeded'))[1] AS latest_reason,
              MAX(completed_at) FILTER (WHERE status = 'succeeded') AS latest_completed_at
       FROM payment_refunds
       WHERE organization_id = $1 AND payment_id = $2
     ) summary
     WHERE payment.id = $2 AND payment.organization_id = $1
     RETURNING payment.invoice_id`,
    [organizationId, paymentId],
  );
  const invoiceId = payment.rows[0]?.invoice_id;
  if (!invoiceId) return null;
  // A statement of its own, so the sums below include a payment that was being booked just now.
  await client.query(
    'SELECT 1 FROM invoices WHERE id = $1 AND organization_id = $2 FOR UPDATE',
    [invoiceId, organizationId],
  );
  const balance = await settleInvoice(client, organizationId, invoiceId);
  if (balance && Number(balance.amount_paid) <= 0) {
    await client.query(
      `UPDATE invoice_payment_link_intents
       SET status = 'refunded', updated_at = CURRENT_TIMESTAMP
       WHERE organization_id = $1 AND invoice_id = $2 AND status = 'paid'`,
      [organizationId, invoiceId],
    );
  }
  return balance;
}

/**
 * The part of what an invoice was paid that no payment on record explains. Older invoices can
 * hold some. Read it before a payment changes, and hand it to `settleInvoice` afterwards.
 */
export async function unlistedPaid(client: PoolClient, organizationId: number, invoiceId: number): Promise<string> {
  const { rows: [invoice] } = await client.query<{ unlisted: string }>(
    `SELECT GREATEST(0, COALESCE(invoice.amount_paid, 0) + ${givenBack('invoice')} - COALESCE((
              SELECT SUM(listed.amount) FROM payments listed
              WHERE listed.invoice_id = invoice.id AND listed.organization_id = invoice.organization_id
                AND listed.status IN ${COUNTED}), 0))::text AS unlisted
     FROM invoices invoice WHERE invoice.id = $1 AND invoice.organization_id = $2`,
    [invoiceId, organizationId],
  );
  return invoice?.unlisted ?? '0';
}

/**
 * Works out from the payments on record what an invoice was paid, what it still asks for and
 * what state that leaves it in. A cancelled one asks for nothing and stays cancelled. The
 * caller holds the invoice's lock.
 */
export async function settleInvoice(
  client: PoolClient,
  organizationId: number,
  invoiceId: number,
  unlisted = '0',
): Promise<InvoiceBalance | null> {
  const { rows } = await client.query<InvoiceBalance>(
    `UPDATE invoices invoice
     SET amount_paid = money.kept,
         amount_due = CASE WHEN invoice.status = 'cancelled' THEN 0 ELSE GREATEST(0, invoice.total - money.received) END,
         status = CASE
           WHEN invoice.status = 'cancelled' THEN 'cancelled'
           WHEN money.received > 0 AND money.received >= invoice.total THEN CASE WHEN money.kept > 0 THEN 'paid' ELSE 'refunded' END
           WHEN money.received <= 0 AND invoice.sent_at IS NULL THEN 'draft'
           -- One that is part-paid turns late at night, like every other. One that comes back from paid or cancelled is late at once.
           WHEN invoice.status = 'overdue'
             OR (invoice.status <> 'partial' AND invoice.due_date < ${deadlineDay('invoice.organization_id')}) THEN 'overdue'
           WHEN money.received > 0 THEN 'partial'
           WHEN invoice.viewed_at IS NOT NULL THEN 'viewed'
           ELSE 'sent'
         END,
         paid_at = CASE WHEN invoice.status <> 'cancelled' AND money.kept > 0 AND money.received >= invoice.total
           THEN COALESCE(money.last_paid_at, invoice.paid_at) END,
         updated_at = CURRENT_TIMESTAMP
     FROM (
       SELECT COALESCE(SUM(amount), 0) + $3::numeric AS received,
              COALESCE(SUM(GREATEST(0, amount - COALESCE(refund_amount, 0))), 0) + $3::numeric AS kept,
              (ARRAY_AGG(COALESCE(paid_at, created_at) ORDER BY ${latestPaid('payments', '$1')}))[1] AS last_paid_at
       FROM payments
       WHERE organization_id = $1 AND invoice_id = $2 AND status IN ${COUNTED}
     ) money
     WHERE invoice.id = $2 AND invoice.organization_id = $1
     RETURNING invoice.amount_paid, invoice.amount_due, invoice.status`,
    [organizationId, invoiceId, unlisted],
  );
  return rows[0] ?? null;
}

/** Stripe keeps no order between its messages. A refund only ever moves up this list. */
const REFUND_STAGE: Record<string, number> = { succeeded: 1, failed: 2, canceled: 2 };

/** SQL: how far along a refund is. */
export const refundStage = (status: string): string => `CASE ${status} ${
  Object.entries(REFUND_STAGE).map(([name, stage]) => `WHEN '${name}' THEN ${stage}`).join(' ')} ELSE 0 END`;

/** Whether `next` is news about a refund that is known to be at `known`. */
export const isLaterRefundStatus = (next: string, known: string): boolean =>
  (REFUND_STAGE[next] ?? 0) > (REFUND_STAGE[known] ?? 0)
  || (known === 'processing' && next !== 'processing');
