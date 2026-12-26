/** Shared Resend event normalization, tenant-safe matching, and durable reconciliation. */
import { Inject, Injectable } from '@nestjs/common';
import { Pool, PoolClient } from 'pg';
import { PG_POOL } from '../database/database.module';
import {
  invoiceEmailReturnNotice,
  invoiceEmailReturnSql,
  type InvoiceEmailReturnRow,
} from '../invoices/invoice-email-return';
import { NotificationsService } from '../notifications/notifications.service';
import { verifiedOtherAppSender } from './other-app-email-policy';
import type { SystemEmailSource } from './system-email-receipts';

export class EmailWebhookInputError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'EmailWebhookInputError';
  }
}

type EventConfig = {
  emailLogStatus?: string;
  campaignStatus?: string;
  sent?: boolean;
  delivered?: boolean;
  opened?: boolean;
  clicked?: boolean;
  bounced?: boolean;
  unsubscribed?: boolean;
  suppressed?: boolean;
};

export const EVENT_CONFIG: Readonly<Record<string, EventConfig>> = Object.freeze({
  'email.scheduled': { emailLogStatus: 'queued', campaignStatus: 'pending' },
  'email.sent': { emailLogStatus: 'sent', campaignStatus: 'sent', sent: true },
  'email.delivered': { emailLogStatus: 'delivered', campaignStatus: 'delivered', delivered: true },
  'email.opened': { emailLogStatus: 'opened', campaignStatus: 'opened', opened: true },
  'email.clicked': { emailLogStatus: 'clicked', campaignStatus: 'clicked', clicked: true },
  'email.bounced': { emailLogStatus: 'bounced', campaignStatus: 'bounced', bounced: true },
  'email.complained': { emailLogStatus: 'unsubscribed', campaignStatus: 'complained', unsubscribed: true },
  'email.failed': { emailLogStatus: 'failed', campaignStatus: 'failed' },
  'email.suppressed': { emailLogStatus: 'failed', campaignStatus: 'failed', suppressed: true },
  'email.delivery_delayed': {},
});

const STATUS_RANK: Readonly<Record<string, number>> = Object.freeze({
  pending: 0,
  queued: 0,
  sent: 1,
  delivered: 2,
  opened: 3,
  clicked: 4,
  bounced: 5,
  complained: 5,
  failed: 5,
  suppressed: 5,
  delivery_delayed: 1,
  unsubscribed: 5,
});

type NormalizedEvent = {
  config: EventConfig | null;
  deliveryId: string;
  details: Record<string, string | null>;
  eventCreatedAt: Date;
  eventType: string;
  externalId: string;
};

type DeliveryReceiptRow = {
  source: string;
  delivery_id: string;
  organization_id: number;
  provider_status: string | null;
  provider_status_at: Date | null;
};

type TargetRow = {
  id: number;
  organization_id: number;
  contact_id: number | null;
  status: string;
  provider_status_at: Date | null;
  metadata: Record<string, unknown> | null;
};

export type EmailWebhookResult = {
  duplicate: boolean;
  matched: boolean;
  pending?: boolean;
  ignored?: boolean;
  reason?: string;
};

const RETURNED_EVENTS = ['email.bounced', 'email.failed', 'email.suppressed'];

const boundedText = (value: unknown, limit: number): string | null => {
  if (value === null || value === undefined) return null;
  return String(value).slice(0, limit);
};

