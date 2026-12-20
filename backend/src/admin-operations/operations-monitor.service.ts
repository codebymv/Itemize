import { Inject, Injectable, OnApplicationBootstrap, OnApplicationShutdown } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { Pool } from 'pg';
import * as Sentry from '@sentry/node';
import { PG_POOL } from '../database/database.module';
import { recordSystemEmail } from '../email-webhooks/system-email-receipts';
import { ResendAdminEmailProvider } from '../admin-messaging/admin-email.provider';
import { archiveCheck, credentialChecks, expiryOutcome, Outcome } from './credential-checks';
import { saveHeartbeats, workerLabels, workerOutcome, workerSummaries } from './worker-health';

export const healthLabels: Record<string, string> = {
  ...workerLabels,
  openaiExpiry: 'OpenAI key expiry', openaiUsage: 'OpenAI requests',
  openai: 'OpenAI', gemini: 'Gemini', s3: 'AWS', stripe: 'Stripe', resend: 'Resend',
  twilio: 'Twilio', archive: 'Backup freshness', backup: 'Backup execution',
};

@Injectable()
export class OperationsMonitor implements OnApplicationBootstrap, OnApplicationShutdown {
  private timer?: ReturnType<typeof setInterval>;
  private running = false;
  private lastProviders = 0;
  private lastArchive = -1;

  constructor(@Inject(PG_POOL) private readonly pool: Pool, private readonly mail: ResendAdminEmailProvider) {}

  onApplicationBootstrap() {
    if (process.env.OPERATIONS_MONITOR_ENABLED !== 'true') return;
    const tick = () => void this.check().catch(() => Sentry.captureMessage('Operations monitor unavailable', 'error'));
    this.timer = setInterval(tick, 30_000);
    this.timer.unref();
    tick();
  }

  onApplicationShutdown() { if (this.timer) clearInterval(this.timer); }

  async check(now = new Date()) {
    if (this.running) return;
    this.running = true;
    try {
      const pending: Promise<unknown>[] = [];
      if (now.getTime() - this.lastProviders >= 900_000) {
        this.lastProviders = now.getTime();
        const expiry = process.env.OPENAI_KEY_EXPIRES_ON?.trim();
        if (expiry) pending.push(this.record('openaiExpiry', expiryOutcome(expiry, now)));
        for (const [name, probe] of Object.entries(credentialChecks())) {
          pending.push(probe().then(result => this.record(name, result)));
        }
      }
      const archiveSlot = Math.floor((now.getTime() - 2 * 60_000) / 900_000);
      if (process.env.BACKUP_MONITOR_ENABLED === 'true' && archiveSlot !== this.lastArchive) {
        this.lastArchive = archiveSlot;
        pending.push(archiveCheck(now).then(result => this.record('archive', result)));
      }
      pending.push(this.checkWorkers(now));
      await Promise.all(pending);
      await this.flush();
    } finally { this.running = false; }
  }

  async checkWorkers(now: Date) {
    await saveHeartbeats(this.pool);
    for (const row of await workerSummaries(this.pool)) {
      await this.record(row.owner, workerOutcome(row, now));
    }
  }

  reportOpenAi(outcome: Outcome) {
    if (process.env.OPERATIONS_MONITOR_ENABLED !== 'true') return;
    void this.record('openaiUsage', outcome).then(() => this.flush())
      .catch(() => Sentry.captureMessage('Operator notification unavailable', 'error'));
  }

  async record(name: string, outcome: Outcome) {
    if (!Object.hasOwn(healthLabels, name)) throw new Error('Invalid health check');
    const { rows } = await this.pool.query(
      `INSERT INTO operations_health AS h(name,outcome,incident_id,notified_at)
       VALUES ($1,$2,$3,CASE WHEN $2='ok' THEN NOW() END)
       ON CONFLICT(name) DO UPDATE SET checked_at=NOW(),outcome=excluded.outcome,
         changed_at=CASE WHEN h.outcome<>excluded.outcome THEN NOW() ELSE h.changed_at END,
         incident_id=CASE WHEN h.outcome<>excluded.outcome THEN excluded.incident_id ELSE h.incident_id END,
         last_attempt_at=CASE WHEN h.outcome=excluded.outcome THEN h.last_attempt_at END,
         notified_at=CASE WHEN h.outcome=excluded.outcome THEN h.notified_at END
       RETURNING (checked_at=changed_at) AS changed`, [name, outcome, randomUUID()]);
    if (rows[0]?.changed && outcome !== 'ok') {
      Sentry.captureMessage('Operator check: ' + healthLabels[name] + ' ' + outcome, 'error');
    }
  }

  async flush() {
    const to = process.env.OPERATIONS_ALERT_EMAIL?.trim();
    if (!to || !/^[^\s@,;]+@[^\s@,;]+\.[^\s@,;]+$/.test(to)) return;
    const { rows } = await this.pool.query<{ name: string; outcome: Outcome; incident_id: string }>(
      `UPDATE operations_health SET last_attempt_at=NOW()
       WHERE notified_at IS NULL AND (last_attempt_at IS NULL OR last_attempt_at < NOW()-INTERVAL '5 minutes')
         AND changed_at > NOW()-INTERVAL '23 hours'
       RETURNING name,outcome,incident_id`);
    for (const row of rows) {
      if (!Object.hasOwn(healthLabels, row.name) || !['ok','rejected','transient','missing','stale','failed','expiring','expired','quota'].includes(row.outcome)) continue;
      const label = healthLabels[row.name];
      const message = label + ' • ' + (row.outcome === 'ok' ? 'recovered' : row.outcome);
      try {
        const receipt = await this.mail.send({ to, subject: 'Itemize operations • ' + message,
          html: '<p>' + message + '</p><p>Review the operations dashboard.</p>',
          idempotencyKey: 'health-' + row.incident_id });
        if (receipt.kind !== 'sent') throw new Error();
        await recordSystemEmail(this.pool, 'operations', receipt.providerId);
        await this.pool.query('UPDATE operations_health SET notified_at=NOW() WHERE incident_id=$1', [row.incident_id]);
      } catch { Sentry.captureMessage('Operator notification unavailable', 'error'); }
    }
  }
}
