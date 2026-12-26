import type { Pool } from 'pg';
import { earliestAutomaticRun } from '../recurring-invoices/schedule';

// A completion is emitted by the worker itself. A timer firing alone is not a heartbeat.
// Coalesce ticks in memory so even very frequent realtime cycles cost one write per sweep.
type Pulse = { completed?: Date; failed?: Date };
const pulses = new Map<string, Pulse>();
export function workerPulse(owner: string, success: boolean) {
  const pulse = pulses.get(owner) ?? {};
  if (success) pulse.completed = new Date();
  else pulse.failed = new Date();
  pulses.set(owner, pulse);
}

type Owner = { flag: string; interval: number; cadence?: string; streams: string[] };
const stream = (table: string, prefix = '', filter = 'TRUE') => {
  const next = prefix + 'next_attempt_at';
  // Mirror the claim queries when an initial attempt has no retry timestamp.
  const due = table.endsWith('_webhook_events') ? `COALESCE(${next},received_at)`
    : table.startsWith('workflow_') ? `COALESCE(${next},created_at)` : next;
  return `SELECT ${prefix}status AS status, ${due} AS due, ${prefix}lease_expires_at AS lease FROM ${table} WHERE ${filter}`;
};
const scheduled = (table: string, date: string, predicate: string) =>
  `SELECT 'queued' AS status, ` + date + `::timestamptz AS due, NULL::timestamptz AS lease FROM ` + table + ` WHERE ` + predicate;
const daily = 86400000;
const owners: Owner[] = [
  { flag: 'ACCOUNT_DELETION', interval: 60000, streams: [scheduled('users','account_deletion_scheduled_at','account_deletion_scheduled_at IS NOT NULL')] },
  { flag: 'ADMIN_EMAIL_DELIVERY_SCHEDULER_ENABLED', interval: 30000, cadence: 'ADMIN_EMAIL_DELIVERY_INTERVAL_MS', streams: [stream('admin_email_deliveries')] },
  { flag: 'MESSAGE_DELIVERY_SCHEDULER_ENABLED', interval: 30000, cadence: 'MESSAGE_DELIVERY_INTERVAL_MS', streams: [stream('message_delivery_jobs')] },
  { flag: 'ESTIMATE_EMAIL_DELIVERY_SCHEDULER_ENABLED', interval: 30000, cadence: 'ESTIMATE_EMAIL_DELIVERY_SCHEDULER_INTERVAL_MS', streams: [stream('estimate_email_deliveries')] },
  { flag: 'INVOICE_EMAIL_RECOVERY_ENABLED', interval: 60000, streams: [stream('invoice_email_deliveries')] },
  { flag: 'CAMPAIGN_DELIVERY_SCHEDULER_ENABLED', interval: 60000, streams: [
    scheduled('email_campaigns','scheduled_at',"status='scheduled'"),
    stream('campaign_recipients r','delivery_', "delivery_job_id IS NOT NULL AND EXISTS (SELECT 1 FROM email_campaigns c WHERE c.id=r.campaign_id AND c.status='sending')"),
  ] },
  { flag: 'CAMPAIGN_TEST_EMAIL_RECOVERY_ENABLED', interval: 60000, streams: [stream('campaign_test_email_deliveries')] },
  { flag: 'INVOICE_LOGO_CLEANUP_SCHEDULER_ENABLED', interval: 3600000, streams: [stream('invoice_logo_deletion_jobs')] },
  { flag: 'CALENDAR_SYNC_NEST_JOBS_ENABLED', interval: 60000, cadence: 'CALENDAR_SYNC_NEST_JOBS_INTERVAL_MS', streams: [stream('calendar_sync_jobs')] },
  { flag: 'EMAIL_WEBHOOK_NEST_JOBS_ENABLED', interval: 60000, cadence: 'EMAIL_WEBHOOK_NEST_JOBS_INTERVAL_MS', streams: [stream('email_webhook_events','reconciliation_')] },
  { flag: 'INVOICE_NEST_JOBS_ENABLED', interval: daily, streams: [
    `SELECT CASE WHEN next_run_date < ${earliestAutomaticRun} THEN 'held' ELSE 'queued' END AS status,
       next_run_date::timestamptz AS due, NULL::timestamptz AS lease FROM recurring_invoice_templates
       WHERE status='active' AND (end_date IS NULL OR end_date >= CURRENT_DATE)`,
    scheduled('invoices','organization_day_end(organization_id,due_date)',"status IN ('sent','viewed','partial') AND due_date <= CURRENT_DATE AND due_date < organization_deadline_day(organization_id) AND amount_due > 0"),
    scheduled('estimates','organization_day_end(organization_id,valid_until)',"status='sent' AND valid_until <= CURRENT_DATE AND valid_until < organization_deadline_day(organization_id)"),
  ] },
  { flag: 'TRIAL_REMINDER_NEST_JOBS_ENABLED', interval: daily, streams: [stream('trial_reminder_deliveries')] },
  { flag: 'REPUTATION_REQUEST_DELIVERY_SCHEDULER_ENABLED', interval: 30000, cadence: 'REPUTATION_REQUEST_DELIVERY_INTERVAL_MS', streams: [stream('review_request_deliveries')] },
  { flag: 'SIGNATURE_FILE_CLEANUP_NEST_ENABLED', interval: 900000, cadence: 'SIGNATURE_FILE_CLEANUP_NEST_INTERVAL_MS', streams: [stream('signature_file_deletion_jobs')] },
  { flag: 'SIGNATURE_JOBS_SCHEDULER_ENABLED', interval: 60000, cadence: 'SIGNATURE_JOBS_SCHEDULER_INTERVAL_MS', streams: [stream('signature_completion_jobs'), stream('signature_delivery_outbox')] },
  { flag: 'SOCIAL_MESSAGE_DELIVERY_SCHEDULER_ENABLED', interval: 30000, cadence: 'SOCIAL_MESSAGE_DELIVERY_INTERVAL_MS', streams: [stream('social_message_delivery_jobs')] },
  { flag: 'SOCIAL_WEBHOOK_NEST_JOBS_ENABLED', interval: 60000, cadence: 'SOCIAL_WEBHOOK_NEST_JOBS_INTERVAL_MS', streams: [stream('social_webhook_events','work_'),stream('social_webhook_events','reconciliation_')] },
  { flag: 'SUBSCRIPTION_WEBHOOK_NEST_JOBS_ENABLED', interval: 60000, cadence: 'SUBSCRIPTION_WEBHOOK_NEST_JOBS_INTERVAL_MS', streams: [
    stream('stripe_subscription_webhook_events','notification_'), stream('stripe_subscription_webhook_events','reconciliation_'),
    scheduled('organizations','COALESCE(launch_card_check_due,updated_at)',"NOT launch_legacy AND subscription_status='active' AND stripe_customer_id IS NOT NULL AND stripe_subscription_id IS NOT NULL"),
  ] },
  { flag: 'WORKFLOW_NEST_SCHEDULER_ENABLED', interval: 60000, cadence: 'WORKFLOW_NEST_SCHEDULER_INTERVAL_MS', streams: [
    stream('workflow_triggers'), stream('workflow_side_effect_outbox'),
    scheduled('workflows','next_trigger_at',"trigger_type='scheduled' AND is_active AND scheduled_contact_id IS NOT NULL"),
    "SELECT CASE WHEN status='active' THEN 'queued' ELSE status END, next_action_at, execution_lease_expires_at FROM workflow_enrollments",
  ] },
  { flag: 'REALTIME_HOST_NESTJS_ENABLED', interval: 10000, streams: [stream('realtime_event_outbox')] },
];

