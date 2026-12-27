import { randomUUID } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import { Pool, PoolClient } from 'pg';
import { HELD_FOR_THE_BUSINESS } from '../common/invoice-balance';
import { PG_POOL } from '../database/database.module';
import { eligibleOrganization } from '../launch/policy';
import { NotificationsService } from '../notifications/notifications.service';
import { cardRefusalNotice } from './invoice-card-refusal.notice';
import { CheckoutRefusal } from './invoice-delivery.providers';

const PAYABLE = ['draft', 'sent', 'viewed', 'partial', 'overdue'];
const payable = `'${PAYABLE.join("','")}'`;

/** Stripe ends a session after 24 hours at the latest. An older one needs no closing. */
const MAY_BE_OPEN = "INTERVAL '25 hours'";
/** Longer than one press can take, so what is still marked as busy after this was cut off. */
const CUT_OFF = "INTERVAL '90 seconds'";

/** The business takes cards on this very account now. */
const stillConnected = (organization: string, account: string) => `EXISTS (
  SELECT 1 FROM payment_settings connection
  WHERE connection.organization_id = ${organization} AND connection.stripe_connected
    AND connection.stripe_account_id = ${account})`;

/** A card payment that arrived but was not credited. What a stranger did never changes what this customer sees. */
export const heldPayment = (invoice: string, account: string) => `
  FROM invoice_payment_holds hold
  WHERE hold.invoice_id = ${invoice} AND hold.status = 'open'
    AND hold.stripe_account_id = ${account}
    AND hold.reason IN ${HELD_FOR_THE_BUSINESS}`;

/** Money of this invoice that went back to the customer. No row when there is none. */
const refunded = (invoice: string) => `
  FROM (SELECT SUM(payment.refund_amount) AS amount, MAX(payment.refunded_at) AS at
        FROM payments payment
        WHERE payment.invoice_id = ${invoice}.id AND payment.organization_id = ${invoice}.organization_id) refund
  WHERE refund.amount > 0`;

export type PaymentPageRow = {
  organization_id: number;
  invoice_id: number;
  by_email: boolean;
  told_amount: string;
  told_currency: string;
  told_at: Date;
  invoice_number: string;
  status: string;
  currency: string;
  total: string;
  amount_paid: string;
  amount_due: string;
  due_date: string | null;
  paid_at: Date | null;
  business_name: string;
  business_phone: string | null;
  business_email: string | null;
  business_logo_url: string | null;
  card_payments: boolean;
  held: { amount: string; currency: string; at: string } | null;
  refund: { paid: string; refunded: string; at: string | null } | null;
};

export type CheckoutClaim = {
  id: number;
  organization_id: number;
  invoice_id: number;
  invoice_number: string;
  amount_due: string;
  currency: string;
  customer_name: string | null;
  customer_email: string | null;
  created_by: number | null;
  stripe_account_id: string;
};

export type EarlierSession = {
  session_id: string;
  stripe_account_id: string | null;
  /** Made by a payment page. The older ones came straight from an email. */
  from_page: boolean;
};

export type ClaimOutcome =
  | { kind: 'claimed'; claim: CheckoutClaim; earlier: EarlierSession[] }
  /** Another press is talking to Stripe for this invoice right now. */
  | { kind: 'busy' }
  /** The invoice is not what the customer was looking at. */
  | { kind: 'changed' };

export type OutdatedSession = { id: number; session_id: string; stripe_account_id: string | null; close_attempts: number };

@Injectable()
export class InvoicePaymentPageRepository {
  constructor(
    @Inject(PG_POOL) private readonly pool: Pool,
    private readonly notifications: NotificationsService,
  ) {}

  /** Keeps the hash of a link and the amount the customer is told with it. */
  async issue(page: {
    organizationId: number;
    invoiceId: number;
    deliveryId: number | null;
    tokenHash: string;
    amountDue: string;
    currency: string;
  }): Promise<{ id: number; replayed: boolean }> {
    const inserted = await this.pool.query<{ id: string }>(
      `INSERT INTO invoice_payment_pages (
         organization_id, invoice_id, delivery_id, token_hash, amount_due, currency
       ) VALUES ($1, $2, $3, $4, $5::numeric, $6)
       ON CONFLICT DO NOTHING RETURNING id`,
      [page.organizationId, page.invoiceId, page.deliveryId, page.tokenHash,
        page.amountDue, page.currency.toUpperCase()],
    );
    if (inserted.rows[0]) return { id: Number(inserted.rows[0].id), replayed: false };
    const existing = await this.pool.query<{ id: string }>(
      `SELECT id FROM invoice_payment_pages
       WHERE token_hash = $1 AND organization_id = $2 AND invoice_id = $3`,
      [page.tokenHash, page.organizationId, page.invoiceId],
    );
    if (!existing.rows[0]) throw new Error('Payment page could not be stored');
    return { id: Number(existing.rows[0].id), replayed: true };
  }

