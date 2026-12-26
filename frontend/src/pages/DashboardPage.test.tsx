import type { ReactNode } from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { configure, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, useLocation } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { DashboardAnalytics } from '@/services/analyticsApi';
import { DashboardPage } from './DashboardPage';

const fixture = vi.hoisted(() => ({ older: true, made: true, noInvoices: false, snapshot: vi.fn() }));
/** What a new account can use: its contacts, estimates, invoices, payments and lists. */
const NEW_ACCOUNT = ['/contacts', '/estimates', '/invoices', '/invoices/payments', '/canvas'];

vi.mock('@/contexts/AuthContext', () => ({ useAuthState: () => ({ currentUser: { uid: 'lena', name: 'Lena Ortiz' } }) }));
vi.mock('@/hooks/useOrganization', () => ({ useOrganization: () => ({ organizationId: 7, organization: { name: 'Northside', role: 'owner' }, error: null }) }));
vi.mock('@/contexts/launch-access', () => ({
  useLaunch: () => ({
    has: (tool: string) => fixture.older || tool === 'manualPayments',
    allows: (page: string) => !(fixture.noInvoices && page.startsWith('/invoices')) && (fixture.older || NEW_ACCOUNT.includes(page.split('?')[0])),
  }),
}));
vi.mock('@/services/analyticsGraphql', () => ({ getDashboardSnapshotViaGraphql: fixture.snapshot }));
vi.mock('@/services/organizationBootstrapGraphql', () => ({
  organizationBootstrapQueryKey: (id: number) => ['organization-bootstrap', id],
  getStartedStaleTime: 0,
  getOrganizationBootstrapViaGraphql: async () => ({ getStartedProgress: { dismissed: false, steps: [{ id: 'first_artifact', completed: fixture.made }] } }),
}));
vi.mock('@/components/layout/PageLayout', () => ({ PageLayout: ({ children }: { children: ReactNode }) => <main>{children}</main> }));
vi.mock('@/components/onboarding/GetStartedCard', () => ({ GetStartedCard: () => (fixture.made ? null : <h2>Get started</h2>) }));
vi.mock('./dashboard/OwedCard', () => ({
  OwedCard: ({ startsBelow, userId }: { startsBelow: boolean; userId: string }) => <h2 data-user={userId}>{startsBelow ? 'Owed to you, later' : 'Owed to you'}</h2>,
}));
// The page asks for it twice in one go, so the replacement is a file: components/payments/__mocks__/RevenueFlowChart.tsx.
vi.mock('@/components/payments/RevenueFlowChart');

// The whole page is drawn here; on a busy computer that takes longer than the usual second.
configure({ asyncUtilTimeout: 5000 });

const activity = { id: 1, type: 'system', title: 'Contact Created', content: {}, createdAt: '2026-12-11T17:00:00Z', contactId: 3 };
const analytics = (recentActivity: object[] = [activity]) => ({
  contacts: { total: 20, active: 18, newThisMonth: 3, newThisWeek: 1, growth: [], recentContacts: [] },
  deals: { total: 8, open: 8, won: 0, lost: 0, funnel: [] },
  bookings: { total: 0, confirmed: 0, pending: 0, cancelled: 0, upcomingThisWeek: 0, upcomingToday: 0 },
  tasks: { total: 0, pending: 0, inProgress: 0, completed: 0, overdue: 0 },
  pipelines: { total: 1 },
  recentActivity,
  invoiceMetrics: { pending: 1, overdue: 4, paidThisMonth: 3321, countThisMonth: 1, paidThisMonthByCurrency: [{ currency: 'USD', amount: 3321 }], recentInvoices: [] },
  signatureMetrics: { awaiting: 1, signedThisWeek: 0, total: 1, recentDocuments: [] },
  workspaceMetrics: { activeItems: 0, lists: 0, notes: 0, recentItems: [] },
}) as unknown as DashboardAnalytics;
const money = { currency: 'USD', summary: { netReceived: 3321, bookedSales: 0, failedCount: 0 }, buckets: [], methods: [] };

function Where() { const { pathname } = useLocation(); return <output aria-label="page">{pathname}</output>; }
const show = () => render(
  <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
    <MemoryRouter initialEntries={['/dashboard']}><DashboardPage /><Where /></MemoryRouter>
  </QueryClientProvider>,
);
/** Every heading of the page, in the order it is read. */
const headings = () => screen.getAllByRole('heading').map((heading) => heading.textContent);
const text = () => screen.getByRole('main').textContent ?? '';
const actions = () => ['Manage Contacts', 'View Pipelines', 'View Bookings', 'View Estimates', 'View Invoices', 'Open Workspace']
  .filter((name) => screen.queryByRole('button', { name }));

beforeEach(() => {
  vi.mocked(localStorage.getItem).mockReturnValue(null);
  fixture.older = true;
  fixture.made = true;
  fixture.noInvoices = false;
  fixture.snapshot.mockReset();
  fixture.snapshot.mockResolvedValue({ analytics: analytics(), revenue: { period: '30days', currencies: [money] } });
});

