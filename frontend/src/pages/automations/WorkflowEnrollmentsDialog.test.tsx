import React from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { ReadOnlyArea } from '@/contexts/read-only-area';
import { WorkflowEnrollmentsDialog } from './WorkflowEnrollmentsDialog';

const api = vi.hoisted(() => ({
  cancelEnrollment: vi.fn(),
  enrollContact: vi.fn(),
  getContacts: vi.fn(),
  getWorkflowEnrollments: vi.fn(),
  pauseEnrollment: vi.fn(),
  resumeEnrollment: vi.fn(),
  retryEnrollment: vi.fn(),
}));

vi.mock('@/services/automationsApi', () => ({
  cancelEnrollment: api.cancelEnrollment,
  enrollContact: api.enrollContact,
  getWorkflowEnrollments: api.getWorkflowEnrollments,
  pauseEnrollment: api.pauseEnrollment,
  resumeEnrollment: api.resumeEnrollment,
  retryEnrollment: api.retryEnrollment,
}));

vi.mock('@/services/contactsApi', () => ({ getContacts: api.getContacts }));

const enrollment = (id: number, status: 'active' | 'paused' | 'failed') => ({
  id, workflow_id: 9, contact_id: id + 100, current_step: 1, status,
  trigger_data: {}, context: {}, enrolled_at: '2026-07-21T10:00:00Z',
  first_name: status, last_name: 'Contact', email: `${status}@example.test`,
});

const renderDialog = (area: boolean | 'ended' = false) => {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  return render(
    <QueryClientProvider client={queryClient}>
      <ReadOnlyArea.Provider value={area}>
        <WorkflowEnrollmentsDialog open onOpenChange={vi.fn()} organizationId={4} workflowId={9} />
      </ReadOnlyArea.Provider>
    </QueryClientProvider>,
  );
};

describe('WorkflowEnrollmentsDialog', () => {
  beforeAll(() => {
    Object.defineProperties(HTMLElement.prototype, {
      hasPointerCapture: { configurable: true, value: () => false },
      setPointerCapture: { configurable: true, value: () => undefined },
      releasePointerCapture: { configurable: true, value: () => undefined },
      scrollIntoView: { configurable: true, value: () => undefined },
    });
  });

  beforeEach(() => {
    vi.clearAllMocks();
    api.getContacts.mockResolvedValue({
      contacts: [{
        id: 22, organization_id: 4, first_name: 'Ada', last_name: 'Lovelace',
        email: 'ada@example.test', address: {}, source: 'manual', status: 'active',
        custom_fields: {}, tags: [], created_at: '2026-07-21T10:00:00Z', updated_at: '2026-07-21T10:00:00Z',
      }],
      pagination: { page: 1, limit: 25, total: 1, totalPages: 1 },
    });
    api.getWorkflowEnrollments.mockResolvedValue({
      enrollments: [enrollment(1, 'active'), enrollment(2, 'paused'), enrollment(3, 'failed')],
      pagination: { page: 1, limit: 50, total: 3, totalPages: 1 },
    });
    for (const mock of [api.enrollContact, api.pauseEnrollment, api.resumeEnrollment,
      api.retryEnrollment, api.cancelEnrollment]) mock.mockResolvedValue({});
  });

  it('pauses and cancels a run after the plan has ended, and starts none', async () => {
    renderDialog('ended');
    await userEvent.click(await screen.findByRole('button', { name: 'Pause' }));
    await waitFor(() => expect(api.pauseEnrollment).toHaveBeenCalledWith(9, 1, 4));
    expect(screen.getAllByRole('button', { name: 'Cancel' })).toHaveLength(3);
    expect(screen.queryByRole('button', { name: /Enroll|Resume|Retry/ })).not.toBeInTheDocument();
    expect(screen.queryByLabelText('Find contact')).not.toBeInTheDocument();
    expect(api.getContacts).not.toHaveBeenCalled();
  });

  it('enrolls a selected contact and exposes state-appropriate lifecycle actions', async () => {
    renderDialog();

    const user = userEvent.setup();
    expect(await screen.findByRole('dialog', { name: 'Automation runs' })).toBeInTheDocument();
    await user.click(screen.getByRole('combobox', { name: 'Contact' }));
    await user.click(await screen.findByRole('option', { name: /Ada Lovelace/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Enroll' }));
    await waitFor(() => expect(api.enrollContact).toHaveBeenCalledWith(9, 22, 4, { source: 'manual' }));

    fireEvent.click(screen.getByRole('button', { name: 'Pause' }));
    await waitFor(() => expect(api.pauseEnrollment).toHaveBeenCalledWith(9, 1, 4));
    fireEvent.click(screen.getByRole('button', { name: 'Resume' }));
    await waitFor(() => expect(api.resumeEnrollment).toHaveBeenCalledWith(9, 2, 4));
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
    await waitFor(() => expect(api.retryEnrollment).toHaveBeenCalledWith(9, 3, 4));
  });

  it('requires the shared confirmation dialog before terminal cancellation', async () => {
    renderDialog();
    await screen.findByText('active Contact');
    fireEvent.click(screen.getAllByRole('button', { name: 'Cancel' })[0]);
    expect(await screen.findByRole('alertdialog', { name: 'Cancel this run?' })).toBeInTheDocument();
    expect(api.cancelEnrollment).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Cancel run' }));
    await waitFor(() => expect(api.cancelEnrollment).toHaveBeenCalledWith(9, 1, 4));
  });
});
