/**
 * Money that was given back is not owed again (backend/src/common/invoice-balance.ts).
 *
 * Until now a refund put its amount back on what the invoice asks for. This takes it off
 * again: `amount_due` goes down by what was given back, and an invoice that then asks for
 * nothing is paid, on the day of its last payment. Nothing else changes: not `amount_paid`,
 * no payment, no refund, and no invoice that was closed because everything was given back.
 *
 * What stood there before is kept in invoice_refund_balance_backups, one row for each
 * invoice that was changed. Running it again changes nothing: it only takes up an invoice
 * that asks for more than was never paid, and only as it stands at that moment.
 */
async function runRefundNotOwedMigration(pool) {
  await pool.query(`
    CREATE TABLE IF NOT EXISTS invoice_refund_balance_backups (
      invoice_id INTEGER PRIMARY KEY REFERENCES invoices(id) ON DELETE CASCADE,
      amount_paid NUMERIC(12, 2),
      old_amount_due NUMERIC(12, 2) NOT NULL,
      old_status VARCHAR(20) NOT NULL,
      old_paid_at TIMESTAMPTZ,
      new_amount_due NUMERIC(12, 2) NOT NULL,
      new_status VARCHAR(20) NOT NULL,
      new_paid_at TIMESTAMPTZ,
      changed_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
    );

    WITH money AS (
      SELECT invoice_id, organization_id,
             SUM(LEAST(COALESCE(refund_amount, 0), amount)) AS given_back,
             MAX(COALESCE(paid_at, created_at)) AS last_paid_at
      FROM payments
      WHERE invoice_id IS NOT NULL AND status IN ('succeeded', 'refunded')
      GROUP BY invoice_id, organization_id
      HAVING SUM(refund_amount) > 0
    ), corrected AS (
      SELECT invoice.id, invoice.amount_paid, invoice.amount_due, invoice.status, invoice.paid_at,
             money.last_paid_at,
             GREATEST(0, invoice.total - COALESCE(invoice.amount_paid, 0) - money.given_back) AS owed
      FROM invoices invoice
      JOIN money ON money.invoice_id = invoice.id AND money.organization_id = invoice.organization_id
      WHERE invoice.status IN ('sent', 'viewed', 'partial', 'overdue')
    ), saved AS (
      INSERT INTO invoice_refund_balance_backups (
        invoice_id, amount_paid, old_amount_due, old_status, old_paid_at,
        new_amount_due, new_status, new_paid_at
      )
      SELECT id, amount_paid, amount_due, status, paid_at, owed,
             CASE WHEN owed = 0 THEN 'paid' ELSE status END,
             CASE WHEN owed = 0 THEN COALESCE(paid_at, last_paid_at) ELSE paid_at END
      FROM corrected WHERE owed < amount_due
      ON CONFLICT (invoice_id) DO UPDATE SET
        amount_paid = EXCLUDED.amount_paid, old_amount_due = EXCLUDED.old_amount_due,
        old_status = EXCLUDED.old_status, old_paid_at = EXCLUDED.old_paid_at,
        new_amount_due = EXCLUDED.new_amount_due, new_status = EXCLUDED.new_status,
        new_paid_at = EXCLUDED.new_paid_at, changed_at = CURRENT_TIMESTAMP
      RETURNING *
    )
    UPDATE invoices invoice
    SET amount_due = saved.new_amount_due, status = saved.new_status, paid_at = saved.new_paid_at
    FROM saved
    WHERE saved.invoice_id = invoice.id
      AND invoice.amount_due = saved.old_amount_due AND invoice.status = saved.old_status;
  `);
  return true;
}

/**
 * Puts every changed invoice back as it was, for a server from before this rule. One that was
 * paid, refunded or changed since then is left alone and named. The correction runs again
 * with the next server that has it.
 */
async function undoRefundNotOwed(pool) {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const restored = await client.query(`
      WITH back AS (
        DELETE FROM invoice_refund_balance_backups saved
        USING invoices invoice
        WHERE invoice.id = saved.invoice_id
          AND invoice.amount_due = saved.new_amount_due
          AND invoice.amount_paid IS NOT DISTINCT FROM saved.amount_paid
        RETURNING saved.*
      )
      UPDATE invoices invoice
      SET amount_due = back.old_amount_due, status = back.old_status, paid_at = back.old_paid_at
      FROM back WHERE back.invoice_id = invoice.id
      RETURNING invoice.id`);
    const left = await client.query(
      'SELECT invoice_id FROM invoice_refund_balance_backups ORDER BY invoice_id');
    await client.query("DELETE FROM _migrations WHERE name = 'refund_not_owed_v1'");
    await client.query('COMMIT');
    return {
      restored: restored.rows.map((row) => Number(row.id)).sort((a, b) => a - b),
      left: left.rows.map((row) => Number(row.invoice_id)),
    };
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}

module.exports = { runRefundNotOwedMigration, undoRefundNotOwed };