export function normalizeEmailWebhook(
  deliveryId: unknown,
  event: unknown,
): NormalizedEvent {
  if (!deliveryId || typeof deliveryId !== 'string' || deliveryId.length > 255) {
    throw new EmailWebhookInputError('Invalid webhook delivery id');
  }
  const parsed = event as {
    type?: unknown;
    created_at?: unknown;
    data?: {
      from?: unknown;
      to?: unknown;
      email_id?: unknown;
      created_at?: unknown;
      bounce?: { type?: unknown; subType?: unknown; message?: unknown };
      failed?: { reason?: unknown };
      suppressed?: { type?: unknown; message?: unknown };
      click?: { link?: unknown };
    };
  };
  if (!parsed || typeof parsed !== 'object' || typeof parsed.type !== 'string') {
    throw new EmailWebhookInputError('Invalid webhook event');
  }

  const externalId = parsed.data?.email_id;
  if (!externalId || typeof externalId !== 'string' || externalId.length > 255) {
    throw new EmailWebhookInputError('Invalid email provider id');
  }
  const eventCreatedAt = new Date(
    (parsed.created_at || parsed.data?.created_at) as string,
  );
  if (Number.isNaN(eventCreatedAt.getTime())) {
    throw new EmailWebhookInputError('Invalid webhook event timestamp');
  }

  const details: Record<string, string | null> = {};
  const otherAppSender = verifiedOtherAppSender(parsed.data?.from);
  if (otherAppSender) {
    details.otherAppSender = otherAppSender;
    details.senderEvidence = 'signed_webhook';
  }
  if (parsed.data?.bounce) {
    details.bounceType = boundedText(parsed.data.bounce.type, 50);
    details.bounceSubType = boundedText(parsed.data.bounce.subType, 100);
    details.message = boundedText(parsed.data.bounce.message, 2000);
  }
  if (parsed.data?.failed?.reason) {
    details.message = boundedText(parsed.data.failed.reason, 2000);
  }
  if (parsed.data?.suppressed) {
    details.suppressionType = boundedText(parsed.data.suppressed.type, 100);
    details.message = boundedText(parsed.data.suppressed.message, 2000);
  }
  // Which addresses the provider names. An invoice's copies share one receipt with its customer.
  if (Array.isArray(parsed.data?.to) && RETURNED_EVENTS.includes(parsed.type)) {
    details.to = boundedText(parsed.data.to.map(String).join(','), 4000);
  }
  if (parsed.data?.click?.link) {
    details.link = boundedText(parsed.data.click.link, 2048);
  }

  return {
    config: EVENT_CONFIG[parsed.type] || null,
    deliveryId,
    details,
    eventCreatedAt,
    eventType: parsed.type,
    externalId,
  };
}

export type EmailWebhookClaimRow = {
  svix_id: string;
  event_type: string;
  external_id: string;
  event_created_at: Date | string;
  details: Record<string, string | null> | null;
};

export function normalizedEmailWebhookFromClaim(
  claim: EmailWebhookClaimRow,
): NormalizedEvent {
  const eventCreatedAt = new Date(claim.event_created_at);
  if (Number.isNaN(eventCreatedAt.getTime())) {
    throw new Error('Invalid stored email event timestamp');
  }
  return {
    config: EVENT_CONFIG[claim.event_type] || null,
    deliveryId: claim.svix_id,
    details:
      claim.details && typeof claim.details === 'object' ? claim.details : {},
    eventCreatedAt,
    eventType: claim.event_type,
    externalId: claim.external_id,
  };
}

export function shouldReplaceStatus(
  currentTimestamp: Date | null,
  eventCreatedAt: Date,
  currentStatus: string,
  nextStatus: string,
): boolean {
  if (!currentTimestamp) return true;
  const timestampDifference =
    eventCreatedAt.getTime() - new Date(currentTimestamp).getTime();
  if (timestampDifference !== 0) return timestampDifference > 0;
  return (STATUS_RANK[nextStatus] ?? -1) >= (STATUS_RANK[currentStatus] ?? -1);
}

export function shouldSuppressContact(
  eventType: string,
  details: Record<string, string | null>,
): boolean {
  if (eventType === 'email.complained' || eventType === 'email.suppressed') {
    return true;
  }
  return (
    eventType === 'email.bounced' &&
    String(details.bounceType || '').toLowerCase() === 'permanent'
  );
}

@Injectable()
export class EmailWebhooksService {
  constructor(
    @Inject(PG_POOL) private readonly pool: Pool,
    private readonly notifications: NotificationsService,
  ) {}

  async processResendEvent(
    deliveryId: unknown,
    event: unknown,
  ): Promise<EmailWebhookResult> {
    const normalized = normalizeEmailWebhook(deliveryId, event);
    return this.transaction(async (client) => {
      const claim = await client.query(
        `INSERT INTO email_webhook_events
           (svix_id, event_type, external_id, event_created_at, details)
         VALUES ($1, $2, $3, $4, $5::jsonb)
         ON CONFLICT (svix_id) DO NOTHING
         RETURNING svix_id`,
        [
          normalized.deliveryId,
          normalized.eventType,
          normalized.externalId,
          normalized.eventCreatedAt.toISOString(),
          JSON.stringify(normalized.details),
        ],
      );
      if (claim.rows.length === 0) return { duplicate: true, matched: false };

      if (!normalized.config) {
        await client.query(
          `UPDATE email_webhook_events
           SET processing_status = 'ignored', processed_at = CURRENT_TIMESTAMP
           WHERE svix_id = $1`,
          [normalized.deliveryId],
        );
        return { duplicate: false, ignored: true, matched: false };
      }
      return this.applyNormalized(client, normalized);
    });
  }

