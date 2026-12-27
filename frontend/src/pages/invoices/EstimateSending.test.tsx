import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { ReactNode } from 'react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { TooltipProvider } from '@/components/ui/tooltip';
import { EstimatePage } from './EstimatePage';
import { EstimatesPage } from './EstimatesPage';
import { daysAfter } from './utils/estimateDate';

const api = vi.hoisted(() => ({ page: vi.fn(), estimate: vi.fn(), bootstrap: vi.fn(), send: vi.fn(), update: vi.fn(), toast: vi.fn() }));
vi.mock('@/hooks/use-toast', () => ({ useToast: () => ({ toast: api.toast }) }));
vi.mock('@/hooks/useOrganization', () => ({ useOrganization: () => ({ organizationId: 1, organization: { name: 'Northside', role: 'owner' }, isLoading: false, error: null }) }));
vi.mock('@/contexts/launch-access', () => ({ useLaunch: () => ({ has: () => true, waiting: () => false }) }));
vi.mock('@/contexts/SubscriptionContext', () => ({ useSubscriptionState: () => ({ isLapsed: false }), useOnPaidPlan: () => true }));
vi.mock('@/hooks/useOnboardingTrigger', () => ({ useOnboardingTrigger: () => ({}), useRouteOnboarding: () => ({ featureKey: 'invoices' }) }));
vi.mock('@/components/layout/PageLayout', () => ({
  PageLayout: ({ children, headerTools }: { children: ReactNode; headerTools?: { primaryAction?: ReactNode; secondaryAction?: ReactNode } }) => (
    <main>{headerTools?.secondaryAction}{headerTools?.primaryAction}{children}</main>
  ),
}));
vi.mock('@/services/graphqlClient', () => ({ graphqlRequest: vi.fn().mockResolvedValue({ summary: [] }) }));
vi.mock('@/services/invoicesApi', () => ({ getProducts: vi.fn().mockResolvedValue([]), getPaymentSettings: vi.fn().mockResolvedValue({}) }));
vi.mock('@/services/salesDocumentEditorGraphql', () => ({ getEstimateEditorBootstrapViaGraphql: api.bootstrap }));
vi.mock('@/services/estimatesApi', () => ({
  getEstimates: api.page, getEstimate: api.estimate, sendEstimate: api.send, updateEstimate: api.update,
  createEstimate: vi.fn(), deleteEstimate: vi.fn(), convertEstimateToInvoice: vi.fn(), recordManualEstimateApproval: vi.fn(),
}));

const TODAY = '2026-12-26';
const open = {
  id: 7, estimate_number: 'EST-7', status: 'draft', customer_name: 'Iris Lam', customer_email: 'iris@example.test', currency: 'USD', total: 480.5, subtotal: 480.5, tax_amount: 0, discount_amount: 0,
  issue_date: '2026-11-12', valid_until: '2027-01-12', as_of_date: TODAY, updated_at: '2026-11-12', items: [{ name: 'Fence', description: '', quantity: 1, unit_price: 480.5, tax_rate: 0 }],
  sender: { name: 'Northside Plumbing', email: 'hello@northside.example' },
};
const draft = { ...open, valid_until: '2026-12-12' };
const refusal = (reason: string) => Object.assign(new Error('no'), { reason });
const passed = refusal('ESTIMATE_DATE_PASSED');
let saved: typeof open;

