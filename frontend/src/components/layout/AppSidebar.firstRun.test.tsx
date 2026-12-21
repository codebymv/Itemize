import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, useLocation } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { AppSidebar } from './AppSidebar';
import { SidebarProvider } from '@/components/ui/sidebar';
import { getWorkspaceDestinations, getWorkspaceLanding } from '@/lib/workspaceNavigation';

const subscriptionState = vi.hoisted(() => ({
  isLoading: false,
  isSubscribed: true,
  isTrialing: true,
  tierLevel: 1,
}));

const getOrganizationBootstrapViaGraphql = vi.hoisted(() => vi.fn());

const LocationProbe = () => {
  const location = useLocation();
  return <output data-testid="location">{`${location.pathname}${location.search}`}</output>;
};

vi.mock('@/components/layout/AppShell', () => ({
  useSearch: () => ({ setSearchOpen: vi.fn() }),
}));

vi.mock('@/contexts/SubscriptionContext', () => ({
  useSubscriptionState: () => subscriptionState,
}));

vi.mock('@/hooks/useOrganization', () => ({
  useOrganization: () => ({ organizationId: 42 }),
}));

vi.mock('@/hooks/use-mobile', () => ({
  useIsMobile: () => false,
}));

vi.mock('@/services/organizationBootstrapGraphql', () => {
  return {
    organizationBootstrapQueryKey: (organizationId: number) => ['organization-bootstrap', organizationId],
    getOrganizationBootstrapViaGraphql,
  };
});

const renderSidebar = (initialPath = '/dashboard') => {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });

  return render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter initialEntries={[initialPath]}>
        <SidebarProvider>
          <AppSidebar />
          <LocationProbe />
        </SidebarProvider>
      </MemoryRouter>
    </QueryClientProvider>,
  );
};

describe('AppSidebar first-run disclosure', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    subscriptionState.isLoading = false;
    subscriptionState.isSubscribed = true;
    subscriptionState.isTrialing = true;
    subscriptionState.tierLevel = 1;
  });

  it('keeps the trial golden path visible and places expansion modules under More tools', async () => {
    getOrganizationBootstrapViaGraphql.mockResolvedValue({
      billingStatus: {},
      onboardingProgress: {},
      getStartedProgress: {
        dismissed: false,
        completedCount: 1,
        totalCount: 3,
        steps: [
          { id: 'first_contact', completed: true, completedAt: '2026-08-24T00:00:00Z', href: '/contacts' },
          { id: 'first_artifact', completed: false, completedAt: null, href: '/estimates/new' },
          { id: 'first_send', completed: false, completedAt: null, href: '/estimates' },
        ],
      },
    });

    renderSidebar();

    expect(await screen.findByRole('button', { name: 'More tools' })).toBeInTheDocument();
    expect(screen.getByText('Dashboard')).toBeInTheDocument();
    expect(screen.getByText('Workspace')).toBeInTheDocument();
    expect(screen.getByText('Contacts')).toBeInTheDocument();
    expect(screen.getByText('Sales & Payments')).toBeInTheDocument();
    expect(screen.getByText('Documents')).toBeInTheDocument();
    expect(screen.queryByText('Automations')).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'More tools' }));

    expect(await screen.findByText('Automations')).toBeInTheDocument();
    expect(screen.getByText('Campaigns')).toBeInTheDocument();
    expect(screen.getByText('Scheduling')).toBeInTheDocument();
  });

  it('restores the full navigation after the first provider-confirmed send', async () => {
    getOrganizationBootstrapViaGraphql.mockResolvedValue({
      billingStatus: {},
      onboardingProgress: {},
      getStartedProgress: {
        dismissed: false,
        completedCount: 3,
        totalCount: 3,
        steps: [
          { id: 'first_contact', completed: true, completedAt: '2026-08-24T00:00:00Z', href: '/contacts' },
          { id: 'first_artifact', completed: true, completedAt: '2026-08-24T00:01:00Z', href: '/estimates/1' },
          { id: 'first_send', completed: true, completedAt: '2026-08-24T00:02:00Z', href: '/estimates' },
        ],
      },
    });

    renderSidebar();

    await waitFor(() => expect(screen.getByText('Automations')).toBeInTheDocument());
    expect(screen.queryByRole('button', { name: 'More tools' })).not.toBeInTheDocument();
  });

  it('does not offer the desktop-only Canvas route in mobile navigation', () => {
    expect(getWorkspaceLanding(true).path).toBe('/contents');
    expect(getWorkspaceDestinations(true).map((item) => item.title)).toEqual([
      'Contents',
      'Shared',
      'Archive',
    ]);
    expect(getWorkspaceDestinations(false).map((item) => item.title)).toEqual([
      'Canvas',
      'Contents',
      'Shared',
      'Archive',
    ]);
  });

  it('keeps every Settings section discoverable on the Free plan', async () => {
    subscriptionState.isSubscribed = false;
    subscriptionState.isTrialing = false;
    getOrganizationBootstrapViaGraphql.mockResolvedValue(null);

    renderSidebar('/settings/integrations');

    expect(await screen.findByText('Integrations')).toBeInTheDocument();
    expect(screen.getByText('Payments')).toBeInTheDocument();
  });

  it('deep-links Free users from Unlock business tools to the expanded plans section', async () => {
    subscriptionState.isSubscribed = false;
    subscriptionState.isTrialing = false;
    getOrganizationBootstrapViaGraphql.mockResolvedValue(null);

    renderSidebar('/contents');

    fireEvent.click(await screen.findByText('Unlock business tools'));

    expect(screen.getByTestId('location')).toHaveTextContent('/settings?section=plans');
  });
});
