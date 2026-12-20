/**
 * Card payments held for review.
 *
 * A paid checkout is credited only when it matches a link this system issued:
 * the same connected account, amount and currency, and no more than the
 * balance still owed. Anything else is recorded here and credits nothing. A
 * person settles it outside this table, then closes the record with a note.
 * New columns are nullable without a default, so neither ALTER rewrites its
 * table.
 */
async function runPaymentHoldMigration(pool) {
  await pool.query(`
    ALTER TABLE invoice_payment_link_intents ADD COLUMN IF NOT EXISTS stripe_account_id VARCHAR(255);
    ALTER TABLE invoice_email_deliveries ADD COLUMN IF NOT EXISTS payment_account_id VARCHAR(255);

    CREATE TABLE IF NOT EXISTS invoice_payment_holds (
      id BIGSERIAL PRIMARY KEY,
      stripe_event_id VARCHAR(255) NOT NULL UNIQUE,
      provider_session_id VARCHAR(255) NOT NULL,
      payment_reference VARCHAR(255) NOT NULL UNIQUE,
      stripe_account_id VARCHAR(255),
      organization_id INTEGER REFERENCES organizations(id) ON DELETE SET NULL,
      invoice_id INTEGER REFERENCES invoices(id) ON DELETE SET NULL,
      amount NUMERIC(12, 2) NOT NULL CHECK (amount >= 0),
      currency VARCHAR(3) NOT NULL,
      reason VARCHAR(32) NOT NULL CHECK (reason IN (
        'invoice_missing', 'link_missing', 'link_mismatch', 'link_retired',
        'organization_mismatch', 'account_mismatch', 'invoice_closed',
        'currency_mismatch', 'amount_mismatch', 'exceeds_balance'
      )),
      status VARCHAR(16) NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'resolved')),
      resolution VARCHAR(16) CHECK (resolution IN ('recorded', 'refunded', 'dismissed')),
      resolution_note TEXT,
      resolved_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
      resolved_at TIMESTAMPTZ,
      created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
      CONSTRAINT invoice_payment_hold_resolution CHECK (
        (status = 'open' AND resolution IS NULL AND resolved_at IS NULL)
        OR (status = 'resolved' AND resolution IS NOT NULL AND resolved_at IS NOT NULL
            AND char_length(btrim(COALESCE(resolution_note, ''))) >= 8)
      )
    );
    CREATE INDEX IF NOT EXISTS idx_invoice_payment_holds_open
      ON invoice_payment_holds (created_at) WHERE status = 'open';
    CREATE INDEX IF NOT EXISTS idx_invoice_payment_holds_organization
      ON invoice_payment_holds (organization_id, created_at DESC);
  `);
}

module.exports = { runPaymentHoldMigration };
