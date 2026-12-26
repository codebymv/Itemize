import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { ReactNode } from 'react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { TooltipProvider } from '@/components/ui/tooltip';
import { EstimateEditorPage } from './EstimateEditorPage';
import { EstimatesPage } from './EstimatesPage';
import { daysAfter } from './utils/estimateDate';

const api = vi.hoisted(() => ({ page: vi.fn(), estimate: vi.fn(), bootstrap: vi.fn(), send: vi.fn(), update: vi.fn(), toast: vi.fn() }));
vi.mock('@/hooks/use-toast', () => ({ useToast: () => ({ toast: api.toast }) }));
vi.mock('@/hooks/useOrganization', () => ({ useOrganization: () => ({ organizationId: 1, organization: { name: 'Northside' }, isLoading: false, error: null }) }));
vi.mock('@/contexts/launch-access', () => ({ useLaunch: () => ({ has: () => true, waiting: () => false }) }));
vi.mock('@/hooks/useOnboardingTrigger', () => ({ useOnboardingTrigger: () => ({}), useRouteOnboarding: () => ({ featureKey: 'invoices' }) }));
vi.mock('@/components/layout/PageLayout', () => ({
  PageLayout: ({ children, headerTools }: { children: ReactNode; headerTools?: { secondaryAction?: ReactNode } }) => <main>{headerTools?.secondaryAction}{children}</main>,
}));
vi.mock('@/services/graphqlClient', () => ({ graphqlRequest: vi.fn().mockResolvedValue({ summary: [] }) }));
vi.mock('@/services/invoicesApi', () => ({ getProducts: vi.fn().mockResolvedValue([]), getPaymentSettings: vi.fn().mockResolvedValue({}) }));
vi.mock('@/services/salesDocumentEditorGraphql', () => ({ getEstimateEditorBootstrapViaGraphql: api.bootstrap }));
vi.mock('@/services/estimatesApi', () => ({
  getEstimates: api.page, getEstimate: api.estimate, sendEstimate: api.send, updateEstimate: api.update,
  createEstimate: vi.fn(), deleteEstimate: vi.fn(), convertEstimateToInvoice: vi.fn(), recordManualEstimateApproval: vi.fn(),
}));

const TODAY = '2026-12-26';
const draft = {
  id: 7, estimate_number: 'EST-7', status: 'draft', customer_name: 'Iris Lam', customer_email: 'iris@example.test', currency: 'USD', total: 480.5,
  issue_date: '2026-11-12', valid_until: '2026-12-12', as_of_date: TODAY, updated_at: '2026-11-12', items: [{ name: 'Fence', description: '', quantity: 1, unit_price: 480.5, tax_rate: 0 }],
};
const passed = Object.assign(new Error('The day this estimate is valid until has passed'), { reason: 'ESTIMATE_DATE_PASSED' });
let saved = draft;

const pages = {
  'the estimate': async () => {
    render(tree(<Routes><Route path="/estimates/:id" element={<EstimateEditorPage />} /></Routes>, '/estimates/7'));
    await userEvent.click(await screen.findByRole('button', { name: 'Estimate actions' }));
    await userEvent.click(await screen.findByRole('menuitem', { name: 'Send Estimate' }));
  },
  'the list': async () => {
    render(tree(<EstimatesPage />, '/estimates'));
    await userEvent.click(await screen.findByRole('button', { name: 'Estimate actions' }));
    await userEvent.click(await screen.findByRole('menuitem', { name: 'Send' }));
  },
};
const tree = (page: ReactNode, address: string) => (
  <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
    <MemoryRouter initialEntries={[address]}><TooltipProvider>{page}</TooltipProvider></MemoryRouter>
  </QueryClientProvider>
);
const windowOpen = () => screen.findByRole('dialog', { name: 'Choose a new date' });

