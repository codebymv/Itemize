import { Inject, Injectable, Logger } from '@nestjs/common';
import * as Sentry from '@sentry/node';
import { Pool, PoolClient } from 'pg';
import { businessZone } from '../common/business-day.sql';
import { HELD_FOR_THE_BUSINESS, settleRefunds } from '../common/invoice-balance';
import { PG_POOL } from '../database/database.module';
import { NotificationsService } from '../notifications/notifications.service';
import { DisputeStage, disputeStage, isOver, lossKey, StripeDispute } from './payment-dispute';
import { DisputeFacts, disputeNotice } from './payment-dispute.words';

/** Stops within the day Resend remembers a key for, so a retry can never be a second email. */
export const EMAIL_TRIES = 9;

type DisputeRow = {
  stripe_dispute_id: string;
  payment_reference: string;
  stripe_account_id: string;
  amount: string;
  currency: string;
  stage: DisputeStage;
  reason: string | null;
  answer_by: Date | null;
  closed_at: Date | null;
  told_stage: DisputeStage | null;
};

/** What a disputed payment was for. A held one has no payment on record. */
type Disputed = {
  payment_id: number | null;
  organization_id: number;
  invoice_id: number | null;
  currency: string;
  invoice_number: string | null;
  zone: string;
};

export type DisputeEmail = DisputeFacts & {
  disputeId: string;
  attempts: number;
  to: string | null;
  name: string | null;
  invoiceId: number | null;
};

@Injectable()
export class PaymentDisputesRepository {
  private readonly logger = new Logger(PaymentDisputesRepository.name);

  constructor(
    @Inject(PG_POOL) private readonly pool: Pool,
    private readonly notifications: NotificationsService,
  ) {}

  /**
   * Writes down what Stripe reports. False for news that is older than what is known: its messages
   * keep no order, and the end of a dispute can come in the same second as something before it.
   * The caller holds the lock of the payment reference.
   */
  async remember(client: PoolClient, dispute: StripeDispute): Promise<boolean> {
    const stage = disputeStage(dispute.status);
    const { rowCount } = await client.query(
      `INSERT INTO payment_disputes AS known (
         stripe_dispute_id, payment_reference, stripe_account_id, amount, currency, status, stage,
         reason, refundable, answer_by, opened_at, closed_at, reported_at
       ) VALUES ($1, $2, $3, $4::numeric, $5, $6, $7, $8, $9, $10, $11, $12, $13)
       ON CONFLICT (stripe_dispute_id) DO UPDATE
         SET amount = EXCLUDED.amount, currency = EXCLUDED.currency, status = EXCLUDED.status,
             stage = EXCLUDED.stage, reason = EXCLUDED.reason, refundable = EXCLUDED.refundable,
             answer_by = EXCLUDED.answer_by, closed_at = EXCLUDED.closed_at,
             reported_at = EXCLUDED.reported_at, updated_at = CURRENT_TIMESTAMP
         WHERE EXCLUDED.reported_at > known.reported_at
            OR (EXCLUDED.reported_at = known.reported_at AND known.closed_at IS NULL)`,
      [dispute.disputeId, dispute.paymentReference, dispute.stripeAccountId, dispute.amount, dispute.currency,
        dispute.status, stage, dispute.reason, dispute.refundable, dispute.answerBy, dispute.openedAt,
        isOver(stage) ? dispute.reportedAt : null, dispute.reportedAt],
    );
    // Those that were never about a payment made here.
    await client.query(
      `DELETE FROM payment_disputes old
       WHERE old.organization_id IS NULL AND old.updated_at < CURRENT_TIMESTAMP - INTERVAL '90 days'`,
    );
    return rowCount === 1;
  }

  /**
   * Brings a payment in line with every dispute known about it, and tells the owner what is new.
   * It gives the same result whichever Stripe reported first, the payment or the dispute.
   */
  async settle(client: PoolClient, paymentReference: string, stripeAccountId: string): Promise<boolean> {
    const { rows: disputes } = await client.query<DisputeRow>(
      `SELECT stripe_dispute_id, payment_reference, stripe_account_id, amount::text, currency, stage, reason,
              answer_by, closed_at, told_stage
       FROM payment_disputes WHERE payment_reference = $1 AND stripe_account_id = $2
       ORDER BY opened_at, stripe_dispute_id FOR UPDATE`,
      [paymentReference, stripeAccountId],
    );
    if (disputes.length === 0) return false;
    const about = await this.disputed(client, paymentReference, stripeAccountId);
    if (!about) return false;
    for (const dispute of disputes) {
      if (about.payment_id !== null) await this.bookLoss(client, dispute, about, about.payment_id);
      await this.tell(client, dispute, about);
    }
    return true;
  }

