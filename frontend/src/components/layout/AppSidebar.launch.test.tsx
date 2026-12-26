import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor, within } from '@testing-library/react';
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

/** What a job goes through, in the order it happens. */
const CORE = ['Dashboard', 'Estimates', 'Invoices', 'Payments', 'Contacts', 'Workspace', 'Products'];
/** Every item of the menu itself, top to bottom, without what is folded into a group. */
const topLevel = () => [...document.querySelectorAll<HTMLElement>('[data-sidebar="menu-button"]')]
  .map((button) => within(button).getByText(/\w/).textContent);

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

    expect(topLevel()).toEqual([...CORE, 'Settings', 'Help']);
    for (const title of FENCED_GROUPS) {
      expect(screen.queryByText(title), title).not.toBeInTheDocument();
    }
    expect(screen.queryByRole('button', { name: 'More tools' })).not.toBeInTheDocument();
  });

  it('leaves out each of the sales pages on its own', () => {
    renderSidebar(projectAccess(LAUNCH_SET.filter((tool) => tool !== 'estimates')));

    expect(topLevel()).toEqual([...CORE.filter((title) => title !== 'Estimates'), 'Settings', 'Help']);
  });

  it.each([
    ['/estimates', 'Estimates'], ['/estimates/12', 'Estimates'], ['/estimates/new', 'Estimates'],
    ['/invoices', 'Invoices'], ['/invoices/7', 'Invoices'], ['/invoices/recurring', 'Invoices'],
    ['/invoices/payments', 'Payments'], ['/products', 'Products'], ['/contacts/3', 'Contacts'], ['/help/invoices', 'Help'],
  ])('lights up one item on %s: %s', (path, title) => {
    renderSidebar(projectAccess(['legacy']), path);

    expect(screen.getAllByRole('link', { current: 'page' }).map((link) => link.textContent)).toEqual([title]);
    expect(document.querySelectorAll('[data-sidebar="menu-button"][data-active="true"]')).toHaveLength(1);
  });

  it('tells the money that came in from the settings for it', () => {
    renderSidebar(projectAccess(LAUNCH_SET), '/payment-settings');

    expect(screen.getByRole('link', { name: 'Payments' })).toHaveAttribute('href', '/invoices/payments');
    expect(screen.getByRole('link', { name: 'Payment settings', current: 'page' })).toHaveAttribute('href', '/payment-settings');
    expect(document.querySelectorAll('[data-sidebar="menu-button"][data-active="true"]')).toHaveLength(1);
  });

  it('leaves the integrations page out of settings when no connection is offered', () => {
    renderSidebar(projectAccess(LAUNCH_SET), '/settings');

    for (const title of ['Account', 'Organization', 'Preferences', 'Payment settings']) {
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
    expect(topLevel()).toEqual([...CORE, 'Settings', 'Help']);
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

    expect(topLevel()).toEqual([...CORE, ...FENCED_GROUPS, 'Settings', 'Help']);
  });
});
