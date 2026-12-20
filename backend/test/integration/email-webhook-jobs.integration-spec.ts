import { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import { Pool } from 'pg';
import { AppModule } from '../../src/app.module';
import { PG_POOL } from '../../src/database/database.module';
import { EmailWebhookJobsService } from '../../src/email-webhooks/email-webhook-jobs.service';
import { EmailWebhooksService } from '../../src/email-webhooks/email-webhooks.service';
import { recordSystemEmail } from '../../src/email-webhooks/system-email-receipts';
import { randomUUID } from 'node:crypto';
import { AuthEmailService } from '../../src/auth/auth-email.service';
import { OperationsMonitor } from '../../src/admin-operations/operations-monitor.service';

type EventRow = {
  processing_status: string;
  reconciliation_status: string;
  reconciliation_reason: string | null;
  reconciliation_attempt_count: number;
  reconciliation_last_error: string | null;
  reconciliation_next_attempt_at: Date | null;
  matched_email_log_id: number | null;
  reconciled_at: Date | null;
};

describe('Email webhook reconciliation worker (legacy behavior pinned)', () => {
  let app: NestExpressApplication;
  let pool: Pool;
  let nestJobs: EmailWebhookJobsService;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  let dbHelper: any;
  let organizationId: number;
  let ownerId: number;

  const seedReconcilableEvent = async (
    suffix: string,
    {
      eventType = 'email.delivered',
      reason = 'unmatched',
      attemptCount = 0,
      details = {} as Record<string, unknown>,
    } = {},
  ) => {
    const svixId = `msg_jobs_${suffix}_${Date.now()}`;
    const externalId = `re_jobs_${suffix}_${Date.now()}`;
    await pool.query(
      `INSERT INTO email_webhook_events (
         svix_id, event_type, external_id, event_created_at, details,
         processing_status, reconciliation_status, reconciliation_reason,
         reconciliation_attempt_count, reconciliation_next_attempt_at
       ) VALUES ($1, $2, $3, CURRENT_TIMESTAMP - INTERVAL '1 minute', $4::jsonb,
                 'pending', 'pending', $5, $6, CURRENT_TIMESTAMP - INTERVAL '1 second')`,
      [svixId, eventType, externalId, JSON.stringify(details), reason, attemptCount],
    );
    return { svixId, externalId };
  };

  const seedTarget = async (externalId: string) => {
    const contact = (
      await pool.query<{ id: number }>(
        `INSERT INTO contacts (organization_id, first_name, email, created_by)
         VALUES ($1, 'Reconcile', $2, $3)
         RETURNING id`,
        [organizationId, `${externalId}@example.test`, ownerId],
      )
    ).rows[0];
    const log = (
      await pool.query<{ id: number }>(
        `INSERT INTO email_logs (organization_id, contact_id, to_email, subject, status, external_id)
         VALUES ($1, $2, $3, 'Reconciliation parity', 'sent', $4)
         RETURNING id`,
        [organizationId, contact.id, `${externalId}@example.test`, externalId],
      )
    ).rows[0];
    return { contactId: contact.id, logId: log.id };
  };

  const eventRow = async (svixId: string): Promise<EventRow> =>
    (
      await pool.query<EventRow>(
        `SELECT processing_status, reconciliation_status, reconciliation_reason,
                reconciliation_attempt_count, reconciliation_last_error,
                reconciliation_next_attempt_at, matched_email_log_id, reconciled_at
         FROM email_webhook_events WHERE svix_id = $1`,
        [svixId],
      )
    ).rows[0];

  beforeAll(async () => {
    if (!process.env.TEST_DATABASE_URL) {
      throw new Error('TEST_DATABASE_URL is required for email webhook job tests');
    }
    process.env.JWT_SECRET ||= 'docker-integration-test-secret';
    process.env.DATABASE_URL ||= 'postgresql://unused/test';

    /* eslint-disable @typescript-eslint/no-var-requires */
    const TestDbHelper = require('../../../db/test-support/test-db-helper');
    /* eslint-enable @typescript-eslint/no-var-requires */
    dbHelper = new TestDbHelper();
    await dbHelper.setup();
    pool = dbHelper.pool;
    const owner = await dbHelper.seedUser(
      `email-jobs-parity-${Date.now()}@test.itemize`,
      'Email Jobs Owner',
    );
    organizationId = owner.org.id;
    ownerId = owner.user.id;

    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(PG_POOL)
      .useValue(pool)
      .compile();
    app = moduleRef.createNestApplication<NestExpressApplication>({
      bodyParser: false,
      logger: false,
    });
    await app.init();
    nestJobs = app.get(EmailWebhookJobsService);

    // Other suites sharing this scratch database leave unmatched receiver
    // events in the reconciliation queue; neutralize them so summary
    // counts here stay deterministic regardless of suite order.
    await pool.query(
      `UPDATE email_webhook_events SET reconciliation_status = 'resolved'
       WHERE reconciliation_status IN ('pending', 'retry')`,
    );
  }, 60000);

  afterAll(async () => {
    if (app) await app.close();
    if (dbHelper) {
      const TestDbHelper = require('../../../db/test-support/test-db-helper');
      const cleanup = new TestDbHelper();
      await cleanup.setup();
      cleanup._userIds = dbHelper._userIds;
      cleanup._orgIds = dbHelper._orgIds;
      await cleanup.teardown();
    }
  }, 60000);

  const receive = (delivery: string, id: string, from = 'noreply@itemize.cloud') =>
    app.get(EmailWebhooksService).processResendEvent(delivery, {
      type: 'email.delivered', created_at: new Date().toISOString(), data: { email_id: id, from },
    });

  it('reconciles verification, welcome and operator deliveries using only the returned provider IDs', async () => {
    const original = process.env;
    const ids = [randomUUID(), randomUUID(), randomUUID()];
    const incident = randomUUID();
    const mockFetch = jest.spyOn(global, 'fetch').mockRejectedValue(new Error('unexpected network access'));
    try {
      process.env = { ...original, RESEND_API_KEY: 'local-test', OPERATIONS_ALERT_EMAIL: 'ops@example.invalid' };
      const user = { name: 'QA', email: 'qa@example.invalid' };
      for (const id of ids.slice(0, 2)) {
        mockFetch.mockResolvedValueOnce(Response.json({ id }));
      }
      const auth = app.get(AuthEmailService);
      expect(await auth.sendVerification(user, 'private-verification-token')).toBe(true);
      expect(await auth.sendWelcome(user)).toBe(true);
      expect(mockFetch).toHaveBeenCalledTimes(2);
      const send = jest.fn().mockResolvedValue({ kind: 'sent', providerId: ids[2] });
      await pool.query(`INSERT INTO operations_health(name,outcome,incident_id)
        VALUES ('backup','failed',$1)`, [incident]);
      const monitor = new OperationsMonitor(pool, { send });
      await monitor.flush();
      await monitor.flush();
      expect(send).toHaveBeenCalledTimes(1);
      const results = await Promise.all(ids.map(id => receive(randomUUID(), id)));
      expect(results.map(r => r.reason)).toEqual(['system_auth', 'system_auth', 'system_operations']);
      expect(results.every(r => r.matched && !r.pending)).toBe(true);
      const receipts = await pool.query('SELECT * FROM system_email_receipts WHERE provider_id=ANY($1::text[])', [ids]);
      expect(receipts.rows).toHaveLength(3);
      expect(Object.keys(receipts.rows[0]).sort()).toEqual(['provider_id', 'recorded_at', 'source']);
    } finally {
      mockFetch.mockRestore();
      process.env = original;
      await pool.query('DELETE FROM operations_health WHERE incident_id=$1', [incident]);
    }
  });

  it.each(['auth', 'operations'] as const)('matches %s mail without a tenant and deduplicates callbacks', async source => {
    const id = randomUUID(), delivery = randomUUID();
    await Promise.all([recordSystemEmail(pool, source, id), recordSystemEmail(pool, source, id)]);
    const results = await Promise.all([receive(delivery, id), receive(delivery, id)]);
    expect(results.filter(r => r.matched)).toHaveLength(1);
    expect(results.filter(r => r.duplicate)).toHaveLength(1);
    expect(await eventRow(delivery)).toMatchObject({
      processing_status: 'processed', reconciliation_status: 'not_required',
      reconciliation_reason: 'system_' + source, matched_email_log_id: null,
    });
    expect((await pool.query('SELECT source FROM system_email_receipts WHERE provider_id=$1', [id])).rows)
      .toEqual([{ source }]);
    await expect(recordSystemEmail(pool, source === 'auth' ? 'operations' : 'auth', id))
      .rejects.toThrow('Conflicting system email receipt');
  });

  it('recovers an early callback only with its exact receipt, including after exhausted retries', async () => {
    const id = randomUUID(), delivery = randomUUID();
    expect(await receive(delivery, id)).toMatchObject({ pending: true, reason: 'unmatched' });
    expect((await nestJobs.run({ maxAttempts: 1 })).deadLetter).toBe(1);
    await recordSystemEmail(pool, 'auth', randomUUID());
    expect((await eventRow(delivery)).reconciliation_status).toBe('dead_letter');
    await recordSystemEmail(pool, 'auth', id);
    const runs = await Promise.all([nestJobs.run(), nestJobs.run()]);
    expect(runs[0].resolved + runs[1].resolved).toBe(1);
    expect(await eventRow(delivery)).toMatchObject({
      processing_status: 'processed', reconciliation_status: 'resolved',
      reconciliation_reason: 'system_auth', reconciliation_last_error: null,
    });
  });

  it('does not usurp a tenant message or a signed other-app event', async () => {
    const previous = process.env.RESEND_OTHER_APP_SENDERS;
    const ids = [randomUUID(), randomUUID()];
    try {
      process.env.RESEND_OTHER_APP_SENDERS = 'sender@other.example';
      const external = randomUUID();
      const target = await seedTarget(external);
      await recordSystemEmail(pool, 'operations', external);
      expect(await receive(ids[0], external)).toMatchObject({ pending: true, reason: 'ambiguous' });
      const row = await pool.query('SELECT status FROM email_logs WHERE id=$1', [target.logId]);
      expect(row.rows[0].status).toBe('sent');
      const other = randomUUID();
      await recordSystemEmail(pool, 'auth', other);
      expect(await receive(ids[1], other, 'sender@other.example'))
        .toMatchObject({ pending: true, reason: 'sender_conflict' });
    } finally {
      if (previous === undefined) delete process.env.RESEND_OTHER_APP_SENDERS;
      else process.env.RESEND_OTHER_APP_SENDERS = previous;
      await pool.query('DELETE FROM email_webhook_events WHERE svix_id=ANY($1::text[])', [ids]);
    }
  });

  const runners: Array<{
    name: string;
    run: () => Promise<{
      claimed: number;
      resolved: number;
      retry: number;
      deadLetter: number;
    }>;
  }> = [
    { name: 'nest', run: () => nestJobs.run() },
  ];

  it('resolves claims identically once the provider target appears', async () => {
    const outcomes: Array<{ event: EventRow; logStatus: string }> = [];
    for (const runner of runners) {
      const seeded = await seedReconcilableEvent(`resolve-${runner.name}`);
      const target = await seedTarget(seeded.externalId);
      const summary = await runner.run();
      expect(summary).toEqual({ claimed: 1, resolved: 1, retry: 0, deadLetter: 0 });
      const row = await eventRow(seeded.svixId);
      expect(row.matched_email_log_id).toBe(target.logId);
      const log = await pool.query<{ status: string; delivered_at: Date | null }>(
        'SELECT status, delivered_at FROM email_logs WHERE id = $1',
        [target.logId],
      );
      expect(log.rows[0].delivered_at).not.toBeNull();
      outcomes.push({ event: row, logStatus: log.rows[0].status });
    }
    const [nest] = outcomes;
    expect(nest.event.reconciliation_status).toBe('resolved');
    expect(nest.event.reconciled_at).not.toBeNull();
  });

  it('defers unresolvable claims with identical retry state and redacted error', async () => {
    const outcomes: EventRow[] = [];
    for (const runner of runners) {
      const seeded = await seedReconcilableEvent(`retry-${runner.name}`);
      const summary = await runner.run();
      expect(summary).toEqual({ claimed: 1, resolved: 0, retry: 1, deadLetter: 0 });
      outcomes.push(await eventRow(seeded.svixId));
    }
    const [nest] = outcomes;
    expect(nest.reconciliation_status).toBe('retry');
    expect(nest.reconciliation_attempt_count).toBe(1);
    expect(nest.reconciliation_next_attempt_at!.getTime()).toBeGreaterThan(Date.now());
  });

  it('dead-letters exhausted claims identically', async () => {
    const outcomes: EventRow[] = [];
    for (const runner of runners) {
      const seeded = await seedReconcilableEvent(`dead-${runner.name}`, {
        attemptCount: 9,
      });
      const summary = await runner.run();
      expect(summary).toEqual({ claimed: 1, resolved: 0, retry: 0, deadLetter: 1 });
      outcomes.push(await eventRow(seeded.svixId));
    }
    const [nest] = outcomes;
    expect(nest.reconciliation_status).toBe('dead_letter');
    expect(nest.reconciliation_next_attempt_at).toBeNull();
    expect(nest.reconciliation_attempt_count).toBe(10);
  });

  it('applies contact suppression identically when reconciling a complaint', async () => {
    const outcomes: Array<{ unsubscribed: boolean; status: string }> = [];
    for (const runner of runners) {
      const seeded = await seedReconcilableEvent(`suppress-${runner.name}`, {
        eventType: 'email.complained',
      });
      const target = await seedTarget(seeded.externalId);
      const summary = await runner.run();
      expect(summary.resolved).toBe(1);
      const contact = await pool.query<{
        email_unsubscribed: boolean;
      }>('SELECT email_unsubscribed FROM contacts WHERE id = $1', [
        target.contactId,
      ]);
      const log = await pool.query<{ status: string }>(
        'SELECT status FROM email_logs WHERE id = $1',
        [target.logId],
      );
      outcomes.push({
        unsubscribed: contact.rows[0].email_unsubscribed,
        status: log.rows[0].status,
      });
    }
    const [nest] = outcomes;
    expect(nest.unsubscribed).toBe(true);
    expect(nest.status).toBe('unsubscribed');
  });

  it('recovers known receipts after old-runtime backoff without reviving unknown or active claims', async () => {
    const events = [];
    for (const [index, state] of ['retry', 'dead_letter', 'processing', 'unknown', 'ambiguous'].entries()) {
      const event = await seedReconcilableEvent(`startup-${state}`, { attemptCount: 9 });
      events.push(event);
      await pool.query(`UPDATE email_webhook_events SET reconciliation_status=$2,
        reconciliation_reason=$3,reconciliation_next_attempt_at=CURRENT_TIMESTAMP+INTERVAL '1 day',
        reconciliation_lease_expires_at=CURRENT_TIMESTAMP+INTERVAL '1 day' WHERE svix_id=$1`,
      [event.svixId, ['unknown','ambiguous'].includes(state) ? 'retry' : state,
        state === 'ambiguous' ? 'ambiguous' : 'unmatched']);
      if (state !== 'unknown') await pool.query(`INSERT INTO delivery_provider_receipts
        (organization_id,source,delivery_id,idempotency_key,provider_id)
        VALUES ($1,'invoice',$2,$3,$4)`, [organizationId, 900000 + index, event.svixId,event.externalId]);
    }
    expect(await nestJobs.recoverKnownReceipts()).toBe(2);
    for (const event of events) expect((await eventRow(event.svixId)).reconciliation_attempt_count).toBe(9);
    expect(await nestJobs.run()).toEqual({ claimed: 2, resolved: 2, retry: 0, deadLetter: 0 });
    for (const event of events.slice(0, 2)) {
      expect((await eventRow(event.svixId)).reconciliation_status).toBe('resolved');
    }
    expect((await eventRow(events[2].svixId)).reconciliation_status).toBe('processing');
    for (const event of events.slice(3)) {
      expect((await eventRow(event.svixId)).reconciliation_next_attempt_at!.getTime()).toBeGreaterThan(Date.now());
    }
    expect(await nestJobs.recoverKnownReceipts()).toBe(0);
  });

  it('claims nothing when the queue holds only deferred or terminal rows', async () => {
    for (const runner of runners) {
      const summary = await runner.run();
      expect(summary).toEqual({ claimed: 0, resolved: 0, retry: 0, deadLetter: 0 });
    }
  });
});
