import { GraphqlRequestError } from './graphqlClient';
import {
  disconnectStripeViaGraphql,
  startStripeConnectViaGraphql,
} from './stripeConnectGraphql';

export const initiateStripeConnect = async (
  organizationId?: number,
  returnUrl?: string,
): Promise<{ authUrl: string }> => {
  return startStripeConnectViaGraphql(organizationId, returnUrl);
};

const PROBLEMS: Record<string, string> = {
  /** Somebody else tries it: with an old page, or after their role has changed. */
  OWNER_REQUIRED: 'Only the workspace owner can connect or disconnect Stripe.',
  /** A client may have the card page open, and it has to be closed first. */
  STRIPE_UNREACHABLE: 'Stripe didn’t answer, so it is still connected. Try again in a minute.',
};

export const stripeConnectProblem = (error: unknown, otherwise: string): string =>
  (error instanceof GraphqlRequestError && PROBLEMS[error.reason ?? '']) || otherwise;

/** Asked before it is disconnected. The links in emails and messages stay, only the card page behind them closes. */
export const STRIPE_DISCONNECT_EFFECT = 'Clients can no longer pay your invoices by card, including the ones you already sent. Payments you already received stay.';

export const disconnectStripeConnect = async (
  organizationId?: number,
): Promise<{ success: boolean }> => {
  return disconnectStripeViaGraphql(organizationId);
};