  async payable(organizationId: number, invoiceId: number): Promise<
    { kind: 'payable'; amountDue: string; currency: string } | { kind: 'not-payable' } | { kind: 'not-found' }
  > {
    const { rows } = await this.pool.query<{ amount_due: string; currency: string; payable: boolean }>(
      `SELECT amount_due::text, COALESCE(currency, 'USD') AS currency,
              status IN (${payable}) AND amount_due > 0 AS payable
       FROM invoices WHERE id = $1 AND organization_id = $2`,
      [invoiceId, organizationId],
    );
    if (!rows[0]) return { kind: 'not-found' };
    if (!rows[0].payable) return { kind: 'not-payable' };
    return { kind: 'payable', amountDue: rows[0].amount_due, currency: rows[0].currency };
  }

  /** Reads. Nothing is written, because mail scanners open links by themselves. */
  async find(tokenHash: string): Promise<PaymentPageRow | null> {
    const { rows } = await this.pool.query<PaymentPageRow>(
      `SELECT page.organization_id, page.invoice_id,
              page.delivery_id IS NOT NULL AS by_email,
              page.amount_due::text AS told_amount, page.currency AS told_currency,
              page.created_at AS told_at,
              invoice.invoice_number, invoice.status, COALESCE(invoice.currency, 'USD') AS currency,
              invoice.total::text, COALESCE(invoice.amount_paid, 0)::text AS amount_paid,
              COALESCE(invoice.amount_due, 0)::text AS amount_due,
              invoice.due_date::text, invoice.paid_at,
              COALESCE(NULLIF(BTRIM(business.name), ''), NULLIF(BTRIM(settings.business_name), ''),
                       NULLIF(BTRIM(organization.name), ''), 'Itemize workspace') AS business_name,
              COALESCE(NULLIF(BTRIM(business.phone), ''), NULLIF(BTRIM(settings.business_phone), '')) AS business_phone,
              COALESCE(NULLIF(BTRIM(business.email), ''), NULLIF(BTRIM(settings.business_email), '')) AS business_email,
              COALESCE(NULLIF(business.logo_url, ''), NULLIF(settings.logo_url, '')) AS business_logo_url,
              (COALESCE(settings.stripe_connected, FALSE)
                AND COALESCE(settings.stripe_account_id, '') ~ '^acct_[A-Za-z0-9]+$'
                AND ${eligibleOrganization('page.organization_id', 'connect')}) AS card_payments,
              (SELECT jsonb_build_object('amount', hold.amount::text, 'currency', hold.currency, 'at', hold.created_at)
                 ${heldPayment('invoice.id', 'settings.stripe_account_id')}
                 ORDER BY hold.created_at DESC LIMIT 1) AS held,
              (SELECT jsonb_build_object(
                 'paid', (COALESCE(invoice.amount_paid, 0) + refund.amount)::numeric(12, 2)::text,
                 'refunded', refund.amount::text, 'at', refund.at) ${refunded('invoice')}) AS refund
       FROM invoice_payment_pages page
       JOIN invoices invoice
         ON invoice.id = page.invoice_id AND invoice.organization_id = page.organization_id
       JOIN organizations organization ON organization.id = page.organization_id
       LEFT JOIN businesses business
         ON business.id = invoice.business_id AND business.organization_id = page.organization_id
       LEFT JOIN payment_settings settings ON settings.organization_id = page.organization_id
       WHERE page.token_hash = $1`,
      [tokenHash],
    );
    return rows[0] ?? null;
  }