  private async disputed(client: PoolClient, reference: string, account: string): Promise<Disputed | null> {
    const { rows } = await client.query<Disputed>(
      `SELECT payment.id AS payment_id, payment.organization_id, payment.invoice_id, payment.currency,
              invoice.invoice_number, ${businessZone('payment.organization_id')} AS zone
       FROM payments payment
       JOIN payment_settings settings
         ON settings.organization_id = payment.organization_id AND settings.stripe_account_id = $2
       LEFT JOIN invoices invoice
         ON invoice.id = payment.invoice_id AND invoice.organization_id = payment.organization_id
       WHERE payment.stripe_payment_intent_id = $1
       FOR UPDATE OF payment`,
      [reference, account],
    );
    if (rows[0]) return rows[0];
    const held = await client.query<Disputed>(
      `SELECT NULL::int AS payment_id, hold.organization_id, hold.invoice_id, hold.currency,
              invoice.invoice_number, ${businessZone('hold.organization_id')} AS zone
       FROM invoice_payment_holds hold
       JOIN payment_settings settings
         ON settings.organization_id = hold.organization_id AND settings.stripe_account_id = hold.stripe_account_id
       JOIN invoices invoice ON invoice.id = hold.invoice_id AND invoice.organization_id = hold.organization_id
       WHERE hold.payment_reference = $1 AND hold.stripe_account_id = $2 AND hold.reason IN ${HELD_FOR_THE_BUSINESS}`,
      [reference, account],
    );
    return held.rows[0] ?? null;
  }

  /**
   * A lost dispute is money that went back, like a refund, so the invoice doesn't ask for it
   * again. It never counts for more than is left of the payment. A later win takes it off again.
   */
  private async bookLoss(client: PoolClient, dispute: DisputeRow, about: Disputed, paymentId: number): Promise<void> {
    const key = lossKey(dispute.stripe_dispute_id);
    if (dispute.stage === 'lost' && dispute.currency !== about.currency.toUpperCase()) {
      this.logger.warn('A dispute was lost in another currency than its payment, so nothing was booked');
      Sentry.captureMessage('A dispute was lost in another currency than its payment', 'warning');
      return;
    }
    const { rowCount } = dispute.stage === 'lost'
      ? await client.query(
        `INSERT INTO payment_refunds AS booked (
           organization_id, payment_id, idempotency_key, amount, currency, status, completed_at)
         SELECT $1::int, $2::int, $3::varchar, LEAST($4::numeric, payment.amount - given.amount), payment.currency,
                'succeeded', $5::timestamptz
         FROM payments payment
         CROSS JOIN LATERAL (
           SELECT COALESCE(SUM(refund.amount), 0) AS amount FROM payment_refunds refund
           WHERE refund.payment_id = payment.id AND refund.status = 'succeeded' AND refund.idempotency_key <> $3) given
         WHERE payment.id = $2 AND payment.organization_id = $1 AND payment.amount > given.amount
         ON CONFLICT (organization_id, payment_id, idempotency_key) DO UPDATE
           SET amount = EXCLUDED.amount, status = 'succeeded', completed_at = EXCLUDED.completed_at,
               updated_at = CURRENT_TIMESTAMP
           WHERE booked.status <> 'succeeded'`,
        [about.organization_id, paymentId, key, dispute.amount, dispute.closed_at],
      )
      : await client.query(
        `UPDATE payment_refunds SET status = 'canceled', updated_at = CURRENT_TIMESTAMP
         WHERE organization_id = $1 AND payment_id = $2 AND idempotency_key = $3 AND status = 'succeeded'`,
        [about.organization_id, paymentId, key],
      );
    if (rowCount) await settleRefunds(client, about.organization_id, paymentId);
  }