  async reconcileEvent(
    client: PoolClient,
    deliveryId: string,
  ): Promise<EmailWebhookResult> {
    const claim = await client.query<EmailWebhookClaimRow>(
      `SELECT *
       FROM email_webhook_events
       WHERE svix_id = $1
         AND reconciliation_status = 'processing'
       FOR UPDATE`,
      [deliveryId],
    );
    if (claim.rows.length === 0) {
      throw new Error('Email reconciliation claim is unavailable');
    }
    const normalized = normalizedEmailWebhookFromClaim(claim.rows[0]);
    const result = await this.applyNormalized(client, normalized, {
      reconciliation: true,
    });
    if (result.pending) {
      const error = new Error(
        'Email provider event mapping is not uniquely resolvable',
      );
      (error as Error & { code?: string }).code = 'RECONCILIATION_UNRESOLVED';
      throw error;
    }
    return result;
  }

  private async applyNormalized(
    client: PoolClient,
    normalized: NormalizedEvent,
    options: { reconciliation?: boolean } = {},
  ): Promise<EmailWebhookResult> {
    const targets = await this.loadTargets(client, normalized.externalId);
    if (verifiedOtherAppSender(normalized.details.otherAppSender)
      && ['signed_webhook', 'resend_api'].includes(normalized.details.senderEvidence ?? '')) {
      return this.classifyOtherApplication(client, normalized, targets.hasOwner);
    }
    if (targets.systemSource) {
      if (targets.hasTenantTarget || await this.hasAdditionalTarget(client, normalized.externalId)) {
        return this.markPending(client, normalized, 'ambiguous');
      }
      // Keep the actual event type, including failures, without assigning a
      // tenant or applying campaign, suppression or notification side effects.
      await client.query(
        `UPDATE email_webhook_events SET processing_status='processed',
         processed_at=CURRENT_TIMESTAMP, reconciliation_reason=$2,
         reconciliation_status=CASE WHEN $3 THEN 'resolved' ELSE 'not_required' END,
         reconciled_at=CASE WHEN $3 THEN CURRENT_TIMESTAMP ELSE NULL END,
         reconciliation_next_attempt_at=NULL, reconciliation_lease_expires_at=NULL,
         reconciliation_last_error=NULL WHERE svix_id=$1`,
        [normalized.deliveryId, 'system_' + targets.systemSource, options.reconciliation === true],
      );
      return { duplicate: false, matched: true, reason: 'system_' + targets.systemSource };
    }
    if (targets.organizationCount === 0) {
      return this.markPending(client, normalized, 'unmatched');
    }
    if (targets.organizationCount > 1) {
      return this.markPending(client, normalized, 'ambiguous');
    }
    if (!targets.emailLog && !targets.campaignRecipient && !targets.deliveryReceipt) {
      return this.markPending(client, normalized, 'unmatched');
    }

    const emailLog = await this.updateEmailLog(
      client,
      targets.emailLog,
      normalized,
    );
    const campaignRecipient = await this.updateCampaignRecipient(
      client,
      targets.campaignRecipient,
      normalized,
    );
    const deliveryReceipt = await this.updateDeliveryReceipt(client, targets.deliveryReceipt, normalized);
    const matched = Boolean(emailLog || campaignRecipient || deliveryReceipt);

    if (emailLog && targets.emailLog) {
      await this.syncDirectDelivery(client, targets.emailLog, normalized);
    }
    if (deliveryReceipt?.source === 'invoice' && RETURNED_EVENTS.includes(normalized.eventType)) {
      await this.notifyInvoiceReturned(client, deliveryReceipt, normalized);
    }

    if (
      matched &&
      shouldSuppressContact(normalized.eventType, normalized.details)
    ) {
      const contactIds = [
        ...new Set(
          [emailLog?.contact_id, campaignRecipient?.contact_id].filter(
            Boolean,
          ),
        ),
      ];
      if (contactIds.length > 0) {
        const isComplaint = normalized.eventType === 'email.complained';
        const bounceType =
          normalized.details.bounceType ||
          normalized.details.suppressionType ||
          normalized.eventType.replace('email.', '');
        await client.query(
          `UPDATE contacts SET
             email_unsubscribed = CASE WHEN $3 THEN TRUE ELSE email_unsubscribed END,
             email_unsubscribed_at = CASE
               WHEN $3 THEN COALESCE(email_unsubscribed_at, $2::timestamptz)
               ELSE email_unsubscribed_at
             END,
             email_bounced = CASE WHEN $3 THEN email_bounced ELSE TRUE END,
             email_bounced_at = CASE
               WHEN $3 THEN email_bounced_at
               ELSE COALESCE(email_bounced_at, $2::timestamptz)
             END,
             email_bounce_type = CASE WHEN $3 THEN email_bounce_type ELSE $4 END
           WHERE id = ANY($1::int[])`,
          [
            contactIds,
            normalized.eventCreatedAt.toISOString(),
            isComplaint,
            boundedText(bounceType, 50),
          ],
        );
      }
    }

    await client.query(
      `UPDATE email_webhook_events SET
         processing_status = $2::varchar,
         matched_email_log_id = $3,
         matched_campaign_recipient_id = $4,
         matched_delivery_source = $6,
         matched_delivery_id = $7,
         processed_at = CASE WHEN $2::text = 'processed' THEN CURRENT_TIMESTAMP ELSE NULL END,
         reconciliation_status = CASE WHEN $5 THEN 'resolved' ELSE reconciliation_status END,
         reconciliation_reason = CASE WHEN $5 THEN NULL ELSE reconciliation_reason END,
         reconciliation_next_attempt_at = CASE WHEN $5 THEN NULL ELSE reconciliation_next_attempt_at END,
         reconciliation_lease_expires_at = CASE WHEN $5 THEN NULL ELSE reconciliation_lease_expires_at END,
         reconciliation_last_error = CASE WHEN $5 THEN NULL ELSE reconciliation_last_error END,
         reconciled_at = CASE WHEN $5 THEN CURRENT_TIMESTAMP ELSE reconciled_at END
       WHERE svix_id = $1`,
      [
        normalized.deliveryId,
        matched ? 'processed' : 'pending',
        emailLog?.id || null,
        campaignRecipient?.id || null,
        options.reconciliation === true,
        deliveryReceipt?.source ?? null,
        deliveryReceipt?.delivery_id ?? null,
      ],
    );

    return { duplicate: false, matched, pending: !matched };
  }