const pages = {
  'the estimate': async (action: { page: string }) => {
    render(tree(<Routes><Route path="/estimates/:id" element={<EstimatePage />} /></Routes>, '/estimates/7'));
    if (action.page === 'Send again') return userEvent.click(await screen.findByRole('button', { name: 'Send again' }));
    await userEvent.click(await screen.findByRole('button', { name: 'Estimate actions' }));
    await userEvent.click(await screen.findByRole('menuitem', { name: action.page }));
  },
  'the list': async (action: { list: string }) => {
    render(tree(<EstimatesPage />, '/estimates'));
    await userEvent.click(await screen.findByRole('button', { name: 'Estimate actions' }));
    await userEvent.click(await screen.findByRole('menuitem', { name: action.list }));
  },
};
const SEND = { page: 'Send Estimate', list: 'Send' };
const RESEND = { page: 'Resend Estimate', list: 'Resend' };
const AGAIN = { page: 'Send again', list: 'Send again' };
const tree = (page: ReactNode, address: string) => (
  <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
    <MemoryRouter initialEntries={[address]}><TooltipProvider>{page}</TooltipProvider></MemoryRouter>
  </QueryClientProvider>
);
const sendWindow = (name = 'Send estimate EST-7') => screen.findByRole('dialog', { name });
const press = async (name: string) => userEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name }));
const closed = () => waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
const said = (words: object) => waitFor(() => expect(api.toast).toHaveBeenCalledWith(expect.objectContaining(words)));

beforeEach(() => {
  saved = open;
  for (const mock of Object.values(api)) mock.mockReset();
  api.page.mockImplementation(async () => ({ estimates: [saved], pagination: { page: 1, limit: 20, total: 1, totalPages: 1, asOfDate: saved.as_of_date } }));
  api.estimate.mockImplementation(async () => saved);
  api.bootstrap.mockImplementation(async () => ({ contacts: [], initialContact: null, estimate: saved }));
  api.update.mockImplementation(async (_id: number, input: object) => { saved = { ...saved, ...input }; return saved; });
  api.send.mockImplementation(async (_id: number, _org: number, _key: string, validUntil?: string) => { saved = { ...saved, status: 'sent', ...(validUntil ? { valid_until: validUntil } : {}) }; });
});

