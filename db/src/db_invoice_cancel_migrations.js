/**
 * Who cancelled an invoice, or said that a payment written down by hand was a mistake, and when.
 * The invoice and the payment stay as they are, with `status = 'cancelled'`. An email that still
 * waited when its invoice was cancelled gets the same word. It didn't fail, so nobody has to look
 * at it, and the checks of the mail worker stay green.
 */
async function runInvoiceCancelMigration(pool) {
  await pool.query(`
    ALTER TABLE invoices
      ADD COLUMN IF NOT EXISTS cancelled_at TIMESTAMPTZ,
      ADD COLUMN IF NOT EXISTS cancelled_by INTEGER REFERENCES users(id) ON DELETE SET NULL;
    ALTER TABLE payments
      ADD COLUMN IF NOT EXISTS cancelled_at TIMESTAMPTZ,
      ADD COLUMN IF NOT EXISTS cancelled_by INTEGER REFERENCES users(id) ON DELETE SET NULL;
    ALTER TABLE invoice_email_deliveries
      DROP CONSTRAINT IF EXISTS invoice_email_deliveries_status_check,
      ADD CONSTRAINT invoice_email_deliveries_status_check CHECK (status IN (
        'queued', 'processing', 'retry', 'sent', 'dead_letter', 'reconciliation_required', 'cancelled'
      ));
  `);
}

module.exports = { runInvoiceCancelMigration };