  /** Operator-only backfill; no HTTP/GraphQL route. A fresh provider lookup is mandatory. */
  async classifyStoredOtherAppEvent(deliveryId: string, apply = false): Promise<EmailWebhookResult> {
    const original = await this.pool.query<EmailWebhookClaimRow>(
      `SELECT * FROM email_webhook_events WHERE svix_id=$1 AND processing_status='pending'
       AND reconciliation_status IN ('pending','retry','dead_letter')`, [deliveryId]);
    const row = original.rows[0];
    if (!row) return { duplicate: false, matched: false, reason: 'ineligible' };
    if (!process.env.RESEND_API_KEY) throw new Error('RESEND_API_KEY is required for provider verification');
    const response = await fetch(`https://api.resend.com/emails/${encodeURIComponent(row.external_id)}`, {
      headers: { Authorization: `Bearer ${process.env.RESEND_API_KEY}` },
      signal: AbortSignal.timeout(10000),
    });
    if (!response.ok) throw new Error(`Resend verification failed (${response.status})`);
    const email = await response.json() as { id?: unknown; from?: unknown };
    if (email.id !== row.external_id) throw new Error('Resend provider ID mismatch');
    const sender = verifiedOtherAppSender(email.from);
    if (!sender) return { duplicate: false, matched: false, reason: 'unknown_sender' };
    return this.transaction(async client => {
      const locked = await client.query<EmailWebhookClaimRow>(
        `SELECT * FROM email_webhook_events WHERE svix_id=$1 AND external_id=$2
         AND processing_status='pending' AND reconciliation_status IN ('pending','retry','dead_letter')
         FOR UPDATE`, [deliveryId,row.external_id]);
      if (!locked.rows[0]) return { duplicate: false, matched: false, reason: 'ineligible' };
      const normalized = normalizedEmailWebhookFromClaim(locked.rows[0]);
      normalized.details = { ...normalized.details, otherAppSender: sender, senderEvidence: 'resend_api' };
      const targets = await this.loadTargets(client, row.external_id);
      return this.classifyOtherApplication(client, normalized, targets.hasOwner, apply);
    });
  }

