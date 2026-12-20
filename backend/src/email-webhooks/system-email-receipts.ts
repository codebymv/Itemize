import type { Pool } from 'pg';

export type SystemEmailSource = 'auth' | 'operations';

/** Only the provider acknowledgement can establish ownership. Never store a
 * recipient, token, message body or subject here. A webhook can arrive first. */
export async function recordSystemEmail(
  pool: Pick<Pool, 'query'>,
  source: SystemEmailSource,
  providerId: unknown,
) {
  if (typeof providerId !== 'string' || !providerId.trim() || providerId.length > 255) {
    throw new Error('Missing system email receipt');
  }
  const receipt = await pool.query(
    `INSERT INTO system_email_receipts (provider_id, source) VALUES ($1, $2)
     ON CONFLICT (provider_id) DO UPDATE SET source = EXCLUDED.source
     WHERE system_email_receipts.source = EXCLUDED.source
     RETURNING provider_id`,
    [providerId, source],
  );
  if (receipt.rowCount !== 1) throw new Error('Conflicting system email receipt');

  // Only wake the ordinary reconciliation worker. It must still check every
  // tenant target and sender conflict. Never resend or take an active lease.
  await pool.query(
    `UPDATE email_webhook_events SET reconciliation_status='retry',
       reconciliation_next_attempt_at=CURRENT_TIMESTAMP
     WHERE external_id=$1 AND processing_status='pending'
       AND reconciliation_reason='unmatched'
       AND reconciliation_status IN ('pending','retry','dead_letter')`,
    [providerId],
  );
}
