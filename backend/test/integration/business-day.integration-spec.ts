import { JwtService } from '@nestjs/jwt';
import { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import { Pool } from 'pg';
import request from 'supertest';
import { saveHeartbeats, workerSummaries } from '../../src/admin-operations/worker-health';
import { AppModule } from '../../src/app.module';
import { configureApp } from '../../src/configure-app';
import { PG_POOL } from '../../src/database/database.module';
import { EstimatesRepository } from '../../src/estimates/estimates.repository';
import { InvoiceJobsService } from '../../src/invoice-jobs/invoice-jobs.service';

/**
 * Two places 25 hours apart never share a date, so the same due date tells them apart at
 * any hour these tests run: today in Pago Pago is already over on Kiritimati.
 */
const FIRST = 'Pacific/Kiritimati';
const LAST = 'Pacific/Pago_Pago';

describe('One clock for "late"', () => {
  let app: NestExpressApplication;
  let pool: Pool;
  let jobs: InvoiceJobsService;
  let userId: number;
  let token: string;
  let count = 0;
  const organizations: number[] = [];

  const organization = async (settings: Record<string, unknown> = {}) => {
    const row = await pool.query<{ id: number }>(
      `INSERT INTO organizations (name, slug, plan, subscription_status, settings)
       VALUES ('Clock test', $1, 'starter', 'active', $2::jsonb) RETURNING id`,
      [`clock-${Date.now()}-${process.pid}-${++count}`, JSON.stringify(settings)],
    );
    const id = Number(row.rows[0].id);
    organizations.push(id);
    await pool.query(
      `INSERT INTO organization_members (organization_id, user_id, role, joined_at)
       VALUES ($1, $2, 'owner', NOW())`, [id, userId]);
    return id;
  };

  const ask = async (organizationId: number, query: string, variables: Record<string, unknown> = {}) => {
    const response = await request(app.getHttpServer())
      .post('/graphql')
      .set('Cookie', `itemize_auth=${token}; csrf-token=clock-csrf`)
      .set('x-csrf-token', 'clock-csrf')
      .set('x-organization-id', String(organizationId))
      .send({ query, variables });
    return response.body;
  };

  const dateIn = async (zone: string): Promise<string> => (await pool.query<{ day: string }>(
    'SELECT (CURRENT_TIMESTAMP AT TIME ZONE $1)::date::text AS day', [zone])).rows[0].day;

  const invoice = async (organizationId: number, dueDate: string, status = 'sent') => Number(
    (await pool.query<{ id: number }>(
      `INSERT INTO invoices (organization_id, invoice_number, customer_name, status,
         issue_date, due_date, subtotal, total, amount_due)
       VALUES ($1, $2, 'Clock Customer', $3, $4::date - 30, $4, 100, 100, 100) RETURNING id`,
      [organizationId, `CLOCK-${++count}`, status, dueDate])).rows[0].id);

  const estimate = async (organizationId: number, validUntil: string) => Number(
    (await pool.query<{ id: number }>(
      `INSERT INTO estimates (organization_id, estimate_number, customer_name, status,
         issue_date, valid_until, subtotal, total)
       VALUES ($1, $2, 'Clock Customer', 'sent', $3::date - 30, $3, 100, 100) RETURNING id`,
      [organizationId, `CLOCK-E-${++count}`, validUntil])).rows[0].id);

  beforeAll(async () => {
    const connectionString = process.env.TEST_DATABASE_URL;
    if (!connectionString) throw new Error('TEST_DATABASE_URL is required for the clock tests');
    process.env.JWT_SECRET ||= 'docker-integration-test-secret';
    process.env.DATABASE_URL ||= 'postgresql://unused/test';
    pool = new Pool({ connectionString, ssl: process.env.TEST_DATABASE_SSL === 'true' });
    userId = Number((await pool.query<{ id: number }>(
      `INSERT INTO users (email, name, provider, email_verified)
       VALUES ($1, 'Clock Owner', 'email', true) RETURNING id`,
      [`clock-${Date.now()}-${process.pid}@test.itemize`])).rows[0].id);
    token = await new JwtService().signAsync({ id: userId }, { secret: process.env.JWT_SECRET, expiresIn: '15m' });
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(PG_POOL).useValue(pool).compile();
    app = moduleRef.createNestApplication<NestExpressApplication>({ bodyParser: false, logger: false });
    configureApp(app);
    await app.init();
    jobs = app.get(InvoiceJobsService);
  }, 60000);

  afterAll(async () => {
    if (pool) {
      await pool.query('DELETE FROM organizations WHERE id = ANY($1::int[])', [organizations]);
      await pool.query('DELETE FROM users WHERE id = $1', [userId]);
    }
    if (app) await app.close();
  });

  describe('the date', () => {
    const at = async (organizationId: number, moment: string) => (await pool.query<{ today: string | null; deadline: string }>(
      `SELECT organization_today($1, $2::timestamptz)::text AS today,
              organization_deadline_day($1, $2::timestamptz)::text AS deadline`,
      [organizationId, moment])).rows[0];
    const endOf = async (organizationId: number, day: string) => (await pool.query<{ over: Date }>(
      'SELECT organization_day_end($1, $2::date) AS over', [organizationId, day])).rows[0].over.toISOString();

    it('is still December 25 in Arizona at 5 PM, when world time turns to the 26th', async () => {
      const arizona = await organization({ timezone: 'America/Phoenix' });
      expect(await at(arizona, '2026-12-25T23:59:59Z')).toEqual({ today: '2026-12-25', deadline: '2026-12-25' });
      expect(await at(arizona, '2026-12-26T00:00:00Z')).toEqual({ today: '2026-12-25', deadline: '2026-12-25' });
      expect(await at(arizona, '2026-12-26T06:59:59Z')).toEqual({ today: '2026-12-25', deadline: '2026-12-25' });
      expect(await at(arizona, '2026-12-26T07:00:00Z')).toEqual({ today: '2026-12-26', deadline: '2026-12-26' });
      expect(await endOf(arizona, '2026-12-25')).toBe('2026-12-26T07:00:00.000Z');
    });

    it('moves with the clocks in New York, in spring and in autumn', async () => {
      const newYork = await organization({ timezone: 'America/New_York' });
      // March 14, 2027 has 23 hours there, November 7 has 25.
      expect(await endOf(newYork, '2027-03-13')).toBe('2027-03-14T05:00:00.000Z');
      expect(await endOf(newYork, '2027-03-14')).toBe('2027-03-15T04:00:00.000Z');
      expect(await endOf(newYork, '2027-11-06')).toBe('2027-11-07T04:00:00.000Z');
      expect(await endOf(newYork, '2027-11-07')).toBe('2027-11-08T05:00:00.000Z');
      // The same hour of world time, the day before the change and the day of it.
      expect((await at(newYork, '2027-03-14T04:30:00Z')).today).toBe('2027-03-13');
      expect((await at(newYork, '2027-03-15T04:30:00Z')).today).toBe('2027-03-15');
      expect((await at(newYork, '2027-11-07T04:30:00Z')).today).toBe('2027-11-07');
      expect((await at(newYork, '2027-11-08T04:30:00Z')).today).toBe('2027-11-07');
    });

    it.each([
      ['no time zone', {}],
      ['an empty one', { timezone: ' ' }],
      ['one nobody knows', { timezone: 'Mars/Olympus' }],
    ])('is not guessed with %s: a day is over once it is over everywhere', async (_name, settings) => {
      const id = await organization(settings);
      expect(await at(id, '2026-12-26T11:59:59Z')).toEqual({ today: null, deadline: '2026-12-25' });
      expect(await at(id, '2026-12-26T12:00:00Z')).toEqual({ today: null, deadline: '2026-12-26' });
      expect(await endOf(id, '2026-12-25')).toBe('2026-12-26T12:00:00.000Z');
    });
  });

  it('is the same in the list, its totals, its filter, the invoice and the first screen', async () => {
    const due = await dateIn(LAST);
    for (const [zone, late] of [[FIRST, true], [LAST, false]] as const) {
      const id = await organization({ timezone: zone });
      const invoiceId = await invoice(id, due);
      const seen = await ask(id, `query Seen($id: Int!) {
        invoices { asOfDate nodes { id asOfDate } }
        overdue: invoices(filter: { status: "overdue" }) { nodes { id } }
        sent: invoices(filter: { status: "sent" }) { nodes { id } }
        invoiceStatusSummary { status count }
        invoice(id: $id) { asOfDate dueDate }
        dashboardAnalytics { invoiceMetrics { pending overdue recentInvoices { id status } } }
      }`, { id: invoiceId });
      expect(seen.errors).toBeUndefined();
      const today = await dateIn(zone);
      expect(seen.data.invoices).toEqual({ asOfDate: today, nodes: [{ id: invoiceId, asOfDate: today }] });
      expect(seen.data.invoice).toEqual({ asOfDate: today, dueDate: due });
      expect(seen.data.overdue.nodes).toEqual(late ? [{ id: invoiceId }] : []);
      expect(seen.data.sent.nodes).toEqual(late ? [] : [{ id: invoiceId }]);
      expect(seen.data.invoiceStatusSummary).toEqual([{ status: late ? 'overdue' : 'dueWithin30', count: 1 }]);
      expect(seen.data.dashboardAnalytics.invoiceMetrics).toEqual({
        pending: late ? 0 : 1, overdue: late ? 1 : 0,
        recentInvoices: [{ id: invoiceId, status: late ? 'overdue' : 'sent' }],
      });
    }
  });

  it('is the same for what may still change on an invoice', async () => {
    const due = await dateIn(LAST);
    for (const [zone, late] of [[FIRST, true], [LAST, false]] as const) {
      const id = await organization({ timezone: zone });
      const change = async (status: string, input: string) => {
        const invoiceId = await invoice(id, due, status);
        return ask(id, `mutation { updateInvoice(id: ${invoiceId}, input: ${input}) { status dueDate } }`);
      };
      // Seen and late: only the due date and the notes. Seen and not late: closed, as before.
      const notes = await change('viewed', '{ notes: "Call first" }');
      expect(notes.errors?.[0]?.message ?? 'saved').toEqual(late ? 'saved' : expect.not.stringContaining('saved'));
      // Due today is time to pay again only where today isn't over.
      const again = await change('overdue', `{ dueDate: "${due}" }`);
      expect(again.data.updateInvoice).toEqual({ status: late ? 'overdue' : 'sent', dueDate: due });
    }
  });

  it('is the same for an estimate, and its link ends with the last day of the business', async () => {
    const until = await dateIn(LAST);
    for (const [zone, expired] of [[FIRST, true], [LAST, false]] as const) {
      const id = await organization({ timezone: zone });
      const estimateId = await estimate(id, until);
      const seen = await ask(id, `{ estimates { asOfDate nodes { id } }
        expired: estimates(filter: { status: "expired" }) { nodes { id } } }`);
      expect(seen.errors).toBeUndefined();
      expect(seen.data.estimates.asOfDate).toBe(await dateIn(zone));
      expect(seen.data.expired.nodes).toEqual(expired ? [{ id: estimateId }] : []);

      const send = async (sentId: number) => {
        await pool.query("UPDATE estimates SET customer_email = 'customer@example.test' WHERE id = $1", [sentId]);
        const { kind } = await app.get(EstimatesRepository)
          .prepareEmailDelivery(id, userId, sentId, `clock-${++count}`);
        const links = await pool.query(
          `SELECT (expires_at AT TIME ZONE $2)::text AS ends FROM estimate_public_capabilities WHERE estimate_id = $1`,
          [sentId, zone]);
        return { kind, links: links.rows };
      };
      // Where the day is over, nothing goes out and no link is made.
      if (expired) expect(await send(estimateId)).toEqual({ kind: 'date-passed', links: [] });
      // One that ends today can be opened until the business's own midnight.
      const today = await dateIn(zone);
      const next = new Date(Date.parse(today) + 86_400_000).toISOString().slice(0, 10);
      expect(await send(expired ? await estimate(id, today) : estimateId))
        .toEqual({ kind: 'created', links: [{ ends: `${next} 00:00:00` }] });
    }
  });

  it('dates new papers by the business, and by the database without a zone', async () => {
    const create = `mutation Create($invoice: CreateInvoiceInput!, $estimate: CreateEstimateInput!, $key: String!) {
      createInvoice(input: $invoice, idempotencyKey: $key) { issueDate dueDate }
      createEstimate(input: $estimate, idempotencyKey: $key) { issueDate validUntil }
    }`;
    const item = { name: 'Work', quantity: '1', unitPrice: '10' };
    const later = (day: string) => new Date(Date.parse(day) + 30 * 86_400_000).toISOString().slice(0, 10);
    // The database's own zone, whichever it is. In the evening in Arizona, world time is a day ahead of it.
    const { zone: ofDatabase } = (await pool.query<{ zone: string }>(
      "SELECT current_setting('TimeZone') AS zone")).rows[0];
    for (const [settings, zone] of [
      [{ timezone: FIRST }, FIRST], [{ timezone: LAST }, LAST], [{}, ofDatabase],
    ] as const) {
      const id = await organization(settings);
      const made = await ask(id, create, {
        invoice: { customerName: 'Clock Customer', items: [item] },
        estimate: { customerName: 'Clock Customer', items: [item] },
        key: `clock-${++count}`,
      });
      const today = await dateIn(zone);
      expect(made.errors).toBeUndefined();
      expect(made.data.createInvoice).toEqual({ issueDate: today, dueDate: later(today) });
      expect(made.data.createEstimate).toEqual({ issueDate: today, validUntil: later(today) });
    }
  });

  it('is the same for the nightly job and for the check that the job ran', async () => {
    const today = await dateIn(LAST);
    const everywhere = await dateIn('Etc/GMT+12');
    const [first, last, none] = [
      await organization({ timezone: FIRST }), await organization({ timezone: LAST }), await organization(),
    ];
    const late = await invoice(first, today);
    const dayBefore = new Date(Date.parse(everywhere) - 86_400_000).toISOString().slice(0, 10);
    const lateAnywhere = await invoice(none, dayBefore);
    const onTime = [await invoice(last, today), await invoice(none, everywhere)];
    const expired = await estimate(first, today);
    const open = [await estimate(last, today), await estimate(none, everywhere)];

    const enabled = process.env.INVOICE_NEST_JOBS_ENABLED;
    process.env.INVOICE_NEST_JOBS_ENABLED = 'true';
    await saveHeartbeats(pool);
    const waitingSince = async () => (await workerSummaries(pool))
      .find(({ owner }) => owner === 'INVOICE_NEST_JOBS_ENABLED')!.due;
    // Work waits from the moment the day was over there, not from midnight of the database.
    const over = (await pool.query<{ at: Date }>(
      'SELECT organization_day_end($1, $2::date) AS at', [none, dayBefore])).rows[0].at;
    expect((await waitingSince())!.getTime()).toBeLessThanOrEqual(over.getTime());
    const marked = (await jobs.runOverdueDetection()).map((row: { id: number }) => Number(row.id));
    expect(marked).toEqual(expect.arrayContaining([late, lateAnywhere]));
    expect(marked.filter((id: number) => onTime.includes(id))).toEqual([]);
    const ended = (await jobs.runEstimateExpiryCheck()).map((row: { id: number }) => Number(row.id));
    expect(ended).toContain(expired);
    expect(ended.filter((id: number) => open.includes(id))).toEqual([]);
    expect(await waitingSince()).toBeNull();
    process.env.INVOICE_NEST_JOBS_ENABLED = enabled ?? '';
    const status = async (table: string, ids: number[]) => (await pool.query<{ status: string }>(
      `SELECT status FROM ${table} WHERE id = ANY($1::int[])`, [ids])).rows.map((row) => row.status);
    expect(await status('invoices', onTime)).toEqual(['sent', 'sent']);
    expect(await status('estimates', open)).toEqual(['sent', 'sent']);
    // A second run finds nothing left to do.
    expect((await jobs.runOverdueDetection()).map((row: { id: number }) => Number(row.id))
      .filter((id: number) => [late, lateAnywhere, ...onTime].includes(id))).toEqual([]);
  });
});
