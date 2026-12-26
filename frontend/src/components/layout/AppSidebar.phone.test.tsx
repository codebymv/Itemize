import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, useLocation } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { SidebarProvider, SidebarTrigger } from '@/components/ui/sidebar';
import { LaunchContext, projectAccess } from '@/contexts/launch-access';
import { AppSidebar } from './AppSidebar';

const setSearchOpen = vi.hoisted(() => vi.fn());
vi.mock('@/components/layout/AppShell', () => ({ useSearch: () => ({ setSearchOpen }) }));
vi.mock('@/contexts/SubscriptionContext', () => ({
  useSubscriptionState: () => ({ isLoading: false, isSubscribed: true, isLapsed: false, isTrialing: false, tierLevel: 1 }),
}));
vi.mock('@/hooks/useOrganization', () => ({ useOrganization: () => ({ organizationId: 42 }) }));
vi.mock('@/hooks/use-mobile', () => ({ useIsMobile: () => true }));

const Address = () => <output>{useLocation().pathname}</output>;
const openMenu = async (path = '/dashboard') => {
  render(
    <QueryClientProvider client={new QueryClient()}>
      <LaunchContext.Provider value={projectAccess(['private', 'settings', 'export', 'crm', 'estimates', 'invoices', 'manualPayments'])}>
        <MemoryRouter initialEntries={[path]}>
          <SidebarProvider><AppSidebar /><SidebarTrigger /><Address /></SidebarProvider>
        </MemoryRouter>
      </LaunchContext.Provider>
    </QueryClientProvider>,
  );
  await userEvent.click(screen.getByRole('button', { name: 'Toggle Sidebar' }));
  return screen.findByRole('dialog');
};
// The page behind the open menu is hidden from assistive technology.
const arrivedAt = (path: string) => waitFor(() => expect(screen.getByRole('status', { hidden: true })).toHaveTextContent(path));
const closed = () => waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());

describe('AppSidebar on a phone', () => {
  beforeEach(() => setSearchOpen.mockReset());

  it.each([['Estimates', '/estimates'], ['Invoices', '/invoices'], ['Payments', '/invoices/payments'], ['Products', '/products']])(
    'reaches %s with one tap in the open menu', async (name, path) => {
      await openMenu();
      await userEvent.click(screen.getByRole('link', { name }));
      await arrivedAt(path);
      await closed();
    });

  it('opens a group inside the menu instead of leaving for its first page', async () => {
    await openMenu();
    const workspace = screen.getByRole('button', { name: 'Workspace' });
    expect(workspace).toHaveAttribute('aria-expanded', 'false');
    await userEvent.click(workspace);
    expect(screen.getByRole('dialog')).toBeInTheDocument();
    await arrivedAt('/dashboard');
    await userEvent.click(screen.getByRole('link', { name: 'Archive' }));
    await arrivedAt('/archive');
    await closed();
  });

  it('is the full menu, with its search box and one way to close it', async () => {
    await openMenu();
    expect(screen.getByText('Contacts')).toBeVisible();
    expect(screen.queryByRole('button', { name: 'Expand sidebar' })).toBeNull();
    await userEvent.click(screen.getByRole('button', { name: /Search anything/ }));
    expect(setSearchOpen).toHaveBeenCalledWith(true);
    await closed();
  });

  it('closes when the page that is already open is tapped', async () => {
    await openMenu('/contacts');
    await userEvent.click(screen.getByRole('link', { name: 'Contacts' }));
    await closed();
    await userEvent.click(screen.getByRole('button', { name: 'Toggle Sidebar' }));
    await userEvent.click(await screen.findByRole('button', { name: 'Close menu' }));
    await closed();
  });
});
