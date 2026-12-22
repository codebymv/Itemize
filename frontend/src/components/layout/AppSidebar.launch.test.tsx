import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { AppSidebar } from './AppSidebar';
import { SidebarProvider } from '@/components/ui/sidebar';
import { LaunchContext, projectAccess, type LaunchAccess } from '@/contexts/launch-access';

const subscriptionState = vi.hoisted(() => ({
  isLoading: false,
  isSubscribed: true,
  isLapsed: false,
  isTrialing: false,
  tierLevel: 1,
}));

const getOrganizationBootstrapViaGraphql = vi.hoisted(() => vi.fn());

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

vi.mock('@/services/organizationBootstrapGraphql', () => ({
  organizationBootstrapQueryKey: (organizationId: number) => ['organization-bootstrap', organizationId],
  getOrganizationBootstrapViaGraphql,
}));

const LAUNCH_SET = ['private', 'settings', 'export', 'crm', 'estimates', 'invoices', 'manualPayments'];

const FENCED_GROUPS = [
  'Pipelines',
  'Documents',
  'Automations',
  'Campaigns',
  'Pages & Forms',
  'Communications',
  'Scheduling',
  'Reputation',
];

const renderSidebar = (access: LaunchAccess, initialPath = '/dashboard') => {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });

  return render(
    <QueryClientProvider client={queryClient}>
      <LaunchContext.Provider value={access}>
        <MemoryRouter initialEntries={[initialPath]}>
          <SidebarProvider>
            <AppSidebar />
          </SidebarProvider>
        </MemoryRouter>
      </LaunchContext.Provider>
    </QueryClientProvider>,
  );
};

describe('AppSidebar in a workspace with a limited set of tools', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    subscriptionState.isLoading = false;
    subscriptionState.isSubscribed = true;
    subscriptionState.isTrialing = false;
    subscriptionState.tierLevel = 1;
    getOrganizationBootstrapViaGraphql.mockResolvedValue(null);
  });

  it('lists only the tools the workspace is offered and drops the groups left empty', () => {
    renderSidebar(projectAccess(LAUNCH_SET));

    for (const title of ['Dashboard', 'Workspace', 'Contacts', 'Sales & Payments', 'Settings', 'Help', 'Status']) {
      expect(screen.getByText(title), title).toBeInTheDocument();
    }
    for (const title of FENCED_GROUPS) {
      expect(screen.queryByText(title), title).not.toBeInTheDocument();
    }
    expect(screen.queryByRole('button', { name: 'More tools' })).not.toBeInTheDocument();
  });

  it('keeps the offered pages of a group and leaves out the rest', () => {
    renderSidebar(projectAccess(LAUNCH_SET), '/invoices');

    for (const title of ['Invoices', 'Estimates', 'Payments', 'Products']) {
      expect(screen.getByText(title), title).toBeInTheDocument();
    }
  });

  it('leaves the integrations page out of settings when no connection is offered', () => {
    renderSidebar(projectAccess(LAUNCH_SET), '/settings');

    for (const title of ['Account', 'Organization', 'Preferences', 'Payments']) {
      expect(screen.getByText(title), title).toBeInTheDocument();
    }
    expect(screen.queryByText('Integrations')).not.toBeInTheDocument();
  });

  it('does not hold tools back under More tools when none of them is offered', async () => {
    subscriptionState.isTrialing = true;
    getOrganizationBootstrapViaGraphql.mockResolvedValue({
      billingStatus: {},
      onboardingProgress: {},
      getStartedProgress: {
        dismissed: false,
        completedCount: 0,
        totalCount: 3,
        steps: [
          { id: 'first_contact', completed: false, completedAt: null, href: '/contacts' },
          { id: 'first_artifact', completed: false, completedAt: null, href: '/estimates/new' },
          { id: 'first_send', completed: false, completedAt: null, href: '/estimates' },
        ],
      },
    });

    renderSidebar(projectAccess(LAUNCH_SET));

    await waitFor(() => expect(getOrganizationBootstrapViaGraphql).toHaveBeenCalled());
    expect(screen.getByText('Sales & Payments')).toBeInTheDocument();
    expect(screen.queryByText('Documents')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'More tools' })).not.toBeInTheDocument();
  });

  it('adds a tool as soon as the workspace is offered it', () => {
    renderSidebar(projectAccess([...LAUNCH_SET, 'pipeline', 'signatures']));

    expect(screen.getByText('Pipelines')).toBeInTheDocument();
    expect(screen.getByText('Documents')).toBeInTheDocument();
    expect(screen.queryByText('Automations')).not.toBeInTheDocument();
  });

  it('keeps a tool listed when a card on file is the one thing missing', () => {
    renderSidebar(projectAccess([...LAUNCH_SET, 'booking:card']));

    expect(screen.getByText('Scheduling')).toBeInTheDocument();
    expect(screen.queryByText('Campaigns')).not.toBeInTheDocument();
  });

  it('offers the plans shortcut on the Free plan only to an invited user', () => {
    subscriptionState.isSubscribed = false;

    const view = renderSidebar(projectAccess(LAUNCH_SET), '/contents');
    expect(screen.getByText('Workspace')).toBeInTheDocument();
    expect(screen.queryByText('Unlock business tools')).not.toBeInTheDocument();
    view.unmount();

    renderSidebar(projectAccess([...LAUNCH_SET, 'invited']), '/contents');
    expect(screen.getByText('Unlock business tools')).toBeInTheDocument();
  });

  it('shows only the workspace group while the answer is loading', () => {
    renderSidebar(projectAccess([], true));

    expect(screen.getByText('Workspace')).toBeInTheDocument();
    expect(screen.queryByText('Contacts')).not.toBeInTheDocument();
    expect(screen.queryByText('Automations')).not.toBeInTheDocument();
  });

  it('shows the full navigation in an unrestricted workspace', () => {
    renderSidebar(projectAccess(['legacy', 'invited']));

    for (const title of ['Dashboard', 'Workspace', 'Contacts', 'Sales & Payments', ...FENCED_GROUPS]) {
      expect(screen.getByText(title), title).toBeInTheDocument();
    }
  });
});
