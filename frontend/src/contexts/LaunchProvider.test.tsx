import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { LaunchProvider } from './LaunchProvider';
import { useLaunch } from './launch-access';

const auth = vi.hoisted(() => ({ currentUser: { uid: 'user-1' } as { uid: string } | null }));
const organization = vi.hoisted(() => ({
  organizationId: 42 as number | null,
  error: null as string | null,
  refresh: vi.fn(),
}));
const graphqlRequest = vi.hoisted(() => vi.fn());

vi.mock('@/contexts/AuthContext', () => ({ useAuthState: () => auth }));
vi.mock('@/hooks/useOrganization', () => ({ useOrganization: () => organization }));
vi.mock('@/services/graphqlClient', () => ({ graphqlRequest }));

const LAUNCH_SET = ['private', 'settings', 'export', 'crm', 'estimates', 'invoices', 'manualPayments'];

const Probe = () => {
  const access = useLaunch();
  return (
    <>
      <output data-testid="state">{access.loading ? 'loading' : access.error ? 'error' : 'ready'}</output>
      <output data-testid="contacts">{String(access.allows('/contacts'))}</output>
      <output data-testid="campaigns">{String(access.allows('/campaigns'))}</output>
      <output data-testid="settings">{String(access.allows('/settings'))}</output>
      <output data-testid="help">{String(access.allows('/help'))}</output>
      <output data-testid="invited">{String(access.invited)}</output>
      <button type="button" onClick={access.retry}>Retry</button>
    </>
  );
};

const renderProvider = () => {
  const queryClient = new QueryClient();
  render(
    <QueryClientProvider client={queryClient}>
      <LaunchProvider>
        <Probe />
      </LaunchProvider>
    </QueryClientProvider>,
  );
  return queryClient;
};

const state = () => screen.getByTestId('state');
// The provider retries a failed request once before it reports the failure.
const SETTLE = { timeout: 5000 };

describe('LaunchProvider', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    auth.currentUser = { uid: 'user-1' };
    organization.organizationId = 42;
    organization.error = null;
  });

  it('projects what the selected organization is offered', async () => {
    graphqlRequest.mockResolvedValue({ workspaceCapabilities: [...LAUNCH_SET, 'invited'] });

    renderProvider();

    expect(state()).toHaveTextContent('loading');
    await waitFor(() => expect(state()).toHaveTextContent('ready'));
    expect(screen.getByTestId('contacts')).toHaveTextContent('true');
    expect(screen.getByTestId('campaigns')).toHaveTextContent('false');
    expect(screen.getByTestId('invited')).toHaveTextContent('true');
    expect(graphqlRequest).toHaveBeenCalledWith(
      'query WorkspaceCapabilities { workspaceCapabilities }',
      {},
      42,
      expect.any(AbortSignal),
    );
  });

  it('allows everything when the organization is unrestricted', async () => {
    graphqlRequest.mockResolvedValue({ workspaceCapabilities: ['legacy'] });

    renderProvider();

    await waitFor(() => expect(state()).toHaveTextContent('ready'));
    expect(screen.getByTestId('campaigns')).toHaveTextContent('true');
  });

  it('fails closed for tools, keeps account and help pages, and can try again', async () => {
    graphqlRequest.mockRejectedValue(new Error('offline'));

    renderProvider();

    await waitFor(() => expect(state()).toHaveTextContent('error'), SETTLE);
    expect(screen.getByTestId('contacts')).toHaveTextContent('false');
    expect(screen.getByTestId('campaigns')).toHaveTextContent('false');
    expect(screen.getByTestId('settings')).toHaveTextContent('true');
    expect(screen.getByTestId('help')).toHaveTextContent('true');

    graphqlRequest.mockResolvedValue({ workspaceCapabilities: LAUNCH_SET });
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }));

    await waitFor(() => expect(state()).toHaveTextContent('ready'), SETTLE);
    expect(screen.getByTestId('contacts')).toHaveTextContent('true');
  }, 15000);

  it('keeps the last answer when a later refresh fails', async () => {
    graphqlRequest.mockResolvedValue({ workspaceCapabilities: LAUNCH_SET });
    const queryClient = renderProvider();
    await waitFor(() => expect(state()).toHaveTextContent('ready'));

    graphqlRequest.mockRejectedValue(new Error('offline'));
    await queryClient.refetchQueries({ queryKey: ['workspace-capabilities'] });

    expect(graphqlRequest.mock.calls.length).toBeGreaterThan(1);
    expect(state()).toHaveTextContent('ready');
    expect(screen.getByTestId('contacts')).toHaveTextContent('true');
    expect(screen.getByTestId('campaigns')).toHaveTextContent('false');
  }, 15000);

  it('waits for an organization before asking', () => {
    organization.organizationId = null;

    renderProvider();

    expect(state()).toHaveTextContent('loading');
    expect(screen.getByTestId('contacts')).toHaveTextContent('false');
    expect(graphqlRequest).not.toHaveBeenCalled();
  });

  it('reports a failure when the organization itself could not be loaded and retries that instead', () => {
    organization.organizationId = null;
    organization.error = 'Unable to load organization';

    renderProvider();

    expect(state()).toHaveTextContent('error');
    expect(screen.getByTestId('settings')).toHaveTextContent('true');
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
    expect(organization.refresh).toHaveBeenCalledTimes(1);
    expect(graphqlRequest).not.toHaveBeenCalled();
  });

  it('asks nothing for a signed-out visitor', () => {
    auth.currentUser = null;

    renderProvider();

    expect(state()).toHaveTextContent('ready');
    expect(screen.getByTestId('help')).toHaveTextContent('true');
    expect(graphqlRequest).not.toHaveBeenCalled();
  });
});
