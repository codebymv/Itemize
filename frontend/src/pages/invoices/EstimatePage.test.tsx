import type { ReactNode } from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Link, MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { TooltipProvider } from '@/components/ui/tooltip';
import { ReadOnlyArea } from '@/contexts/read-only-area';
import { QUERY_GC_TIME_MS, QUERY_STALE_TIME_MS } from '@/lib/queryPolicy';
import { EstimatePage } from './EstimatePage';

const api = vi.hoisted(() => ({ bootstrap: vi.fn(), convert: vi.fn(), approve: vi.fn(), pdf: vi.fn(), toast: vi.fn() }));
const who = vi.hoisted(() => ({ role: 'owner', isLapsed: false, email: true }));
vi.mock('@/services/salesDocumentEditorGraphql', () => ({ getEstimateEditorBootstrapViaGraphql: api.bootstrap }));
vi.mock('@/services/invoicesApi', () => ({ getProducts: vi.fn().mockResolvedValue([]), getPaymentSettings: vi.fn().mockResolvedValue({}) }));
vi.mock('@/services/estimatesApi', () => ({
  convertEstimateToInvoice: api.convert, recordManualEstimateApproval: api.approve,
  getEstimate: vi.fn(), sendEstimate: vi.fn(), updateEstimate: vi.fn(), createEstimate: vi.fn(),
}));
vi.mock('@/services/documentPdf', () => ({ downloadDocumentPdf: api.pdf }));
vi.mock('@/hooks/useOrganization', () => ({ useOrganization: () => ({ organizationId: 42, organization: { name: 'Alder Studio', role: who.role, settings: {} } }) }));
vi.mock('@/hooks/use-toast', () => ({ useToast: () => ({ toast: api.toast }) }));
vi.mock('@/contexts/SubscriptionContext', () => ({ useSubscriptionState: () => ({ isLapsed: who.isLapsed }), useOnPaidPlan: () => true }));
vi.mock('@/contexts/launch-access', () => ({ useLaunch: () => ({ has: () => who.email, waiting: () => false }) }));
vi.mock('@/components/layout/PageLayout', () => ({
  PageLayout: ({ children, headerTools }: { children: ReactNode; headerTools?: { primaryAction?: ReactNode; secondaryAction?: ReactNode; status?: ReactNode } }) => (
    <TooltipProvider><header>{headerTools?.status}{headerTools?.secondaryAction}{headerTools?.primaryAction}</header><main>{children}</main></TooltipProvider>
  ),
}));

const sent = {
  id: 7, estimate_number: 'EST-7', status: 'sent', customer_name: 'Nadia Khan', customer_email: 'nadia@example.com', customer_phone: '(520) 555-0188', contact_id: 4, currency: 'USD',
  total: 1050, subtotal: 1050, tax_amount: 0, discount_amount: 0, discount_value: 0, issue_date: '2026-12-10', valid_until: '2027-01-09', as_of_date: '2026-12-26',
  sent_at: '2026-12-10T17:00:00', updated_at: '2026-12-10T17:00:00', email_delivery_status: 'delivered', items: [{ name: 'Fence', description: '', quantity: 1, unit_price: 1050, tax_rate: 0 }],
};
const draft = { ...sent, status: 'draft', sent_at: null, email_delivery_status: null };
const approved = { ...sent, status: 'accepted', viewed_at: '2026-12-11T09:00:00', accepted_at: '2026-12-11T14:14:00', approval_method: 'recipient', approval_details: { approvedAt: '2026-12-11T14:14:00', recordedBy: null, reason: null } };
const manual = { ...approved, viewed_at: null, approval_method: 'manual', approval_details: { approvedAt: '2026-12-12T10:05:00', recordedBy: 3, recordedByName: 'Matt', reason: 'Said yes on the phone' } };

// The year is only said when it is another one.
beforeAll(() => { vi.useFakeTimers({ now: new Date(2026, 11, 26, 12), toFake: ['Date'] }); });
afterAll(() => { vi.useRealTimers(); });

