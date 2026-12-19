import { fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { describe, expect, it, vi } from 'vitest';
import { Feature, WorkspaceBoundary } from './LaunchAccess';
import { LaunchContext, projectAccess, type LaunchAccess } from './launch-access';

const LAUNCH_SET = ['private', 'settings', 'export', 'crm', 'estimates', 'invoices', 'manualPayments'];

const renderAt = (path: string, access: LaunchAccess) => render(
  <LaunchContext.Provider value={access}>
    <MemoryRouter initialEntries={[path]}>
      <WorkspaceBoundary>
        <p>Page content</p>
      </WorkspaceBoundary>
    </MemoryRouter>
  </LaunchContext.Provider>,
);

describe('WorkspaceBoundary', () => {
  it('renders the page for a route the workspace is offered', () => {
    renderAt('/contacts/42', projectAccess(LAUNCH_SET));

    expect(screen.getByText('Page content')).toBeInTheDocument();
  });

  it('shows a plain unavailable state instead of the page for a deep link to a tool that is not offered', () => {
    renderAt('/campaigns/5/edit', projectAccess(LAUNCH_SET));

    expect(screen.queryByText('Page content')).not.toBeInTheDocument();
    expect(screen.getByText('Not available in this workspace')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Back to your workspace' })).toHaveAttribute('href', '/');
    expect(screen.getByRole('link', { name: 'Visit help' })).toHaveAttribute('href', '/help');
  });

  it('asks for a card instead of saying unavailable when that is the one thing missing', () => {
    renderAt('/calendars/3', projectAccess([...LAUNCH_SET, 'booking:card']));

    expect(screen.queryByText('Page content')).not.toBeInTheDocument();
    expect(screen.queryByText('Not available in this workspace')).not.toBeInTheDocument();
    expect(screen.getByText('Add a card to use this tool')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Add a card' })).toHaveAttribute('href', '/settings?section=plans');
    expect(screen.getByRole('link', { name: 'Back to your workspace' })).toHaveAttribute('href', '/');
  });

  it('waits without mounting the page while the answer is loading', () => {
    renderAt('/contacts', projectAccess([], true));

    expect(screen.queryByText('Page content')).not.toBeInTheDocument();
    expect(screen.queryByText('Not available in this workspace')).not.toBeInTheDocument();
    expect(screen.getByText('Checking workspace access')).toBeInTheDocument();
  });

  it('fails closed with a retry when the answer could not be loaded', () => {
    const retry = vi.fn();
    renderAt('/contacts', projectAccess([], false, true, retry));

    expect(screen.queryByText('Page content')).not.toBeInTheDocument();
    expect(screen.getByRole('alert')).toHaveTextContent('Unable to verify workspace access');

    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(retry).toHaveBeenCalledTimes(1);
  });

  it('keeps account pages open when the answer could not be loaded', () => {
    for (const path of ['/settings', '/preferences', '/organization-settings']) {
      const view = renderAt(path, projectAccess([], false, true));
      expect(screen.getByText('Page content')).toBeInTheDocument();
      view.unmount();
    }
  });

  it('keeps the account page open while the answer is loading', () => {
    renderAt('/settings', projectAccess([], true));

    expect(screen.getByText('Page content')).toBeInTheDocument();
  });

  it('renders every page in an unrestricted workspace', () => {
    renderAt('/campaigns/5/edit', projectAccess(['legacy']));

    expect(screen.getByText('Page content')).toBeInTheDocument();
  });
});

describe('Feature', () => {
  const renderFeature = (access: LaunchAccess) => render(
    <LaunchContext.Provider value={access}>
      <Feature name="recurring" fallback={<span>Not offered</span>}>
        <span>Make recurring</span>
      </Feature>
    </LaunchContext.Provider>,
  );

  it('renders its children when the tool is offered', () => {
    renderFeature(projectAccess([...LAUNCH_SET, 'recurring']));

    expect(screen.getByText('Make recurring')).toBeInTheDocument();
    expect(screen.queryByText('Not offered')).not.toBeInTheDocument();
  });

  it('renders the fallback when the tool is not offered', () => {
    renderFeature(projectAccess(LAUNCH_SET));

    expect(screen.queryByText('Make recurring')).not.toBeInTheDocument();
    expect(screen.getByText('Not offered')).toBeInTheDocument();
  });
});
