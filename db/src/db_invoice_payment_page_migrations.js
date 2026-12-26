/**
 * The private page a customer pays an invoice from.
 *
 * Only a hash of the link is kept. The amount is the one the customer was told
 * when the link was made, so the page can say when it has changed since. What is
 * asked for is always read from the invoice.
 *
 * A Stripe session whose amount no longer matches its invoice has to be closed.
 * The two columns on the intents hold when to try that again.
 *
 * Money that went back at Stripe can settle a payment on hold by itself. Stripe may
 * report the refund before the payment, and it may later say that the refund failed. So
 * a refund whose payment isn't on an invoice is remembered, and a hold says whether it
 * was closed that way.
 */
async function runInvoicePaymentPageMigration(pool) {
  await pool.query(`
    CREATE TABLE IF NOT EXISTS invoice_payment_pages (
      id BIGSERIAL PRIMARY KEY,
      organization_id INTEGER NOT NULL
        REFERENCES organizations(id) ON DELETE CASCADE,
      invoice_id INTEGER NOT NULL
        REFERENCES invoices(id) ON DELETE CASCADE,
      delivery_id BIGINT UNIQUE
        REFERENCES invoice_email_deliveries(id) ON DELETE SET NULL,
      token_hash VARCHAR(64) NOT NULL UNIQUE,
      amount_due NUMERIC(12, 2) NOT NULL,
      currency VARCHAR(3) NOT NULL,
      created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT CURRENT_TIMESTAMP,
      CONSTRAINT invoice_payment_page_token_hash
        CHECK (token_hash ~ '^[0-9a-f]{64}$')
    );

    CREATE INDEX IF NOT EXISTS idx_invoice_payment_pages_invoice
      ON invoice_payment_pages(organization_id, invoice_id);

    ALTER TABLE invoice_payment_link_intents
      ADD COLUMN IF NOT EXISTS close_attempts INTEGER NOT NULL DEFAULT 0;
    ALTER TABLE invoice_payment_link_intents
      ADD COLUMN IF NOT EXISTS close_after TIMESTAMP WITH TIME ZONE;

    CREATE INDEX IF NOT EXISTS idx_invoice_payment_link_intents_ready
      ON invoice_payment_link_intents(created_at)
      WHERE status = 'ready';

    CREATE TABLE IF NOT EXISTS unmatched_payment_refunds (
      stripe_refund_id VARCHAR(255) PRIMARY KEY,
      payment_reference VARCHAR(255) NOT NULL,
      stripe_account_id VARCHAR(255) NOT NULL,
      amount NUMERIC(12, 2) NOT NULL CHECK (amount > 0),
      currency VARCHAR(3) NOT NULL,
      status VARCHAR(24) NOT NULL CHECK (status IN (
        'pending', 'requires_action', 'succeeded', 'failed', 'canceled'
      )),
      updated_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT CURRENT_TIMESTAMP
    );

    CREATE INDEX IF NOT EXISTS idx_unmatched_payment_refunds_payment
      ON unmatched_payment_refunds(payment_reference);

    ALTER TABLE invoice_payment_holds
      ADD COLUMN IF NOT EXISTS closed_by_refund BOOLEAN NOT NULL DEFAULT FALSE;
  `);

  await pool.query(`
    CREATE OR REPLACE FUNCTION enforce_invoice_payment_page_tenant()
    RETURNS TRIGGER
    LANGUAGE plpgsql
    AS $tenant$
    BEGIN
      IF NOT EXISTS (
        SELECT 1 FROM invoices invoice
        WHERE invoice.id = NEW.invoice_id
          AND invoice.organization_id = NEW.organization_id
      ) THEN
        RAISE EXCEPTION 'Payment page must share its invoice organization'
          USING ERRCODE = '23514',
                CONSTRAINT = 'invoice_payment_page_tenant';
      END IF;
      RETURN NEW;
    END
    $tenant$;

    DROP TRIGGER IF EXISTS invoice_payment_page_tenant
      ON invoice_payment_pages;
    CREATE TRIGGER invoice_payment_page_tenant
      BEFORE INSERT OR UPDATE OF organization_id, invoice_id
      ON invoice_payment_pages
      FOR EACH ROW
      EXECUTE FUNCTION enforce_invoice_payment_page_tenant();
  `);

  return true;
}

module.exports = { runInvoicePaymentPageMigration };