let saved: object;
function Address() {
  const { pathname, search } = useLocation();
  return <nav><div data-testid="address">{pathname + search}</div><Link to="/estimates">The list</Link><Link to="/estimates/7">This estimate</Link></nav>;
}
const visit = () => {
  // As long as the app keeps what it read.
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: QUERY_STALE_TIME_MS, gcTime: QUERY_GC_TIME_MS } } });
  render(
    <QueryClientProvider client={client}>
      <ReadOnlyArea.Provider value={who.role === 'viewer'}><MemoryRouter initialEntries={['/estimates/7']}><Routes><Route path="/estimates/:id" element={<EstimatePage />} /><Route path="*" element={null} /></Routes><Address /></MemoryRouter></ReadOnlyArea.Provider>
    </QueryClientProvider>,
  );
  return client;
};
const show = async (estimate: object) => {
  saved = estimate;
  visit();
  await screen.findByRole('heading', { name: 'Nadia Khan' });
};
const steps = () => within(screen.getByRole('list', { name: 'What happened' })).getAllByRole('listitem').map((step) => step.textContent!.replace(/\u00a0/g, ' '));
const buttons = () => within(screen.getByRole('main')).getAllByRole('button').map((button) => button.textContent);
const go = (name: string) => userEvent.click(screen.getByRole('link', { name }));
const press = (name: string) => userEvent.click(screen.getByRole('button', { name }));
const page = () => document.querySelector('main h2')!.parentElement!.textContent;
const address = () => screen.getByTestId('address').textContent;

beforeEach(() => {
  vi.resetAllMocks();
  Object.assign(who, { role: 'owner', isLapsed: false, email: true });
  api.bootstrap.mockImplementation(async () => ({ contacts: [], initialContact: null, estimate: saved, referencedBy: [] }));
});