  private async hasAdditionalTarget(client: PoolClient, externalId: string): Promise<boolean> {
    // These outboxes are not all handled by the normal outcome matcher yet.
    // Their provider evidence still prevents classifying Itemize mail as unrelated.
    const additional = await client.query<{ found: boolean }>(`SELECT EXISTS (
      SELECT 1 FROM admin_email_deliveries WHERE provider_id=$1
      UNION ALL SELECT 1 FROM campaign_test_email_deliveries WHERE provider_id=$1
      UNION ALL SELECT 1 FROM estimate_email_deliveries WHERE provider_id=$1
      UNION ALL SELECT 1 FROM review_request_deliveries WHERE provider_id=$1
      UNION ALL SELECT 1 FROM trial_reminder_deliveries WHERE provider_id=$1
      UNION ALL SELECT 1 FROM message_delivery_jobs WHERE provider_id=$1 AND channel='email'
      UNION ALL SELECT 1 FROM workflow_side_effect_outbox WHERE provider_id=$1 AND effect_type='email'
      UNION ALL SELECT 1 FROM stripe_subscription_webhook_events WHERE notification_provider_id=$1
    ) AS found`, [externalId]);
    return additional.rows[0].found;
  }

  private async classifyOtherApplication(
    client: PoolClient, event: NormalizedEvent, hasTarget: boolean, apply = true,
  ): Promise<EmailWebhookResult> {
    if (hasTarget || await this.hasAdditionalTarget(client, event.externalId)) {
      return apply ? this.markPending(client, event, 'sender_conflict')
        : { duplicate: false, matched: false, pending: true, reason: 'sender_conflict' };
    }
    if (!apply) return { duplicate: false, matched: false, reason: 'would_ignore' };
    await client.query(`UPDATE email_webhook_events SET
      processing_status='ignored',reconciliation_status='not_required',
      reconciliation_reason='other_application',processed_at=CURRENT_TIMESTAMP,
      reconciliation_next_attempt_at=NULL,reconciliation_lease_expires_at=NULL,
      details=details || $2::jsonb || jsonb_build_object('classifiedAt',CURRENT_TIMESTAMP)
      WHERE svix_id=$1`, [event.deliveryId, JSON.stringify({
        otherAppSender: event.details.otherAppSender, senderEvidence: event.details.senderEvidence,
      })]);
    return { duplicate: false, matched: false, ignored: true, reason: 'other_application' };
  }

  private async markPending(
    client: PoolClient,
    normalized: NormalizedEvent,
    reason: string,
  ): Promise<EmailWebhookResult> {
    await client.query(
      `UPDATE email_webhook_events SET
         processing_status = 'pending',
         reconciliation_status = 'pending',
         reconciliation_reason = $2,
         reconciliation_next_attempt_at = CURRENT_TIMESTAMP,
         processed_at = NULL
       WHERE svix_id = $1`,
      [normalized.deliveryId, reason],
    );
    return { duplicate: false, matched: false, pending: true, reason };
  }

  private async loadTargets(
    client: PoolClient,
    externalId: string,
  ): Promise<{
    campaignRecipient: TargetRow | null;
    emailLog: TargetRow | null;
    organizationCount: number;
    hasTenantTarget: boolean;
    hasOwner: boolean;
    systemSource: SystemEmailSource | null;
    deliveryReceipt: DeliveryReceiptRow | null;
  }> {
    const emailLogResult = await client.query<TargetRow>(
      `SELECT id, organization_id, contact_id, status, provider_status_at, metadata
       FROM email_logs
       WHERE external_id = $1
       ORDER BY id DESC
       FOR UPDATE`,
      [externalId],
    );
    const campaignResult = await client.query<TargetRow>(
      `SELECT id, organization_id, contact_id, status, provider_status_at,
              NULL::jsonb AS metadata
       FROM campaign_recipients
       WHERE external_message_id = $1
       ORDER BY id DESC
       FOR UPDATE`,
      [externalId],
    );
    // Include legacy outbox ownership as well as the unique durable provider receipt.
    // This prevents a corrupted/reused provider ID from crossing a tenant boundary.
    const deliveryOwners = await client.query<{ organization_id: number }>(
      `SELECT organization_id FROM invoice_email_deliveries WHERE provider_id=$1
       UNION SELECT organization_id FROM signature_delivery_outbox WHERE provider_id=$1
       UNION SELECT organization_id FROM estimate_email_deliveries WHERE provider_id=$1
       UNION SELECT organization_id FROM review_request_deliveries WHERE provider_id=$1 AND channel='email'
       UNION SELECT organization_id FROM trial_reminder_deliveries WHERE provider_id=$1
       UNION SELECT organization_id FROM workflow_side_effect_outbox WHERE provider_id=$1 AND effect_type='email'`,
      [externalId],
    );
    const receiptResult = await client.query<DeliveryReceiptRow>(
      `SELECT source,delivery_id,organization_id,provider_status,provider_status_at
       FROM delivery_provider_receipts WHERE provider_id=$1 FOR UPDATE`, [externalId],
    );
    const system = await client.query<{ source: SystemEmailSource }>(
      'SELECT source FROM system_email_receipts WHERE provider_id=$1', [externalId],
    );
    const systemSource = system.rows[0]?.source ?? null;
    const hasTenantTarget = [emailLogResult, campaignResult, deliveryOwners, receiptResult]
      .some(result => result.rows.length > 0);
    const organizationIds = new Set(
      [
        ...emailLogResult.rows.map((row) => row.organization_id),
        ...campaignResult.rows.map((row) => row.organization_id),
        ...deliveryOwners.rows.map((row) => row.organization_id),
        ...receiptResult.rows.map((row) => row.organization_id),
      ].filter(Boolean),
    );
    return {
      campaignRecipient: campaignResult.rows[0] || null,
      emailLog: emailLogResult.rows[0] || null,
      organizationCount: organizationIds.size,
      hasTenantTarget,
      hasOwner: hasTenantTarget || systemSource !== null,
      systemSource,
      deliveryReceipt: receiptResult.rows[0] || null,
    };
  }

