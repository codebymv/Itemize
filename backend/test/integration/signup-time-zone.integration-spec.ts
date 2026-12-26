import { randomUUID } from 'node:crypto';
import { JwtService } from '@nestjs/jwt';
import { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import { Pool } from 'pg';
import request from 'supertest';
import { AppModule } from '../../src/app.module';
import { AuthEmailService } from '../../src/auth/auth-email.service';
import { SignupMode } from '../../src/auth/auth.inputs';
import { AuthRepository } from '../../src/auth/auth.repository';
import { configureApp } from '../../src/configure-app';
import { PG_POOL } from '../../src/database/database.module';

/** 26 hours ahead of the last place on earth, so a day over here is never over there yet. */
const FIRST = 'Pacific/Kiritimati';

/** An invoice turns late at the business's own midnight, so a new account starts with the zone of its device. */
describe('The time zone of a new account', () => {
  let app: NestExpressApplication;
  let pool: Pool;
  let count = 0;
  const originalClient = process.env.GOOGLE_CLIENT_ID;
  const originalFetch = global.fetch;
  const run = `zone-${Date.now()}-${process.pid}`;
  const address = () => `${run}-${++count}@test.itemize`;
  const emails = { sendVerification: jest.fn().mockResolvedValue(true), sendWelcome: jest.fn().mockResolvedValue(true) };

  const ask = async (query: string, input: Record<string, unknown>) =>
    (await request(app.getHttpServer()).post('/graphql').send({ query, variables: { input } })).body;
  const register = (email: string, input: Record<string, unknown> = {}) =>
    ask('mutation($input: RegisterInput!) { register(input: $input) { success } }', { email, password: 'StrongPass1', name: 'Zone Owner', ...input });
  /** Google itself is a stand-in here. Everything after its answer is the real thing. */
  const google = (email: string, input: Record<string, unknown> = {}) => {
    global.fetch = jest.fn(async (url: string | URL | Request) => new Response(JSON.stringify(String(url).includes('tokeninfo')
      ? { aud: 'zone-client' } : { sub: `google-${email}`, email, name: 'Zone Owner', email_verified: true }), { status: 200 })) as typeof fetch;
    return ask('mutation($input: GoogleAccessTokenInput!) { loginWithGoogleAccessToken(input: $input) { success } }', { accessToken: 'stand-in', ...input });
  };
  const account = async (email: string) => (await pool.query(
    `SELECT u.id AS "userId", o.id, o.settings, organization_time_zone(o.id) AS zone FROM users u JOIN organizations o ON o.id = u.default_organization_id WHERE u.email = $1`, [email])).rows[0];

  beforeAll(async () => {
    const connectionString = process.env.TEST_DATABASE_URL;
    if (!connectionString) throw new Error('TEST_DATABASE_URL is required for the sign-up time zone tests');
    process.env.JWT_SECRET ||= 'docker-integration-test-secret';
    process.env.DATABASE_URL ||= 'postgresql://unused/test';
    process.env.GOOGLE_CLIENT_ID = 'zone-client';
    pool = new Pool({ connectionString, ssl: process.env.TEST_DATABASE_SSL === 'true' });
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(PG_POOL).useValue(pool).overrideProvider(AuthEmailService).useValue(emails).compile();
    app = moduleRef.createNestApplication<NestExpressApplication>({ bodyParser: false, logger: false });
    configureApp(app);
    await app.init();
  }, 60000);

  afterEach(() => { global.fetch = originalFetch; });

  afterAll(async () => {
    if (originalClient === undefined) delete process.env.GOOGLE_CLIENT_ID; else process.env.GOOGLE_CLIENT_ID = originalClient;
    if (pool) {
      await pool.query('DELETE FROM organizations WHERE id IN (SELECT m.organization_id FROM organization_members m JOIN users u ON u.id = m.user_id WHERE u.email LIKE $1)', [`${run}-%`]);
      await pool.query('DELETE FROM users WHERE email LIKE $1', [`${run}-%`]);
    }
    if (app) await app.close();
  });

  it.each([['an email address', register, 'register'], ['Google', google, 'loginWithGoogleAccessToken']] as const)('is the one of the device when someone signs up with %s', async (_, signUp, name) => {
    const email = address();
    expect((await signUp(email, { timezone: 'America/Phoenix' })).data[name].success).toBe(true);
    expect(await account(email)).toMatchObject({ settings: { personal: true, timezone: 'America/Phoenix' }, zone: 'America/Phoenix' });
  });

  it.each([
    ['says nothing', undefined], ['sends null', null], ['hides where it is', 'UTC'], ['hides it another way', 'Etc/UTC'],
    ['names a place that does not exist', 'Mars/Olympus_Mons'],
  ])('stays unsaved when the device %s, and the account is there all the same', async (_, timezone) => {
    for (const [signUp, name] of [[register, 'register'], [google, 'loginWithGoogleAccessToken']] as const) {
      const email = address();
      expect((await signUp(email, timezone === undefined ? {} : { timezone })).data[name].success).toBe(true);
      expect(await account(email)).toMatchObject({ settings: { personal: true }, zone: null });
      expect((await account(email)).settings).not.toHaveProperty('timezone');
    }
  });

  it('stays unsaved when the server knows it and the database does not', async () => {
    // New zones reach the two at different times, so the last word is the database's.
    const email = address();
    await app.get(AuthRepository).findOrCreateGoogleUser({ googleId: email, email, name: 'Zone Owner' }, SignupMode.FREE, 'America/Newer_Than_The_Database');
    expect((await account(email)).settings).toEqual({ personal: true });
  });

  it('is not touched when someone with an account signs in from another place', async () => {
    const [saved, unsaved] = [address(), address()];
    await google(saved, { timezone: 'America/Phoenix' });
    await google(unsaved);
    for (const email of [saved, unsaved]) expect((await google(email, { timezone: 'Europe/London' })).data.loginWithGoogleAccessToken.success).toBe(true);
    expect((await account(saved)).zone).toBe('America/Phoenix');
    expect((await account(unsaved)).settings).toEqual({ personal: true });
  });

  it('decides when the first invoice is late', async () => {
    const [own, none] = [address(), address()];
    await register(own, { timezone: FIRST, signupMode: 'TRIAL' });
    await register(none, { signupMode: 'TRIAL' });
    const due = (await pool.query(`SELECT ((CURRENT_TIMESTAMP AT TIME ZONE '${FIRST}')::date - 1)::text AS day`)).rows[0].day as string;
    const shown = async (email: string) => {
      const { userId, id } = await account(email);
      await pool.query('UPDATE users SET email_verified = true WHERE id = $1', [userId]);
      const token = await new JwtService().signAsync({ id: Number(userId) }, { secret: process.env.JWT_SECRET, expiresIn: '10m' });
      const as = async (query: string, variables: Record<string, unknown>) => (await request(app.getHttpServer()).post('/graphql')
        .set('Cookie', `itemize_auth=${token}; csrf-token=zone-csrf`).set('x-csrf-token', 'zone-csrf').set('x-organization-id', String(id)).send({ query, variables })).body;
      const made = await as('mutation($input: CreateInvoiceInput!, $key: String!) { createInvoice(input: $input, idempotencyKey: $key) { id } }',
        { input: { customerName: 'Dana Reyes', issueDate: '2026-01-05', dueDate: due, items: [{ name: 'Work', quantity: '1', unitPrice: '80.00' }] }, key: randomUUID() });
      expect(made.errors).toBeUndefined();
      await pool.query(`UPDATE invoices SET status = 'sent', sent_at = NOW() WHERE id = $1`, [made.data.createInvoice.id]);
      return (await as('{ late: invoices(filter: { status: "overdue" }) { nodes { dueDate } } waiting: invoices(filter: { status: "sent" }) { nodes { dueDate } } }', {})).data;
    };
    expect(await shown(own)).toEqual({ late: { nodes: [{ dueDate: due }] }, waiting: { nodes: [] } });
    expect(await shown(none)).toEqual({ late: { nodes: [] }, waiting: { nodes: [{ dueDate: due }] } });
  });
});
