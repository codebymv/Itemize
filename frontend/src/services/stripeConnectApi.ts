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

/** Said where somebody else tries it: with an old page, or after their role has changed. */
export const stripeConnectProblem = (error: unknown, otherwise: string): string =>
  error instanceof GraphqlRequestError && error.reason === 'OWNER_REQUIRED'
    ? 'Only the workspace owner can connect or disconnect Stripe.'
    : otherwise;

export const disconnectStripeConnect = async (
  organizationId?: number,
): Promise<{ success: boolean }> => {
  return disconnectStripeViaGraphql(organizationId);
};