  private async updateDeliveryReceipt(
    client: PoolClient,
    row: DeliveryReceiptRow | null,
    normalized: NormalizedEvent,
  ): Promise<DeliveryReceiptRow | null> {
    if (!row || !normalized.config) return null;
    const { eventType, eventCreatedAt, config } = normalized;
    const status = eventType === 'email.suppressed' ? 'suppressed'
      : eventType === 'email.delivery_delayed' ? 'delivery_delayed'
      : config.emailLogStatus ?? row.provider_status ?? 'sent';
    const replace = shouldReplaceStatus(row.provider_status_at, eventCreatedAt,
      row.provider_status ?? 'sent', status);
    // Provider transport events must never change invoice payment or signing state,
    // reset the retry window, or authorize another external send.
    await client.query(
      `UPDATE delivery_provider_receipts SET
         provider_status=CASE WHEN $4 THEN $5 ELSE provider_status END,
         provider_status_at=GREATEST(COALESCE(provider_status_at,'-infinity'::timestamptz),$6::timestamptz),
         last_provider_event=CASE WHEN $4 THEN $7 ELSE last_provider_event END,
         delivered_at=CASE WHEN $8 THEN LEAST(COALESCE(delivered_at,$6::timestamptz),$6::timestamptz) ELSE delivered_at END,
         bounced_at=CASE WHEN $9 THEN LEAST(COALESCE(bounced_at,$6::timestamptz),$6::timestamptz) ELSE bounced_at END
       WHERE source=$1 AND delivery_id=$2 AND organization_id=$3`,
      [row.source,row.delivery_id,row.organization_id,replace,status,eventCreatedAt.toISOString(),
        eventType,Boolean(config.delivered),Boolean(config.bounced)],
    );
    return row;
  }

  private async updateEmailLog(
    client: PoolClient,
    row: TargetRow | null,
    normalized: NormalizedEvent,
  ): Promise<{ id: number; contact_id: number | null } | null> {
    if (!row || !normalized.config) return null;
    const { config, details, eventCreatedAt, eventType } = normalized;
    const nextStatus = config.emailLogStatus || row.status;
    const status = shouldReplaceStatus(
      row.provider_status_at,
      eventCreatedAt,
      row.status,
      nextStatus,
    )
      ? nextStatus
      : row.status;
    const errorMessage = details.message || null;

    const result = await client.query<{ id: number; contact_id: number | null }>(
      `UPDATE email_logs SET
         status = $2,
         provider_status_at = GREATEST(COALESCE(provider_status_at, '-infinity'::timestamptz), $3::timestamptz),
         sent_at = CASE WHEN $4 THEN COALESCE(sent_at, $3::timestamptz) ELSE sent_at END,
         delivered_at = CASE WHEN $5 THEN COALESCE(delivered_at, $3::timestamptz) ELSE delivered_at END,
         opened_at = CASE WHEN $6 THEN COALESCE(opened_at, $3::timestamptz) ELSE opened_at END,
         clicked_at = CASE WHEN $7 THEN COALESCE(clicked_at, $3::timestamptz) ELSE clicked_at END,
         bounced_at = CASE WHEN $8 THEN COALESCE(bounced_at, $3::timestamptz) ELSE bounced_at END,
         unsubscribed_at = CASE WHEN $9 THEN COALESCE(unsubscribed_at, $3::timestamptz) ELSE unsubscribed_at END,
         error_message = CASE WHEN $10::text IS NOT NULL THEN $10 ELSE error_message END,
         metadata = COALESCE(metadata, '{}'::jsonb) || jsonb_build_object('last_provider_event', $11::text)
       WHERE id = $1
       RETURNING id, organization_id, contact_id`,
      [
        row.id,
        status,
        eventCreatedAt.toISOString(),
        Boolean(config.sent),
        Boolean(config.delivered),
        Boolean(config.opened),
        Boolean(config.clicked),
        Boolean(config.bounced),
        Boolean(config.unsubscribed),
        errorMessage,
        eventType,
      ],
    );
    return result.rows[0] || null;
  }