beforeEach(() => {
  saved = draft;
  for (const mock of Object.values(api)) mock.mockReset();
  api.page.mockImplementation(async () => ({ estimates: [saved], pagination: { page: 1, limit: 20, total: 1, totalPages: 1, asOfDate: saved.as_of_date } }));
  api.estimate.mockImplementation(async () => saved);
  api.bootstrap.mockImplementation(async () => ({ contacts: [], initialContact: null, estimate: saved }));
  api.update.mockImplementation(async (_id: number, input: object) => { saved = { ...saved, ...input }; return saved; });
  api.send.mockImplementation(async () => { saved = { ...saved, status: 'sent' }; });
});

describe.each(Object.entries(pages))('sending from %s', (_name, pressSend) => {
  it('asks for a new date first, saves only that, and sends once', async () => {
    await pressSend();
    const dialog = within(await windowOpen());
    expect(dialog.getByText(/valid until December 12, 2026\. After that day Iris Lam can’t open it or say yes\./)).toBeInTheDocument();
    expect(api.send).not.toHaveBeenCalled();
    expect(dialog.getByLabelText('Valid until')).toHaveValue('2027-01-25');
    fireEvent.change(dialog.getByLabelText('Valid until'), { target: { value: '2027-02-01' } });
    await userEvent.dblClick(dialog.getByRole('button', { name: 'Save and send' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(api.update).toHaveBeenCalledTimes(1);
    expect(api.update).toHaveBeenCalledWith(7, { valid_until: '2027-02-01' }, 1);
    expect(api.send).toHaveBeenCalledTimes(1);
    expect(api.toast).toHaveBeenCalledWith(expect.objectContaining({ title: 'Sent' }));
  });

  it('takes today, and no day before it', async () => {
    await pressSend();
    const dialog = within(await windowOpen());
    const field = dialog.getByLabelText('Valid until');
    fireEvent.change(field, { target: { value: '2026-12-25' } });
    expect(dialog.getByRole('alert')).toHaveTextContent('This day has passed too.');
    expect(field).toBeInvalid();
    expect(dialog.getByRole('button', { name: 'Save and send' })).toBeDisabled();
    fireEvent.change(field, { target: { value: '' } });
    expect(dialog.getByRole('button', { name: 'Save and send' })).toBeDisabled();
    fireEvent.change(field, { target: { value: TODAY } });
    await userEvent.click(dialog.getByRole('button', { name: 'Save and send' }));
    await waitFor(() => expect(api.send).toHaveBeenCalledTimes(1));
    expect(api.update).toHaveBeenCalledWith(7, { valid_until: TODAY }, 1);
  });

  it('changes and sends nothing when the owner cancels', async () => {
    await pressSend();
    await userEvent.click(within(await windowOpen()).getByRole('button', { name: 'Cancel' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(api.update).not.toHaveBeenCalled();
    expect(api.send).not.toHaveBeenCalled();
    await waitFor(() => expect(screen.getByRole('button', { name: 'Estimate actions' })).toHaveFocus());
  });

  it('keeps the window open and sends nothing when the date is not saved', async () => {
    api.update.mockRejectedValue(new Error('down'));
    await pressSend();
    await userEvent.click(within(await windowOpen()).getByRole('button', { name: 'Save and send' }));
    await waitFor(() => expect(api.toast).toHaveBeenCalledWith(expect.objectContaining({ title: 'The new date was not saved', description: 'Nothing was sent.' })));
    expect(api.send).not.toHaveBeenCalled();
    expect(await windowOpen()).toBeInTheDocument();
  });

  it('doesn\'t say that nothing was sent when an earlier email may have gone out', async () => {
    api.update.mockRejectedValue(Object.assign(new Error('Estimate cannot be edited in its current status'), { reason: 'NOT_EDITABLE' }));
    await pressSend();
    await userEvent.click(within(await windowOpen()).getByRole('button', { name: 'Save and send' }));
    await waitFor(() => expect(api.toast).toHaveBeenCalledWith(expect.objectContaining({ description: 'An email with this estimate may already have gone out. Duplicate it to send it with a new date.' })));
    expect(api.send).not.toHaveBeenCalled();
  });

  it('keeps the new date when the email fails, so it isn\'t asked for twice', async () => {
    api.send.mockRejectedValueOnce(new Error('down'));
    await pressSend();
    await userEvent.click(within(await windowOpen()).getByRole('button', { name: 'Save and send' }));
    await waitFor(() => expect(api.toast).toHaveBeenCalledWith(expect.objectContaining({ title: 'Delivery failed' })));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(saved).toMatchObject({ status: 'draft', valid_until: '2027-01-25' });
    await userEvent.click(await screen.findByRole('button', { name: 'Estimate actions' }));
    await userEvent.click(await screen.findByRole('menuitem', { name: /^Send( Estimate)?$/ }));
    await waitFor(() => expect(api.toast).toHaveBeenCalledWith(expect.objectContaining({ title: 'Sent' })));
    expect(api.update).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('sends on the last day without asking', async () => {
    saved = { ...draft, valid_until: TODAY };
    await pressSend();
    await waitFor(() => expect(api.send).toHaveBeenCalledTimes(1));
    expect(api.update).not.toHaveBeenCalled();
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('asks when the day ends while the page is open', async () => {
    saved = { ...draft, valid_until: TODAY };
    api.send.mockImplementationOnce(async () => { saved = { ...saved, as_of_date: '2026-12-27' }; throw passed; });
    await pressSend();
    const dialog = within(await windowOpen());
    expect(dialog.getByText(/valid until December 26, 2026/)).toBeInTheDocument();
    expect(dialog.getByLabelText('Valid until')).toHaveValue('2027-01-26');
    expect(api.toast).not.toHaveBeenCalled();
    await userEvent.click(dialog.getByRole('button', { name: 'Save and send' }));
    await waitFor(() => expect(api.toast).toHaveBeenCalledWith(expect.objectContaining({ title: 'Sent' })));
  });

  it('asks again when the day ends while the window is open', async () => {
    await pressSend();
    const dialog = within(await windowOpen());
    fireEvent.change(dialog.getByLabelText('Valid until'), { target: { value: TODAY } });
    api.send.mockImplementationOnce(async () => { saved = { ...saved, as_of_date: '2026-12-27' }; throw passed; });
    await userEvent.click(dialog.getByRole('button', { name: 'Save and send' }));
    expect(await screen.findByText(/valid until December 26, 2026/)).toBeInTheDocument();
    expect(within(await windowOpen()).getByLabelText('Valid until')).toHaveValue('2027-01-26');
    expect(screen.getAllByRole('dialog')).toHaveLength(1);
    await userEvent.keyboard('{Escape}');
    await waitFor(() => expect(screen.getByRole('button', { name: 'Estimate actions' })).toHaveFocus());
  });

  it('says what to do with one that was sent meanwhile: its date can\'t be changed any more', async () => {
    saved = { ...draft, valid_until: TODAY };
    api.send.mockImplementationOnce(async () => { saved = { ...saved, status: 'sent', as_of_date: '2026-12-27' }; throw passed; });
    await pressSend();
    await waitFor(() => expect(api.toast).toHaveBeenCalledWith(expect.objectContaining({ title: 'This estimate has run out', description: 'Duplicate it to send it with a new date.' })));
    expect(screen.queryByRole('dialog')).toBeNull();
  });
});

it('counts calendar days over the end of a month, a year and a clock change', () => {
  expect([daysAfter('2026-12-26', 30), daysAfter('2027-02-27', 2), daysAfter('2027-03-13', 1), daysAfter('2026-10-31T00:00:00', 1)])
    .toEqual(['2027-01-25', '2027-03-01', '2027-03-14', '2026-11-01']);
});
