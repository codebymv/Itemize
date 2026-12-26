import { eligibleOrganization } from '../launch/policy';
import { Inject, Injectable, Logger } from '@nestjs/common';
import * as Sentry from '@sentry/node';
import { Pool, PoolClient } from 'pg';
import { PG_POOL } from '../database/database.module';
import {
  StripeInvoiceEvent,
  StripeInvoiceWebhookRepositoryResult,
} from './invoice-webhooks.types';
import { NotificationsService } from '../notifications/notifications.service';

type InvoicePaymentRow = {
  id: number;
  organization_id: number;
  contact_id: number | null;
  total: string;
  amount_paid: string;
  amount_due: string;
  currency: string;
  status: string;
  invoice_number: string;
  created_by: number | null;
  customer_name: string | null;
  stripe_payment_intent_id: string | null;
};

/** The link a checkout was opened from, as this system recorded it when it issued the link. */
type IssuedLink = {
  organization_id: number;
  invoice_id: number;
  amount: string | null;
  currency: string | null;
  status: string;
  account: string | null;
};

type PaidCheckout = {
  sessionId: string;
  reference: string;
  amount: string;
  currency: string;
  account: string | null;
  metadataOrganizationId: string | null;
};

export type PaymentHoldReason =
  | 'invoice_missing' | 'link_missing' | 'link_mismatch' | 'link_retired'
  | 'organization_mismatch' | 'account_mismatch' | 'invoice_closed'
  | 'currency_mismatch' | 'amount_mismatch' | 'exceeds_balance';

const PAYABLE = ['draft', 'sent', 'viewed', 'partial', 'overdue'];
const cents = (value: unknown): number => Math.round(Number(value) * 100);
const money = (amount: string, currency: string): string => new Intl.NumberFormat('en-US', {
  style: 'currency',
  currency,
}).format(Number(amount));

type Refund = NonNullable<StripeInvoiceEvent['refund']>;
/** Stripe keeps no order between its events, so an earlier status never replaces a later one. */
const refundStage = (status: string) => `CASE ${status}
  WHEN 'failed' THEN 2 WHEN 'canceled' THEN 2 WHEN 'succeeded' THEN 1 ELSE 0 END`;

@Injectable()
export class InvoiceWebhooksRepository {
  private readonly logger = new Logger(InvoiceWebhooksRepository.name);

  constructor(
    @Inject(PG_POOL) private readonly pool: Pool,
    private readonly notifications: NotificationsService,
  ) {}

