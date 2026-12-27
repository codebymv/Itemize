/**
 * What Stripe reports about payments that somebody questioned at their bank. A connected account
 * also reports disputes over payments that were never made here, and one of ours can be reported
 * before its payment, so a row belongs to an organization only once its payment is known.
 */
async function runPaymentDisputeMigration(pool) {
  await pool.query(`
    CREATE TABLE IF NOT EXISTS payment_disputes (
      stripe_dispute_id VARCHAR(255) PRIMARY KEY,
      payment_reference VARCHAR(255) NOT NULL,
      stripe_account_id VARCHAR(255) NOT NULL,
      organization_id INTEGER REFERENCES organizations(id) ON DELETE CASCADE,
      payment_id INTEGER REFERENCES payments(id) ON DELETE CASCADE,
      invoice_id INTEGER REFERENCES invoices(id) ON DELETE SET NULL,
      amount NUMERIC(12, 2) NOT NULL CHECK (amount > 0),
      currency VARCHAR(3) NOT NULL,
      -- As Stripe says it, and the stage that means here.
      status VARCHAR(40) NOT NULL,
      stage VARCHAR(20) NOT NULL CHECK (stage IN (
        'inquiry', 'dispute', 'appeal', 'won', 'lost', 'inquiry_closed', 'prevented'
      )),
      reason VARCHAR(100),
      -- Stripe's own word on whether the payment can still be refunded meanwhile.
      refundable BOOLEAN NOT NULL,
      -- Only while an answer is awaited.
      answer_by TIMESTAMP WITH TIME ZONE,
      opened_at TIMESTAMP WITH TIME ZONE NOT NULL,
      closed_at TIMESTAMP WITH TIME ZONE,
      -- When Stripe said so. Its messages keep no order.
      reported_at TIMESTAMP WITH TIME ZONE NOT NULL,
      -- The stage the owner was told about last, and when to try the next email.
      told_stage VARCHAR(20),
      email_after TIMESTAMP WITH TIME ZONE,
      email_attempts INTEGER NOT NULL DEFAULT 0,
      updated_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT CURRENT_TIMESTAMP
    );

    CREATE INDEX IF NOT EXISTS idx_payment_disputes_payment ON payment_disputes(payment_id);
    CREATE INDEX IF NOT EXISTS idx_payment_disputes_reference ON payment_disputes(payment_reference);
    CREATE INDEX IF NOT EXISTS idx_payment_disputes_email ON payment_disputes(email_after)
      WHERE email_after IS NOT NULL;
  `);
  return true;
}

module.exports = { runPaymentDisputeMigration };
