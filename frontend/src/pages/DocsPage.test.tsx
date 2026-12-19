import type { ReactNode } from 'react';
import { render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import DocsPage from './DocsPage';
import { LaunchContext, projectAccess, type LaunchAccess } from '@/contexts/launch-access';

const mocks = vi.hoisted(() => ({
  currentUser: { uid: 'user-1' } as { uid: string } | null,
  getDocStructure: vi.fn(),
  getDocContent: vi.fn(),
}));

vi.mock('@/contexts/AuthContext', () => ({
  useAuthState: () => ({ currentUser: mocks.currentUser }),
}));

vi.mock('@/components/layout/PageLayout', () => ({
  PageLayout: ({ children, nav }: { children: ReactNode; nav?: ReactNode }) => (
    <div>
      <div data-testid="help-nav">{nav}</div>
      <div data-testid="help-article">{children}</div>
    </div>
  ),
}));

vi.mock('@/components/layout/useSafeShellBack', () => ({ useSafeShellBack: () => vi.fn() }));

vi.mock('@/services/docsService', async (importOriginal) => {
  const original = await importOriginal<typeof import('@/services/docsService')>();
  return {
    ...original,
    docsService: {
      getDocStructure: mocks.getDocStructure,
      getDocContent: mocks.getDocContent,
      generateFolderContent: vi.fn(),
    },
  };
});

const LAUNCH_SET = ['private', 'settings', 'export', 'crm', 'estimates', 'invoices', 'manualPayments'];

const SECTIONS = ['Getting Started', 'Workspace', 'Invoices', 'Signatures', 'Billing', 'Sharing'];

const LocationProbe = () => <output data-testid="location">{useLocation().pathname}</output>;

const renderHelp = (access: LaunchAccess, path = '/help/!getting-started') => render(
  <LaunchContext.Provider value={access}>
    <MemoryRouter initialEntries={[path]}>
      <Routes>
        <Route path="/help/*" element={<DocsPage />} />
      </Routes>
      <LocationProbe />
    </MemoryRouter>
  </LaunchContext.Provider>,
);

const listed = async () => {
  const nav = within(screen.getByTestId('help-nav'));
  await nav.findByRole('link', { name: 'Getting Started' });
  return nav.getAllByRole('link').map((link) => link.textContent);
};

describe('help for a workspace with a limited set of tools', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.currentUser = { uid: 'user-1' };
    mocks.getDocStructure.mockResolvedValue(SECTIONS.map((name) => ({
      name,
      path: `!${name.toLowerCase().replace(' ', '-')}`,
      type: 'file',
    })));
    mocks.getDocContent.mockResolvedValue([
      '# Getting Started',
      '',
      '- [Invoices](/help/!invoices)',
      '- [Signatures](/help/!signatures)',
      '- [Billing](/help/!billing)',
    ].join('\n'));
  });

  it('lists only the sections for tools the workspace is offered', async () => {
    renderHelp(projectAccess(LAUNCH_SET));

    expect(await listed()).toEqual(['Getting Started', 'Workspace', 'Invoices', 'Billing']);

    const article = within(screen.getByTestId('help-article'));
    expect(await article.findByRole('link', { name: 'Invoices' })).toBeInTheDocument();
    expect(article.getByRole('link', { name: 'Billing' })).toBeInTheDocument();
    expect(article.queryByRole('link', { name: 'Signatures' })).not.toBeInTheDocument();
  });

  it('sends a deep link to a section that is not offered back to the start of help', async () => {
    renderHelp(projectAccess(LAUNCH_SET), '/help/!signatures');

    await waitFor(() => expect(screen.getByTestId('location')).toHaveTextContent('/help/!getting-started'));
    expect(mocks.getDocContent).not.toHaveBeenCalledWith('!signatures');
  });

  it('lists every section in an unrestricted workspace', async () => {
    renderHelp(projectAccess(['legacy']));

    expect(await listed()).toEqual(SECTIONS);
    const article = within(screen.getByTestId('help-article'));
    expect(await article.findByRole('link', { name: 'Signatures' })).toBeInTheDocument();
  });

  it('lists every section for a visitor who is not signed in', async () => {
    mocks.currentUser = null;
    renderHelp(projectAccess([]));

    expect(await listed()).toEqual(SECTIONS);
  });

  it('lists every section while the answer is unknown', async () => {
    renderHelp(projectAccess([], false, true));

    expect(await listed()).toEqual(SECTIONS);
  });
});
