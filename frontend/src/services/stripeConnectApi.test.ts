import { beforeEach, describe, expect, it, vi } from 'vitest';
import { GraphqlRequestError } from './graphqlClient';
import { disconnectStripeConnect, initiateStripeConnect, stripeConnectProblem } from './stripeConnectApi';
import {
  disconnectStripeViaGraphql,
  startStripeConnectViaGraphql,
} from './stripeConnectGraphql';

vi.mock('./stripeConnectGraphql', () => ({
  disconnectStripeViaGraphql: vi.fn(),
  startStripeConnectViaGraphql: vi.fn(),
}));

describe('stripeConnectApi', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('starts hosted onboarding through the tenant-scoped GraphQL mutation', async () => {
    vi.mocked(startStripeConnectViaGraphql).mockResolvedValue({
      authUrl: 'https://connect.stripe.com/setup/s/example',
    });

    await expect(initiateStripeConnect(7, '/payment-settings')).resolves.toEqual({
      authUrl: 'https://connect.stripe.com/setup/s/example',
    });
    expect(startStripeConnectViaGraphql).toHaveBeenCalledWith(
      7,
      '/payment-settings',
    );
  });

  it('disconnects through the GraphQL mutation', async () => {
    vi.mocked(disconnectStripeViaGraphql).mockResolvedValue({ success: true });

    await expect(disconnectStripeConnect(7)).resolves.toEqual({ success: true });
    expect(disconnectStripeViaGraphql).toHaveBeenCalledWith(7);
  });

  it('says whose decision it is when somebody else is refused', () => {
    const refused = new GraphqlRequestError('Refused', 200, 'FORBIDDEN', 'OWNER_REQUIRED');
    expect(stripeConnectProblem(refused, 'Failed to disconnect Stripe')).toBe('Only the workspace owner can connect or disconnect Stripe.');
    expect(stripeConnectProblem(new Error('offline'), 'Failed to disconnect Stripe')).toBe('Failed to disconnect Stripe');
  });

  it('says that nothing changed when Stripe does not answer', () => {
    const unreachable = new GraphqlRequestError('Refused', 200, 'CONFLICT', 'STRIPE_UNREACHABLE');
    expect(stripeConnectProblem(unreachable, 'Failed to disconnect Stripe')).toBe('Stripe didn’t answer, so it is still connected. Try again in a minute.');
  });
});