  private async updateCampaignRecipient(
    client: PoolClient,
    row: TargetRow | null,
    normalized: NormalizedEvent,
  ): Promise<{ id: number; contact_id: number | null } | null> {
    if (!row || !normalized.config) return null;
    const { config, details, eventCreatedAt, eventType } = normalized;
    const nextStatus = config.campaignStatus || row.status;
    const status = shouldReplaceStatus(
      row.provider_status_at,
      eventCreatedAt,
      row.status,
      nextStatus,
    )
      ? nextStatus
      : row.status;
    const link = details.link ? JSON.stringify([details.link]) : '[]';

    const result = await client.query<{ id: number; contact_id: number | null }>(
      `UPDATE campaign_recipients SET
         status = $2,
         provider_status_at = GREATEST(COALESCE(provider_status_at, '-infinity'::timestamptz), $3::timestamptz),
         sent_at = CASE WHEN $4 THEN COALESCE(sent_at, $3::timestamptz) ELSE sent_at END,
         delivered_at = CASE WHEN $5 THEN COALESCE(delivered_at, $3::timestamptz) ELSE delivered_at END,
         opened_at = CASE WHEN $6 THEN COALESCE(opened_at, $3::timestamptz) ELSE opened_at END,
         clicked_at = CASE WHEN $7 THEN COALESCE(clicked_at, $3::timestamptz) ELSE clicked_at END,
         bounced_at = CASE WHEN $8 THEN COALESCE(bounced_at, $3::timestamptz) ELSE bounced_at END,
         unsubscribed_at = CASE WHEN $9 THEN COALESCE(unsubscribed_at, $3::timestamptz) ELSE unsubscribed_at END,
         open_count = open_count + CASE WHEN $6 THEN 1 ELSE 0 END,
         click_count = click_count + CASE WHEN $7 THEN 1 ELSE 0 END,
         clicked_links = CASE WHEN $7 THEN COALESCE(clicked_links, '[]'::jsonb) || $10::jsonb ELSE clicked_links END,
         error_message = CASE WHEN $11::text IS NOT NULL THEN $11 ELSE error_message END,
         bounce_type = CASE WHEN $12::text IS NOT NULL THEN $12 ELSE bounce_type END,
         updated_at = CURRENT_TIMESTAMP
       WHERE id = $1
       RETURNING id, organization_id, contact_id`,
      [
        row.id,
        status,
        eventCreatedAt.toISOString(),
        Boolean(config.sent),
        Boolean(config.delivered),
        Boolean(config.opened),
        Boolean(config.clicked),
        Boolean(config.bounced),
        Boolean(config.unsubscribed),
        link,
        details.message || null,
        details.bounceType ||
          details.suppressionType ||
          (eventType === 'email.complained' ? 'complained' : null),
      ],
    );
    return result.rows[0] || null;
  }