  /**
   * Lets one press at a time talk to Stripe for an invoice, and only for the amount
   * the customer saw. The unique index on unfinished intents is the lock.
   */
  async claim(
    organizationId: number,
    invoiceId: number,
    seen: { amount: string; currency: string },
  ): Promise<ClaimOutcome> {
    return this.transaction(async (client) => {
      const { rows: [invoice] } = await client.query<{
        amount_due: string; currency: string; invoice_number: string;
        customer_name: string | null; customer_email: string | null; created_by: number | null;
        stripe_account_id: string | null; unchanged: boolean; held: boolean;
      }>(
        `SELECT invoice.amount_due::text, UPPER(COALESCE(invoice.currency, 'USD')) AS currency,
                invoice.invoice_number, invoice.customer_name, invoice.customer_email, invoice.created_by,
                (SELECT settings.stripe_account_id FROM payment_settings settings
                  WHERE settings.organization_id = invoice.organization_id AND settings.stripe_connected) AS stripe_account_id,
                invoice.status IN (${payable}) AND invoice.amount_due > 0
                  AND invoice.amount_due = $3::numeric
                  AND UPPER(COALESCE(invoice.currency, 'USD')) = UPPER($4) AS unchanged,
                EXISTS (SELECT 1 ${heldPayment('invoice.id', `(SELECT account.stripe_account_id
                  FROM payment_settings account WHERE account.organization_id = invoice.organization_id)`)}) AS held
         FROM invoices invoice
         WHERE invoice.id = $1 AND invoice.organization_id = $2
         FOR UPDATE OF invoice`,
        [invoiceId, organizationId, seen.amount, seen.currency],
      );
      if (!invoice?.unchanged || invoice.held || !invoice.stripe_account_id) return { kind: 'changed' };
      // Nobody was given the address of a session that never got as far as 'ready', so it
      // can't be paid and must not keep the invoice from being paid.
      await client.query(
        `UPDATE invoice_payment_link_intents
         SET status = 'rejected', last_error = COALESCE(last_error, 'Cut off before the customer got the page'),
             updated_at = CURRENT_TIMESTAMP
         WHERE organization_id = $1 AND invoice_id = $2
           AND (status = 'reconciliation_required'
             OR (status = 'processing' AND updated_at < CURRENT_TIMESTAMP - ${CUT_OFF}))`,
        [organizationId, invoiceId],
      );
      const inserted = await client.query<{ id: string }>(
        `INSERT INTO invoice_payment_link_intents (
           organization_id, invoice_id, idempotency_key, amount_due, currency,
           invoice_number, customer_name, customer_email, stripe_account_id
         ) SELECT $1, $2, $3, $4::numeric, $5, $6, $7, $8, $9
         WHERE NOT EXISTS (SELECT 1 FROM invoice_payment_link_intents
           WHERE organization_id = $1 AND invoice_id = $2 AND status = 'processing')
         RETURNING id`,
        [organizationId, invoiceId, `page:${randomUUID()}`, invoice.amount_due, invoice.currency,
          invoice.invoice_number, invoice.customer_name, invoice.customer_email, invoice.stripe_account_id],
      );
      if (!inserted.rows[0]) return { kind: 'busy' };
      const earlier = await client.query<EarlierSession>(
        `SELECT session_id, MAX(stripe_account_id) AS stripe_account_id, BOOL_OR(from_page) AS from_page
         FROM (
           SELECT provider_session_id AS session_id, stripe_account_id, TRUE AS from_page
           FROM invoice_payment_link_intents
           WHERE organization_id = $1 AND invoice_id = $2 AND status = 'ready'
             AND provider_session_id IS NOT NULL AND created_at > CURRENT_TIMESTAMP - ${MAY_BE_OPEN}
           UNION ALL
           SELECT payment_session_id, payment_account_id, FALSE
           FROM invoice_email_deliveries
           WHERE organization_id = $1 AND invoice_id = $2
             AND payment_session_id IS NOT NULL AND created_at > CURRENT_TIMESTAMP - ${MAY_BE_OPEN}
         ) session
         GROUP BY session_id ORDER BY BOOL_OR(from_page) DESC, session_id`,
        [organizationId, invoiceId],
      );
      return {
        kind: 'claimed',
        earlier: earlier.rows,
        claim: {
          id: Number(inserted.rows[0].id),
          organization_id: organizationId,
          invoice_id: invoiceId,
          invoice_number: invoice.invoice_number,
          amount_due: invoice.amount_due,
          currency: invoice.currency,
          customer_name: invoice.customer_name,
          customer_email: invoice.customer_email,
          created_by: invoice.created_by,
          stripe_account_id: invoice.stripe_account_id,
        },
      };
    });
  }