describe.each(Object.entries(pages))('sending from %s', (_name, ask) => {
  it('shows what goes to whom before anything is sent, and sends it once', async () => {
    await ask(SEND);
    const dialog = await sendWindow();
    expect(dialog).toHaveAccessibleDescription('To iris@example.test');
    expect(dialog).toHaveTextContent('The email says: Hi Iris Lam, Northside Plumbing sent you an estimate to review. Total $480.50, valid until January 12, 2027.');
    for (const words of ['ESTIMATE', 'EST-7', 'Northside Plumbing', 'hello@northside.example', 'Fence', 'January 12, 2027']) expect(within(dialog).getByText(words)).toBeInTheDocument();
    expect(within(dialog).queryByLabelText('Valid until')).toBeNull();
    expect(api.send).not.toHaveBeenCalled();
    await userEvent.dblClick(within(dialog).getByRole('button', { name: 'Send estimate' }));
    await closed();
    expect(api.send).toHaveBeenCalledTimes(1);
    expect(api.send).toHaveBeenCalledWith(7, 1, expect.any(String), undefined);
    expect(api.update).not.toHaveBeenCalled();
    await said({ title: 'Sent', description: 'To iris@example.test.' });
  });

  it('sends nothing when the owner presses Not yet, and the keyboard is back where it was', async () => {
    await ask(SEND);
    await sendWindow();
    await press('Not yet');
    await closed();
    expect(api.send).not.toHaveBeenCalled();
    await waitFor(() => expect(screen.getByRole('button', { name: 'Estimate actions' })).toHaveFocus());
  });

  it('sends one that is still open once more', async () => {
    saved = { ...open, status: 'sent' };
    await ask(RESEND);
    await sendWindow('Resend estimate EST-7');
    await press('Resend estimate');
    await said({ title: 'Sent' });
    expect(api.send).toHaveBeenCalledWith(7, 1, expect.any(String), undefined);
  });

  it('says what is missing when the customer has no address', async () => {
    saved = { ...open, customer_email: '' };
    await ask(SEND);
    expect(await sendWindow()).toHaveAccessibleDescription('Iris Lam has no email address. Add one to the estimate first.');
    expect(screen.getByRole('button', { name: 'Send estimate' })).toBeDisabled();
  });

  it('sends no second email when the answer to the first never came', async () => {
    api.send.mockRejectedValueOnce(new Error('down'));
    await ask(SEND);
    await press('Send estimate');
    await said({ title: 'Delivery failed' });
    await press('Send estimate');
    await said({ title: 'Sent' });
    expect(api.send.mock.calls[1][2]).toBe(api.send.mock.calls[0][2]);
  });

  it.each([['accepted', 'This estimate is already approved.'], ['declined', 'This estimate was declined.']])('sends nothing once it was %s meanwhile', async (status, description) => {
    await ask(SEND);
    await sendWindow();
    api.send.mockImplementationOnce(async () => { saved = { ...saved, status }; throw refusal('ESTIMATE_SEND_INVALID_STATE'); });
    await press('Send estimate');
    await said({ title: 'Nothing was sent', description });
    await closed();
  });

  it('says that it did not load instead of opening an empty window', async () => {
    api.estimate.mockRejectedValue(new Error('down'));
    await ask(SEND);
    await said({ title: 'The estimate did not load' });
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  describe('a draft whose day has passed', () => {
    beforeEach(() => { saved = draft; });

    it('asks for a new date, shows it on the document, saves only that, and sends once', async () => {
      await ask(SEND);
      const dialog = within(await sendWindow());
      expect(dialog.getByText('It was valid until December 12.').parentElement).toHaveTextContent('After that day Iris Lam can’t open it or say yes.');
      expect(dialog.getByLabelText('Valid until')).toHaveValue('2027-01-25');
      expect(dialog.getByText('January 25, 2027')).toBeInTheDocument();
      fireEvent.change(dialog.getByLabelText('Valid until'), { target: { value: '2027-02-01' } });
      expect(dialog.getByText('February 1, 2027')).toBeInTheDocument();
      await userEvent.dblClick(dialog.getByRole('button', { name: 'Send estimate' }));
      await closed();
      expect(api.update).toHaveBeenCalledTimes(1);
      expect(api.update).toHaveBeenCalledWith(7, { valid_until: '2027-02-01' }, 1);
      expect(api.send).toHaveBeenCalledTimes(1);
      expect(api.send).toHaveBeenCalledWith(7, 1, expect.any(String), undefined);
    });

    it('takes today, and no day before it', async () => {
      await ask(SEND);
      const dialog = within(await sendWindow());
      const [field, button] = [dialog.getByLabelText('Valid until'), dialog.getByRole('button', { name: 'Send estimate' })];
      fireEvent.change(field, { target: { value: '2026-12-25' } });
      expect(dialog.getByRole('alert')).toHaveTextContent('This day has passed too.');
      expect(field).toBeInvalid();
      expect(button).toBeDisabled();
      fireEvent.change(field, { target: { value: '' } });
      expect(button).toBeDisabled();
      fireEvent.change(field, { target: { value: TODAY } });
      await userEvent.click(button);
      await waitFor(() => expect(api.send).toHaveBeenCalledTimes(1));
      expect(api.update).toHaveBeenCalledWith(7, { valid_until: TODAY }, 1);
    });

    it('sends nothing when the date is not saved', async () => {
      api.update.mockRejectedValue(new Error('down'));
      await ask(SEND);
      await press('Send estimate');
      await said({ title: 'The new date was not saved', description: 'Nothing was sent.' });
      expect(api.send).not.toHaveBeenCalled();
      expect(await sendWindow()).toBeInTheDocument();
    });

    it('doesn\'t say that nothing was sent when an earlier email may have gone out', async () => {
      api.update.mockRejectedValue(refusal('NOT_EDITABLE'));
      await ask(SEND);
      await press('Send estimate');
      await said({ description: 'An email with this estimate may already have gone out. Duplicate it to send it with a new date.' });
      expect(api.send).not.toHaveBeenCalled();
    });

    it('keeps the new date when the email fails, so it isn\'t asked for twice', async () => {
      api.send.mockRejectedValueOnce(new Error('down'));
      await ask(SEND);
      await press('Send estimate');
      await said({ title: 'Delivery failed' });
      expect(saved).toMatchObject({ status: 'draft', valid_until: '2027-01-25' });
      await waitFor(() => expect(screen.queryByLabelText('Valid until', { selector: '[role=dialog] *' })).toBeNull());
      await press('Send estimate');
      await said({ title: 'Sent' });
      expect(api.update).toHaveBeenCalledTimes(1);
    });
  });

  it('asks for a day when it ends while the window is open', async () => {
    saved = { ...open, valid_until: TODAY };
    api.send.mockImplementationOnce(async () => { saved = { ...saved, as_of_date: '2026-12-27' }; throw passed; });
    await ask(SEND);
    await press('Send estimate');
    const dialog = within(await sendWindow());
    expect(await dialog.findByText('It was valid until December 26.')).toBeInTheDocument();
    expect(dialog.getByLabelText('Valid until')).toHaveValue('2027-01-26');
    await said({ title: 'It was not sent' });
    await press('Send estimate');
    await said({ title: 'Sent' });
  });

  describe('one that ran out without an answer', () => {
    beforeEach(() => { saved = { ...draft, status: 'expired', valid_until: '2026-12-22' }; });

    it.each(['expired', 'sent'])('goes out again with another last day, whether it is still called %s', async (status) => {
      saved = { ...saved, status };
      await ask(AGAIN);
      const dialog = await sendWindow('Send EST-7 again');
      expect(within(dialog).getByText('Ran out December 22, no answer.').parentElement).toHaveTextContent('The items and the price stay the same.');
      expect(dialog).toHaveTextContent('The email says: Hi Iris Lam, Northside Plumbing sent you this estimate again. Total $480.50, valid until January 25, 2027.');
      fireEvent.change(within(dialog).getByLabelText('Valid until'), { target: { value: '2027-01-15' } });
      await press('Send again');
      await said({ title: 'Sent again', description: 'To iris@example.test, valid until January 15.' });
      expect(api.send).toHaveBeenCalledTimes(1);
      expect(api.send).toHaveBeenCalledWith(7, 1, expect.any(String), '2027-01-15');
      expect(api.update).not.toHaveBeenCalled();
      await closed();
      // It can be answered again, so it isn't offered a second time.
      await waitFor(() => expect(screen.queryByRole('button', { name: 'Send again' })).toBeNull());
    });

    it('says so when somebody else was faster', async () => {
      api.send.mockImplementationOnce(async () => { saved = { ...saved, status: 'sent', valid_until: '2027-01-20' }; throw refusal('ESTIMATE_NOT_RUN_OUT'); });
      await ask(AGAIN);
      await press('Send again');
      await said({ title: 'Nothing was sent', description: 'This estimate was already sent again.' });
      await closed();
    });

    it('turns to it when an open one runs out while its page is open', async () => {
      saved = { ...open, status: 'sent', valid_until: TODAY };
      await ask(RESEND);
      api.send.mockImplementationOnce(async () => { saved = { ...saved, as_of_date: '2026-12-27' }; throw passed; });
      await press('Resend estimate');
      expect(await sendWindow('Send EST-7 again')).toHaveTextContent('Ran out December 26, no answer.');
      await press('Send again');
      await said({ title: 'Sent again' });
      expect(api.send).toHaveBeenLastCalledWith(7, 1, expect.any(String), '2027-01-26');
    });
  });
});

it('counts calendar days over the end of a month, a year and a clock change', () => {
  expect([daysAfter('2026-12-26', 30), daysAfter('2027-02-27', 2), daysAfter('2027-03-13', 1), daysAfter('2026-10-31T00:00:00', 1)])
    .toEqual(['2027-01-25', '2027-03-01', '2027-03-14', '2026-11-01']);
});
