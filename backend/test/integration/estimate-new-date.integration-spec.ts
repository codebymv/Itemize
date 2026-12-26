import { randomUUID } from 'node:crypto';
import { JwtService } from '@nestjs/jwt';
import { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import { Pool } from 'pg';
import request from 'supertest';
import { AppModule } from '../../src/app.module';
import { configureApp } from '../../src/configure-app';
import { PG_POOL } from '../../src/database/database.module';
import { EstimateEmailDeliveryService } from '../../src/estimates/estimate-email-delivery.service';
import { ESTIMATE_EMAIL_PROVIDER } from '../../src/estimates/estimate-email.provider';

/** Two places 25 hours apart never share a date, so the same day is over in one and not in the other. */
const FIRST = 'Pacific/Kiritimati';
const LAST = 'Pacific/Pago_Pago';

/** The customer's link ends with the day an estimate is valid until. After that nothing may go out. */
describe('An estimate whose day has passed', () => {
  let app: NestExpressApplication;
  let pool: Pool;
  let deliveries: EstimateEmailDeliveryService;
  let userId: number;
  let token: string;
  let organizationId: number;
  let count = 0;
  const provider = { send: jest.fn() };
  const organizations: number[] = [];
  const run = `new-date-${Date.now()}-${process.pid}`;

  const organization = async (settings: Record<string, unknown> = {}) => {
    const id = Number((await pool.query(
      `INSERT INTO organizations (name, slug, plan, subscription_status, launch_legacy, settings) VALUES ('Dates', $1, 'starter', 'active', true, $2) RETURNING id`,
      [`${run}-${++count}`, JSON.stringify(settings)])).rows[0].id);
    organizations.push(id);
    await pool.query(`INSERT INTO organization_members (organization_id, user_id, role, joined_at) VALUES ($1, $2, 'owner', NOW())`, [id, userId]);
    return id;
  };
  const ask = async (query: string, variables: Record<string, unknown>) => (await request(app.getHttpServer()).post('/graphql')
    .set('Cookie', `itemize_auth=${token}; csrf-token=date-csrf`).set('x-csrf-token', 'date-csrf').set('x-organization-id', String(organizationId))
    .send({ query, variables })).body;
  /** Valid until so many days from the business's own today. */
  const estimate = async (days: number, status = 'draft') => {
    const { data } = await ask('mutation($input: CreateEstimateInput!, $key: String!) { createEstimate(input: $input, idempotencyKey: $key) { id } }',
      { input: { customerName: 'Iris Lam', customerEmail: 'iris@example.test', items: [{ name: 'Fence', unitPrice: '480.50' }] }, key: randomUUID() });
    const { id } = data.createEstimate;
    await pool.query(`UPDATE estimates SET status = $3, issue_date = organization_deadline_day($2) - 40, valid_until = organization_deadline_day($2) + $4::int WHERE id = $1`,
      [id, organizationId, status, days]);
    return id as number;
  };
  const send = (id: number, key: string = randomUUID()) => ask('mutation($id: Int!, $key: String!) { sendEstimate(id: $id, idempotencyKey: $key) { emailSent status } }', { id, key });
  const change = (id: number, validUntil: string) => ask('mutation($id: Int!, $input: UpdateEstimateInput!) { updateEstimate(id: $id, input: $input) { status validUntil termsLocked total } }', { id, input: { validUntil } });
  const day = async (offset: number) => (await pool.query('SELECT (organization_deadline_day($1) + $2::int)::text AS day', [organizationId, offset])).rows[0].day as string;
  const state = async (id: number) => (await pool.query(
    `SELECT e.status, COALESCE(ARRAY_AGG(d.status ORDER BY d.id) FILTER (WHERE d.id IS NOT NULL), '{}') AS emails
     FROM estimates e LEFT JOIN estimate_email_deliveries d ON d.estimate_id = e.id WHERE e.id = $1 GROUP BY e.id`, [id])).rows[0];
  /** The day ends while an email is still waiting. */
  const dayEnds = async (id: number, email: Record<string, unknown> = {}) => {
    await pool.query(`UPDATE estimates SET valid_until = organization_deadline_day(organization_id) - 1 WHERE id = $1`, [id]);
    await pool.query(`UPDATE estimate_public_capabilities SET expires_at = NOW() - INTERVAL '1 minute' WHERE estimate_id = $1`, [id]);
    const values = { next_attempt_at: new Date(0), ...email };
    await pool.query(`UPDATE estimate_email_deliveries SET ${Object.keys(values).map((column, index) => `${column} = $${index + 2}`).join(', ')} WHERE estimate_id = $1`, [id, ...Object.values(values)]);
  };
  const refused = (body: { data?: unknown; errors?: { extensions: Record<string, unknown> }[] }) => {
    expect(body.errors?.[0].extensions).toMatchObject({ code: 'CONFLICT', reason: 'ESTIMATE_DATE_PASSED', field: 'validUntil' });
  };

  beforeAll(async () => {
    const connectionString = process.env.TEST_DATABASE_URL;
    if (!connectionString) throw new Error('TEST_DATABASE_URL is required for the estimate date tests');
    process.env.JWT_SECRET ||= 'docker-integration-test-secret';
    process.env.DATABASE_URL ||= 'postgresql://unused/test';
    pool = new Pool({ connectionString, ssl: process.env.TEST_DATABASE_SSL === 'true' });
    userId = Number((await pool.query(`INSERT INTO users (email, name, provider, email_verified) VALUES ($1, 'Date Owner', 'email', true) RETURNING id`, [`${run}@test.itemize`])).rows[0].id);
    token = await new JwtService().signAsync({ id: userId }, { secret: process.env.JWT_SECRET, expiresIn: '30m' });
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(PG_POOL).useValue(pool).overrideProvider(ESTIMATE_EMAIL_PROVIDER).useValue(provider).compile();
    app = moduleRef.createNestApplication<NestExpressApplication>({ bodyParser: false, logger: false });
    configureApp(app);
    await app.init();
    deliveries = app.get(EstimateEmailDeliveryService);
  }, 60000);

  beforeEach(async () => {
    provider.send.mockReset();
    provider.send.mockImplementation(async () => ({ kind: 'sent', providerId: `${run}-mail-${++count}` }));
    organizationId = await organization({ timezone: 'America/Phoenix' });
  });

  afterAll(async () => {
    if (pool) {
      await pool.query('DELETE FROM organizations WHERE id = ANY($1::int[])', [organizations]);
      await pool.query('DELETE FROM users WHERE id = $1', [userId]);
    }
    if (app) await app.close();
  });

  it('goes out on its last day and not a day later', async () => {
    const [last, over] = [await estimate(0), await estimate(-1)];
    expect((await send(last)).data.sendEstimate).toEqual({ emailSent: true, status: 'SENT' });
    // The customer can still open what was sent today.
    expect((await pool.query('SELECT expires_at > NOW() AS open FROM estimate_public_capabilities WHERE estimate_id = $1', [last])).rows).toEqual([{ open: true }]);
    refused(await send(over));
    expect(provider.send).toHaveBeenCalledTimes(1);
    expect(await state(over)).toEqual({ status: 'draft', emails: [] });
  });

  it('decides by the business\'s own day, and without a saved one only once the day is over everywhere', async () => {
    const lastDay = (await pool.query('SELECT (CURRENT_TIMESTAMP AT TIME ZONE $1)::date::text AS day', [LAST])).rows[0].day;
    for (const [settings, goes] of [[{ timezone: FIRST }, false], [{ timezone: LAST }, true], [{}, true]] as const) {
      organizationId = await organization(settings);
      const id = await estimate(5);
      await pool.query('UPDATE estimates SET valid_until = $2 WHERE id = $1', [id, lastDay]);
      const answer = await send(id);
      if (goes) expect(answer.data.sendEstimate.emailSent).toBe(true);
      else refused(answer);
    }
  });

  it('goes out with a new date, and nothing else on it has changed', async () => {
    const id = await estimate(-10);
    refused(await send(id));
    refused(await change(id, 'nonsense').then(() => send(id)));
    const until = await day(30);
    expect((await change(id, until)).data.updateEstimate).toEqual({ status: 'draft', validUntil: until, termsLocked: false, total: '480.50' });
    expect((await send(id)).data.sendEstimate.emailSent).toBe(true);
    expect(await state(id)).toEqual({ status: 'sent', emails: ['sent'] });
  });

  it('isn\'t sent again either, also before the nightly job has called it expired', async () => {
    const id = await estimate(3);
    const key = randomUUID();
    await send(id, key);
    await dayEnds(id);
    refused(await send(id));
    expect(await state(id)).toEqual({ status: 'sent', emails: ['sent'] });
    // The same press once more still gets the answer it got: that one went out.
    expect((await send(id, key)).data.sendEstimate).toEqual({ emailSent: true, status: 'SENT' });
    expect(provider.send).toHaveBeenCalledTimes(1);
  });

  describe('that was still waiting for its email when the day ended', () => {
    const waiting = async (email: Record<string, unknown> = {}) => {
      provider.send.mockResolvedValueOnce({ kind: 'rejected', message: 'Provider unavailable' });
      const [id, key] = [await estimate(0), randomUUID() as string];
      expect((await send(id, key)).data.sendEstimate.status).toBe('RETRY');
      await dayEnds(id, email);
      provider.send.mockClear();
      return { id, key };
    };

    it('is dropped by the worker, and can be changed and sent', async () => {
      const { id } = await waiting();
      await deliveries.runDue(100);
      expect(provider.send).not.toHaveBeenCalled();
      expect(await state(id)).toEqual({ status: 'draft', emails: ['dead_letter'] });
      const until = await day(30);
      expect((await change(id, until)).data.updateEstimate.validUntil).toBe(until);
      expect((await send(id)).data.sendEstimate.emailSent).toBe(true);
      expect(await state(id)).toEqual({ status: 'sent', emails: ['dead_letter', 'sent'] });
    });

    it('asks for a new date when the owner presses Send again first', async () => {
      const { id, key } = await waiting();
      refused(await send(id, key));
      refused(await send(id, key));
      expect(provider.send).not.toHaveBeenCalled();
      expect(await state(id)).toEqual({ status: 'draft', emails: ['dead_letter'] });
    });

    it('is written down as sent when the mail service had already taken it', async () => {
      const { id } = await waiting();
      await pool.query(`INSERT INTO delivery_provider_receipts (organization_id, source, delivery_id, idempotency_key, provider_id)
        SELECT organization_id, 'estimate', id, $2, $2 FROM estimate_email_deliveries WHERE estimate_id = $1`, [id, `${run}-taken-${++count}`]);
      await deliveries.runDue(100);
      expect(await state(id)).toEqual({ status: 'sent', emails: ['sent'] });
    });

    it('is left for a person to look at when nobody knows whether it went out', async () => {
      const { id } = await waiting({ status: 'processing', lease_expires_at: new Date(0) });
      await deliveries.runDue(100);
      expect(provider.send).not.toHaveBeenCalled();
      expect(await state(id)).toEqual({ status: 'draft', emails: ['reconciliation_required'] });
    });
  });
});