  /**
   * Makes a new session the one this invoice is paid through. False when the invoice changed,
   * the business disconnected Stripe, or another press took over, while Stripe was answering.
   */
  async complete(claim: CheckoutClaim, sessionId: string, url: string): Promise<boolean> {
    return this.transaction(async (client) => {
      const invoice = await client.query(
        `SELECT 1 FROM invoices
         WHERE id = $1 AND organization_id = $2 AND status IN (${payable})
           AND amount_due = $3::numeric AND UPPER(COALESCE(currency, 'USD')) = $4
           AND ${stillConnected('$2', '$5')}
         FOR UPDATE`,
        [claim.invoice_id, claim.organization_id, claim.amount_due, claim.currency, claim.stripe_account_id],
      );
      const intent = await client.query(
        `UPDATE invoice_payment_link_intents
         SET status = $2::varchar, provider_session_id = $3, payment_url = $4,
             last_error = CASE WHEN $2::varchar = 'ready' THEN NULL
               ELSE 'The invoice changed before the customer got the page' END,
             updated_at = CURRENT_TIMESTAMP
         WHERE id = $1 AND status = 'processing'`,
        [claim.id, invoice.rows[0] ? 'ready' : 'rejected', sessionId, url],
      );
      if (!invoice.rows[0] || intent.rowCount !== 1) return false;
      await this.point(client, claim, sessionId, url);
      return true;
    });
  }

  /** The session of an earlier press is still good. This press leaves no trace of its own. */
  async reuse(claim: CheckoutClaim, sessionId: string, url: string): Promise<void> {
    await this.transaction(async (client) => {
      await client.query(
        `DELETE FROM invoice_payment_link_intents WHERE id = $1 AND status = 'processing'`, [claim.id],
      );
      await this.point(client, claim, sessionId, url);
    });
  }

  async giveUp(claim: CheckoutClaim, reason: string, client: Pool | PoolClient = this.pool): Promise<void> {
    await client.query(
      `UPDATE invoice_payment_link_intents
       SET status = 'rejected', last_error = LEFT($2, 2000), updated_at = CURRENT_TIMESTAMP
       WHERE id = $1 AND status = 'processing'`,
      [claim.id, reason],
    );
  }

  /** Tells the owner, once for each reason, however often Pay is pressed. */
  async refuse(claim: CheckoutClaim, refusal: CheckoutRefusal): Promise<void> {
    await this.transaction(async (client) => {
      await this.giveUp(claim, `Stripe refused: ${refusal.code}`, client);
      const reason = refusal.reason === 'other' ? `other:${refusal.code}` : refusal.reason;
      await this.notifications.createForOrganizationOwnerWithClient(client, {
        organizationId: claim.organization_id,
        preferredUserId: claim.created_by,
        eventType: 'invoice.card_refused',
        entityType: 'invoice',
        entityId: claim.invoice_id,
        dedupeKey: `invoice:${claim.invoice_id}:card-refused:${reason}`,
        payload: {
          invoiceNumber: claim.invoice_number,
          amount: claim.amount_due,
          currency: claim.currency,
          reason: refusal.reason,
          code: refusal.code,
        },
        category: 'billing',
        priority: 'high',
        ...cardRefusalNotice(refusal.reason, {
          id: claim.invoice_id, number: claim.invoice_number, amount: claim.amount_due, currency: claim.currency,
        }),
      });
    });
  }

  /** Stripe has confirmed that nobody can pay this session any more. */
  async retire(sessionId: string, reason: string): Promise<void> {
    await this.transaction(async (client) => {
      await client.query(
        `UPDATE invoice_payment_link_intents
         SET status = 'rejected', last_error = $2, updated_at = CURRENT_TIMESTAMP
         WHERE provider_session_id = $1 AND status = 'ready'`,
        [sessionId, reason],
      );
      await client.query(
        `UPDATE invoices SET stripe_payment_intent_id = NULL, stripe_hosted_invoice_url = NULL
         WHERE stripe_payment_intent_id = $1`,
        [sessionId],
      );
    });
  }