  private async tell(client: PoolClient, dispute: DisputeRow, about: Disputed): Promise<void> {
    const news = dispute.stage !== dispute.told_stage;
    // The notice about a held payment that went back says this one already.
    const notice = news && !(about.payment_id === null && dispute.stage === 'lost')
      ? disputeNotice(this.facts(dispute, about)) : null;
    if (notice) {
      await this.notifications.createForOrganizationOwnerWithClient(client, {
        organizationId: about.organization_id,
        eventType: `payment.dispute_${dispute.stage}`,
        entityType: 'invoice',
        entityId: about.invoice_id,
        dedupeKey: `stripe-dispute:${dispute.stripe_dispute_id}:${dispute.stage}`,
        payload: {
          invoiceNumber: about.invoice_number,
          amount: dispute.amount,
          currency: dispute.currency,
          answerBy: dispute.answer_by,
        },
        category: 'billing',
        priority: isOver(dispute.stage) && dispute.stage !== 'lost' ? 'normal' : 'high',
        title: notice.title,
        body: notice.body,
        href: about.invoice_id ? `/invoices/${about.invoice_id}` : '/invoices/payments',
      });
    }
    // An email only while there is something to answer, and none that is overtaken by the end.
    await client.query(
      `UPDATE payment_disputes
       SET organization_id = $2, payment_id = $3, invoice_id = $4, told_stage = stage,
           email_after = CASE WHEN closed_at IS NOT NULL THEN NULL WHEN $5 THEN CURRENT_TIMESTAMP ELSE email_after END,
           email_attempts = CASE WHEN $5 THEN 0 ELSE email_attempts END
       WHERE stripe_dispute_id = $1`,
      [dispute.stripe_dispute_id, about.organization_id, about.payment_id, about.invoice_id, news],
    );
  }

  private facts(dispute: DisputeRow, about: Disputed): DisputeFacts {
    return {
      stage: dispute.stage,
      amount: dispute.amount,
      currency: dispute.currency,
      reason: dispute.reason,
      answerBy: dispute.answer_by,
      zone: about.zone,
      invoiceNumber: about.invoice_number,
    };
  }

  /** The next email that is due. Taking it already sets the time of the next try, so a crash loses nothing. */
  async claimEmail(): Promise<DisputeEmail | null> {
    const { rows: [row] } = await this.pool.query<DisputeRow & {
      email_attempts: number; zone: string; invoice_id: number | null; invoice_number: string | null;
      email: string | null; name: string | null;
    }>(
      `WITH due AS (
         SELECT stripe_dispute_id FROM payment_disputes
         WHERE email_after <= CURRENT_TIMESTAMP AND closed_at IS NULL
         ORDER BY email_after LIMIT 1 FOR UPDATE SKIP LOCKED
       ), taken AS (
         UPDATE payment_disputes dispute
         SET email_attempts = dispute.email_attempts + 1,
             email_after = CURRENT_TIMESTAMP + INTERVAL '1 minute' * POWER(2, dispute.email_attempts)
         FROM due WHERE dispute.stripe_dispute_id = due.stripe_dispute_id
         RETURNING dispute.*
       )
       SELECT taken.stripe_dispute_id, taken.amount::text, taken.currency, taken.stage, taken.reason, taken.answer_by,
              taken.email_attempts, taken.invoice_id, invoice.invoice_number,
              ${businessZone('taken.organization_id')} AS zone, owner.email, owner.name
       FROM taken
       LEFT JOIN invoices invoice ON invoice.id = taken.invoice_id AND invoice.organization_id = taken.organization_id
       LEFT JOIN LATERAL (
         SELECT NULLIF(BTRIM(users.email), '') AS email, NULLIF(BTRIM(users.name), '') AS name
         FROM organization_members member JOIN users ON users.id = member.user_id
         WHERE member.organization_id = taken.organization_id AND member.role = 'owner'
         ORDER BY member.joined_at NULLS LAST, member.user_id LIMIT 1
       ) owner ON TRUE`,
    );
    return row ? {
      disputeId: row.stripe_dispute_id, attempts: Number(row.email_attempts), to: row.email, name: row.name,
      stage: row.stage, amount: row.amount, currency: row.currency, reason: row.reason, answerBy: row.answer_by,
      zone: row.zone, invoiceNumber: row.invoice_number, invoiceId: row.invoice_id === null ? null : Number(row.invoice_id),
    } : null;
  }

  /** Sent, or given up. One for a later stage stays due. */
  async emailDone(disputeId: string, stage: DisputeStage): Promise<void> {
    await this.pool.query(
      'UPDATE payment_disputes SET email_after = NULL WHERE stripe_dispute_id = $1 AND stage = $2',
      [disputeId, stage],
    );
  }
}
