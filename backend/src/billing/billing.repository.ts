import { emailUsageSql, lockEmailUsage } from './email-allowance';
import { Inject, Injectable } from '@nestjs/common';
import { Pool, PoolClient } from 'pg';
import { PG_POOL } from '../database/database.module';
import { BillingPlanId, BillingPeriod } from './billing.constants';
import { BillingSubscription } from './stripe-billing.provider';

export type BillingStatusRow = {
  plan: string | null;
  subscription_status: string | null;
  billing_period: string | null;
  billing_period_start: Date | null;
  billing_period_end: Date | null;
  stripe_customer_id: string | null;
  stripe_subscription_id: string | null;
  emails_used: number | null;
  emails_limit: number | null;
  sms_used: number | null;
  sms_limit: number | null;
  api_calls_used: number | null;
  api_calls_limit: number | null;
  contacts_limit: number | null;
  users_limit: number | null;
  workflows_limit: number | null;
  landing_pages_limit: number | null;
  forms_limit: number | null;
  calendars_limit: number | null;
  trial_started_at: Date | null;
  trial_ends_at: Date | null;
  trial_end_acknowledged_at: Date | null;
  cancel_at_period_end: boolean | null;
  canceled_at: Date | null;
  subscription_grace_ends_at: Date | null;
};

export type BillingUsageRow = Pick<
  BillingStatusRow,
  | 'emails_used'
  | 'emails_limit'
  | 'sms_used'
  | 'sms_limit'
  | 'api_calls_used'
  | 'api_calls_limit'
  | 'billing_period_start'
  | 'billing_period_end'
> & {
  contacts: number;
  workflows: number;
  forms: number;
  landing_pages: number;
};

const statusSelection = `
  plan, subscription_status, billing_period, billing_period_start,
  billing_period_end, stripe_customer_id, stripe_subscription_id,
  ${emailUsageSql('organizations.id')} AS emails_used, emails_limit, sms_used, sms_limit, api_calls_used,
  api_calls_limit, contacts_limit, users_limit, workflows_limit,
  landing_pages_limit, forms_limit, calendars_limit, trial_ends_at,
  trial_started_at, trial_end_acknowledged_at, cancel_at_period_end, canceled_at,
  subscription_grace_ends_at`;

// A card, subscription and paid entitlement belong to the former customer.
// A local trial or independently granted plan has no provider subscription.
// Keep it intact even if checkout is abandoned. Never delete the event ledgers.
const assignCustomer = `UPDATE organizations SET stripe_customer_id = $1,
  launch_card_verified_at = NULL, launch_card_check_due = NULL,
  stripe_subscription_id = NULL, cancel_at_period_end = FALSE, subscription_grace_ends_at = NULL,
  subscription_status = CASE WHEN stripe_subscription_id IS NOT NULL
    THEN 'none' ELSE subscription_status END,
  plan = CASE WHEN stripe_subscription_id IS NOT NULL
    THEN 'free' ELSE plan END,
  updated_at = NOW()
  WHERE id = $2 AND stripe_customer_id IS NOT DISTINCT FROM $3::varchar`;

@Injectable()
export class BillingRepository {
  constructor(@Inject(PG_POOL) private readonly pool: Pool) {}

  async status(organizationId: number): Promise<BillingStatusRow | null> {
    return this.withEmailUsage(organizationId, async (client) => {
      const result = await client.query<BillingStatusRow>(
        `SELECT ${statusSelection} FROM organizations WHERE id = $1`,
        [organizationId],
      );
      return result.rows[0] ?? null;
    });
  }

