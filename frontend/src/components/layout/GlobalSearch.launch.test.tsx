import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter, useLocation } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { GlobalSearch } from './GlobalSearch';
import { LaunchContext, projectAccess, type LaunchAccess } from '@/contexts/launch-access';

const searchOrganizationViaGraphql = vi.hoisted(() => vi.fn());
const getWorkspaceContentSnapshotViaGraphql = vi.hoisted(() => vi.fn());

vi.mock('@/hooks/useOrganization', () => ({
  useOrganization: () => ({ organizationId: 42 }),
}));

vi.mock('@/services/globalSearchGraphql', () => ({ searchOrganizationViaGraphql }));

vi.mock('@/services/workspaceContentSnapshotGraphql', () => ({ getWorkspaceContentSnapshotViaGraphql }));

const LAUNCH_SET = ['private', 'settings', 'export', 'crm', 'estimates', 'invoices', 'manualPayments'];

const LocationProbe = () => {
  const location = useLocation();
  return <output data-testid="location">{`${location.pathname}${location.hash}`}</output>;
};

const renderSearch = (access: LaunchAccess, hasPaidAccess = true) => render(
  <LaunchContext.Provider value={access}>
    <MemoryRouter initialEntries={['/start']}>
      <GlobalSearch open onClose={vi.fn()} hasPaidAccess={hasPaidAccess} />
      <LocationProbe />
    </MemoryRouter>
  </LaunchContext.Provider>,
);

const quickLinks = () => within(screen.getByText('Quick links').parentElement as HTMLElement)
  .getAllByRole('button')
  .map((button) => button.textContent);

const type = (value: string) => fireEvent.change(screen.getByLabelText('Search anything'), { target: { value } });

describe('GlobalSearch in a workspace with a limited set of tools', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    getWorkspaceContentSnapshotViaGraphql.mockResolvedValue({
      lists: [{ id: 1, title: 'Acme punch list' }],
      notes: [],
      whiteboards: [],
      wireframes: [],
      vaults: [],
    });
    searchOrganizationViaGraphql.mockResolvedValue({
      segments: [{ id: 2, name: 'Acme segment' }],
      campaigns: [{ id: 3, name: 'Acme campaign', status: 'draft' }],
      workflows: [{ id: 4, name: 'Acme follow-up' }],
      contacts: [{ id: 5, firstName: 'Acme', lastName: 'Owner', email: 'owner@example.test' }],
      invoices: [],
      signatures: [{ id: 6, title: 'Acme agreement', status: 'sent' }],
    });
  });

  it('offers quick links only to pages the workspace is offered', () => {
    renderSearch(projectAccess(LAUNCH_SET));

    expect(quickLinks()).toEqual(['Dashboard', 'Canvas', 'Contacts', 'Settings']);
  });

  it('keeps the first five quick links in an unrestricted workspace', () => {
    renderSearch(projectAccess(['legacy']));

    expect(quickLinks()).toEqual(['Dashboard', 'Canvas', 'Contacts', 'Inbox', 'Calendar']);
  });

  it('walks the quick links that are drawn with the keyboard', () => {
    renderSearch(projectAccess(LAUNCH_SET));

    for (let press = 0; press < 8; press += 1) fireEvent.keyDown(window, { key: 'ArrowDown' });
    fireEvent.keyDown(window, { key: 'Enter' });

    expect(screen.getByTestId('location')).toHaveTextContent('/settings');
  });

  it('opens the first drawn quick link from the keyboard on the Free plan', () => {
    renderSearch(projectAccess(['legacy']), false);

    expect(quickLinks()).toEqual(['Canvas', 'Settings']);
    fireEvent.keyDown(window, { key: 'ArrowDown' });
    fireEvent.keyDown(window, { key: 'Enter' });

    expect(screen.getByTestId('location')).toHaveTextContent('/canvas');
  });

  it('reads only the offered sources and drops results that lead to a tool that is not offered', async () => {
    renderSearch(projectAccess(LAUNCH_SET));

    type('acme');

    expect(await screen.findByText('Acme punch list')).toBeInTheDocument();
    expect(screen.getByText('Acme Owner')).toBeInTheDocument();
    for (const title of ['Acme segment', 'Acme campaign', 'Acme follow-up', 'Acme agreement']) {
      expect(screen.queryByText(title), title).not.toBeInTheDocument();
    }
    expect(searchOrganizationViaGraphql).toHaveBeenCalledWith('acme', 42, expect.any(AbortSignal), {
      campaigns: false,
      workflows: false,
      contacts: true,
      invoices: true,
      signatures: false,
    });
  });

  it('shows every source in an unrestricted workspace', async () => {
    renderSearch(projectAccess(['legacy']));

    type('acme');

    expect(await screen.findByText('Acme punch list')).toBeInTheDocument();
    for (const title of ['Acme segment', 'Acme campaign', 'Acme follow-up', 'Acme agreement', 'Acme Owner']) {
      expect(screen.getByText(title), title).toBeInTheDocument();
    }
    expect(searchOrganizationViaGraphql).toHaveBeenCalledWith('acme', 42, expect.any(AbortSignal), {
      campaigns: true,
      workflows: true,
      contacts: true,
      invoices: true,
      signatures: true,
    });
  });

  it('does not read workspace content when the workspace tools are not offered', async () => {
    renderSearch(projectAccess(['settings', 'crm']));

    type('acme');

    expect(await screen.findByText('Acme Owner')).toBeInTheDocument();
    expect(screen.queryByText('Acme punch list')).not.toBeInTheDocument();
    expect(getWorkspaceContentSnapshotViaGraphql).not.toHaveBeenCalled();
  });

  it('matches only pages the workspace is offered', async () => {
    renderSearch(projectAccess(LAUNCH_SET));

    type('s');

    expect(await screen.findByText('Settings')).toBeInTheDocument();
    for (const title of ['Automations', 'Campaigns', 'Segments', 'Pipelines', 'Analytics', 'Forms']) {
      expect(screen.queryByText(title), title).not.toBeInTheDocument();
    }
  });

  it('opens the dashboard from the analytics entry', async () => {
    renderSearch(projectAccess(['legacy']));

    type('analytics');
    fireEvent.click(await screen.findByText('Analytics'));

    await waitFor(() => expect(screen.getByTestId('location')).toHaveTextContent('/dashboard'));
  });
});
