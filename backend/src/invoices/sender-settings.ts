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

const filled = (...values: unknown[]): string | null => {
  for (const value of values) {
    const text = String(value ?? '').trim();
    if (text) return text;
  }
  return null;
};

/**
 * What an invoice says about its sender: each line from the business on it,
 * or else from what is saved for the workspace. The PDF prints this, and the
 * window that sends the invoice shows it.
 */
export const printedSender = (
  business: Record<string, unknown> | null | undefined,
  settings: Record<string, unknown>,
) => ({
  name: filled(business?.name, settings.business_name) ?? 'Itemize',
  address: filled(business?.address, settings.business_address),
  email: filled(business?.email, settings.business_email),
  phone: filled(business?.phone, settings.business_phone),
  taxId: filled(business?.tax_id, settings.tax_id),
  logoUrl: filled(business?.logo_url, settings.logo_url),
  defaultNotes: filled(settings.default_notes),
  defaultTerms: filled(settings.default_terms),
});