describe('an estimate the customer has', () => {
  it('reads as a record: who, how much, what became of it, and the next step', async () => {
    await show(approved);
    expect(screen.getByRole('link', { name: 'Nadia Khan' })).toHaveAttribute('href', '/contacts/4');
    expect(page()).toContain('$1,050.00approved');
    expect(steps()).toEqual(['Dec 10Sent to nadia@example.comEmail delivered', 'Dec 11The link was opened', 'Dec 11Approved online at 2:14 PM from the link sent to nadia@example.com']);
    expect(buttons()).toEqual(['Make the invoice']);
    expect(screen.queryByRole('textbox')).toBeNull();
    expect(screen.queryByText('Accepted')).toBeNull();
  });

  it.each([
    ['open', sent, 'open until Jan 9, 2027', ['Resend estimate', 'Record their approval']],
    ['out of time, whatever it is called', { ...sent, valid_until: '2026-12-22' }, 'ran out Dec 22', ['Send again']],
    ['marked as run out', { ...sent, status: 'expired', valid_until: '2026-12-22' }, 'ran out Dec 22', ['Send again']],
    ['declined', { ...sent, status: 'declined', declined_at: '2026-12-13T08:30:00' }, 'declined', ['Duplicate to change it']],
    ['approved, with its invoice', { ...approved, converted_invoice_id: 31 }, 'approved', ['Open the invoice']],
    ['approved by nobody knows whom', { ...sent, status: 'unknown', approval_method: null }, 'approval unknownThe original approval could not be verified.', ['Download PDF']],
    ['a draft whose email is on its way', { ...sent, status: 'draft', terms_locked: true, sent_at: null }, 'not confirmed as sent', ['Download PDF']],
  ])('says what it is and offers what helps when it is %s', async (_state, estimate, words, offered) => {
    await show(estimate);
    expect(page()).toContain(words);
    expect(buttons()).toEqual(offered);
  });

  it('names who wrote an approval down, and why', async () => {
    await show(manual);
    expect(steps().at(-1)).toBe('Dec 12Approval recorded by Matt at 10:05 AMSaid yes on the phone');
  });

  it.each([['recipient', 'Dec 11Approved online at 2:14 PM from the link sent to nadia@example.com'], ['manual', 'Dec 11Approval recorded by your team at 2:14 PM']])('says to a member that it was approved (%s), without who wrote it down', async (approval_method, words) => {
    who.role = 'member';
    await show({ ...approved, approval_method, approval_details: null });
    expect(steps().at(-1)).toBe(words);
  });

  it('never names who used the link', async () => {
    await show({ ...sent, status: 'declined', declined_at: '2026-12-13T08:30:00' });
    expect(steps().at(-1)).toBe('Dec 13Declined online at 8:30 AM from the link sent to nadia@example.com');
    expect(steps().join()).not.toContain('Nadia Khan');
  });

  it('writes down every email, and the outcome beside the latest', async () => {
    const [first, second, third] = ['2026-12-10T17:00:00', '2026-12-15T09:00:00', '2026-12-19T16:00:00'].map((sentAt) => ({ sentAt, to: 'nadia@example.com' }));
    await show({ ...sent, viewed_at: '2026-12-16T09:00:00', emails: [first, second, third] });
    expect(steps()).toEqual([
      'Dec 10Sent to nadia@example.com', 'Dec 15Emailed again to nadia@example.com', 'Dec 16The link was opened', 'Dec 19Emailed again to nadia@example.comEmail delivered',
    ]);
  });

  it.each([
    ['sent again with a new last day, which is then its own time', { sent_at: '2026-12-19T16:00:00', emails: [{ sentAt: '2026-12-10T17:00:00', to: 'nadia@example.com' }, { sentAt: '2026-12-19T16:00:00', to: 'nadia@example.com' }] }],
    ['first sent before its emails were written down', { emails: [{ sentAt: '2026-12-19T16:00:00', to: 'nadia@example.com' }] }],
  ])('counts each email once when it was %s', async (_how, times) => {
    await show({ ...sent, email_delivery_status: null, ...times });
    expect(steps()).toEqual(['Dec 10Sent to nadia@example.com', 'Dec 19Emailed again to nadia@example.com']);
  });

  it('never calls an email that the mail service took "accepted"', async () => {
    await show({ ...sent, email_delivery_status: 'sent' });
    expect(steps()).toEqual(['Dec 10Sent to nadia@example.com']);
  });

  it.each([
    ['bounced', 'The email to nadia@example.com came back, so the customer may not have this estimate.', ['Duplicate to change the address', 'Record their approval']],
    ['suppressed', 'The mail service blocks that address.', ['Duplicate to change the address', 'Record their approval']],
    ['failed', 'The email to nadia@example.com could not be sent.', ['Resend estimate', 'Record their approval']],
  ])('says so when the email %s', async (outcome, words, offered) => {
    await show({ ...sent, email_delivery_status: outcome });
    expect(screen.getByRole('status')).toHaveTextContent(words);
    expect(buttons()).toEqual(offered);
  });

  it('is still a form while it is a draft', async () => {
    saved = draft;
    visit();
    expect(await screen.findByDisplayValue('Fence')).toBeEnabled();
  });
});

describe('what changed since it was last open', () => {
  it('shows the record of a draft that went out from the list', async () => {
    saved = draft;
    visit();
    await screen.findByDisplayValue('Fence');
    await go('The list');
    saved = sent;
    await go('This estimate');
    expect(await screen.findByRole('heading', { name: 'Nadia Khan' })).toBeInTheDocument();
    expect(page()).toContain('open until Jan 9, 2027');
    expect(screen.queryByRole('textbox')).toBeNull();
  });

  it('does not offer the invoice a second time after coming back from it', async () => {
    api.convert.mockResolvedValue({ invoice_id: 31 });
    await show(approved);
    await press('Make the invoice');
    await waitFor(() => expect(address()).toBe('/invoices/31'));
    saved = { ...approved, converted_invoice_id: 31 };
    await go('This estimate');
    await screen.findByRole('heading', { name: 'Nadia Khan' });
    expect(buttons()).toEqual(['Open the invoice']);
  });

  it('knows of the customer\'s yes, opened anew or looked at again', async () => {
    await show(sent);
    await go('The list');
    saved = approved;
    await go('This estimate');
    await screen.findByRole('heading', { name: 'Nadia Khan' });
    expect(page()).toContain('approved');
    saved = { ...approved, converted_invoice_id: 31 };
    window.dispatchEvent(new Event('visibilitychange'));
    expect(await screen.findByRole('button', { name: 'Open the invoice' })).toBeInTheDocument();
  });

  it('never replaces what is being typed in a draft', async () => {
    saved = { ...draft, notes: 'Two coats' };
    const client = visit();
    await userEvent.type(await screen.findByRole('textbox', { name: 'Notes and terms' }), ' of paint');
    saved = { ...draft, notes: 'Three coats' };
    window.dispatchEvent(new Event('visibilitychange'));
    expect(api.bootstrap).toHaveBeenCalledTimes(1);
    await client.refetchQueries();
    expect(api.bootstrap.mock.calls.length).toBeGreaterThan(1);
    expect(screen.getByRole('textbox', { name: 'Notes and terms' })).toHaveValue('Two coats of paint');
  });
});