  async process(event: StripeInvoiceEvent): Promise<StripeInvoiceWebhookRepositoryResult> {
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      const result = await this.processWith(client, event);
      await client.query('COMMIT');
      return result;
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    } finally {
      client.release();
    }
  }

  private async processWith(
    client: PoolClient,
    event: StripeInvoiceEvent,
  ): Promise<StripeInvoiceWebhookRepositoryResult> {
    const claim = await client.query(
      `INSERT INTO stripe_webhook_events (event_id, event_type)
       VALUES ($1, $2)
       ON CONFLICT (event_id) DO NOTHING
       RETURNING event_id`,
      [event.id, event.type],
    );
    if (claim.rowCount !== 1) {
      return { received: true, duplicateEvent: true, handled: false };
    }

    if (event.type === 'checkout.session.expired') {
      const session = event.session;
      if (!session) {
        throw new Error('Verified Stripe expiration is missing Checkout evidence');
      }
      const expired = await client.query<{
        organization_id: number;
        invoice_id: number;
      }>(
        `UPDATE invoice_payment_link_intents
         SET status = 'rejected',
             last_error = 'Stripe Checkout session expired before payment',
             updated_at = CURRENT_TIMESTAMP
         WHERE provider_session_id = $1
           AND status IN ('processing', 'ready', 'reconciliation_required')
         RETURNING organization_id, invoice_id`,
        [session.id],
      );
      const intent = expired.rows[0];
      if (!intent) {
        return {
          received: true,
          duplicateEvent: false,
          handled: false,
          reason: 'checkout_session_not_active',
        };
      }
      await client.query(
        `UPDATE invoices
         SET stripe_payment_intent_id = NULL,
             stripe_hosted_invoice_url = NULL,
             updated_at = CURRENT_TIMESTAMP
         WHERE id = $1
           AND organization_id = $2
           AND stripe_payment_intent_id = $3`,
        [intent.invoice_id, intent.organization_id, session.id],
      );
      return { received: true, duplicateEvent: false, handled: true };
    }
    if (
      event.type === 'account.updated' ||
      event.type === 'account.application.deauthorized'
    ) {
      const account = event.connectedAccount;
      if (!account || account.connected === null) {
        throw new Error('Verified Stripe account event is missing readiness evidence');
      }
      const updated = await client.query(
        `UPDATE payment_settings
         SET stripe_connected = $2,
             stripe_connected_at = CASE
               WHEN $2 THEN COALESCE(stripe_connected_at, CURRENT_TIMESTAMP)
               ELSE NULL
             END,
             updated_at = CURRENT_TIMESTAMP
         WHERE stripe_account_id = $1`,
        [account.stripeAccountId, account.connected],
      );
      return {
        received: true,
        duplicateEvent: false,
        handled: updated.rowCount === 1,
        ...(updated.rowCount === 1 ? {} : { reason: 'connected_account_not_found' }),
      };
    }
    if (
      event.type === 'refund.created' ||
      event.type === 'refund.updated' ||
      event.type === 'refund.failed'
    ) {
      if (!event.refund) throw new Error('Verified Stripe refund event is missing refund evidence');
      return this.processRefund(client, event.refund);
    }
    if (event.type !== 'checkout.session.completed') {
      return {
        received: true,
        duplicateEvent: false,
        handled: false,
        reason: 'unhandled_event',
      };
    }

    const session = event.session;
    if (!session?.invoiceId || session.paymentStatus !== 'paid') {
      return {
        received: true,
        duplicateEvent: false,
        handled: false,
        reason: 'checkout_not_payable',
      };
    }
    if (!session.amount || !session.currency || !session.paymentReference) {
      throw new Error('Verified Stripe checkout is missing payment evidence');
    }

    await client.query('SELECT pg_advisory_xact_lock(hashtext($1))', [
      session.paymentReference,
    ]);
    const existing = await client.query(
      `SELECT false AS held FROM payments WHERE stripe_payment_intent_id = $1
       UNION ALL SELECT true FROM invoice_payment_holds WHERE payment_reference = $1
       LIMIT 1`,
      [session.paymentReference],
    );
    if (existing.rows.length > 0) {
      if (existing.rows[0].held) {
        return { received: true, duplicateEvent: false, handled: false, reason: 'payment_held' };
      }
      return {
        received: true,
        duplicateEvent: false,
        handled: true,
        duplicatePayment: true,
      };
    }

    const invoiceResult = await client.query<InvoicePaymentRow>(
      `SELECT id, organization_id, contact_id, total, amount_paid, amount_due,
              currency, status, invoice_number, created_by, customer_name, stripe_payment_intent_id
       FROM invoices
       WHERE id = $1
       FOR UPDATE`,
      [session.invoiceId],
    );
    const invoice = invoiceResult.rows[0] ?? null;
    const paid: PaidCheckout = {
      sessionId: session.id,
      reference: session.paymentReference,
      amount: session.amount,
      currency: session.currency,
      account: session.stripeAccountId,
      metadataOrganizationId: session.metadataOrganizationId,
    };
    // The invoice named by the checkout is not enough. Anyone with a connected
    // account can open a checkout that names any invoice.
    const problem = invoice
      ? await this.settlementProblem(client, paid, invoice)
      : 'invoice_missing';
    if (!invoice || problem) {
      return this.hold(client, event.id, paid, invoice, problem ?? 'invoice_missing');
    }

    const inserted = await client.query<{ id: number }>(
      `INSERT INTO payments (
         organization_id, invoice_id, contact_id, amount, currency,
         payment_method, status, stripe_payment_intent_id, paid_at
       ) VALUES ($1, $2, $3, $4::numeric, $5, 'stripe', 'succeeded', $6,
                 CURRENT_TIMESTAMP)
       RETURNING id`,
      [
        invoice.organization_id,
        session.invoiceId,
        invoice.contact_id,
        session.amount,
        session.currency,
        session.paymentReference,
      ],
    );
    await client.query(
      `UPDATE invoice_payment_link_intents
       SET status = 'paid', updated_at = CURRENT_TIMESTAMP
       WHERE provider_session_id = $1
         AND organization_id = $2
         AND invoice_id = $3`,
      [session.id, invoice.organization_id, session.invoiceId],
    );
    const updated = await client.query<InvoicePaymentRow>(
      `UPDATE invoices
       SET amount_paid = COALESCE(amount_paid, 0) + $1::numeric,
           amount_due = GREATEST(
             0,
             total - (COALESCE(amount_paid, 0) + $1::numeric)
           ),
           status = CASE
             WHEN total - (COALESCE(amount_paid, 0) + $1::numeric) <= 0
             THEN 'paid'
             ELSE 'partial'
           END,
           paid_at = CASE
             WHEN total - (COALESCE(amount_paid, 0) + $1::numeric) <= 0
             THEN COALESCE(paid_at, CURRENT_TIMESTAMP)
             ELSE paid_at
           END,
           updated_at = CURRENT_TIMESTAMP
       WHERE id = $2
       RETURNING id, organization_id, contact_id, total, amount_paid,
                 amount_due, currency, status, invoice_number, created_by,
                 customer_name`,
      [session.amount, session.invoiceId],
    );
    const balance = updated.rows[0];
    if (!balance) throw new Error('Invoice disappeared inside webhook transaction');
    if (balance.status === 'paid' && invoice.status !== 'paid') {
      await client.query(
        `INSERT INTO workflow_triggers (
           workflow_id, organization_id, contact_id, trigger_type,
           entity_type, entity_id, payload, status, event_key,
           source, occurred_at, next_attempt_at
         ) SELECT NULL, $1, $2, 'invoice_paid', 'invoice', $3, $4::jsonb,
           'queued', $5, 'domain', CURRENT_TIMESTAMP, CURRENT_TIMESTAMP FROM (SELECT $1::int id) scope WHERE ${eligibleOrganization('scope.id','workflows')}
         ON CONFLICT (event_key) WHERE event_key IS NOT NULL DO NOTHING`,
        [
          invoice.organization_id,
          invoice.contact_id,
          session.invoiceId,
          JSON.stringify({
            amount_paid: Number(balance.amount_paid),
            invoice_id: session.invoiceId,
            payment_id: Number(inserted.rows[0].id),
            payment_method: 'stripe',
            payment_reference: session.paymentReference,
            stripe_event_id: event.id,
            total: Number(invoice.total),
          }),
          `domain:invoice_paid:${session.invoiceId}`,
        ],
      );
      const recipientUserId = await this.notificationRecipient(
        client,
        invoice.organization_id,
        invoice.created_by,
      );
      if (recipientUserId) {
        const formattedTotal = new Intl.NumberFormat('en-US', {
          style: 'currency',
          currency: invoice.currency || 'USD',
        }).format(Number(invoice.total || 0));
        const customer = invoice.customer_name?.trim() || 'Your customer';
        await this.notifications.createWithClient(client, {
          organizationId: invoice.organization_id,
          recipientUserId,
          eventType: 'invoice.paid',
          entityType: 'invoice',
          entityId: session.invoiceId,
          dedupeKey: `invoice:${session.invoiceId}:paid`,
          payload: {
            invoiceNumber: invoice.invoice_number,
            customerName: customer,
            total: invoice.total,
            currency: invoice.currency,
            paymentId: Number(inserted.rows[0].id),
          },
          category: 'billing',
          priority: 'high',
          title: 'Invoice paid',
          body: `${customer} paid ${invoice.invoice_number} in full for ${formattedTotal}.`,
          href: `/invoices/${session.invoiceId}`,
        });
      }
    }
    for (const refund of await this.earlierRefunds(client, paid)) await this.processRefund(client, refund);
    return {
      received: true,
      duplicateEvent: false,
      handled: true,
      duplicatePayment: false,
      ...(balance.status === 'paid' && invoice.status !== 'paid' ? {
        activation: {
          organizationId: invoice.organization_id,
          invoiceId: session.invoiceId,
        },
      } : {}),
    };
  }

  /**
   * Why a paid checkout cannot be credited as it stands, or null when it pays
   * a link this system issued: for this invoice and organization, on the
   * organization's own connected account, for the amount and currency the link
   * asked for, and for no more than the balance still owed.
   */
  private async settlementProblem(
    client: PoolClient,
    paid: PaidCheckout,
    invoice: InvoicePaymentRow,
  ): Promise<PaymentHoldReason | null> {
    // A link is issued on request or with an invoice email. One checkout can serve both.
    const issued = await client.query<IssuedLink>(
      `SELECT organization_id, invoice_id, amount, currency, status, account
       FROM (
         SELECT 0 AS preference, intent.id, intent.organization_id, intent.invoice_id,
                intent.amount_due::text AS amount, intent.currency, intent.status,
                intent.stripe_account_id AS account
         FROM invoice_payment_link_intents intent
         WHERE intent.provider_session_id = $1
         UNION ALL
         SELECT 1, delivery.id, delivery.organization_id, delivery.invoice_id,
                delivery.payload->'invoice'->>'amount_due',
                COALESCE(delivery.payload->'invoice'->>'currency', 'USD'),
                CASE WHEN delivery.status = 'sent' THEN 'ready' ELSE 'unconfirmed' END,
                delivery.payment_account_id
         FROM invoice_email_deliveries delivery
         WHERE delivery.payment_session_id = $1
       ) issued
       ORDER BY preference, id DESC
       LIMIT 1`,
      [paid.sessionId],
    );
    const link = issued.rows[0];
    if (!link) return 'link_missing';
    if (
      Number(link.invoice_id) !== Number(invoice.id) ||
      Number(link.organization_id) !== Number(invoice.organization_id)
    ) {
      return 'link_mismatch';
    }
    if (
      paid.metadataOrganizationId !== String(invoice.organization_id)
    ) {
      return 'organization_mismatch';
    }
    const own = await this.connectedAccount(client, invoice.organization_id);
    if (
      !paid.account ||
      paid.account !== own ||
      link.account !== paid.account
    ) {
      return 'account_mismatch';
    }
    // Expired, replaced, or never handed to the payer.
    if (link.status !== 'ready' || invoice.stripe_payment_intent_id !== paid.sessionId) return 'link_retired';
    if (!PAYABLE.includes(invoice.status)) return 'invoice_closed';
    if (
      paid.currency !== String(invoice.currency || '').toUpperCase() ||
      paid.currency !== String(link.currency || '').toUpperCase()
    ) {
      return 'currency_mismatch';
    }
    if (cents(paid.amount) <= 0 || cents(paid.amount) !== cents(link.amount)) return 'amount_mismatch';
    if (cents(paid.amount) > cents(invoice.amount_due)) return 'exceeds_balance';
    return null;
  }

  /**
   * Records a paid checkout that must not be credited, and tells the people who
   * can settle it. Nothing is added to an invoice or to the payment history.
   */
  private async hold(
    client: PoolClient,
    eventId: string,
    paid: PaidCheckout,
    invoice: InvoicePaymentRow | null,
    reason: PaymentHoldReason,
  ): Promise<StripeInvoiceWebhookRepositoryResult> {
    const inserted = await client.query(
      `INSERT INTO invoice_payment_holds (
         stripe_event_id, provider_session_id, payment_reference, stripe_account_id,
         organization_id, invoice_id, amount, currency, reason
       ) VALUES ($1, $2, $3, $4, $5, $6, $7::numeric, $8, $9)
       ON CONFLICT DO NOTHING
       RETURNING id`,
      [
        eventId,
        paid.sessionId,
        paid.reference,
        paid.account,
        invoice?.organization_id ?? null,
        invoice?.id ?? null,
        paid.amount,
        paid.currency,
        reason,
      ],
    );
    const returned = inserted.rowCount === 1 && paid.account
      && await this.settleByRefund(client, paid.reference, paid.account, 'earlier') === 'closed';
    if (inserted.rowCount === 1 && !returned) {
      this.logger.warn('Card payment held for review', { reason });
      Sentry.captureMessage(`Card payment held for review: ${reason}`, 'warning');
      // The owner hears about it only when the money reached their own account.
      const own = invoice
        ? await this.connectedAccount(client, invoice.organization_id)
        : null;
      if (invoice && paid.account && paid.account === own) {
        const amount = money(paid.amount, paid.currency);
        await this.notifications.createForOrganizationOwnerWithClient(client, {
          organizationId: invoice.organization_id,
          preferredUserId: invoice.created_by,
          eventType: 'invoice.payment_held',
          entityType: 'invoice',
          entityId: invoice.id,
          dedupeKey: `invoice:${invoice.id}:payment-held:${paid.reference}`,
          payload: {
            invoiceNumber: invoice.invoice_number,
            amount: paid.amount,
            currency: paid.currency,
            reason,
          },
          category: 'billing',
          priority: 'high',
          title: 'Card payment held for review',
          body: `A card payment of ${amount} for ${invoice.invoice_number} did not match what the invoice asked for, so it was not applied. Support has been told and will review it.`,
          href: `/invoices/${invoice.id}`,
        });
      }
    }
    return {
      received: true,
      duplicateEvent: false,
      handled: false,
      reason: 'payment_held',
    };
  }

  private async connectedAccount(
    client: PoolClient,
    organizationId: number,
  ): Promise<string | null> {
    const settings = await client.query<{ stripe_account_id: string | null }>(
      'SELECT stripe_account_id FROM payment_settings WHERE organization_id = $1 AND stripe_connected FOR SHARE',
      [organizationId],
    );
    return settings.rows[0]?.stripe_account_id?.trim() || null;
  }

  private async notificationRecipient(
    client: PoolClient,
    organizationId: number,
    preferredUserId: number | null,
  ): Promise<number | null> {
    const result = await client.query<{ user_id: number }>(
      `SELECT member.user_id
       FROM organization_members member
       WHERE member.organization_id=$1
         AND (member.user_id=$2 OR member.role='owner')
       ORDER BY CASE WHEN member.user_id=$2 THEN 0 ELSE 1 END,
                member.joined_at,member.user_id
       LIMIT 1`,
      [organizationId, preferredUserId],
    );
    return result.rows[0] ? Number(result.rows[0].user_id) : null;
  }

  /** Refunds Stripe reported before it reported the payment itself. */
  private async earlierRefunds(client: PoolClient, paid: PaidCheckout): Promise<Refund[]> {
    const { rows } = await client.query<Refund>(
      `DELETE FROM unmatched_payment_refunds
       WHERE payment_reference = $1 AND stripe_account_id = $2 AND currency = $3
       RETURNING stripe_refund_id AS "refundId", payment_reference AS "paymentReference",
                 stripe_account_id AS "stripeAccountId", amount::text, currency, status,
                 NULL AS reason, NULL AS "failureCode"`,
      [paid.reference, paid.account, paid.currency],
    );
    return rows;
  }

  /** A refund whose payment isn't on any invoice: it is on hold, or not reported yet, or none of ours. */
  private async rememberRefund(
    client: PoolClient,
    refund: Refund,
  ): Promise<StripeInvoiceWebhookRepositoryResult> {
    await client.query(
      `INSERT INTO unmatched_payment_refunds AS known (
         stripe_refund_id, payment_reference, stripe_account_id, amount, currency, status
       ) VALUES ($1, $2, $3, $4::numeric, $5, $6)
       ON CONFLICT (stripe_refund_id) DO UPDATE
         SET status = EXCLUDED.status, updated_at = CURRENT_TIMESTAMP
         WHERE ${refundStage('EXCLUDED.status')} > ${refundStage('known.status')}`,
      [refund.refundId, refund.paymentReference, refund.stripeAccountId,
        refund.amount, refund.currency, refund.status],
    );
    // Connected accounts also report refunds that have nothing to do with us. Stripe repeats an
    // event for three days and a refund can fail for 30, so after 90 only an open hold needs its own.
    await client.query(
      `DELETE FROM unmatched_payment_refunds old
       WHERE old.updated_at < CURRENT_TIMESTAMP - INTERVAL '90 days'
         AND NOT EXISTS (SELECT 1 FROM invoice_payment_holds hold
           WHERE hold.payment_reference = old.payment_reference AND hold.status = 'open')`,
    );
    const hold = await this.settleByRefund(
      client, refund.paymentReference, refund.stripeAccountId, refund.refundId,
    );
    return {
      received: true,
      duplicateEvent: false,
      handled: hold === 'closed' || hold === 'reopened',
      reason: hold ? `payment_hold_${hold}` : 'payment_not_found',
    };
  }

  /**
   * A held payment is settled without anyone's help once all of it went back to the payer.
   * If Stripe says later that such a refund failed, the business has the money again, so
   * the payment is on hold again. A hold that a person closed stays as they left it.
   */
  private async settleByRefund(
    client: PoolClient,
    paymentReference: string,
    stripeAccountId: string,
    cause: string,
  ): Promise<'closed' | 'reopened' | 'unchanged' | null> {
    const { rows: [hold] } = await client.query<{
      id: string; status: string; amount: string; currency: string; closed_by_refund: boolean;
      organization_id: number | null; invoice_id: number | null; returned: boolean; refunds: string;
    }>(
      `SELECT hold.id, hold.status, hold.amount::text, hold.currency, hold.closed_by_refund,
              hold.organization_id, hold.invoice_id,
              back.amount > 0 AND back.amount >= hold.amount AS returned, back.refunds
       FROM invoice_payment_holds hold
       CROSS JOIN LATERAL (
         SELECT COALESCE(SUM(refund.amount), 0) AS amount,
                COALESCE(STRING_AGG(refund.stripe_refund_id, ', ' ORDER BY refund.stripe_refund_id), '') AS refunds
         FROM unmatched_payment_refunds refund
         WHERE refund.payment_reference = hold.payment_reference
           AND refund.stripe_account_id = hold.stripe_account_id
           AND refund.currency = hold.currency AND refund.status = 'succeeded'
       ) back
       WHERE hold.payment_reference = $1 AND hold.stripe_account_id = $2
       FOR UPDATE OF hold`,
      [paymentReference, stripeAccountId],
    );
    if (!hold) return null;
    const closing = hold.status === 'open' && hold.returned;
    const reopening = hold.closed_by_refund && !hold.returned;
    if (!closing && !reopening) return 'unchanged';
    if (closing) {
      await client.query(
        `UPDATE invoice_payment_holds
         SET status = 'resolved', resolution = 'refunded', resolution_note = $2,
             resolved_at = CURRENT_TIMESTAMP, closed_by_refund = TRUE
         WHERE id = $1`,
        [hold.id, `Closed by itself, not by a person: Stripe reported that all of ${money(hold.amount, hold.currency)} went back to the payer (${hold.refunds}).`],
      );
    } else {
      await client.query(
        `UPDATE invoice_payment_holds
         SET status = 'open', resolution = NULL, resolution_note = NULL, resolved_by = NULL,
             resolved_at = NULL, closed_by_refund = FALSE
         WHERE id = $1`,
        [hold.id],
      );
      this.logger.warn('A held card payment is open again because its refund failed');
      Sentry.captureMessage('A held card payment is open again because its refund failed', 'warning');
    }
    await this.tellOwnerAboutHeldRefund(
      client, hold, stripeAccountId, closing, `${paymentReference}:${closing ? 'refunded' : 'refund-failed'}:${cause}`,
    );
    return closing ? 'closed' : 'reopened';
  }

  private async tellOwnerAboutHeldRefund(
    client: PoolClient,
    hold: { organization_id: number | null; invoice_id: number | null; amount: string; currency: string },
    stripeAccountId: string,
    returned: boolean,
    key: string,
  ): Promise<void> {
    if (!hold.organization_id || !hold.invoice_id
      || await this.connectedAccount(client, hold.organization_id) !== stripeAccountId) return;
    const { rows: [invoice] } = await client.query<{ invoice_number: string; created_by: number | null }>(
      'SELECT invoice_number, created_by FROM invoices WHERE id = $1 AND organization_id = $2',
      [hold.invoice_id, hold.organization_id],
    );
    if (!invoice) return;
    const amount = money(hold.amount, hold.currency);
    await this.notifications.createForOrganizationOwnerWithClient(client, {
      organizationId: hold.organization_id,
      preferredUserId: invoice.created_by,
      eventType: returned ? 'invoice.payment_hold_refunded' : 'invoice.payment_hold_reopened',
      entityType: 'invoice',
      entityId: hold.invoice_id,
      dedupeKey: `invoice:${hold.invoice_id}:payment-held:${key}`,
      payload: { invoiceNumber: invoice.invoice_number, amount: hold.amount, currency: hold.currency },
      category: 'billing',
      priority: returned ? 'normal' : 'high',
      title: returned ? 'Held card payment refunded' : 'Refund of a held card payment failed',
      body: returned
        ? `The card payment of ${amount} for ${invoice.invoice_number} went back to the customer, so it is no longer held for review.`
        : `Stripe could not give the card payment of ${amount} for ${invoice.invoice_number} back, so the money is in your Stripe account again. Give it back another way. The payment is held for review again.`,
      href: `/invoices/${hold.invoice_id}`,
    });
  }

  private async processRefund(
    client: PoolClient,
    refund: Refund,
  ): Promise<StripeInvoiceWebhookRepositoryResult> {
    // The same lock as for the payment itself, so the two can't miss each other.
    await client.query('SELECT pg_advisory_xact_lock(hashtext($1))', [refund.paymentReference]);
    const paymentResult = await client.query<{
      id: number;
      organization_id: number;
      invoice_id: number | null;
      created_by: number | null;
      customer_name: string | null;
      invoice_number: string | null;
      amount: string;
      currency: string;
    }>(
      `SELECT payment.id,payment.organization_id,payment.invoice_id,
              invoice.created_by,invoice.customer_name,invoice.invoice_number,
              payment.amount,payment.currency
       FROM payments payment
       JOIN payment_settings settings
         ON settings.organization_id=payment.organization_id
        AND settings.stripe_account_id=$2
       LEFT JOIN invoices invoice
         ON invoice.id=payment.invoice_id
        AND invoice.organization_id=payment.organization_id
       WHERE payment.stripe_payment_intent_id=$1
       FOR UPDATE OF payment`,
      [refund.paymentReference, refund.stripeAccountId],
    );
    const payment = paymentResult.rows[0];
    if (!payment) return this.rememberRefund(client, refund);
    if (payment.currency.toUpperCase() !== refund.currency) {
      throw new Error('Verified Stripe refund currency mismatched payment currency');
    }
    const existing = await client.query<{ status: string }>(
      `SELECT status FROM payment_refunds WHERE stripe_refund_id=$1 FOR UPDATE`,
      [refund.refundId],
    );
    await client.query(
      `INSERT INTO payment_refunds (
         organization_id,payment_id,idempotency_key,stripe_refund_id,
         amount,currency,status,reason,provider_failure_code,completed_at
       ) VALUES ($1,$2,$3,$4,$5::numeric,$6,$7::varchar,$8,$9,
                  CASE WHEN $7::varchar='succeeded' THEN CURRENT_TIMESTAMP ELSE NULL END)
       ON CONFLICT (stripe_refund_id) WHERE stripe_refund_id IS NOT NULL
       DO UPDATE SET status=EXCLUDED.status,reason=COALESCE(EXCLUDED.reason,payment_refunds.reason),
         provider_failure_code=EXCLUDED.provider_failure_code,
         completed_at=CASE WHEN EXCLUDED.status='succeeded'
           THEN COALESCE(payment_refunds.completed_at,CURRENT_TIMESTAMP)
           ELSE payment_refunds.completed_at END,
         updated_at=CURRENT_TIMESTAMP`,
      [
        payment.organization_id,
        payment.id,
        `stripe:${refund.refundId}`,
        refund.refundId,
        refund.amount,
        refund.currency,
        refund.status,
        refund.reason,
        refund.failureCode,
      ],
    );
    const paymentBalance = await client.query<{
      invoice_id: number | null;
      refund_amount: string;
      status: string;
    }>(
      `UPDATE payments target
       SET refund_amount=summary.refunded,
           stripe_refund_id=summary.latest_refund_id,
           refund_reason=summary.latest_reason,
           refunded_at=CASE WHEN summary.refunded > 0 THEN summary.latest_completed_at ELSE NULL END,
           status=CASE WHEN summary.refunded >= target.amount THEN 'refunded' ELSE 'succeeded' END,
           updated_at=CURRENT_TIMESTAMP
       FROM (
         SELECT COALESCE(SUM(amount) FILTER (WHERE status='succeeded'),0) AS refunded,
                (ARRAY_AGG(stripe_refund_id ORDER BY completed_at DESC NULLS LAST,id DESC)
                  FILTER (WHERE status='succeeded'))[1] AS latest_refund_id,
                (ARRAY_AGG(reason ORDER BY completed_at DESC NULLS LAST,id DESC)
                  FILTER (WHERE status='succeeded'))[1] AS latest_reason,
                MAX(completed_at) FILTER (WHERE status='succeeded') AS latest_completed_at
         FROM payment_refunds
         WHERE organization_id=$1 AND payment_id=$2
       ) summary
       WHERE target.id=$2 AND target.organization_id=$1
       RETURNING target.invoice_id,target.refund_amount,target.status`,
      [payment.organization_id, payment.id],
    );
    const invoiceId = paymentBalance.rows[0]?.invoice_id;
    if (invoiceId) {
      const invoiceBalance = await client.query<{ status: string }>(
        `WITH balance AS (
           SELECT COALESCE(SUM(GREATEST(0,p.amount-COALESCE(p.refund_amount,0)))
                     FILTER (WHERE p.status IN ('succeeded','refunded')),0) AS net_paid
           FROM payments p
           WHERE p.organization_id=$1 AND p.invoice_id=$2
         )
         UPDATE invoices invoice
         SET amount_paid=balance.net_paid,
             amount_due=CASE
               WHEN balance.net_paid <= 0 THEN 0
               ELSE GREATEST(0,invoice.total-balance.net_paid)
             END,
             status=CASE WHEN balance.net_paid <= 0 THEN 'refunded'
               WHEN invoice.total-balance.net_paid <= 0 THEN 'paid' ELSE 'partial' END,
             paid_at=CASE WHEN invoice.total-balance.net_paid <= 0 THEN invoice.paid_at ELSE NULL END,
             updated_at=CURRENT_TIMESTAMP
         FROM balance
         WHERE invoice.id=$2 AND invoice.organization_id=$1
         RETURNING invoice.status`,
        [payment.organization_id, invoiceId],
      );
      if (invoiceBalance.rows[0]?.status === 'refunded') {
        await client.query(
          `UPDATE invoice_payment_link_intents
           SET status='refunded',updated_at=CURRENT_TIMESTAMP
           WHERE organization_id=$1 AND invoice_id=$2 AND status='paid'`,
          [payment.organization_id, invoiceId],
        );
      }
    }
    if (refund.status === 'succeeded' && existing.rows[0]?.status !== 'succeeded') {
      const recipientUserId = await this.notificationRecipient(
        client,
        payment.organization_id,
        payment.created_by,
      );
      if (recipientUserId) {
        const formatted = new Intl.NumberFormat('en-US', {
          style: 'currency',
          currency: payment.currency,
        }).format(Number(refund.amount));
        await this.notifications.createWithClient(client, {
          organizationId: payment.organization_id,
          recipientUserId,
          eventType: 'payment.refunded',
          entityType: 'invoice',
          entityId: payment.invoice_id,
          dedupeKey: `stripe-refund:${refund.refundId}:succeeded`,
          payload: {
            refundId: refund.refundId,
            paymentId: payment.id,
            invoiceNumber: payment.invoice_number,
            amount: refund.amount,
            currency: payment.currency,
          },
          category: 'billing',
          priority: 'normal',
          title: 'Payment refunded',
          body: `${formatted} was refunded${payment.invoice_number ? ` for ${payment.invoice_number}` : ''}.`,
          href: payment.invoice_id ? `/invoices/${payment.invoice_id}` : '/invoices/payments',
        });
      }
    }
    return { received: true, duplicateEvent: false, handled: true };
  }
}
