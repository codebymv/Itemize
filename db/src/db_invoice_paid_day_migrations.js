/**
 * The day an invoice was paid is the day of its last payment (backend/src/common/invoice-balance.ts).
 *
 * Until now it was the moment somebody typed that payment in. This gives the invoices that are
 * already paid the day from their payments too, so that old and new ones mean the same. It skips
 * one whose payments on record don't cover its total, because nobody knows when the rest came in.
 * A day written down by hand is midnight world time. It is compared as that day in the business's
 * time zone, like in the app. No sum and no status changes. The moment of typing isn't lost: it is the payment's `created_at`.
 */
async function runInvoicePaidDayMigration(pool) {
  await pool.query(`
    UPDATE invoices invoice
    SET paid_at = money.last_paid_at
    FROM (
      SELECT invoice_id, organization_id, SUM(amount) AS received,
             (ARRAY_AGG(COALESCE(paid_at, created_at) ORDER BY COALESCE(
               CASE WHEN stripe_payment_intent_id IS NULL AND (paid_at AT TIME ZONE 'UTC')::time = '00:00'
                 THEN paid_at AT TIME ZONE 'UTC' AT TIME ZONE COALESCE(organization_time_zone(organization_id), 'UTC')
                 ELSE paid_at END, created_at) DESC, id DESC))[1] AS last_paid_at
      FROM payments
      WHERE invoice_id IS NOT NULL AND status IN ('succeeded', 'refunded')
      GROUP BY invoice_id, organization_id
    ) money
    WHERE money.invoice_id = invoice.id AND money.organization_id = invoice.organization_id
      AND invoice.status = 'paid' AND money.received >= invoice.total
      AND invoice.paid_at IS DISTINCT FROM money.last_paid_at
  `);
  return true;
}

module.exports = { runInvoicePaidDayMigration };
