import { Inject, Injectable } from '@nestjs/common';
import { Pool, PoolClient } from 'pg';
import { itemizeGraphqlError } from '../common/graphql-error';
import { PG_POOL } from '../database/database.module';
import { InvoiceCheckoutService } from '../invoices/invoice-checkout.service';
import { eligibleOrganization } from '../launch/policy';
import {
  createStripeConnectState,
  verifyStripeConnectState,
} from './stripe-connect-state';
import {
  STRIPE_ACCOUNT_ID,
  STRIPE_CONNECT_CLIENT,
  StripeConnectClient,
  StripeConnectedAccount,
} from './stripe-connect.provider';

const ONBOARDING_STATE_MAX_AGE_MS = 24 * 60 * 60 * 1000;
const CONNECT_LOCK_NAMESPACE = 41_772;

type VerifiedConnectState = {
  userId: number;
  organizationId: number;
  returnPath: string;
};

export type StripeOnboardingResult = {
  connected: boolean;
  returnPath: string;
};

@Injectable()
export class StripeConnectService {
  constructor(
    @Inject(STRIPE_CONNECT_CLIENT)
    private readonly stripeConnect: StripeConnectClient,
    @Inject(PG_POOL) private readonly pool: Pool,
    private readonly checkout: InvoiceCheckoutService,
  ) {}

  async start(
    userId: number,
    organizationId: number,
    returnUrl?: unknown,
  ): Promise<string> {
    if (!(await this.owns(userId, organizationId))) {
      throw itemizeGraphqlError(
        'Only the organization owner can connect a payment account',
        'FORBIDDEN',
        { reason: 'OWNER_REQUIRED' },
      );
    }
    const state = createStripeConnectState({
      userId,
      organizationId,
      returnUrl,
    });
    const account = await this.findOrCreateAccount(organizationId);
    // They want it again, so what Stripe reports about the account counts again.
    await this.pool.query(
      `UPDATE payment_settings SET stripe_disconnected_at = NULL
       WHERE organization_id = $1 AND stripe_disconnected_at IS NOT NULL`,
      [organizationId],
    );
    return this.stripeConnect.createOnboardingLink(
      account.stripeAccountId,
      state,
    );
  }

  async refresh(state: unknown): Promise<string> {
    const verified = await this.verifiedState(state);
    await this.stillWanted(verified.organizationId);
    const account = await this.findOrCreateAccount(verified.organizationId);
    return this.stripeConnect.createOnboardingLink(
      account.stripeAccountId,
      String(state),
    );
  }

  async complete(state: unknown): Promise<StripeOnboardingResult> {
    const verified = await this.verifiedState(state);
    const accountId = await this.stillWanted(verified.organizationId);
    if (!STRIPE_ACCOUNT_ID.test(accountId)) {
      throw new Error('Stripe connected account was not found');
    }
    const account = await this.stripeConnect.retrieveAccount(accountId);
    if (!account) throw new Error('Stripe connected account was not found');
    const connected = account.chargesEnabled && account.detailsSubmitted;
    const saved = await this.pool.query(
      `UPDATE payment_settings
       SET stripe_connected = $2,
           stripe_connected_at = CASE WHEN $2 THEN COALESCE(stripe_connected_at, NOW()) ELSE NULL END,
           updated_at = NOW()
       WHERE organization_id = $1 AND stripe_disconnected_at IS NULL`,
      [verified.organizationId, connected],
    );
    if (saved.rowCount === 0) throw new Error('Stripe was disconnected in the meantime');
    return { connected, returnPath: verified.returnPath };
  }

  /**
   * The owner connects, so the owner disconnects. It asks for no plan: they can still do it after theirs has ended.
   *
   * A customer may have a card page open. Every one is closed first, and when Stripe can't be
   * reached for that, the account stays connected: half off would take money that nobody expects.
   * Afterwards only the owner's Connect turns it on again, whatever Stripe reports in between.
   */
  async disconnect(userId: number, organizationId: number): Promise<boolean> {
    if (!(await this.isOwner(userId, organizationId))) {
      throw itemizeGraphqlError(
        'Only the organization owner can disconnect a payment account',
        'FORBIDDEN',
        { reason: 'OWNER_REQUIRED' },
      );
    }
    if (await this.checkout.closeForOrganization(organizationId) === 'open') {
      throw itemizeGraphqlError(
        'Stripe did not answer, so an open card page could not be closed. The payment account is still connected',
        'CONFLICT',
        { reason: 'STRIPE_UNREACHABLE' },
      );
    }
    await this.pool.query(
      `UPDATE payment_settings
       SET stripe_publishable_key = NULL,
           stripe_connected = FALSE,
           stripe_connected_at = NULL,
           stripe_disconnected_at = NOW(),
           updated_at = NOW()
       WHERE organization_id = $1`,
      [organizationId],
    );
    // A page somebody opened between the two. No new one can follow, and the next cycle tries again if this fails.
    await this.checkout.closeForOrganization(organizationId);
    return true;
  }

