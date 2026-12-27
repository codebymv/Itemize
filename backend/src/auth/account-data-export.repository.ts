import { effectiveStatus } from '../estimates/estimate-approval.sql';
import { Inject, Injectable } from '@nestjs/common';
import { Pool } from 'pg';
import { PG_POOL } from '../database/database.module';

type AccountDataExportRow = {
  data: Record<string, unknown>;
};

// Keep the line and payment projections explicit. Payment rows also contain
// internal notes, card details, receipt links and processor references.
const exportedLine = `jsonb_build_object(
  'name', line.name, 'description', line.description,
  'quantity', line.quantity, 'unit_price', line.unit_price,
  'tax_rate', line.tax_rate, 'tax_amount', line.tax_amount,
  'discount_amount', line.discount_amount, 'total', line.total,
  'sort_order', line.sort_order
)`;

@Injectable()
export class AccountDataExportRepository {
  constructor(@Inject(PG_POOL) private readonly pool: Pool) {}

  async exportForUser(userId: number): Promise<Record<string, unknown> | null> {
    const result = await this.pool.query<AccountDataExportRow>(
      `SELECT jsonb_build_object(
         'account',
           jsonb_build_object(
             'id', u.id,
             'email', u.email,
             'name', u.name,
             'avatarKey', u.avatar_key,
             'provider', u.provider,
             'emailVerified', u.email_verified,
             'role', u.role,
             'createdAt', u.created_at,
             'updatedAt', u.updated_at,
             'defaultOrganizationId', u.default_organization_id,
             'onboardingProgress', u.onboarding_progress
           ),
         'memberships',
           COALESCE((
             SELECT jsonb_agg(
               jsonb_build_object(
                 'organizationId', o.id,
                 'organizationName', o.name,
                 'organizationSlug', o.slug,
                 'role', om.role,
                 'joinedAt', om.joined_at,
                 'isDefault', u.default_organization_id = o.id,
                 'plan', o.plan,
                 'subscriptionStatus', o.subscription_status
               ) ORDER BY om.id
             )
             FROM organization_members om
             JOIN organizations o ON o.id = om.organization_id
             WHERE om.user_id = u.id
           ), '[]'::jsonb),
         'ownedWorkspaceData',
           COALESCE((
             SELECT jsonb_agg(
               jsonb_build_object(
                 'organization', to_jsonb(o) - ARRAY[
                   'stripe_customer_id', 'stripe_subscription_id', 'launch_card_verified_at', 'launch_card_check_due'
                 ],
                 'contacts', COALESCE((
                   SELECT jsonb_agg(to_jsonb(contact) ORDER BY contact.id)
                   FROM contacts contact WHERE contact.organization_id = o.id
                 ), '[]'::jsonb),
                 'deals', COALESCE((
                   SELECT jsonb_agg(to_jsonb(deal) ORDER BY deal.id)
                   FROM deals deal WHERE deal.organization_id = o.id
                 ), '[]'::jsonb),
                 'invoices', COALESCE((
                   SELECT jsonb_agg(
                     (to_jsonb(invoice) - ARRAY[
                       'public_token', 'payment_token', 'stripe_checkout_session_id', 'stripe_payment_intent_id', 'stripe_hosted_invoice_url'
                     ]) || jsonb_build_object(
                       'items', COALESCE((
                         SELECT jsonb_agg(${exportedLine} ORDER BY line.sort_order, line.id)
                         FROM invoice_items line
                         WHERE line.organization_id = o.id AND line.invoice_id = invoice.id
                       ), '[]'::jsonb),
                       'payments', COALESCE((
                         SELECT jsonb_agg(jsonb_build_object(
                           'id', p.id, 'amount', p.amount, 'currency', p.currency,
                           'payment_method', p.payment_method, 'status', p.status, 'paid_at', p.paid_at,
                           'refund_amount', p.refund_amount, 'refunded_at', p.refunded_at
                         ) ORDER BY p.paid_at, p.id)
                         FROM payments p
                         WHERE p.organization_id = o.id AND p.invoice_id = invoice.id AND p.status <> 'cancelled'
                       ), '[]'::jsonb),
                       'payments_entered_by_mistake', COALESCE((
                         SELECT jsonb_agg(jsonb_build_object(
                           'id', p.id, 'amount', p.amount, 'currency', p.currency,
                           'payment_method', p.payment_method, 'paid_at', p.paid_at,
                           'marked_at', p.cancelled_at, 'marked_by', p.cancelled_by
                         ) ORDER BY p.paid_at, p.id)
                         FROM payments p
                         WHERE p.organization_id = o.id AND p.invoice_id = invoice.id AND p.status = 'cancelled'
                       ), '[]'::jsonb)
                     ) ORDER BY invoice.id
                   )
                   FROM invoices invoice WHERE invoice.organization_id = o.id
                 ), '[]'::jsonb),
                 'estimates', COALESCE((
                   SELECT jsonb_agg(
                     (to_jsonb(estimate) || jsonb_build_object('status', ${effectiveStatus('estimate')},
                       'items', COALESCE((
                         SELECT jsonb_agg(${exportedLine} ORDER BY line.sort_order, line.id)
                         FROM estimate_items line
                         WHERE line.organization_id = o.id AND line.estimate_id = estimate.id
                       ), '[]'::jsonb),
                       'approval', (SELECT jsonb_build_object('method', a.method, 'approvedAt', a.approved_at,
                         'recordedBy', a.recorded_by, 'reason', a.reason)
                         FROM estimate_approvals a JOIN estimate_matching_deliveries m USING (organization_id, estimate_id, delivery_id)
                         WHERE a.organization_id=o.id AND a.estimate_id=estimate.id))) - ARRAY[
                       'public_token', 'accept_token', 'decline_token'
                     ] ORDER BY estimate.id
                   )
                   FROM estimates estimate WHERE estimate.organization_id = o.id
                 ), '[]'::jsonb),
                 'signatureDocuments', COALESCE((
                   SELECT jsonb_agg(
                     to_jsonb(document) - ARRAY[
                       'signing_token', 'access_token', 'file_url', 'signed_file_url'
                     ] ORDER BY document.id
                   )
                   FROM signature_documents document
                   WHERE document.organization_id = o.id
                 ), '[]'::jsonb),
                 'workflows', COALESCE((
                   SELECT jsonb_agg(
                     to_jsonb(workflow) - ARRAY['webhook_secret'] ORDER BY workflow.id
                   )
                   FROM workflows workflow WHERE workflow.organization_id = o.id
                 ), '[]'::jsonb)
               ) ORDER BY owner.id
             )
             FROM organization_members owner
             JOIN organizations o ON o.id = owner.organization_id
             WHERE owner.user_id = u.id AND owner.role = 'owner'
           ), '[]'::jsonb),
         'personalContent', jsonb_build_object(
           'categories', COALESCE((
             SELECT jsonb_agg(to_jsonb(category) - 'user_id' ORDER BY category.id)
             FROM categories category
             WHERE category.user_id = u.id
           ), '[]'::jsonb),
           'lists', COALESCE((
             SELECT jsonb_agg(
               to_jsonb(list) - ARRAY['user_id', 'share_token', 'share_token_hash']
               ORDER BY list.id
             )
             FROM lists list
             WHERE list.user_id = u.id
           ), '[]'::jsonb),
           'notes', COALESCE((
             SELECT jsonb_agg(
               to_jsonb(note) - ARRAY['user_id', 'share_token', 'share_token_hash']
               ORDER BY note.id
             )
             FROM notes note
             WHERE note.user_id = u.id
           ), '[]'::jsonb),
           'whiteboards', COALESCE((
             SELECT jsonb_agg(
               to_jsonb(whiteboard) - ARRAY['user_id', 'share_token', 'share_token_hash']
               ORDER BY whiteboard.id
             )
             FROM whiteboards whiteboard
             WHERE whiteboard.user_id = u.id
           ), '[]'::jsonb),
           'wireframes', COALESCE((
             SELECT jsonb_agg(
               to_jsonb(wireframe) - ARRAY['user_id', 'share_token', 'share_token_hash']
               ORDER BY wireframe.id
             )
             FROM wireframes wireframe
             WHERE wireframe.user_id = u.id
           ), '[]'::jsonb),
           'vaults', COALESCE((
             SELECT jsonb_agg(
               (
                 to_jsonb(vault) - ARRAY[
                   'user_id',
                   'master_password_hash',
                   'share_token',
                   'share_token_hash',
                   'share_snapshot_ciphertext',
                   'share_snapshot_iv'
                 ]
               ) || jsonb_build_object(
                 'items', COALESCE((
                   SELECT jsonb_agg(
                     to_jsonb(item) - 'vault_id'
                     ORDER BY item.order_index, item.id
                   )
                   FROM vault_items item
                   WHERE item.vault_id = vault.id
                 ), '[]'::jsonb)
               )
               ORDER BY vault.id
             )
             FROM vaults vault
             WHERE vault.user_id = u.id
           ), '[]'::jsonb)
         ),
         'retentionDisclosures', jsonb_build_array(
           'Signed-document evidence may be retained when legally or evidentially required.',
           'Payment processors retain transaction records under their own policies.',
           'Security audit events retain a one-way email hash after account deletion.',
           'Encrypted backups expire under Itemize backup-retention controls.'
         )
       ) AS data
       FROM users u
       WHERE u.id = $1`,
      [userId],
    );
    return result.rows[0]?.data ?? null;
  }
}