  /** Whether a paid session was already added to the invoice, or held for review. */
  async recorded(paymentReference: string | null): Promise<boolean> {
    if (!paymentReference) return false;
    const { rows } = await this.pool.query(
      `SELECT 1 FROM payments WHERE stripe_payment_intent_id = $1
       UNION ALL SELECT 1 FROM invoice_payment_holds WHERE payment_reference = $1 LIMIT 1`,
      [paymentReference],
    );
    return Boolean(rows[0]);
  }

  /**
   * Open sessions that ask for something else than their invoice does now: the amount
   * changed, it was paid another way, or it was cancelled. Also those of a business that no
   * longer takes cards. Read from the invoices and settings themselves, so no way of changing
   * one can be forgotten here.
   */
  async claimOutdated(limit: number, invoiceId: number | null = null): Promise<OutdatedSession[]> {
    const { rows } = await this.pool.query<OutdatedSession & { id: string }>(
      `UPDATE invoice_payment_link_intents claimed
       SET close_attempts = claimed.close_attempts + 1,
           close_after = CURRENT_TIMESTAMP + ${CUT_OFF}
       WHERE claimed.id IN (
         SELECT intent.id
         FROM invoice_payment_link_intents intent
         JOIN invoices invoice ON invoice.id = intent.invoice_id
         WHERE intent.status = 'ready' AND intent.provider_session_id IS NOT NULL
           AND intent.created_at > CURRENT_TIMESTAMP - ${MAY_BE_OPEN}
           AND (intent.close_after IS NULL OR intent.close_after <= CURRENT_TIMESTAMP)
           AND ($2::int IS NULL OR intent.invoice_id = $2)
           AND (invoice.status NOT IN (${payable})
             OR invoice.amount_due <> intent.amount_due
             OR UPPER(COALESCE(invoice.currency, 'USD')) <> UPPER(intent.currency)
             OR NOT ${stillConnected('intent.organization_id', 'intent.stripe_account_id')})
         ORDER BY intent.created_at LIMIT $1
         FOR UPDATE OF intent SKIP LOCKED
       )
       RETURNING claimed.id, claimed.provider_session_id AS session_id,
                 claimed.stripe_account_id, claimed.close_attempts`,
      [limit, invoiceId],
    );
    return rows.map((row) => ({ ...row, id: Number(row.id) }));
  }

  /** Every session that may still be open: of one invoice, or of all when Stripe is being disconnected. */
  async openSessions(organizationId: number, invoiceId: number | null): Promise<OutdatedSession[]> {
    const { rows } = await this.pool.query<OutdatedSession & { id: string }>(
      `SELECT id, provider_session_id AS session_id, stripe_account_id, close_attempts
       FROM invoice_payment_link_intents intent
       WHERE organization_id = $1 AND ($2::int IS NULL OR invoice_id = $2) AND status = 'ready'
         AND provider_session_id IS NOT NULL AND created_at > CURRENT_TIMESTAMP - ${MAY_BE_OPEN}
         AND NOT EXISTS (SELECT 1 FROM invoice_payment_holds held
           WHERE held.provider_session_id = intent.provider_session_id)`,
      [organizationId, invoiceId],
    );
    return rows.map((row) => ({ ...row, id: Number(row.id) }));
  }

  /** Null leaves it alone for good: somebody paid it, and the payment's own notice decides the rest. */
  async closeLater(id: number, seconds: number | null, error: string): Promise<void> {
    await this.pool.query(
      `UPDATE invoice_payment_link_intents
       SET close_after = CASE WHEN $2::int IS NULL THEN 'infinity'::timestamptz
             ELSE CURRENT_TIMESTAMP + $2::int * INTERVAL '1 second' END,
           last_error = LEFT($3, 2000)
       WHERE id = $1`,
      [id, seconds, error],
    );
  }

  private async point(client: PoolClient, claim: CheckoutClaim, sessionId: string, url: string): Promise<void> {
    await client.query(
      `UPDATE invoices SET stripe_payment_intent_id = $3, stripe_hosted_invoice_url = $4
       WHERE id = $1 AND organization_id = $2 AND stripe_payment_intent_id IS DISTINCT FROM $3`,
      [claim.invoice_id, claim.organization_id, sessionId, url],
    );
  }

  private async transaction<T>(work: (client: PoolClient) => Promise<T>): Promise<T> {
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      const result = await work(client);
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