  /** The account that is being set up. Stripe's way back stays valid for a day, and by then the owner may have changed their mind. */
  private async stillWanted(organizationId: number): Promise<string> {
    const { rows } = await this.pool.query<{ stripe_account_id: string | null; stripe_disconnected_at: Date | null }>(
      `SELECT stripe_account_id, stripe_disconnected_at
       FROM payment_settings
       WHERE organization_id = $1`,
      [organizationId],
    );
    if (rows[0]?.stripe_disconnected_at) throw new Error('Stripe was disconnected in the meantime');
    return rows[0]?.stripe_account_id?.trim() || '';
  }

  private async findOrCreateAccount(
    organizationId: number,
  ): Promise<StripeConnectedAccount> {
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      await client.query('SELECT pg_advisory_xact_lock($1, $2)', [
        CONNECT_LOCK_NAMESPACE,
        organizationId,
      ]);
      const current = await client.query<{ stripe_account_id: string | null }>(
        `SELECT stripe_account_id
         FROM payment_settings
         WHERE organization_id = $1`,
        [organizationId],
      );
      const stored = current.rows[0]?.stripe_account_id?.trim() || '';
      const existingId = STRIPE_ACCOUNT_ID.test(stored) ? stored : undefined;
      const existing = existingId
        ? await this.stripeConnect.retrieveAccount(existingId)
        : null;
      const account =
        existing || (await this.stripeConnect.createAccount(organizationId, existingId));
      await this.storeAccount(client, organizationId, account.stripeAccountId);
      await client.query('COMMIT');
      return account;
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    } finally {
      client.release();
    }
  }

  private async storeAccount(
    client: PoolClient,
    organizationId: number,
    stripeAccountId: string,
  ): Promise<void> {
    await client.query(
      `INSERT INTO payment_settings (
         organization_id, stripe_account_id, stripe_connected,
         invoice_prefix, next_invoice_number, default_payment_terms,
         default_tax_rate, default_currency
       ) VALUES ($1, $2, FALSE, 'INV-', 1, 30, 10, 'USD')
       ON CONFLICT (organization_id) DO UPDATE SET
         stripe_account_id = EXCLUDED.stripe_account_id,
         stripe_publishable_key = NULL,
         stripe_connected = CASE
           WHEN payment_settings.stripe_account_id = EXCLUDED.stripe_account_id
             THEN payment_settings.stripe_connected
           ELSE FALSE
         END,
         stripe_connected_at = CASE
           WHEN payment_settings.stripe_account_id = EXCLUDED.stripe_account_id
             THEN payment_settings.stripe_connected_at
           ELSE NULL
         END,
         updated_at = NOW()`,
      [organizationId, stripeAccountId],
    );
  }

  private async verifiedState(state: unknown): Promise<VerifiedConnectState> {
    const verified = verifyStripeConnectState(state, {
      maxAgeMs: ONBOARDING_STATE_MAX_AGE_MS,
    });
    // The link was signed for the person who started it. It is honoured only
    // while that person still owns the organization, however recent it is.
    if (!(await this.owns(verified.userId, verified.organizationId))) {
      throw new Error('Invalid Stripe state');
    }
    return verified;
  }

  /**
   * Where client payments land is the owner's decision in every organization,
   * whenever it was created. A member, a viewer or someone since removed is
   * refused at the start and again when the provider sends them back.
   */
  private owns(userId: number, organizationId: number): Promise<boolean> {
    return this.isOwner(userId, organizationId, `AND ${eligibleOrganization('organization_id', 'connect')}`);
  }

  private async isOwner(userId: number, organizationId: number, andAlso = ''): Promise<boolean> {
    const membership = await this.pool.query(
      `SELECT 1 FROM organization_members
       WHERE user_id = $1 AND organization_id = $2 AND role = 'owner'
         ${andAlso}`,
      [userId, organizationId],
    );
    return membership.rows.length > 0;
  }
}
