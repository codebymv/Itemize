import { PoolClient } from 'pg';
import { hasPaidEntitlement, PaidEntitlementState } from '../billing/billing-entitlement';

type SenderRow = PaidEntitlementState & { name: string | null };

/**
 * Who a document goes out from. Without a business profile or a saved business
 * name, that is the workspace's own name. `paid_plan` is true on a plan that
 * has been paid for, so a trial does not count.
 */
export const senderSettings = async (
  client: PoolClient,
  organizationId: number,
): Promise<Record<string, any>> => {
  const saved = await client.query<Record<string, any>>(
    'SELECT * FROM payment_settings WHERE organization_id = $1',
    [organizationId],
  );
  const organization = await client.query<SenderRow>(
    `SELECT name, plan, subscription_status, trial_ends_at, subscription_grace_ends_at
     FROM organizations WHERE id = $1`,
    [organizationId],
  );
  const settings = saved.rows[0] ?? {};
  const row = organization.rows[0];
  return {
    ...settings,
    business_name: String(settings.business_name ?? '').trim() ? settings.business_name : row?.name?.trim() || null,
    paid_plan: hasPaidEntitlement(row) && row.subscription_status !== 'trialing',
  };
};
