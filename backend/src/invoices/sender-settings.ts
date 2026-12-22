import { PoolClient } from 'pg';

/** Without a business profile or a saved business name, a document goes out under the workspace's own name. */
export const senderSettings = async (
  client: PoolClient,
  organizationId: number,
): Promise<Record<string, any>> => {
  const saved = await client.query<Record<string, any>>(
    'SELECT * FROM payment_settings WHERE organization_id = $1',
    [organizationId],
  );
  const settings = saved.rows[0] ?? {};
  if (String(settings.business_name ?? '').trim()) return settings;
  const organization = await client.query<{ name: string | null }>(
    'SELECT name FROM organizations WHERE id = $1',
    [organizationId],
  );
  return { ...settings, business_name: organization.rows[0]?.name?.trim() || null };
};
