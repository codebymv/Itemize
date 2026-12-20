'use strict';

/**
 * Synthetic tenants, written straight into the database. Each tenant is one
 * organization with one verified owner, in the state the product gives an
 * organization that signs up for a trial (AuthRepository.ensurePersonalOrganization
 * with SignupMode.TRIAL), created after the launch policy so it is not grandfathered.
 *
 * The owner is signed in the way SessionService.createSession signs a person
 * in: a row in auth_sessions and an access token that carries its id. Every
 * request therefore pays the session lookup that a real request pays.
 */
const { createHmac, randomBytes, randomUUID } = require('node:crypto');

/** What a trial signup gives an organization. */
const TRIAL = {
  plan: 'starter',
  subscription_status: 'trialing',
  trial_days: 14,
  emails_limit: 1000,
  sms_limit: 500,
  api_calls_limit: 0,
  contacts_limit: 5000,
  users_limit: 3,
  workflows_limit: 5,
  landing_pages_limit: 10,
  forms_limit: 10,
  calendars_limit: 3,
};

const encode = (value) => Buffer.from(JSON.stringify(value)).toString('base64url');

/** An HS256 token with the claims of SessionService.signAccessToken. */
function accessToken(secret, claims, lifetimeSeconds) {
  const issued = Math.floor(Date.now() / 1000);
  const body = `${encode({ alg: 'HS256', typ: 'JWT' })}.${encode({ ...claims, iat: issued, exp: issued + lifetimeSeconds })}`;
  return `${body}.${createHmac('sha256', secret).update(body).digest('base64url')}`;
}

async function seedTenants(pool, { count, jwtSecret, tokenLifetimeSeconds }) {
  const run = randomBytes(4).toString('hex');
  const tenants = [];
  for (let index = 1; index <= count; index += 1) {
    const name = `Capacity Tenant ${index}`;
    const email = `capacity-${run}-${index}@example.invalid`;
    const sessionId = randomUUID();
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      const { rows: [user] } = await client.query(
        `INSERT INTO users (email, name, provider, email_verified) VALUES ($1, $2, 'email', true) RETURNING id`,
        [email, name],
      );
      const { rows: [organization] } = await client.query(
        `INSERT INTO organizations (
           name, slug, settings, plan, subscription_status, trial_started_at, trial_ends_at,
           emails_limit, sms_limit, api_calls_limit, contacts_limit, users_limit, workflows_limit,
           landing_pages_limit, forms_limit, calendars_limit, launch_legacy
         ) VALUES (
           $1, $2, '{"personal": true}'::jsonb, $3, $4, NOW(), NOW() + make_interval(days => $5),
           $6, $7, $8, $9, $10, $11, $12, $13, $14, false
         ) RETURNING id`,
        [
          `${name}'s Organization`, `capacity-${run}-${index}`, TRIAL.plan, TRIAL.subscription_status,
          TRIAL.trial_days, TRIAL.emails_limit, TRIAL.sms_limit, TRIAL.api_calls_limit, TRIAL.contacts_limit,
          TRIAL.users_limit, TRIAL.workflows_limit, TRIAL.landing_pages_limit, TRIAL.forms_limit,
          TRIAL.calendars_limit,
        ],
      );
      await client.query(
        `INSERT INTO organization_members (organization_id, user_id, role, joined_at) VALUES ($1, $2, 'owner', NOW())`,
        [organization.id, user.id],
      );
      await client.query('UPDATE users SET default_organization_id = $1 WHERE id = $2', [organization.id, user.id]);
      await client.query(
        `INSERT INTO auth_sessions (id, user_id, expires_at) VALUES ($1, $2, CURRENT_TIMESTAMP + INTERVAL '30 days')`,
        [sessionId, user.id],
      );
      await client.query('COMMIT');
      tenants.push({
        index,
        userId: Number(user.id),
        organizationId: Number(organization.id),
        token: accessToken(jwtSecret, { id: Number(user.id), email, name, sid: sessionId }, tokenLifetimeSeconds),
        csrf: randomBytes(32).toString('base64url'),
        // A client address of its own, from the range reserved for documentation. Nothing connects to it.
        address: `198.51.100.${index}`,
      });
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    } finally {
      client.release();
    }
  }
  return tenants;
}

module.exports = { TRIAL, seedTenants };