  async usage(organizationId: number): Promise<BillingUsageRow | null> {
    return this.withEmailUsage(organizationId, async (client) => {
      const result = await client.query<BillingUsageRow>(
        `SELECT
           ${emailUsageSql('o.id')} AS emails_used, o.emails_limit, o.sms_used, o.sms_limit,
           o.api_calls_used, o.api_calls_limit, o.billing_period_start,
           o.billing_period_end,
           (SELECT COUNT(*)::int FROM contacts c WHERE c.organization_id = o.id) AS contacts,
           (SELECT COUNT(*)::int FROM workflows w WHERE w.organization_id = o.id) AS workflows,
           (SELECT COUNT(*)::int FROM forms f WHERE f.organization_id = o.id) AS forms,
           (SELECT COUNT(*)::int FROM pages p WHERE p.organization_id = o.id) AS landing_pages
         FROM organizations o
         WHERE o.id = $1`,
        [organizationId],
      );
      return result.rows[0] ?? null;
    });
  }


  private async withEmailUsage<T>(organizationId: number, work: (client: PoolClient) => Promise<T>): Promise<T> {
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      await lockEmailUsage(client, organizationId);
      const result = await work(client);
      await client.query('COMMIT');
      return result;
    } catch (error) {
      await client.query('ROLLBACK').catch(() => undefined);
      throw error;
    } finally { client.release(); }
  }

  async checkoutOrganization(
    organizationId: number,
  ): Promise<{
    name: string;
    ownerEmail: string;
    stripeCustomerId: string | null;
  } | null> {
    const result = await this.pool.query<{
      name: string;
      owner_email: string | null;
      stripe_customer_id: string | null;
    }>(
      `SELECT o.name, o.stripe_customer_id,
              (SELECT BTRIM(u.email)
               FROM organization_members om
               JOIN users u ON u.id = om.user_id
               WHERE om.organization_id = o.id
                 AND om.role = 'owner'
                 AND NULLIF(BTRIM(u.email), '') IS NOT NULL
               ORDER BY om.joined_at, om.user_id
               LIMIT 1) AS owner_email
       FROM organizations o
       WHERE o.id = $1`,
      [organizationId],
    );
    const row = result.rows[0];
    if (!row?.owner_email) return null;
    return {
      name: row.name,
      ownerEmail: row.owner_email,
      stripeCustomerId: row.stripe_customer_id,
    };
  }

  async ensureCustomer(
    organizationId: number,
    create: (name: string, ownerEmail: string) => Promise<string>,
  ): Promise<{ customerId: string; existed: boolean; boundSubscription?: boolean }> {
    return this.transaction(async (client) => {
      const result = await client.query<{
        name: string;
        owner_email: string | null;
        stripe_customer_id: string | null;
        stripe_subscription_id: string | null;
      }>(
        `SELECT o.name, o.stripe_customer_id, o.stripe_subscription_id,
                (SELECT BTRIM(u.email)
                 FROM organization_members om
                 JOIN users u ON u.id = om.user_id
                 WHERE om.organization_id = o.id
                   AND om.role = 'owner'
                   AND NULLIF(BTRIM(u.email), '') IS NOT NULL
                 ORDER BY om.joined_at, om.user_id
                 LIMIT 1) AS owner_email
         FROM organizations o
         WHERE o.id = $1
         FOR UPDATE`,
        [organizationId],
      );
      const row = result.rows[0];
      if (!row) throw new Error('Organization not found');
      if (!row.owner_email) throw new Error('Organization owner email not found');
      if (row.stripe_customer_id) {
        return { customerId: row.stripe_customer_id, existed: true, boundSubscription: !!row.stripe_subscription_id };
      }
      const customerId = await create(row.name, row.owner_email);
      await client.query(assignCustomer, [customerId, organizationId, null]);
      return { customerId, existed: false };
    });
  }

  async replaceStripeCustomer(
    organizationId: number,
    customerId: string,
    previousCustomerId: string,
  ): Promise<void> {
    const result = await this.pool.query(assignCustomer, [customerId, organizationId, previousCustomerId]);
    if (result.rowCount !== 1) throw new Error('Billing identity changed during checkout');
  }

  async portalCustomer(organizationId: number): Promise<string | null> {
    const result = await this.pool.query<{ stripe_customer_id: string | null }>(
      'SELECT stripe_customer_id FROM organizations WHERE id = $1',
      [organizationId],
    );
    return result.rows[0]?.stripe_customer_id ?? null;
  }

  async acknowledgeTrialEnd(organizationId: number): Promise<boolean> {
    const result = await this.pool.query(
      `UPDATE organizations
       SET trial_end_acknowledged_at = NOW(), updated_at = NOW()
       WHERE id = $1`,
      [organizationId],
    );
    return (result.rowCount ?? 0) === 1;
  }

  async startSoloTrial(
    organizationId: number,
    limits: {
      emails: number;
      sms: number;
      apiCalls: number;
      contacts: number;
      users: number;
      workflows: number;
      landingPages: number;
      forms: number;
      calendars: number;
    },
  ): Promise<BillingStatusRow | null> {
    const result = await this.pool.query<BillingStatusRow>(
      `UPDATE organizations SET
         plan = 'starter', subscription_status = 'trialing',
         trial_started_at = NOW(), trial_ends_at = NOW() + INTERVAL '14 days',
         trial_end_acknowledged_at = NULL,
         emails_limit = $1, sms_limit = $2, api_calls_limit = $3,
         contacts_limit = $4, users_limit = $5, workflows_limit = $6,
         landing_pages_limit = $7, forms_limit = $8, calendars_limit = $9,
         updated_at = NOW()
       WHERE id = $10
         AND plan = 'free'
         AND subscription_status = 'none'
         AND trial_started_at IS NULL
         AND stripe_subscription_id IS NULL
       RETURNING ${statusSelection}`,
      [
        limits.emails,
        limits.sms,
        limits.apiCalls,
        limits.contacts,
        limits.users,
        limits.workflows,
        limits.landingPages,
        limits.forms,
        limits.calendars,
        organizationId,
      ],
    );
    return result.rows[0] ?? null;
  }

  async synchronizeSubscription(
    organizationId: number,
    expectedCustomerId: string,
    subscription: BillingSubscription,
    planId: BillingPlanId,
    billingPeriod: BillingPeriod,
    limits: {
      emails: number;
      sms: number;
      apiCalls: number;
      contacts: number;
      users: number;
      workflows: number;
      landingPages: number;
      forms: number;
      calendars: number;
    },
  ): Promise<void> {
    await this.pool.query(
      `UPDATE organizations SET
         plan = $1, subscription_status = $2, stripe_subscription_id = $3,
         launch_card_verified_at = CASE WHEN stripe_subscription_id = $3 THEN launch_card_verified_at END,
         launch_card_check_due = NULL, subscription_grace_ends_at = NULL,
         billing_period = $4, billing_period_start = $5,
         billing_period_end = $6, trial_ends_at = $7,
         cancel_at_period_end = $8, emails_limit = $9, sms_limit = $10,
         api_calls_limit = $11, contacts_limit = $12, users_limit = $13,
         workflows_limit = $14, landing_pages_limit = $15,
         forms_limit = $16, calendars_limit = $17, updated_at = NOW()
       WHERE id = $18 AND stripe_customer_id = $19
         AND (stripe_subscription_id IS NULL OR stripe_subscription_id = $3)
         AND (subscription_status IS NULL OR subscription_status = 'none')`,
      [
        planId,
        subscription.status,
        subscription.id,
        billingPeriod,
        subscription.currentPeriodStart,
        subscription.currentPeriodEnd,
        subscription.trialEnd,
        subscription.cancelAtPeriodEnd,
        limits.emails,
        limits.sms,
        limits.apiCalls,
        limits.contacts,
        limits.users,
        limits.workflows,
        limits.landingPages,
        limits.forms,
        limits.calendars,
        organizationId,
        expectedCustomerId,
      ],
    );
  }

  private async transaction<T>(
    callback: (client: PoolClient) => Promise<T>,
  ): Promise<T> {
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      const result = await callback(client);
      await client.query('COMMIT');
      return result;
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    } finally {
      client.release();
    }
  }
}
