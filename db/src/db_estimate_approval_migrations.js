// Keep the original status column readable by older applications. An accepted
// status alone is insufficient evidence because conversion used to set it.
async function runEstimateApprovalMigration(pool) {
  await pool.query(`
    CREATE TABLE IF NOT EXISTS estimate_approvals (
      estimate_id INTEGER PRIMARY KEY REFERENCES estimates(id) ON DELETE CASCADE,
      organization_id INTEGER NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
      delivery_id BIGINT NOT NULL UNIQUE REFERENCES estimate_email_deliveries(id) ON DELETE CASCADE,
      method TEXT NOT NULL CHECK (method IN ('recipient', 'manual')),
      approved_at TIMESTAMPTZ NOT NULL,
      recorded_by INTEGER,
      reason TEXT,
      CHECK ((method = 'recipient' AND recorded_by IS NULL AND reason IS NULL) OR
             (method = 'manual' AND recorded_by IS NOT NULL AND reason IS NOT NULL
              AND length(btrim(reason)) BETWEEN 8 AND 500))
    );

    -- Compare the ordered, customer-visible line items as well as totals. pg
    -- serializes DECIMALs as strings in the delivery JSON, including scale.
    CREATE OR REPLACE VIEW estimate_matching_deliveries AS
    SELECT d.id AS delivery_id, e.id AS estimate_id, e.organization_id
    FROM estimates e JOIN estimate_email_deliveries d
      ON d.estimate_id = e.id AND d.organization_id = e.organization_id
    WHERE d.delivery_type = 'estimate_sent' AND d.status = 'sent'
      AND d.recipient_email = btrim(e.customer_email)
      AND d.payload @> jsonb_build_object(
        'estimateNumber', e.estimate_number, 'customerName', e.customer_name,
        'issueDate', to_char(e.issue_date, 'YYYY-MM-DD'),
        'validUntil', to_char(e.valid_until, 'YYYY-MM-DD'),
        'currency', e.currency, 'total', e.total::text, 'subtotal', e.subtotal::text,
        'taxAmount', e.tax_amount::text, 'discountAmount', e.discount_amount::text,
        'notes', e.notes, 'termsAndConditions', e.terms_and_conditions)
      AND d.payload->'items' = (
        SELECT jsonb_agg(jsonb_build_object(
          'name', i.name, 'description', i.description, 'quantity', i.quantity::text,
          'unitPrice', i.unit_price::text, 'taxRate', i.tax_rate::text,
          'taxAmount', i.tax_amount::text, 'total', i.total::text
        ) ORDER BY i.sort_order, i.id)
        FROM estimate_items i
        WHERE i.estimate_id = e.id AND i.organization_id = e.organization_id
      );

    -- Legacy recipient acceptance timestamped the decision and revoked every
    -- other capability. Never infer a decision from conversion or sending.
    INSERT INTO estimate_approvals (estimate_id, organization_id, delivery_id, method, approved_at)
    SELECT e.id, e.organization_id, min(m.delivery_id), 'recipient', e.accepted_at
      FROM estimates e
      JOIN estimate_matching_deliveries m ON m.estimate_id=e.id AND m.organization_id=e.organization_id
      JOIN estimate_public_capabilities c USING (delivery_id)
      JOIN estimate_email_deliveries d ON d.id=m.delivery_id
     WHERE e.status='accepted' AND c.estimate_id=e.id AND c.organization_id=e.organization_id
       AND c.revoked_at IS NULL AND e.accepted_at >= d.sent_at AND e.accepted_at < c.expires_at
     GROUP BY e.id HAVING count(*)=1
    ON CONFLICT (estimate_id) DO NOTHING;
  `);
}

module.exports = { runEstimateApprovalMigration };