describe('making the invoice', () => {
  it('makes one, pressed twice, and opens it', async () => {
    let answer!: (value: object) => void;
    api.convert.mockReturnValue(new Promise((resolve) => { answer = resolve; }));
    await show(approved);
    await userEvent.dblClick(screen.getByRole('button', { name: 'Make the invoice' }));
    answer({ invoice_id: 31 });
    await waitFor(() => expect(address()).toBe('/invoices/31'));
    expect(api.convert).toHaveBeenCalledTimes(1);
    expect(api.convert).toHaveBeenCalledWith(7, 42);
  });

  it('opens the one somebody else made a moment ago', async () => {
    api.convert.mockRejectedValue(new Error('already converted'));
    await show(approved);
    saved = { ...approved, converted_invoice_id: 31 };
    await press('Make the invoice');
    await userEvent.click(await screen.findByRole('button', { name: 'Open the invoice' }));
    expect(address()).toBe('/invoices/31');
    expect(api.toast).toHaveBeenCalledWith(expect.objectContaining({ title: 'The invoice was not made' }));
  });
});

describe('an approval that came another way', () => {
  it('is written down with when and how, once', async () => {
    api.approve.mockImplementation(async () => { saved = manual; });
    await show(sent);
    await press('Record their approval');
    const form = within(screen.getByRole('form', { name: 'Record their approval' }));
    const [field, record] = [form.getByLabelText('When and how did they agree?'), form.getByRole('button', { name: 'Record approval' })];
    expect(field).toHaveFocus();
    // One main button at a time.
    expect(screen.queryByRole('button', { name: 'Resend estimate' })).toBeNull();
    await userEvent.type(field, 'By mail');
    expect(record).toBeDisabled();
    await userEvent.clear(field);
    await userEvent.type(field, '  Said yes on the phone ');
    await userEvent.dblClick(record);
    await waitFor(() => expect(page()).toContain('approved'));
    expect(api.approve).toHaveBeenCalledTimes(1);
    expect(api.approve).toHaveBeenCalledWith(7, 'Said yes on the phone', 42);
    expect(buttons()).toEqual(['Make the invoice']);
  });

  it('keeps the words when it fails, and nothing is approved', async () => {
    api.approve.mockRejectedValue(new Error('down'));
    await show(sent);
    await press('Record their approval');
    await userEvent.type(screen.getByRole('textbox'), 'Said yes on the phone');
    await press('Record approval');
    await waitFor(() => expect(api.toast).toHaveBeenCalledWith(expect.objectContaining({ title: 'The approval was not recorded' })));
    expect(screen.getByRole('textbox')).toHaveValue('Said yes on the phone');
    await press('Cancel');
    expect(page()).toContain('open until');
  });

  it('is not offered to a member who may not decide it', async () => {
    who.role = 'member';
    await show(sent);
    expect(buttons()).toEqual(['Resend estimate']);
  });
});

it.each([['a viewer', { role: 'viewer' }, false], ['a workspace whose plan ended', { isLapsed: true }, true]])('lets %s read and download', async (_who, state, more) => {
  Object.assign(who, state);
  await show(approved);
  expect(buttons()).toEqual(['Download PDF']);
  await press('Download PDF');
  expect(api.pdf).toHaveBeenCalledWith('estimate', 7, 42);
  if (!more) {
    expect(screen.queryByRole('button', { name: 'Estimate actions' })).toBeNull();
    return;
  }
  await userEvent.click(screen.getByRole('button', { name: 'Estimate actions' }));
  expect((await screen.findAllByRole('menuitem')).map((item) => item.textContent)).toEqual(['Download PDF', 'Duplicate']);
});