describe('one dashboard for everyone', () => {
  it('keeps every card an older account has, in its order, below what is owed', async () => {
    show();
    await screen.findByText('Contact Created');
    expect(headings().filter((heading) => !/^\d|^\$/.test(heading ?? ''))).toEqual(expect.arrayContaining([
      'Owed to you', 'Overview', 'Revenue flow', 'Performance', 'Pipeline info', 'Open Deal Age', 'Recent Activity']));
    const order = ['Owed to you', 'Overview', 'Revenue flow', 'Performance', 'Pipeline info', 'Open Deal Age', 'Recent Activity', 'Deal Win Rate', 'Closed Deal Value', 'Communication', 'Quick Actions', 'Pro Tip'];
    const places = order.map((title) => text().indexOf(title));
    expect(places).not.toContain(-1);
    expect(places).toEqual([...places].sort((a, b) => a - b));
    for (const signal of ['New contacts', 'Open deals', 'Upcoming bookings', 'Overdue tasks', 'Overdue invoices', 'Awaiting signatures']) expect(text()).toContain(signal);
    expect(await screen.findByText('Booked, received, refunds')).toBeInTheDocument();
    expect(actions()).toEqual(['Manage Contacts', 'View Pipelines', 'View Bookings', 'Open Workspace']);
    expect(fixture.snapshot).toHaveBeenCalledWith('30days', 7, { sales: true, messages: true, payments: true }, expect.any(AbortSignal));
  });

  it('gives a new account the same page without what its plan doesn\'t have, and doesn\'t ask the server for it', async () => {
    fixture.older = false;
    show();
    await screen.findByText('Contact Created');
    expect(text()).not.toMatch(/Performance|Pipeline|Deal|deal|Rates|Communication|Pro Tip|Booked|Bookings|signatures/);
    for (const signal of ['Overdue invoices', 'Pending invoices', 'Payments received', 'New contacts', 'Overdue tasks', 'Net received']) expect(text()).toContain(signal);
    // The chart comes after the figures.
    expect(await screen.findByText(/^Chart without sales: /)).toBeInTheDocument();
    expect(text()).not.toContain('bookedSales');
    // Four, so the row has no hole.
    expect(actions()).toEqual(['Manage Contacts', 'View Estimates', 'View Invoices', 'Open Workspace']);
    expect(fixture.snapshot).toHaveBeenCalledWith('30days', 7, { sales: false, messages: false, payments: true }, expect.any(AbortSignal));
    await userEvent.click(screen.getByRole('button', { name: 'View Invoices' }));
    await waitFor(() => expect(screen.getByRole('status', { name: 'page' })).toHaveTextContent('/invoices'));
  });

  it('puts what is owed on the screen first, and the rest of the page right after it', async () => {
    // It doesn't wait for the figures, only for the first card to be drawn.
    fixture.snapshot.mockReturnValue(new Promise(() => undefined));
    show();
    expect(screen.getByText('Owed to you')).toBeInTheDocument();
    expect(screen.queryByText('Overview')).toBeNull();
    expect(await screen.findByText('Overview')).toBeInTheDocument();
    expect(screen.getByText('Quick Actions')).toBeInTheDocument();
  });

  it('says nothing about money to someone without invoices', async () => {
    fixture.noInvoices = true;
    show();
    // Nothing goes first here, so nothing is held back.
    expect(screen.getByText('Overview')).toBeInTheDocument();
    await screen.findByText('Contact Created');
    expect(text()).not.toMatch(/Owed to you|Unable to load/);
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('draws no empty chart and no empty activity for a new account', async () => {
    fixture.older = false;
    fixture.snapshot.mockResolvedValue({ analytics: analytics([]), revenue: { period: '30days', currencies: [] } });
    show();
    expect(await screen.findByText('No payments in the last 30 days')).toBeInTheDocument();
    expect(text()).not.toMatch(/Chart|Received, refunds|Recent Activity|No activity yet/);
  });

  it('starts an account that made nothing yet with the get-started card', async () => {
    fixture.older = false;
    fixture.made = false;
    show();
    expect(await screen.findByText('Owed to you, later')).toBeInTheDocument();
    expect(screen.getByText('Get started')).toBeInTheDocument();
  });

  it.each([true, false])('keeps the money and the quick actions when the figures don\'t load, and shows no zero (older account: %s)', async (older) => {
    fixture.older = older;
    fixture.snapshot.mockRejectedValue(new Error('down'));
    show();
    expect(await screen.findByText('Unable to load your overview')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Try again' })).not.toHaveClass('bg-primary');
    expect(screen.getByText('Owed to you')).toBeInTheDocument();
    expect(actions()).toHaveLength(4);
    expect(text()).not.toMatch(/\d|\$|Revenue flow|Recent Activity/);
    fixture.snapshot.mockResolvedValue({ analytics: analytics(), revenue: { period: '30days', currencies: [money] } });
    await userEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(await screen.findByText('Revenue flow')).toBeInTheDocument();
  });
});