export const workerLabels = Object.fromEntries(owners.map(({ flag }) => [flag, flag.toLowerCase().replace(/_enabled$/, '').replaceAll('_', ' ')]));
export type WorkerSummary = {
  owner: string; completed_at: Date | null; failed_at: Date | null; attempted_at: Date; interval_ms: number;
  due: Date | null; held: number; dead: number; expired: number;
};

export async function saveHeartbeats(pool: Pool) {
  const values = owners.filter(({flag}) => flag === 'ACCOUNT_DELETION' || process.env[flag] === 'true').map(owner => {
    const interval = Number(owner.cadence && process.env[owner.cadence]);
    return { owner: owner.flag, ...pulses.get(owner.flag),
      cadence: Number.isInteger(interval) && interval >= 1000 && interval <= 3600000 ? interval : owner.interval };
  });
  await pool.query(`INSERT INTO worker_heartbeats AS h(owner,interval_ms,completed_at,failed_at)
    SELECT owner,cadence,completed,failed FROM jsonb_to_recordset($1)
      AS ticks(owner text,cadence int,completed timestamptz,failed timestamptz)
    ON CONFLICT(owner) DO UPDATE SET interval_ms=excluded.interval_ms,
      completed_at=GREATEST(h.completed_at,excluded.completed_at),
      failed_at=GREATEST(h.failed_at,excluded.failed_at)`, [JSON.stringify(values)]);
}

// All identifiers are fixed above. Future schedules must not look like stuck deliveries.
export async function workerSummaries(pool: Pool) {
  const parts = owners.map(({flag,streams}) => `SELECT '` + flag + `' AS owner,
    min(due) FILTER (WHERE status IN ('queued','pending','retry','held') AND due <= NOW()) AS due,
    count(*) FILTER (WHERE status IN ('held','reconciliation_required'))::int AS held,
    count(*) FILTER (WHERE status IN ('failed','dead_letter'))::int AS dead,
    count(*) FILTER (WHERE lease <= NOW() AND status IN ('processing','queued','running'))::int AS expired
    FROM (` + streams.join(' UNION ALL ') + `) jobs`);
  const result = await pool.query<WorkerSummary>(`SELECT h.*, q.due, q.held, q.dead, q.expired
    FROM worker_heartbeats h JOIN (` + parts.join(' UNION ALL ') + `) q USING (owner)`);
  return result.rows.filter(row => row.owner === 'ACCOUNT_DELETION' || process.env[row.owner] === 'true');
}

export function workerOutcome(row: WorkerSummary, now: Date): 'ok' | 'failed' | 'stale' {
  if (row.dead || row.held || row.expired || (row.failed_at && (!row.completed_at || row.failed_at > row.completed_at))) return 'failed';
  const grace = row.interval_ms === daily ? 26 * 3600000 : Math.max(180000, row.interval_ms * 3);
  if (now.getTime() - (row.completed_at ?? row.attempted_at).getTime() > grace) return 'stale';
  if (row.due && now.getTime() - row.due.getTime() > Math.max(900000, grace)) return 'stale';
  return 'ok';
}