  private async syncDirectDelivery(
    client: PoolClient,
    target: TargetRow,
    normalized: NormalizedEvent,
  ): Promise<void> {
    const deliveryJobId = Number(target.metadata?.message_delivery_job_id);
    if (!Number.isInteger(deliveryJobId) || deliveryJobId < 1) return;
    const delivery = await client.query<{
      id: number;
      organization_id: number;
      requested_by_user_id: number | null;
      conversation_id: number | null;
      message_id: number | null;
      channel: string;
      first_name: string | null;
      last_name: string | null;
      email: string | null;
      phone: string | null;
    }>(
      `SELECT job.id,job.organization_id,job.requested_by_user_id,
              job.conversation_id,job.message_id,job.channel,
              contact.first_name,contact.last_name,contact.email,contact.phone
       FROM message_delivery_jobs job
       LEFT JOIN contacts contact
         ON contact.organization_id=job.organization_id AND contact.id=job.contact_id
       WHERE job.organization_id=$1 AND job.id=$2
       FOR UPDATE OF job`,
      [target.organization_id, deliveryJobId],
    );
    const job = delivery.rows[0];
    if (!job?.conversation_id || !job.message_id) return;
    const terminal = [
      'email.bounced',
      'email.complained',
      'email.failed',
      'email.suppressed',
    ].includes(normalized.eventType);
    const deliveryStatus = terminal
      ? 'failed'
      : normalized.eventType === 'email.delivered'
        || normalized.eventType === 'email.opened'
        || normalized.eventType === 'email.clicked'
        ? 'delivered'
        : normalized.eventType === 'email.sent'
          ? 'sent'
          : null;
    if (deliveryStatus) {
      await client.query(
        `UPDATE messages
         SET metadata=COALESCE(metadata, '{}'::jsonb) || $3::jsonb
         WHERE organization_id=$1 AND id=$2`,
        [
          job.organization_id,
          job.message_id,
          JSON.stringify({
            delivery_status: deliveryStatus,
            provider_event: normalized.eventType,
            ...(normalized.details.message
              ? { delivery_error: normalized.details.message }
              : {}),
          }),
        ],
      );
    }
    if (!terminal) return;
    const contactName = [job.first_name, job.last_name].filter(Boolean).join(' ')
      || job.email
      || job.phone
      || 'a contact';
    await this.notifications.createForOrganizationOwnerWithClient(client, {
      organizationId: job.organization_id,
      preferredUserId: job.requested_by_user_id,
      actorUserId: job.requested_by_user_id,
      eventType: 'communication.delivery_failed',
      entityType: 'conversation',
      entityId: job.conversation_id,
      dedupeKey: `communication:delivery:${job.id}:attention`,
      payload: {
        channel: 'email',
        conversationId: job.conversation_id,
        messageId: job.message_id,
        deliveryJobId: job.id,
        providerEvent: normalized.eventType,
      },
      category: 'business',
      priority: 'high',
      title: 'Email delivery failed',
      body: `Your message to ${contactName} could not be delivered.`,
      href: `/inbox?conversation=${job.conversation_id}`,
      occurredAt: normalized.eventCreatedAt,
    });
  }

  /** Tells the owner on the day it happens, once for each email, and only while the invoice is open. */
  private async notifyInvoiceReturned(
    client: PoolClient,
    receipt: DeliveryReceiptRow,
    normalized: NormalizedEvent,
  ): Promise<void> {
    const found = await client.query<{
      id: number;
      invoice_number: string;
      requested_by_user_id: number | null;
      email_return: InvoiceEmailReturnRow | null;
    }>(
      `SELECT invoice.id, invoice.invoice_number, delivery.requested_by_user_id,
              ${invoiceEmailReturnSql('invoice')} AS email_return
       FROM invoice_email_deliveries delivery
       JOIN invoices invoice ON invoice.id = delivery.invoice_id
         AND invoice.organization_id = delivery.organization_id
       WHERE delivery.id = $1 AND delivery.organization_id = $2
         AND invoice.status IN ('draft', 'sent', 'viewed', 'partial', 'overdue')`,
      [receipt.delivery_id, receipt.organization_id],
    );
    const invoice = found.rows[0];
    const returned = invoice?.email_return;
    // A newer email replaces this one, and a returned copy leaves the customer's own email alone.
    if (!returned || Number(returned.deliveryId) !== Number(receipt.delivery_id) || returned.reachedCustomer) return;
    await this.notifications.createForOrganizationOwnerWithClient(client, {
      organizationId: receipt.organization_id,
      preferredUserId: invoice.requested_by_user_id,
      eventType: 'invoice.email_returned',
      entityType: 'invoice',
      entityId: Number(invoice.id),
      dedupeKey: `invoice:${invoice.id}:email-returned:${receipt.delivery_id}`,
      payload: {
        invoiceNumber: invoice.invoice_number,
        deliveryId: Number(receipt.delivery_id),
        providerEvent: normalized.eventType,
      },
      category: 'business',
      priority: 'high',
      ...invoiceEmailReturnNotice(invoice.invoice_number, returned),
      href: `/invoices/${invoice.id}`,
      occurredAt: normalized.eventCreatedAt,
    });
  }

  private async transaction<T>(
    operation: (client: PoolClient) => Promise<T>,
  ): Promise<T> {
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      const result = await operation(client);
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
