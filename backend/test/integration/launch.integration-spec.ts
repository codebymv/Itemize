import http from 'node:http';
import https from 'node:https';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { ModulesContainer } from '@nestjs/core';
import { GraphQLSchemaHost } from '@nestjs/graphql';
import { JwtService } from '@nestjs/jwt';
import { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import {
  getNamedType, GraphQLField, GraphQLInputType, isCompositeType, isEnumType, isInputObjectType, isListType,
  isNonNullType,
} from 'graphql';
import { Pool } from 'pg';
import { io as createClient, Socket as ClientSocket } from 'socket.io-client';
import request from 'supertest';
import { AppModule } from '../../src/app.module';
import { AuthEmailService } from '../../src/auth/auth-email.service';
import { AuthRepository } from '../../src/auth/auth.repository';
import { SignupMode } from '../../src/auth/auth.inputs';
import { ORGANIZATION_SCOPED_KEY, REQUIRED_PLAN_KEY } from '../../src/common/metadata';
import { configureApp } from '../../src/configure-app';
import { PG_POOL } from '../../src/database/database.module';
import { approvalOnly, capabilities, Capability, gated, launchSet, pilots, selfServable } from '../../src/launch/capabilities';
import { allowedAfterPlan, graphqlRule, onlyReads, requires, Rule } from '../../src/launch/operations';
import { InvoicePaymentPageService } from '../../src/invoices/invoice-payment-page.service';
import { InvoicesRepository } from '../../src/invoices/invoices.repository';
import { enabled, loadPolicy, organizationEnabled } from '../../src/launch/policy';
import { OPEN_TO_VIEWER } from '../../src/organizations/read-only-member';
import { WorkflowSideEffectJobsRepository } from '../../src/workflow-jobs/workflow-side-effect-jobs.repository';
import { launchValues, policyKeys, readiness } from '../launch-fixtures';

type Person = { id: number; email: string; token: string };
type Operation = {
  kind: 'query' | 'mutation';
  name: string;
  resolver: string;
  rule: Rule;
  /** It acts in one workspace, in the role its caller has there. */
  inWorkspace: boolean;
  needsPlan: boolean;
  field: GraphQLField<unknown, unknown>;
};
type Body = { data?: Record<string, any> | null; errors?: Array<{ message: string; extensions?: Record<string, any> }> };

/** An id no fixture has. A probe that gets past the boundary then finds nothing to act on. */
const NOWHERE = '2147480000';

const billing = {
  free: `plan='free', subscription_status='none', trial_ends_at=NULL, stripe_subscription_id=NULL, emails_limit=0`,
  /** What starting a trial gives: a paid plan for fourteen days, its allowance, and no subscription. */
  trial: `plan='starter', subscription_status='trialing', trial_ends_at=NOW() + INTERVAL '7 days', stripe_subscription_id=NULL, emails_limit=1000`,
  /**
   * A trial of the largest plan. The product starts no such trial. It is here because every plan
   * guard accepts it, so a refusal in this state can only come from the missing card.
   */
  widestTrial: `plan='unlimited', subscription_status='trialing', trial_ends_at=NOW() + INTERVAL '7 days', stripe_subscription_id=NULL, emails_limit=1000`,
  /** What checkout gives: an active subscription. Studio, because social is not sold on Solo. */
  card: `plan='unlimited', subscription_status='active', trial_ends_at=NULL, stripe_subscription_id='sub_synthetic_' || id, stripe_customer_id='cus_synthetic_' || id, launch_card_verified_at=NOW(), emails_limit=1000`,
  noMethod: `plan='unlimited', subscription_status='active', stripe_subscription_id='sub_synthetic_' || id, launch_card_verified_at=NULL`,
  stale: `plan='unlimited', subscription_status='active', stripe_subscription_id='sub_synthetic_' || id, launch_card_verified_at=NOW() - INTERVAL '25 hours'`,
  future: `plan='unlimited', subscription_status='active', stripe_subscription_id='sub_synthetic_' || id, launch_card_verified_at=NOW() + INTERVAL '1 day'`,
  /** A renewal that failed. */
  ended: `plan='starter', subscription_status='trialing', trial_ends_at=NOW() - INTERVAL '1 day', stripe_subscription_id=NULL, emails_limit=1000`,
  cancelled: `plan='free', subscription_status='canceled', trial_ends_at=NULL, stripe_subscription_id=NULL, emails_limit=0`,
  /** A renewal that failed today. */
  grace: `plan='unlimited', subscription_status='past_due', subscription_grace_ends_at=NOW() + INTERVAL '7 days', trial_ends_at=NULL, stripe_subscription_id='sub_synthetic_' || id, stripe_customer_id='cus_synthetic_' || id, launch_card_verified_at=NOW(), emails_limit=1000`,
  solo: `plan='starter', subscription_status='active', trial_ends_at=NULL, stripe_subscription_id='sub_synthetic_' || id, stripe_customer_id='cus_synthetic_' || id, launch_card_verified_at=NOW(), emails_limit=1000`,
  lapsed: `plan='unlimited', subscription_status='past_due', subscription_grace_ends_at=NULL, trial_ends_at=NULL, stripe_subscription_id='sub_synthetic_' || id, emails_limit=1000`,
} as const;

/** One write per gated capability that, once allowed, fails on a missing record before it can reach a provider. */
const probes: Record<string, string> = {
  estimateDelivery: 'sendEstimate',
  invoiceDelivery: 'retryInvoiceDelivery',
  recurring: 'resumeRecurringInvoice',
  connect: 'createInvoicePaymentLink',
  team: 'resendOrganizationInvitation',
  booking: 'updateCalendar',
  calendarSync: 'requestCalendarSync',
  forms: 'updateForm',
  signatures: 'sendSignatureDocument',
  workflows: 'activateWorkflow',
  campaigns: 'sendCampaign',
  messaging: 'enqueueContactEmail',
  sms: 'enqueueContactSms',
  chat: 'convertChatSession',
  social: 'sendSocialMessage',
  reviews: 'resendReputationRequest',
  ai: 'noteSuggestions',
};

describe('product boundary', () => {
  let app: NestExpressApplication;
  let pool: Pool;
  let baseUrl: string;
  let operations: Operation[];
  /** Predates the policy. */
  let existing: { org: number; owner: Person };
  /** Created after it. */
  let fresh: { org: number; owner: Person; member: Person; viewer: Person };
  let outsider: Person;
  let admin: Person;

  const jwt = new JwtService();
  const suffix = randomUUID();
  const original = { ...process.env };
  const mail = { sendVerification: jest.fn(), sendWelcome: jest.fn() };
  const sockets: ClientSocket[] = [];
  const createdEmails: string[] = [];

  // Nothing in this suite may reach a real provider. Loopback only.
  const blocked: string[] = [];
  const real = { httpRequest: http.request, httpGet: http.get, httpsRequest: https.request, httpsGet: https.get, fetch: globalThis.fetch };
  const hostOf = (target: unknown): string => {
    if (typeof target === 'string' || target instanceof URL) return new URL(String(target)).hostname;
    const options = (target ?? {}) as { hostname?: string; host?: string; url?: string };
    if (options.url) return new URL(options.url).hostname;
    return String(options.hostname ?? options.host ?? 'localhost').replace(/:\d+$/, '');
  };
  const guard = <T extends (...args: any[]) => any>(send: T): T => ((...args: any[]) => {
    const host = hostOf(args[0]);
    if (!['127.0.0.1', 'localhost', '::1', '[::1]'].includes(host)) {
      blocked.push(host);
      throw new Error('External request blocked in the launch suite');
    }
    return send(...args);
  }) as T;

  const configure = (values: Record<string, string>) => Object.assign(process.env, values);
  const reset = (...extra: Array<Record<string, string>>) => {
    for (const key of [...policyKeys, ...Object.keys(readiness)]) delete process.env[key];
    // The realtime host was started with the application, so its switch stays on.
    configure({ REALTIME_HOST_NESTJS_ENABLED: 'true' });
    extra.forEach(configure);
  };
  /** The launch values with every pilot open for enrollment and every provider ready. */
  const everyPilotOn = () => reset(launchValues, readiness, {
    ITEMIZE_ENABLED_PILOTS: pilots.join(','), ITEMIZE_OPERATOR_AVAILABLE: 'true',
  });

  const person = async (label: string, role = 'USER'): Promise<Person> => {
    const email = `launch-${label}-${suffix}@example.invalid`;
    const created = await pool.query<{ id: number }>(
      `INSERT INTO users (email, name, provider, email_verified, role) VALUES ($1, $2, 'email', true, $3) RETURNING id`,
      [email, `Launch ${label}`, role],
    );
    const id = Number(created.rows[0].id);
    createdEmails.push(email);
    return { id, email, token: await jwt.signAsync({ id }, { secret: process.env.JWT_SECRET, expiresIn: '30m' }) };
  };
  const organizationFor = async (owner: Person, label: string, legacy: boolean): Promise<number> => {
    const created = await pool.query<{ id: number }>(
      `INSERT INTO organizations (name, slug, launch_legacy) VALUES ($1, $2, $3) RETURNING id`,
      [`Launch ${label}`, `launch-${label}-${suffix}`, legacy],
    );
    const id = Number(created.rows[0].id);
    await join(id, owner, 'owner');
    await pool.query('UPDATE users SET default_organization_id = $1 WHERE id = $2', [id, owner.id]);
    return id;
  };
  const join = (organizationId: number, who: Person, role: string) => pool.query(
    `INSERT INTO organization_members (organization_id, user_id, role, joined_at) VALUES ($1, $2, $3, NOW())`,
    [organizationId, who.id, role],
  );

  const setBilling = (state: keyof typeof billing, organizationId = fresh.org) =>
    pool.query(`UPDATE organizations SET ${billing[state]} WHERE id = $1`, [organizationId]);
  /** Replaces the organization's enrollments, history included. */
  const enroll = async (...names: Capability[]) => {
    await pool.query('DELETE FROM launch_enrollments WHERE organization_id = $1', [fresh.org]);
    for (const name of names) {
      await pool.query(
        `INSERT INTO launch_enrollments (organization_id, capability, enabled, reason) VALUES ($1, $2, true, 'Launch suite fixture')`,
        [fresh.org, name],
      );
    }
  };

  const gql = async (who: Person | null, organizationId: number | null, query: string): Promise<Body> => {
    let call = request(app.getHttpServer()).post('/graphql');
    if (who) call = call.set('Cookie', `itemize_auth=${who.token}; csrf-token=launch`).set('x-csrf-token', 'launch');
    if (organizationId) call = call.set('x-organization-id', String(organizationId));
    return (await call.send({ query })).body as Body;
  };
  const reasonOf = (body: Body): string | undefined => body.errors?.[0]?.extensions?.reason;
  const refusedByBoundary = (body: Body) => reasonOf(body) === 'FEATURE_UNAVAILABLE';
  const refusedToReadOnly = (body: Body) => reasonOf(body) === 'READ_ONLY_MEMBER';

  /** The smallest valid call of a field, built from the schema itself. */
  const literal = (type: GraphQLInputType, name: string, organizationId: number): string => {
    if (isNonNullType(type)) return literal(type.ofType, name, organizationId);
    if (isListType(type)) return '[]';
    if (isEnumType(type)) return type.getValues()[0].name;
    if (isInputObjectType(type)) {
      const required = Object.values(type.getFields())
        .filter((field) => isNonNullType(field.type) && field.defaultValue === undefined);
      return `{${required.map((field) => `${field.name}: ${literal(field.type, field.name, organizationId)}`).join(', ')}}`;
    }
    switch (type.name) {
      case 'Int': return name === 'organizationId' ? String(organizationId) : NOWHERE;
      case 'Float': return '1';
      case 'Boolean': return 'false';
      case 'DateTime': return '"2031-01-01T00:00:00.000Z"';
      case 'JSON': return '{}';
      // Short enough that the note assistant returns before it would ask a model.
      default: return name === 'content' ? '"probe"' : '"launch-probe"';
    }
  };
  const documentOf = (operation: Operation, organizationId: number): string => {
    const args = operation.field.args
      .filter((arg) => isNonNullType(arg.type) && arg.defaultValue === undefined)
      .map((arg) => {
        // Organization operations name their target in an argument.
        const target = operation.resolver === 'OrganizationsResolver' && arg.name === 'id';
        return `${arg.name}: ${target ? organizationId : literal(arg.type, arg.name, organizationId)}`;
      });
    const selection = isCompositeType(getNamedType(operation.field.type)) ? ' { __typename }' : '';
    return `${operation.kind} { ${operation.name}${args.length ? `(${args.join(', ')})` : ''}${selection} }`;
  };
  const run = (operation: Operation, who: Person = fresh.owner, organizationId: number = fresh.org) =>
    gql(who, organizationId, documentOf(operation, organizationId));
  const operation = (name: string): Operation => {
    const found = operations.find((candidate) => candidate.name === name);
    if (!found) throw new Error(`No operation named ${name}`);
    return found;
  };
  const needing = (capability: Capability, kind?: Operation['kind']) => operations.filter((candidate) =>
    requires(candidate.rule) && candidate.rule.includes(capability) && (!kind || candidate.kind === kind));

  const ownerState = async () => {
    const state = await loadPolicy(pool, fresh.owner.id, fresh.org);
    if (!state) throw new Error('The owner has no standing in the organization');
    return state;
  };

  beforeAll(async () => {
    if (!process.env.TEST_DATABASE_URL) throw new Error('TEST_DATABASE_URL is required for the launch suite');
    process.env.JWT_SECRET ||= 'docker-integration-test-secret';
    process.env.DATABASE_URL ||= 'postgresql://unused/test';
    reset();
    Object.assign(http, { request: guard(real.httpRequest), get: guard(real.httpGet) });
    Object.assign(https, { request: guard(real.httpsRequest), get: guard(real.httpsGet) });
    globalThis.fetch = guard(real.fetch);

    pool = new Pool({ connectionString: process.env.TEST_DATABASE_URL, ssl: process.env.TEST_DATABASE_SSL === 'true' });
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(PG_POOL).useValue(pool)
      .overrideProvider(AuthEmailService).useValue(mail)
      .compile();
    app = moduleRef.createNestApplication<NestExpressApplication>({ bodyParser: false, logger: false });
    configureApp(app);
    await app.listen(0, '127.0.0.1');
    const address = app.getHttpServer().address() as { port: number };
    baseUrl = `http://127.0.0.1:${address.port}`;

    // Every root field, paired with the resolver that owns it and its place in the boundary.
    const owners = new Map<string, Pick<Operation, 'resolver' | 'inWorkspace' | 'needsPlan'>>();
    for (const module of app.get(ModulesContainer).values()) {
      for (const wrapper of module.providers.values()) {
        const instance = wrapper.instance as object | null | undefined;
        if (!instance || typeof instance !== 'object') continue;
        const prototype = Object.getPrototypeOf(instance);
        if (!prototype || prototype === Object.prototype) continue;
        for (const method of Object.getOwnPropertyNames(prototype)) {
          const handler = Object.getOwnPropertyDescriptor(prototype, method)?.value;
          if (typeof handler !== 'function') continue;
          const kind = Reflect.getMetadata('graphql:resolver_type', handler);
          if (kind !== 'Query' && kind !== 'Mutation') continue;
          owners.set(`${kind}.${Reflect.getMetadata('graphql:resolver_name', handler) ?? method}`, {
            resolver: instance.constructor.name,
            inWorkspace: Boolean(Reflect.getMetadata(ORGANIZATION_SCOPED_KEY, handler) ?? Reflect.getMetadata(ORGANIZATION_SCOPED_KEY, instance.constructor)),
            needsPlan: Boolean(Reflect.getMetadata(REQUIRED_PLAN_KEY, handler) ?? Reflect.getMetadata(REQUIRED_PLAN_KEY, instance.constructor)),
          });
        }
      }
    }
    const schema = app.get(GraphQLSchemaHost).schema;
    operations = (['Query', 'Mutation'] as const).flatMap((kind) => {
      const root = kind === 'Query' ? schema.getQueryType() : schema.getMutationType();
      return Object.values(root?.getFields() ?? {}).map((field) => {
        const owner = owners.get(`${kind}.${field.name}`);
        if (!owner) throw new Error(`No resolver found for ${kind}.${field.name}`);
        const { resolver, ...marks } = owner;
        const rule = graphqlRule(resolver, field.name);
        if (rule === undefined) throw new Error(`${resolver}.${field.name} has no place in the boundary`);
        return { kind: kind === 'Query' ? 'query' as const : 'mutation' as const, name: field.name, resolver, rule, ...marks, field };
      });
    });

    const existingOwner = await person('existing-owner');
    existing = { owner: existingOwner, org: await organizationFor(existingOwner, 'existing', true) };
    const freshOwner = await person('fresh-owner');
    fresh = {
      owner: freshOwner, org: await organizationFor(freshOwner, 'fresh', false),
      member: await person('fresh-member'), viewer: await person('fresh-viewer'),
    };
    await join(fresh.org, fresh.member, 'member');
    await join(fresh.org, fresh.viewer, 'viewer');
    outsider = await person('outsider');
    admin = await person('admin', 'ADMIN');
    const session = randomUUID();
    await pool.query('INSERT INTO admin_mfa (user_id, enabled_at) VALUES ($1, CURRENT_TIMESTAMP)', [admin.id]);
    await pool.query(
      `INSERT INTO auth_sessions (id, user_id, expires_at, admin_verified_at)
       VALUES ($1, $2, CURRENT_TIMESTAMP + INTERVAL '1 hour', CURRENT_TIMESTAMP)`, [session, admin.id],
    );
    admin.token = await jwt.signAsync({ id: admin.id, sid: session }, { secret: process.env.JWT_SECRET, expiresIn: '30m' });
    await setBilling('card', existing.org);
  }, 120_000);

  afterAll(async () => {
    sockets.forEach((socket) => socket.disconnect());
    if (pool) {
      await pool.query(
        `DELETE FROM organizations WHERE id IN (
           SELECT organization_id FROM organization_members m JOIN users u ON u.id = m.user_id WHERE u.email = ANY($1::text[]))`,
        [createdEmails],
      );
      await pool.query('DELETE FROM users WHERE email = ANY($1::text[])', [createdEmails]);
    }
    if (app) await app.close();
    if (pool && !pool.ended) await pool.end();
    Object.assign(http, { request: real.httpRequest, get: real.httpGet });
    Object.assign(https, { request: real.httpsRequest, get: real.httpsGet });
    globalThis.fetch = real.fetch;
    process.env = original;
  });

  it('classifies every operation in the running schema', () => {
    expect(operations.length).toBeGreaterThan(400);
    expect(Object.keys(probes).sort()).toEqual([...gated].sort());
  });

  it('names the organization in a way the predicate cannot mistake for its own table', async () => {
    // Worker queries pass a bare organization_id. That is only safe while the organizations table has no such column.
    const columns = await pool.query(
      `SELECT 1 FROM information_schema.columns
       WHERE table_schema = current_schema() AND table_name = 'organizations' AND column_name = 'organization_id'`,
    );
    expect(columns.rows).toHaveLength(0);
  });

  describe('registration', () => {
    const invitee = { email: `launch-invitee-${suffix}@example.invalid`, googleId: `launch-${suffix}`, name: 'Launch Invitee' };
    const register = (email: string) => gql(null, null,
      `mutation { register(input: { email: "${email}", password: "Synthetic9Only!" }) { success } }`);

    beforeAll(() => { createdEmails.push(invitee.email, `launch-open-${suffix}@example.invalid`); });
    beforeEach(() => reset());

    it('needs an invitation when nothing is configured, before anything is stored or sent', async () => {
      expect((await gql(null, null, '{ registrationMode }')).data?.registrationMode).toBe('invite');
      const refused = await register(invitee.email);
      expect(reasonOf(refused)).toBe('INVITATION_REQUIRED');
      await expect(app.get(AuthRepository).findOrCreateGoogleUser(invitee))
        .rejects.toMatchObject({ extensions: { reason: 'INVITATION_REQUIRED' } });
      expect(mail.sendVerification).not.toHaveBeenCalled();
      expect((await pool.query('SELECT 1 FROM users WHERE email = $1', [invitee.email])).rows).toHaveLength(0);
    });

    it('holds a new organization, a trial and a purchase to the same invitation', async () => {
      for (const name of ['createOrganization', 'startBillingSoloTrial', 'createBillingCheckoutSession']) {
        const body = await run(operation(name), existing.owner, existing.org);
        expect([name, reasonOf(body)]).toEqual([name, 'INVITATION_REQUIRED']);
      }
      expect((await pool.query('SELECT plan FROM organizations WHERE id = $1', [existing.org])).rows[0].plan).toBe('unlimited');
    });

    it('admits an invited address, and its organization starts with nothing', async () => {
      configure({ ITEMIZE_INVITE_EMAIL_SHA256: createHash('sha256').update(invitee.email).digest('hex') });
      await app.get(AuthRepository).findOrCreateGoogleUser(invitee, SignupMode.TRIAL);
      const row = (await pool.query('SELECT id, default_organization_id FROM users WHERE email = $1', [invitee.email])).rows[0];
      const invited: Person = {
        id: Number(row.id), email: invitee.email,
        token: await jwt.signAsync({ id: Number(row.id) }, { secret: process.env.JWT_SECRET, expiresIn: '10m' }),
      };
      const organizationId = Number(row.default_organization_id);
      expect((await pool.query('SELECT launch_legacy FROM organizations WHERE id = $1', [organizationId])).rows[0].launch_legacy).toBe(false);
      expect((await gql(invited, organizationId, '{ workspaceCapabilities }')).data?.workspaceCapabilities).toEqual(['invited']);
    });

    it('lets anyone register in open mode', async () => {
      configure({ ITEMIZE_SIGNUP_MODE: 'open' });
      expect((await gql(null, null, '{ registrationMode }')).data?.registrationMode).toBe('open');
      const email = `launch-open-${suffix}@example.invalid`;
      const accepted = await register(email);
      expect(accepted.errors).toBeUndefined();
      const created = await pool.query(
        `SELECT o.launch_legacy FROM users u JOIN organizations o ON o.id = u.default_organization_id WHERE u.email = $1`, [email],
      );
      expect(created.rows).toEqual([{ launch_legacy: false }]);
      const body = await run(operation('createOrganization'), existing.owner, existing.org);
      expect(reasonOf(body)).not.toBe('INVITATION_REQUIRED');
    });
  });

  describe('a new organization with the launch values', () => {
    beforeAll(async () => { await enroll(); });
    beforeEach(everyPilotOn);

    it('is shown the launch set and nothing else', async () => {
      await setBilling('trial');
      const shown = (await gql(fresh.owner, fresh.org, '{ workspaceCapabilities }')).data?.workspaceCapabilities;
      expect(shown).toEqual([...launchSet, 'invited']);
    });

    it.each(['trial', 'card'] as const)('is refused every fenced operation at the server on a %s', async (state) => {
      await setBilling(state);
      const fenced = operations.filter((candidate) => (requires(candidate.rule)
        ? candidate.rule.some((capability) => !(launchSet as readonly string[]).includes(capability))
        : candidate.rule !== 'open' && candidate.rule !== 'retained'));
      expect(fenced.length).toBeGreaterThan(200);
      const answered: string[] = [];
      for (const candidate of fenced) {
        // The public assistant has no caller. Everything else is asked as the owner.
        const body = requires(candidate.rule) ? await run(candidate) : await gql(null, null, documentOf(candidate, fresh.org));
        const reason = reasonOf(body);
        // On a card the plan guard has nothing to object to, so the boundary alone must refuse.
        const refused = reason === 'FEATURE_UNAVAILABLE' || (state === 'trial' && reason === 'SUBSCRIPTION_REQUIRED');
        if (!refused) answered.push(`${candidate.name}: ${reason ?? body.errors?.[0]?.message ?? 'answered'}`);
      }
      expect(answered).toEqual([]);
    }, 240_000);

    it('is answered on every read of the launch set', async () => {
      await setBilling('trial');
      const reads = operations.filter((candidate) => candidate.kind === 'query' && requires(candidate.rule)
        && candidate.rule.every((capability) => (launchSet as readonly string[]).includes(capability)));
      expect(reads.length).toBeGreaterThan(30);
      const refused: string[] = [];
      for (const candidate of reads) {
        const reason = reasonOf(await run(candidate));
        if (reason === 'FEATURE_UNAVAILABLE' || reason === 'SUBSCRIPTION_REQUIRED') refused.push(candidate.name);
      }
      expect(refused).toEqual([]);
    }, 120_000);

    it('keeps a viewer to reading, and a removed person out', async () => {
      await setBilling('trial');
      const change = operation('updateContact');
      expect(refusedToReadOnly(await run(change, fresh.viewer))).toBe(true);
      expect(refusedByBoundary(await run(change, fresh.member))).toBe(false);
      expect(refusedByBoundary(await run(operation('contacts'), fresh.viewer))).toBe(false);
      expect((await run(change, outsider)).errors?.[0]?.extensions?.code).toBe('FORBIDDEN');
    });
  });

  describe('buying a plan alone', () => {
    const selfService = () => reset(launchValues, readiness, {
      ITEMIZE_SELF_SERVE_CAPABILITIES: selfServable.join(','), ITEMIZE_OPERATOR_AVAILABLE: 'false',
    });
    const allowed = async (name: string, who: Person = fresh.owner) =>
      !['FEATURE_UNAVAILABLE', 'SUBSCRIPTION_REQUIRED'].includes(reasonOf(await run(operation(name), who)) ?? '');
    const worker = (capability: Capability) => organizationEnabled(pool, fresh.org, capability);

    it('needs no enrollment and no operator', async () => {
      selfService();
      await enroll();
      for (const state of ['free', 'trial', 'ended', 'cancelled'] as const) {
        await setBilling(state);
        expect([state, enabled(await ownerState(), 'checkout', { write: true })]).toEqual([state, true]);
        expect([state, await allowed('sendEstimate'), await worker('estimateDelivery')]).toEqual([state, false, false]);
      }
      for (const state of ['solo', 'card', 'grace'] as const) {
        await setBilling(state);
        for (const capability of ['estimateDelivery', 'invoiceDelivery'] as const) {
          expect([state, capability, await allowed(probes[capability]), await worker(capability)]).toEqual([state, capability, true, true]);
        }
        // Team tools come with Studio.
        expect([state, await allowed(probes.team), await worker('team')]).toEqual([state, state !== 'solo', state !== 'solo']);
        // Everything that is not sold yet stays closed, whatever is paid.
        expect([state, await allowed(probes.signatures), await worker('signatures')]).toEqual([state, false, false]);
      }
      await setBilling('lapsed');
      expect([await allowed('sendEstimate'), await worker('estimateDelivery')]).toEqual([false, false]);
      reset(launchValues, readiness);
      await setBilling('card');
      expect([await allowed('sendEstimate'), await worker('estimateDelivery')]).toEqual([false, false]);
    }, 120_000);

    it('leaves records open to read after a trial or a plan ends, and refuses every change', async () => {
      selfService();
      await enroll();
      const paidRules = operations.filter((candidate) => requires(candidate.rule)
        && candidate.rule.some((capability) => ['crm', 'estimates', 'invoices', 'manualPayments'].includes(capability))
        && candidate.rule.every((capability) => (launchSet as readonly string[]).includes(capability)));
      const reads = paidRules.filter((candidate) => candidate.kind === 'query');
      const writes = ['createContact', 'updateContact', 'createEstimate', 'updateEstimate', 'createInvoice', 'updateInvoice'].map(operation);
      expect(reads.length).toBeGreaterThan(20);
      for (const state of ['ended', 'cancelled', 'lapsed'] as const) {
        await setBilling(state);
        const refused: string[] = [];
        for (const read of reads) {
          if (['FEATURE_UNAVAILABLE', 'SUBSCRIPTION_REQUIRED'].includes(reasonOf(await run(read)) ?? '')) refused.push(read.name);
        }
        expect([state, refused]).toEqual([state, []]);
        for (const write of writes) {
          expect([state, write.name, reasonOf(await run(write))]).toEqual([state, write.name, 'SUBSCRIPTION_REQUIRED']);
        }
      }
      // A workspace that never had a plan or a trial is asked for one, as before.
      await setBilling('free');
      expect(reasonOf(await run(operation('estimates')))).toBe('SUBSCRIPTION_REQUIRED');
    }, 240_000);
  });

  describe('a capability that sends or spends', () => {
    beforeEach(everyPilotOn);

    it.each([...gated])('%s needs an enrollment and a card on file, on the server and in the worker predicate', async (capability) => {
      // A look at an email template is a mutation by form only. It stores and sends nothing.
      const writes = needing(capability, 'mutation').filter(({ kind, name }) => !onlyReads(kind, name));
      expect(writes.length).toBeGreaterThan(0);
      const probe = operation(probes[capability]);
      expect(writes).toContain(probe);

      const attempt = async (state: keyof typeof billing, enrolled: boolean) => {
        await setBilling(state);
        await enroll(...(enrolled ? [capability] : []));
        const reasons = new Set<string>();
        for (const write of writes) reasons.add(reasonOf(await run(write)) ?? 'answered');
        return {
          reasons: [...reasons].sort(),
          worker: await organizationEnabled(pool, fresh.org, capability),
          owner: enabled(await ownerState(), capability, { write: true }),
        };
      };
      const refused = { reasons: ['FEATURE_UNAVAILABLE'], worker: false, owner: false };

      // No card and no enrollment. A trial passes the plan guard, so the boundary is what refuses.
      const neither = await attempt('trial', false);
      expect(neither.worker).toBe(false);
      expect(neither.owner).toBe(false);
      expect(neither.reasons.filter((reason) => !['FEATURE_UNAVAILABLE', 'SUBSCRIPTION_REQUIRED'].includes(reason))).toEqual([]);
      // A card without an enrollment.
      expect(await attempt('card', false)).toEqual(refused);
      // An enrollment without a card. First where no plan guard objects, so the missing card is the only reason left.
      expect(await attempt('widestTrial', true)).toEqual(refused);
      expect(await attempt('noMethod', true)).toEqual(refused);
      expect(await attempt('stale', true)).toEqual(refused);
      expect(await attempt('future', true)).toEqual(refused);
      // Then the trial the product starts, a failed renewal, and the free plan.
      const onTrial = await attempt('trial', true);
      expect(onTrial.worker).toBe(false);
      expect(onTrial.owner).toBe(false);
      expect(onTrial.reasons.filter((reason) => !['FEATURE_UNAVAILABLE', 'SUBSCRIPTION_REQUIRED'].includes(reason))).toEqual([]);
      const lapsed = await attempt('lapsed', true);
      expect(lapsed.worker).toBe(false);
      expect(lapsed.owner).toBe(false);
      expect(lapsed.reasons).not.toContain('answered');
      const onFree = await attempt('free', true);
      expect(onFree.worker).toBe(false);
      expect(onFree.owner).toBe(false);
      expect(onFree.reasons.filter((reason) => !['FEATURE_UNAVAILABLE', 'SUBSCRIPTION_REQUIRED'].includes(reason))).toEqual([]);

      // Both. The probe gets past the boundary and the plan guard, and finds nothing to act on.
      await setBilling('card');
      await enroll(capability);
      expect(await organizationEnabled(pool, fresh.org, capability)).toBe(true);
      expect(enabled(await ownerState(), capability, { write: true })).toBe(true);
      const allowed = await run(probe);
      expect(['FEATURE_UNAVAILABLE', 'SUBSCRIPTION_REQUIRED']).not.toContain(reasonOf(allowed));
    }, 120_000);

    it('keeps sends for the people who run the organization', async () => {
      await setBilling('card');
      await enroll('estimateDelivery', 'connect');
      const send = operation('sendEstimate');
      expect(refusedByBoundary(await run(send, fresh.member))).toBe(true);
      expect(refusedByBoundary(await run(send, fresh.owner))).toBe(false);
      await pool.query(`UPDATE organization_members SET role = 'admin' WHERE organization_id = $1 AND user_id = $2`, [fresh.org, fresh.member.id]);
      expect(refusedByBoundary(await run(send, fresh.member))).toBe(false);
      // An admin asks a client for a card payment too. Whose Stripe account it goes to is the owner's alone.
      const collect = operation('createInvoicePaymentLink');
      expect(refusedByBoundary(await run(collect, fresh.member))).toBe(false);
      for (const mutation of ['startStripeConnect', 'disconnectStripe']) {
        expect(reasonOf(await gql(fresh.member, fresh.org, `mutation { ${mutation} }`))).toBe('OWNER_REQUIRED');
      }
      await pool.query(`UPDATE organization_members SET role = 'member' WHERE organization_id = $1 AND user_id = $2`, [fresh.org, fresh.member.id]);
      expect(refusedByBoundary(await run(collect, fresh.member))).toBe(true);
    });

    it('asks for the extra capability an argument brings in', async () => {
      await setBilling('card');
      await enroll('invoiceDelivery', 'messaging');
      const invoice = (link: boolean) => gql(fresh.owner, fresh.org, `mutation { sendInvoice(id: ${NOWHERE}, input: {
        idempotencyKey: "launch-probe", message: "Synthetic", subject: "Synthetic", includePaymentLink: ${link} }) { __typename } }`);
      expect(refusedByBoundary(await invoice(false))).toBe(false);
      expect(refusedByBoundary(await invoice(true))).toBe(true);
      const message = (channel: string) => gql(fresh.owner, fresh.org, `mutation { sendConversationMessage(
        conversationId: ${NOWHERE}, idempotencyKey: "launch-probe", input: { channel: "${channel}", content: "Synthetic" }) { __typename } }`);
      expect(refusedByBoundary(await message('email'))).toBe(false);
      expect(refusedByBoundary(await message('sms'))).toBe(true);
    });

    it('lets approval alone open checkout and the client work integration', async () => {
      expect([...approvalOnly].sort()).toEqual(['checkout', 'gleam']);
      await setBilling('free');
      await enroll();
      const buy = operation('createBillingCheckoutSession');
      expect(refusedByBoundary(await run(buy))).toBe(true);
      expect(await organizationEnabled(pool, fresh.org, 'checkout')).toBe(false);
      await enroll('checkout', 'gleam');
      // The purchase is refused later, on a plan that does not exist, never by the boundary.
      expect(refusedByBoundary(await run(buy))).toBe(false);
      expect(refusedByBoundary(await run(buy, fresh.member))).toBe(true);
      expect(await organizationEnabled(pool, fresh.org, 'checkout')).toBe(true);
      // The integration keeps the paid plan it needs today, and a trial is a paid plan.
      expect(await organizationEnabled(pool, fresh.org, 'gleam')).toBe(false);
      await setBilling('trial');
      expect(await organizationEnabled(pool, fresh.org, 'gleam')).toBe(true);
      expect(refusedByBoundary(await run(operation('createGleamPairing')))).toBe(false);
    });
  });

  describe('history, withdrawal and the off switch', () => {
    beforeEach(everyPilotOn);

    it('keeps records readable after an enrollment ends, and refuses new work', async () => {
      await setBilling('card');
      await enroll('campaigns');
      await pool.query('UPDATE launch_enrollments SET enabled = false WHERE organization_id = $1', [fresh.org]);
      expect(refusedByBoundary(await run(operation('campaigns')))).toBe(false);
      expect(refusedByBoundary(await run(operation('sendCampaign')))).toBe(true);
      expect(await organizationEnabled(pool, fresh.org, 'campaigns')).toBe(false);
      // An enrollment that has run past its expiry is over as well.
      await pool.query(
        `UPDATE launch_enrollments SET enabled = true, expires_at = NOW() - INTERVAL '1 minute' WHERE organization_id = $1`, [fresh.org],
      );
      expect(refusedByBoundary(await run(operation('sendCampaign')))).toBe(true);
      expect(await organizationEnabled(pool, fresh.org, 'campaigns')).toBe(false);
    });

    it('always lets an organization stop, withdraw or remove what it has', async () => {
      await setBilling('card');
      await enroll();
      for (const name of ['pauseCampaign', 'unscheduleCampaign', 'cancelSignatureDocument', 'deactivateWorkflow',
        'pauseRecurringInvoice', 'disconnectCalendar', 'cancelBooking', 'disableListSharing', 'refundPayment']) {
        expect([name, refusedByBoundary(await run(operation(name)))]).toEqual([name, false]);
      }
    });

    it('turns a capability off for every organization, existing ones included', async () => {
      const send = operation('sendCampaign');
      expect(refusedByBoundary(await run(send, existing.owner, existing.org))).toBe(false);
      expect(await organizationEnabled(pool, existing.org, 'campaigns')).toBe(true);
      configure({ ITEMIZE_DISABLED_CAPABILITIES: 'campaigns' });
      expect(refusedByBoundary(await run(send, existing.owner, existing.org))).toBe(true);
      expect(refusedByBoundary(await run(operation('campaigns'), existing.owner, existing.org))).toBe(false);
      expect(await organizationEnabled(pool, existing.org, 'campaigns')).toBe(false);
      const shown = (await gql(existing.owner, existing.org, '{ workspaceCapabilities }')).data?.workspaceCapabilities;
      expect(shown).not.toContain('campaigns');
      expect(shown).not.toContain('legacy');
    });
  });

  describe('an organization that predates the policy', () => {
    it.each([['with the launch values', launchValues], ['with nothing configured', {}]])('keeps what it had %s', async (_, values) => {
      reset(values);
      const shown = (await gql(existing.owner, existing.org, '{ workspaceCapabilities }')).data?.workspaceCapabilities as string[];
      expect(shown).toContain('legacy');
      // Buying follows the registration mode for everyone.
      const kept = capabilities.filter((capability) => capability !== 'checkout' || values === launchValues);
      expect(shown.filter((name) => (capabilities as readonly string[]).includes(name))).toEqual(kept);
      for (const capability of kept) {
        expect([capability, await organizationEnabled(pool, existing.org, capability)]).toEqual([capability, true]);
      }
      const refused: string[] = [];
      for (const candidate of operations.filter((each) => each.kind === 'query' && requires(each.rule))) {
        if (refusedByBoundary(await run(candidate, existing.owner, existing.org))) refused.push(candidate.name);
      }
      expect(refused).toEqual([]);
      for (const name of Object.values(probes)) {
        const body = await run(operation(name), existing.owner, existing.org);
        expect([name, refusedByBoundary(body)]).toEqual([name, false]);
      }
    }, 240_000);
  });

  describe('after a plan has ended', () => {
    type Role = 'owner' | 'admin' | 'member' | 'viewer';
    let old: { org: number } & Record<Role, Person>;
    beforeAll(async () => {
      const owner = await person('over-owner');
      const org = await organizationFor(owner, 'over', true);
      old = { org, owner, admin: await person('over-admin'), member: await person('over-member'), viewer: await person('over-viewer') };
      for (const role of ['admin', 'member', 'viewer'] as const) await join(org, old[role], role);
      for (const id of [org, fresh.org]) {
        await pool.query(`INSERT INTO chat_widgets (organization_id, name, widget_key) VALUES ($1, 'Over', $2)
          ON CONFLICT (organization_id) DO UPDATE SET is_active = TRUE`, [id, `cw_${randomBytes(16).toString('hex')}`]);
      }
    });
    afterAll(async () => {
      await pool.query('DELETE FROM chat_widgets WHERE organization_id = ANY($1::int[])', [[old.org, fresh.org]]);
      await pool.query('DELETE FROM pages WHERE organization_id = ANY($1::int[])', [[old.org, fresh.org]]);
    });
    beforeEach(async () => { everyPilotOn(); await enroll(); });
    // The last one is how the signature tools ask for a plan themselves.
    const byPlan = (body: Body) =>
      ['SUBSCRIPTION_REQUIRED', 'FEATURE_UNAVAILABLE', 'FEATURE_NOT_AVAILABLE'].includes(reasonOf(body) ?? '');

    it('opens everything that was made, except the messages that came with Studio', async () => {
      await setBilling('cancelled', old.org);
      const closed: string[] = [];
      for (const read of operations.filter(({ kind, name, needsPlan }) => onlyReads(kind, name) && needsPlan)) {
        if (byPlan(await run(read, old.owner, old.org))) closed.push(read.name);
      }
      expect(closed.sort()).toEqual([
        // A look at an email before it goes out. Nothing goes out any more.
        'previewSignatureEmail', 'socialAnalytics', 'socialChannels', 'socialConversation', 'socialConversations',
      ]);
    }, 120_000);

    it.each([
      ['a workspace older than the policy', 'lapsed'], ['a workspace older than the policy', 'cancelled'],
      ['a newer one', 'ended'], ['a newer one', 'cancelled'],
    ] as const)('stops, and does nothing else, in %s: %s', async (which, state) => {
      const [who, org] = which === 'a newer one' ? [fresh.owner, fresh.org] : [old.owner, old.org];
      await setBilling(state, org);
      const answered: string[] = [];
      for (const change of operations.filter(({ kind, name, needsPlan }) => !onlyReads(kind, name) && needsPlan)) {
        if (!byPlan(await run(change, who, org))) answered.push(change.name);
      }
      expect(answered.sort()).toEqual(operations.filter(({ name }) => allowedAfterPlan(name)).map(({ name }) => name).sort());
      expect(answered).toHaveLength(13);
    }, 240_000);

    it('switches the chat window off and takes a page offline, for whoever may switch them on', async () => {
      const live = async (org: number) => (await pool.query<{ on: boolean }>(
        'SELECT is_active AS on FROM chat_widgets WHERE organization_id = $1', [org])).rows[0].on;
      const page = async (org: number) => Number((await pool.query<{ id: string }>(
        `INSERT INTO pages (organization_id, name, slug, status, published_at) VALUES ($1, 'Over', $2, 'published', NOW()) RETURNING id`,
        [org, `over-${randomUUID()}`])).rows[0].id);
      const chat = (input: string) => `mutation { updateChatWidget(input: {${input}}) { isActive } }`;
      const site = (id: number, input: string) => `mutation { updateLandingPage(id: ${id}, input: {${input}}) { status } }`;
      await setBilling('lapsed', old.org);
      await setBilling('ended');

      for (const [org, people] of [[old.org, [old.owner, old.admin, old.member]], [fresh.org, [fresh.owner]]] as const) {
        const id = await page(org);
        for (const input of ['isActive: true', 'isActive: false, welcomeTitle: "Hi"', 'welcomeTitle: "Hi"']) {
          expect(byPlan(await gql(people[0], org, chat(input)))).toBe(true);
        }
        for (const input of ['status: "published"', 'status: "draft", name: "New"', 'name: "New"']) {
          expect(byPlan(await gql(people[0], org, site(id, input)))).toBe(true);
        }
        expect(await live(org)).toBe(true);
        for (const who of people) {
          await pool.query('UPDATE chat_widgets SET is_active = TRUE WHERE organization_id = $1', [org]);
          expect((await gql(who, org, chat('isActive: false'))).data).toEqual({ updateChatWidget: { isActive: false } });
          await pool.query(`UPDATE pages SET status = 'published' WHERE id = $1`, [id]);
          expect((await gql(who, org, site(id, 'status: "draft"'))).data).toEqual({ updateLandingPage: { status: 'draft' } });
        }
      }

      // In a newer workspace the owner and admins run the chat window, with a plan and without one.
      await pool.query('UPDATE chat_widgets SET is_active = TRUE WHERE organization_id = $1', [fresh.org]);
      expect(byPlan(await gql(fresh.member, fresh.org, chat('isActive: false')))).toBe(true);
      expect(refusedToReadOnly(await gql(old.viewer, old.org, chat('isActive: false')))).toBe(true);
      expect(refusedToReadOnly(await gql(fresh.viewer, fresh.org, chat('isActive: false')))).toBe(true);
      expect(await live(fresh.org)).toBe(true);
    });

    it('lets a client pay an invoice they were sent, until card payments are off for everyone', async () => {
      await pool.query(`INSERT INTO payment_settings (organization_id, stripe_account_id, stripe_connected)
        VALUES ($1, 'acct_AfterThePlan', TRUE) ON CONFLICT (organization_id)
        DO UPDATE SET stripe_account_id = EXCLUDED.stripe_account_id, stripe_connected = TRUE`, [fresh.org]);
      const invoiceId = Number((await pool.query<{ id: string }>(
        `INSERT INTO invoices (organization_id, invoice_number, customer_name, subtotal, total, amount_paid, amount_due,
           currency, status, issue_date, due_date, sent_at, created_by)
         VALUES ($1, $2, 'Dana Reyes', 90, 90, 0, 90, 'USD', 'sent', CURRENT_DATE, CURRENT_DATE + 14, NOW(), $3) RETURNING id`,
        [fresh.org, `OVER-${randomUUID().slice(0, 8)}`, fresh.owner.id])).rows[0].id);
      await setBilling('card');
      const { url } = await app.get(InvoicePaymentPageService, { strict: false }).issue({
        organizationId: fresh.org, invoiceId, deliveryId: null, requestKey: `over:${invoiceId}`, amountDue: '90.00', currency: 'USD',
      });
      const state = async () => {
        const answer = await fetch(`${baseUrl}/api/public/invoice-pages/${url.split('/pay/')[1]}`);
        return ((await answer.json()) as { data: { state: string } }).data.state;
      };
      try {
        expect(await state()).toBe('due');
        for (const billingState of ['ended', 'cancelled', 'lapsed', 'stale'] as const) {
          await setBilling(billingState);
          expect([billingState, await state()]).toEqual([billingState, 'due']);
        }
        configure({ ITEMIZE_DISABLED_CAPABILITIES: 'connect' });
        expect(await state()).toBe('due_no_card');
        configure({ ITEMIZE_DISABLED_CAPABILITIES: '' });
        await pool.query('UPDATE payment_settings SET stripe_connected = FALSE WHERE organization_id = $1', [fresh.org]);
        expect(await state()).toBe('due_no_card');
      } finally {
        configure({ ITEMIZE_DISABLED_CAPABILITIES: '' });
        await pool.query('DELETE FROM invoices WHERE id = $1', [invoiceId]);
        await pool.query('DELETE FROM payment_settings WHERE organization_id = $1', [fresh.org]);
      }
    });

    it('keeps a viewer to reading, whatever may be stopped', async () => {
      await setBilling('lapsed', old.org);
      for (const change of operations.filter(({ name }) => allowedAfterPlan(name))) {
        expect([change.name, refusedToReadOnly(await run(change, old.viewer, old.org))]).toEqual([change.name, true]);
      }
    });
  });

  describe('a member who may only look', () => {
    type Role = 'owner' | 'admin' | 'member' | 'viewer';
    let old: { org: number } & Record<Role, Person>;

    beforeAll(async () => {
      const owner = await person('look-owner');
      const org = await organizationFor(owner, 'look', true);
      old = { org, owner, admin: await person('look-admin'), member: await person('look-member'), viewer: await person('look-viewer') };
      for (const role of ['admin', 'member', 'viewer'] as const) await join(org, old[role], role);
    });
    beforeEach(async () => {
      everyPilotOn();
      await enroll(...pilots);
      await setBilling('card');
      await setBilling('card', old.org);
    });

    /** The changes of a workspace, by whether this person is told that they may only look. */
    const changes = async (who: Person, organizationId: number) => {
      const told = { refused: [] as string[], let: [] as string[] };
      for (const candidate of operations.filter(({ kind, inWorkspace }) => kind === 'mutation' && inWorkspace)) {
        // Let through, these go on to Stripe.
        if (['BillingResolver', 'StripeConnectResolver'].includes(candidate.resolver) && who !== old.viewer && who !== fresh.viewer) continue;
        told[refusedToReadOnly(await run(candidate, who, organizationId)) ? 'refused' : 'let'].push(candidate.name);
      }
      return told;
    };

    it.each([
      ['a workspace older than the policy', 'card'], ['one whose plan has ended', 'lapsed'], ['a new one with everything open', 'new'],
    ] as const)('changes nothing in %s', async (_, where) => {
      if (where === 'lapsed') await setBilling('lapsed', old.org);
      const told = await (where === 'new' ? changes(fresh.viewer, fresh.org) : changes(old.viewer, old.org));
      expect(told.let.sort()).toEqual([...OPEN_TO_VIEWER].sort());
      expect(told.refused.length).toBeGreaterThan(150);
    }, 240_000);

    it.each(['owner', 'admin', 'member'] as const)('is never mistaken for the %s', async (role) => {
      expect((await changes(old[role], old.org)).refused).toEqual([]);
    }, 240_000);

    it('reads everything the others read', async () => {
      const refused: string[] = [];
      for (const read of operations.filter(({ kind, inWorkspace }) => kind === 'query' && inWorkspace)) {
        if (refusedToReadOnly(await run(read, old.viewer, old.org))) refused.push(read.name);
      }
      expect(refused).toEqual([]);
    }, 240_000);

    it('cannot remove a record that is there, and its owner still can', async () => {
      const { rows: [contact] } = await pool.query<{ id: number }>(
        `INSERT INTO contacts (organization_id, first_name, status) VALUES ($1, 'Kept', 'active') RETURNING id`, [old.org],
      );
      const remove = `mutation { deleteContact(id: ${contact.id}) { __typename } }`;
      const there = async () => (await pool.query('SELECT 1 FROM contacts WHERE id = $1', [contact.id])).rows.length;
      expect(refusedToReadOnly(await gql(old.viewer, old.org, remove))).toBe(true);
      expect(await there()).toBe(1);
      expect((await gql(old.owner, old.org, remove)).errors).toBeUndefined();
      expect(await there()).toBe(0);
    });

    it('is told so when the role changes, on the very next request', async () => {
      const change = operation('updateContact');
      const become = (role: Role) => pool.query(
        'UPDATE organization_members SET role = $3 WHERE organization_id = $1 AND user_id = $2', [old.org, old.member.id, role],
      );
      expect(refusedToReadOnly(await run(change, old.member, old.org))).toBe(false);
      await become('viewer');
      expect(refusedToReadOnly(await run(change, old.member, old.org))).toBe(true);
      await become('member');
      expect(refusedToReadOnly(await run(change, old.member, old.org))).toBe(false);
    });

    it('uploads and connects nothing outside GraphQL, and still exports', async () => {
      const call = async (verb: 'get' | 'post', route: string, who: Person) => {
        const sent = request(app.getHttpServer())[verb](route)
          .set({ Cookie: `itemize_auth=${who.token}; csrf-token=launch`, 'x-csrf-token': 'launch', 'x-organization-id': String(old.org) });
        const answer = await (verb === 'post' ? sent.send({}) : sent);
        return answer.body?.reason === 'READ_ONLY_MEMBER' ? 'refused' : answer.status;
      };
      const writes = [
        ['post', '/api/contacts/import/csv'], ['post', '/api/invoices/settings/logo'], ['post', `/api/invoices/businesses/${NOWHERE}/logo`],
        ['post', '/api/signatures/documents/upload'], ['post', '/api/signatures/templates/upload'],
        ['get', '/api/calendar-integrations/google/auth'], ['get', '/api/social/connect/facebook'],
      ] as const;
      for (const [verb, route] of writes) {
        expect([route, await call(verb, route, old.viewer)]).toEqual([route, 'refused']);
        expect([route, await call(verb, route, old.member)]).not.toEqual([route, 'refused']);
      }
      expect(await call('get', '/api/contacts/export/csv', old.viewer)).toBe(200);
      expect(await call('get', `/api/invoices/${NOWHERE}/pdf`, old.viewer)).toBe(404);
    });
  });

  describe('workers and public routes', () => {
    beforeEach(everyPilotOn);

    it('claims an automation step only for an enrolled organization with a card, and a booking notice regardless', async () => {
      const queue = app.get(WorkflowSideEffectJobsRepository);
      const queued = async (key: string, effect: 'email' | 'sms') => Number((await pool.query<{ id: string }>(
        `INSERT INTO workflow_side_effect_outbox (idempotency_key, organization_id, enrollment_run_at, effect_type, payload)
         VALUES ($1, $2, CURRENT_TIMESTAMP, $3, '{}'::jsonb) RETURNING id`, [`${key}-${randomUUID()}`, fresh.org, effect],
      )).rows[0].id);
      const claimed = async (id: number) => Boolean(await queue.claim(60, id));

      await setBilling('card');
      await enroll();
      expect(await claimed(await queued('workflow-step', 'email'))).toBe(false);
      // Promised to someone who booked, so it is delivered without an enrollment.
      expect(await claimed(await queued('booking-notification:launch', 'email'))).toBe(true);
      expect(await claimed(await queued('form-submission-launch-notify', 'email'))).toBe(true);

      await enroll('workflows');
      const step = await queued('workflow-step', 'email');
      const text = await queued('workflow-step', 'sms');
      await setBilling('trial');
      expect(await claimed(step)).toBe(false);
      await setBilling('card');
      expect(await claimed(step)).toBe(true);
      // A text message step needs the SMS capability as well.
      expect(await claimed(text)).toBe(false);
      await enroll('workflows', 'sms');
      expect(await claimed(text)).toBe(true);

      // Nothing is claimed for an organization with no paid plan, as before.
      await setBilling('free');
      expect(await claimed(await queued('booking-notification:launch', 'email'))).toBe(false);
      // Except for whoever has an appointment that was called off: they would still come.
      await setBilling('ended');
      expect(await claimed(await queued('booking-notification:confirmed:1', 'email'))).toBe(false);
      expect(await claimed(await queued('booking-notification:cancelled:1', 'email'))).toBe(true);
    });

    it('sends a waiting invoice email with a pay button also when card payments have closed for the workspace since', async () => {
      await setBilling('card');
      await enroll('invoiceDelivery');
      const invoiceId = Number((await pool.query<{ id: string }>(
        `INSERT INTO invoices (organization_id, invoice_number, customer_name, customer_email, subtotal, total, amount_paid, amount_due,
           currency, status, issue_date, due_date, created_by)
         VALUES ($1, $2, 'Dana Reyes', 'dana@test.itemize', 90, 90, 0, 90, 'USD', 'draft', CURRENT_DATE, CURRENT_DATE + 14, $3) RETURNING id`,
        [fresh.org, `WAIT-${randomUUID().slice(0, 8)}`, fresh.owner.id])).rows[0].id);
      const deliveryId = Number((await pool.query<{ id: string }>(
        `INSERT INTO invoice_email_deliveries (organization_id, invoice_id, idempotency_key, recipient_email, subject, payload, status, next_attempt_at)
         VALUES ($1, $2, $3, 'dana@test.itemize', 'Invoice', '{"includePaymentLink": true}', 'retry', to_timestamp(0)) RETURNING id`,
        [fresh.org, invoiceId, randomUUID()])).rows[0].id);
      const emails = app.get(InvoicesRepository, { strict: false });
      const due = async () => (await emails.dueEmailDeliveryIds(100)).some(({ id }) => id === deliveryId);
      try {
        // The off switch holds it: with card payments off for everyone nobody gets a button.
        configure({ ITEMIZE_DISABLED_CAPABILITIES: 'connect' });
        expect(await due()).toBe(false);
        configure({ ITEMIZE_DISABLED_CAPABILITIES: '' });
        expect(await due()).toBe(true);
        expect(await emails.claimEmailDelivery(fresh.org, deliveryId)).not.toBeNull();
      } finally {
        configure({ ITEMIZE_DISABLED_CAPABILITIES: '' });
        await pool.query('DELETE FROM invoice_email_deliveries WHERE id = $1', [deliveryId]);
        await pool.query('DELETE FROM invoices WHERE id = $1', [invoiceId]);
      }
    });

    it('publishes a chat widget and a booking page only with both', async () => {
      const widget = `cw_${randomBytes(16).toString('hex')}`;
      await pool.query(`INSERT INTO chat_widgets (organization_id, name, widget_key) VALUES ($1, 'Launch widget', $2)`, [fresh.org, widget]);
      const calendar = `launch-${suffix}`;
      await pool.query(
        `INSERT INTO calendars (organization_id, name, slug, timezone, duration_minutes, min_notice_hours,
           max_future_days, assigned_to, created_by, is_active)
         VALUES ($1, 'Launch calendar', $2, 'UTC', 30, 0, 365, $3, $3, TRUE)`, [fresh.org, calendar, fresh.owner.id],
      );
      const status = async () => [
        (await request(app.getHttpServer()).get(`/api/chat-widget/public/config/${widget}`)).status,
        (await request(app.getHttpServer()).get(`/api/bookings/public/book/${calendar}`)).status,
      ];

      await setBilling('trial');
      await enroll();
      expect(await status()).toEqual([404, 404]);
      await setBilling('card');
      expect(await status()).toEqual([404, 404]);
      await setBilling('trial');
      await enroll('chat', 'booking');
      expect(await status()).toEqual([404, 404]);
      await setBilling('card');
      expect(await status()).toEqual([200, 200]);
      configure({ ITEMIZE_DISABLED_CAPABILITIES: 'chat' });
      expect(await status()).toEqual([404, 200]);
    });

    it('serves a shared link while its owner belongs to an organization that may share', async () => {
      const share = async (owner: Person) => {
        const token = randomUUID();
        await pool.query(
          `INSERT INTO lists (user_id, title, category, items, share_token, is_public, shared_at)
           VALUES ($1, 'Launch list', 'General', '[]'::jsonb, $2, TRUE, CURRENT_TIMESTAMP)`, [owner.id, token],
        );
        return token;
      };
      const newer = await share(fresh.owner);
      const older = await share(existing.owner);
      const status = async (token: string) => (await request(app.getHttpServer()).get(`/api/shared/list/${token}`)).status;

      await setBilling('free');
      await enroll();
      expect([await status(newer), await status(older)]).toEqual([404, 200]);
      // Sharing neither sends nor spends, so approval is enough and no card is needed.
      await enroll('sharing');
      expect(await status(newer)).toBe(200);
      configure({ ITEMIZE_DISABLED_CAPABILITIES: 'sharing' });
      expect([await status(newer), await status(older)]).toEqual([404, 404]);
    });

    it('applies the boundary to session routes outside GraphQL', async () => {
      await setBilling('trial');
      await enroll();
      const as = (who: Person, organizationId: number) => ({
        Cookie: `itemize_auth=${who.token}; csrf-token=launch`, 'x-csrf-token': 'launch', 'x-organization-id': String(organizationId),
      });
      const exported = await request(app.getHttpServer()).get('/api/contacts/export/csv').set(as(fresh.owner, fresh.org));
      expect(exported.status).toBe(200);
      const imported = await request(app.getHttpServer()).post('/api/contacts/import/csv').set(as(fresh.owner, fresh.org)).send({});
      expect(imported.status).toBe(403);
      expect(imported.body.message).toBe('This feature is unavailable for this workspace.');
      const kept = await request(app.getHttpServer()).post('/api/contacts/import/csv').set(as(existing.owner, existing.org)).send({});
      expect(kept.status).not.toBe(403);
    });

    it('joins an organization room and a shared room by the same rule', async () => {
      const connect = async (who: Person) => {
        const socket = createClient(baseUrl, { transports: ['websocket'], forceNew: true, extraHeaders: { Cookie: `itemize_auth=${who.token}` } });
        sockets.push(socket);
        await new Promise<void>((resolve, reject) => {
          socket.once('connect', () => resolve());
          socket.once('connect_error', reject);
        });
        return socket;
      };
      const outcome = (socket: ClientSocket, event: string, payload: unknown, joined: string) => new Promise<string>((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error(`No answer to ${event}`)), 5000);
        const settle = (value: string) => { clearTimeout(timer); socket.off(joined); socket.off('realtimeError'); resolve(value); };
        socket.once(joined, () => settle('joined'));
        socket.once('realtimeError', (error: { code: string }) => settle(error.code));
        socket.emit(event, payload);
      });

      await setBilling('card');
      await enroll('chat');
      const newer = await connect(fresh.owner);
      const older = await connect(existing.owner);
      expect(await outcome(newer, 'joinOrgChat', { organizationId: fresh.org }, 'joinedOrgChat')).toBe('joined');
      // Enrolled in chat, not in social.
      expect(await outcome(newer, 'joinOrgSocial', { organizationId: fresh.org }, 'joinedOrgSocial')).toBe('FORBIDDEN');
      expect(await outcome(older, 'joinOrgSocial', { organizationId: existing.org }, 'joinedOrgSocial')).toBe('joined');
      await enroll();
      expect(await outcome(newer, 'joinOrgChat', { organizationId: fresh.org }, 'joinedOrgChat')).toBe('FORBIDDEN');

      const token = randomUUID();
      await pool.query(
        `INSERT INTO lists (user_id, title, category, items, share_token, is_public, shared_at)
         VALUES ($1, 'Launch live list', 'General', '[]'::jsonb, $2, TRUE, CURRENT_TIMESTAMP)`, [fresh.owner.id, token],
      );
      expect(await outcome(older, 'joinSharedList', token, 'joinedSharedList')).toBe('INVALID_CAPABILITY');
      await enroll('sharing');
      expect(await outcome(older, 'joinSharedList', token, 'joinedSharedList')).toBe('joined');
    });
  });

  describe('the public assistant', () => {
    it('stays off when one organization is enrolled in the workspace assistant', async () => {
      reset(launchValues, readiness, { ITEMIZE_ENABLED_PILOTS: 'ai', ITEMIZE_OPERATOR_AVAILABLE: 'true' });
      await setBilling('card');
      await enroll('ai');
      expect(refusedByBoundary(await run(operation('noteSuggestions')))).toBe(false);
      expect(reasonOf(await gql(null, null, '{ marketingChatToken { token } }'))).toBe('FEATURE_UNAVAILABLE');
      expect(refusedByBoundary(await gql(null, null, documentOf(operation('marketingChatAsk'), fresh.org)))).toBe(true);
    });

    it('is switched on only by its own name', async () => {
      reset(launchValues, readiness, { ITEMIZE_ENABLED_PILOTS: 'visitorAssistant', ITEMIZE_OPERATOR_AVAILABLE: 'true' });
      const issued = await gql(null, null, '{ marketingChatToken { token } }');
      expect(issued.errors).toBeUndefined();
      expect(typeof issued.data?.marketingChatToken.token).toBe('string');
      // And the workspace assistant does not come with it.
      await setBilling('card');
      await enroll('ai');
      expect(refusedByBoundary(await run(operation('noteSuggestions')))).toBe(true);
    });
  });

  describe('enrollment by an operator', () => {
    const enrollment = (who: Person, capability: string, reason: string, on = true) => gql(who, null, `mutation {
      setAdminLaunchEnrollment(input: { organizationId: ${fresh.org}, capability: "${capability}", enabled: ${on}, reason: "${reason}" }) {
        organizationId grandfathered enrollments { capability enabled active reason } } }`);

    beforeEach(async () => {
      everyPilotOn();
      await setBilling('card');
      await enroll();
    });

    beforeEach(() => { process.env.ITEMIZE_LAUNCH_APPROVER_USER_ID = String(admin.id); });

    it('rejects undesignated grants and renewals, while a second MFA administrator can withdraw', async () => {
      const responder = await person('responder', 'ADMIN');
      const sid = randomUUID();
      await pool.query('INSERT INTO admin_mfa(user_id,enabled_at) VALUES ($1,NOW())', [responder.id]);
      await pool.query(`INSERT INTO auth_sessions(id,user_id,expires_at,admin_verified_at)
        VALUES ($1,$2,NOW()+INTERVAL '1 hour',NOW())`, [sid, responder.id]);
      responder.token = await jwt.signAsync({ id: responder.id, sid }, { secret: process.env.JWT_SECRET, expiresIn: '30m' });
      const change = (who: Person, grant = true) => enrollment(who, 'checkout', 'Review workspace access', grant);
      delete process.env.ITEMIZE_LAUNCH_APPROVER_USER_ID;
      expect((await change(admin)).errors?.[0]?.extensions?.code).toBe('FORBIDDEN');
      process.env.ITEMIZE_LAUNCH_APPROVER_USER_ID = String(admin.id);
      expect((await change(responder)).errors?.[0]?.extensions?.code).toBe('FORBIDDEN');
      expect((await change(admin)).errors).toBeUndefined();
      expect((await change(responder)).errors?.[0]?.extensions?.code).toBe('FORBIDDEN');
      expect((await change(responder, false)).errors).toBeUndefined();
      const audit = await pool.query(`SELECT enabled, actor_user_id FROM launch_enrollment_audit
        WHERE organization_id=$1 AND capability='checkout' ORDER BY id`, [fresh.org]);
      expect(audit.rows).toEqual([{ enabled: true, actor_user_id: admin.id }, { enabled: false, actor_user_id: responder.id }]);
    });

    it('belongs to a platform administrator, never to the workspace owner', async () => {
      const refused = await enrollment(fresh.owner, 'estimateDelivery', 'Owner tries to enroll their own organization');
      expect(refused.errors?.[0]?.extensions?.code).toBe('FORBIDDEN');
      expect((await pool.query('SELECT 1 FROM launch_enrollments WHERE organization_id = $1', [fresh.org])).rows).toHaveLength(0);
      expect(refusedByBoundary(await run(operation('sendEstimate')))).toBe(true);
    });

    it('opens one pilot for one organization, and records who did it and why', async () => {
      const reason = 'Assisted first paying client';
      const granted = await enrollment(admin, 'estimateDelivery', reason);
      expect(granted.errors).toBeUndefined();
      expect(granted.data?.setAdminLaunchEnrollment).toEqual({
        organizationId: fresh.org, grandfathered: false,
        enrollments: [{ capability: 'estimateDelivery', enabled: true, active: true, reason }],
      });
      expect(refusedByBoundary(await run(operation('sendEstimate')))).toBe(false);
      expect(refusedByBoundary(await run(operation('retryInvoiceDelivery')))).toBe(true);

      const withdrawn = await enrollment(admin, 'estimateDelivery', 'Pilot ended at the client request', false);
      expect(withdrawn.data?.setAdminLaunchEnrollment.enrollments).toEqual([
        { capability: 'estimateDelivery', enabled: false, active: false, reason: 'Pilot ended at the client request' },
      ]);
      expect(refusedByBoundary(await run(operation('sendEstimate')))).toBe(true);
      const audit = await pool.query(
        `SELECT capability, enabled, reason, actor_user_id FROM launch_enrollment_audit WHERE organization_id = $1 AND capability='estimateDelivery' ORDER BY id`, [fresh.org],
      );
      expect(audit.rows).toEqual([
        { capability: 'estimateDelivery', enabled: true, reason, actor_user_id: admin.id },
        { capability: 'estimateDelivery', enabled: false, reason: 'Pilot ended at the client request', actor_user_id: admin.id },
      ]);
    });

    it('finds a workspace by id, name or member email, with what an enrollment would still be waiting for', async () => {
      const find = (who: Person, search: string) => gql(who, null, `{ adminLaunchOrganizations(search: ${JSON.stringify(search)}) {
        organizationId name ownerEmail grandfathered plan subscriptionStatus cardOnFile enrollments { capability active } } }`);
      const found = { organizationId: fresh.org, name: 'Launch fresh', ownerEmail: fresh.owner.email, grandfathered: false };

      expect((await find(fresh.owner, fresh.owner.email)).errors?.[0]?.extensions?.code).toBe('FORBIDDEN');
      expect((await find(admin, fresh.owner.email)).data?.adminLaunchOrganizations).toEqual([
        { ...found, plan: 'unlimited', subscriptionStatus: 'active', cardOnFile: true, enrollments: [] },
      ]);
      // A member's address finds the organization too, and a trial is not a card.
      await setBilling('trial');
      await enroll('estimateDelivery');
      expect((await find(admin, fresh.viewer.email)).data?.adminLaunchOrganizations).toEqual([
        { ...found, plan: 'starter', subscriptionStatus: 'trialing', cardOnFile: false,
          enrollments: [{ capability: 'estimateDelivery', active: true }] },
      ]);
      expect((await find(admin, String(fresh.org))).data?.adminLaunchOrganizations[0]).toMatchObject(found);
      const older = (await find(admin, `launch-existing-${suffix}`)).data?.adminLaunchOrganizations;
      expect(older).toEqual([expect.objectContaining({ organizationId: existing.org, grandfathered: true, cardOnFile: true })]);
      // A wildcard is text, not a pattern.
      expect((await find(admin, '%_%')).data?.adminLaunchOrganizations).toEqual([]);
      expect((await find(admin, 'x')).errors?.[0]?.extensions?.code).toBe('BAD_USER_INPUT');
    });

    it('shows the operator what this environment offers, and nothing secret', async () => {
      const environment = (who: Person) => gql(who, null, `{ adminLaunchEnvironment {
        signupMode preserving defaultSet disabled operatorAvailable visitorAssistant pilots { capability open ready needsCard } } }`);
      expect((await environment(fresh.owner)).errors?.[0]?.extensions?.code).toBe('FORBIDDEN');

      reset(launchValues, readiness, { ITEMIZE_ENABLED_PILOTS: 'checkout,estimateDelivery', ITEMIZE_OPERATOR_AVAILABLE: 'true',
        ITEMIZE_INVITE_EMAIL_SHA256: createHash('sha256').update('someone@example.invalid').digest('hex') });
      const shown = (await environment(admin)).data?.adminLaunchEnvironment;
      expect(shown).toMatchObject({
        signupMode: 'open', preserving: false, defaultSet: [...launchSet], disabled: [], operatorAvailable: true, visitorAssistant: false,
      });
      expect(shown.pilots.filter((pilot: { open: boolean }) => pilot.open).map((pilot: { capability: string }) => pilot.capability))
        .toEqual(['estimateDelivery', 'checkout']);
      expect(shown.pilots).toContainEqual({ capability: 'estimateDelivery', open: true, ready: true, needsCard: true });
      expect(JSON.stringify(shown)).not.toMatch(/[a-f0-9]{64}/);
    });

    it('enrolls pilots only, and needs a reason', async () => {
      expect((await enrollment(admin, 'invoices', 'The launch set is not enrolled')).errors?.[0]?.extensions?.code).toBe('BAD_USER_INPUT');
      expect((await enrollment(admin, 'visitorAssistant', 'No organization owns the public assistant')).errors?.[0]?.extensions?.code).toBe('BAD_USER_INPUT');
      expect((await enrollment(admin, 'campaigns', 'short')).errors?.[0]?.extensions?.code).toBe('BAD_USER_INPUT');
      expect((await pool.query('SELECT 1 FROM launch_enrollments WHERE organization_id = $1', [fresh.org])).rows).toHaveLength(0);
    });
  });

  it('never tried to reach a provider', () => {
    expect(blocked).toEqual([]);
  });
});
