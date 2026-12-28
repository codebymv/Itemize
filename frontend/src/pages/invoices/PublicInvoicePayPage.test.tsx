import { act, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { PaymentLinkMissingError, type PaymentPage } from '@/services/publicInvoicePagesApi';
import PublicInvoicePayPage from './PublicInvoicePayPage';

const api = vi.hoisted(() => ({ getPaymentPage: vi.fn(), pressPay: vi.fn() }));
vi.mock('@/services/publicInvoicePagesApi', async (original) => ({
  ...await original<typeof import('@/services/publicInvoicePagesApi')>(), ...api,
}));
vi.mock('next-themes', () => ({ useTheme: () => ({ resolvedTheme: 'light', setTheme: vi.fn() }) }));

const page = (state: PaymentPage['state'] = 'due', invoice: Partial<PaymentPage['invoice']> = {}, rest: Partial<PaymentPage> = {}): PaymentPage => ({
  state,
  business: { name: 'Saguaro Plumbing', phone: '(520) 555-0142', email: 'office@saguaro.test', logoUrl: null },
  invoice: {
    number: 'INV-1042', currency: 'USD', total: '552.00', amountPaid: '0.00', amountDue: '552.00',
    dueDate: '2026-12-20', paidAt: null, ...invoice,
  },
  told: null,
  held: null,
  refund: null,
  ...rest,
});

const show = () => render(
  <MemoryRouter initialEntries={['/pay/private-token']}>
    <Routes><Route path="/pay/:token" element={<PublicInvoicePayPage />} /></Routes>
  </MemoryRouter>,
);
const payButton = (amount: string) => screen.findByRole('button', { name: `Pay ${amount}` });

describe('PublicInvoicePayPage', () => {
  const assign = vi.fn();
  const location = window.location;
  beforeEach(() => {
    vi.clearAllMocks();
    Object.defineProperty(window, 'location', { configurable: true, value: { ...location, assign } });
  });
  afterEach(() => Object.defineProperty(window, 'location', { configurable: true, value: location }));

  it('says who asks, for which invoice and how much, with a number to call', async () => {
    api.getPaymentPage.mockResolvedValue(page());
    show();
    expect(await payButton('$552.00')).toBeEnabled();
    expect(screen.getByRole('heading', { level: 1, name: 'Saguaro Plumbing' })).toBeInTheDocument();
    expect(screen.getByText('Invoice INV-1042')).toBeInTheDocument();
    expect(screen.getByText('Due date: December 20')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: '(520) 555-0142' })).toHaveAttribute('href', 'tel:5205550142');
    expect(screen.queryByRole('link', { name: 'Try Itemize' })).not.toBeInTheDocument();
    expect(api.pressPay).not.toHaveBeenCalled();
  });

  it('goes to the card page once, however often it is pressed', async () => {
    api.getPaymentPage.mockResolvedValue(page());
    api.pressPay.mockResolvedValue({ outcome: 'checkout', url: 'https://checkout.stripe.test/1' });
    show();
    const button = await payButton('$552.00');
    act(() => { button.click(); button.click(); });
    await waitFor(() => expect(assign).toHaveBeenCalledWith('https://checkout.stripe.test/1'));
    expect(api.pressPay).toHaveBeenCalledTimes(1);
    expect(api.pressPay).toHaveBeenCalledWith('private-token', { amount: '552.00', currency: 'USD' });
    expect(screen.getByRole('button', { name: 'Opening the card page…' })).toBeDisabled();
  });

  it('is ready again when the browser brings the page back from the card page', async () => {
    api.getPaymentPage.mockResolvedValue(page());
    api.pressPay.mockResolvedValue({ outcome: 'checkout', url: 'https://checkout.stripe.test/1' });
    show();
    await userEvent.click(await payButton('$552.00'));
    act(() => { window.dispatchEvent(Object.assign(new Event('pageshow'), { persisted: true })); });
    expect(await payButton('$552.00')).toBeEnabled();
    expect(api.getPaymentPage).toHaveBeenCalledTimes(2);
  });

  it('says what the email said when the amount has changed since', async () => {
    api.getPaymentPage.mockResolvedValue(page('due', { total: '412.00', amountDue: '412.00' }, {
      told: { amount: '552.00', currency: 'USD', at: '2026-12-12T18:00:00Z', byEmail: true },
    }));
    show();
    expect(await payButton('$412.00')).toBeInTheDocument();
    expect(screen.getByText(/The email of December 12 said \$552\.00/)).toHaveTextContent('The amount has changed since.');
  });

  it('adds up in front of the customer when part was paid', async () => {
    api.getPaymentPage.mockResolvedValue(page('due', { amountPaid: '200.00', amountDue: '352.00' }));
    show();
    await payButton('$352.00');
    expect(screen.getAllByRole('definition').map((value) => value.textContent)).toEqual(['$552.00', '−$200.00']);
  });

  it('asks for another press when the amount changed while the page was open', async () => {
    api.getPaymentPage.mockResolvedValue(page());
    api.pressPay.mockResolvedValue({ outcome: 'changed', page: page('due', { total: '412.00', amountDue: '412.00' }) });
    show();
    await userEvent.click(await payButton('$552.00'));
    expect(await payButton('$412.00')).toBeEnabled();
    expect(screen.getByText(/It was \$552\.00, and \$412\.00 is due now/)).toBeInTheDocument();
    expect(assign).not.toHaveBeenCalled();
  });

  it.each([
    ['Stripe opened no card page', /^Stripe, .*didn't open it just now\. Nothing was charged.*call \(520\) 555-0142\.$/,
      () => api.pressPay.mockResolvedValue({ outcome: 'unreachable', page: page() })],
    ['this browser got no answer', /^No answer came back\. Nothing was charged\. Check your connection/,
      () => api.pressPay.mockRejectedValue(new Error('offline'))],
  ])('says nothing was charged, and what to do, when %s', async (_, words, away) => {
    api.getPaymentPage.mockResolvedValue(page());
    away();
    show();
    await userEvent.click(await payButton('$552.00'));
    expect(await screen.findByRole('alert')).toHaveTextContent(words);
    expect(await payButton('$552.00')).toBeEnabled();
  });

  it('takes the button away while a payment is being confirmed', async () => {
    api.getPaymentPage.mockResolvedValue(page());
    api.pressPay.mockResolvedValue({ outcome: 'confirming', page: page() });
    show();
    await userEvent.click(await payButton('$552.00'));
    expect(await screen.findByRole('heading', { name: 'Your payment is being confirmed' })).toBeInTheDocument();
    expect(screen.getByText(/Please don't pay again/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /^Pay/ })).not.toBeInTheDocument();
    api.getPaymentPage.mockResolvedValue(page('paid', { amountPaid: '552.00', amountDue: '0.00', paidAt: '2026-12-15T18:00:00Z' }));
    await userEvent.click(screen.getByRole('button', { name: 'Check again' }));
    expect(await screen.findByRole('heading', { name: 'Paid in full' })).toBeInTheDocument();
    expect(screen.getByText(/\$552\.00, December 15\. Nothing more is due/)).toBeInTheDocument();
  });

  it('says the day a check was written down for, also west of Greenwich', async () => {
    api.getPaymentPage.mockResolvedValue(page('paid', { amountPaid: '552.00', amountDue: '0.00', paidAt: '2026-12-14T00:00:00.000Z' }));
    show();
    expect(await screen.findByText(/\$552\.00, December 14\./)).toBeInTheDocument();
  });

  it.each([
    ['cancelled', 'This invoice was cancelled'],
    ['refunded', 'This payment was returned to you'],
    ['nothing_due', 'Nothing is due on this invoice'],
  ] as const)('asks for nothing when the invoice is %s', async (state, title) => {
    api.getPaymentPage.mockResolvedValue(page(state, { amountDue: '0.00' }));
    show();
    expect(await screen.findByRole('heading', { name: title })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /^Pay/ })).not.toBeInTheDocument();
  });

  it('says what was paid on a cancelled invoice, and what came in too late', async () => {
    api.getPaymentPage.mockResolvedValue(page('cancelled', { amountPaid: '100.00', amountDue: '0.00' }, {
      refund: { paid: '300.00', refunded: '200.00', at: '2026-12-22T18:00:00Z' },
      held: { amount: '252.00', currency: 'USD', at: '2026-12-27T18:00:00Z' },
    }));
    show();
    expect(await screen.findByRole('heading', { name: 'This invoice was cancelled' })).toBeInTheDocument();
    expect(screen.getByRole('status')).toHaveTextContent('Nothing is due. $300.00 was paid on it. $200.00 of it was returned to you on December 22. '
      + 'Your card payment of $252.00 arrived on December 27 and is not on this invoice. Saguaro Plumbing has been told. Questions? Get in touch with Saguaro Plumbing.');
    expect(screen.queryByRole('button', { name: /^Pay/ })).not.toBeInTheDocument();
  });

  it('asks the customer to wait when a payment doesn\'t match', async () => {
    api.getPaymentPage.mockResolvedValue(page('in_review', { total: '412.00', amountDue: '412.00' }, {
      held: { amount: '552.00', currency: 'USD', at: '2026-12-15T18:00:00Z' },
    }));
    show();
    expect(await screen.findByRole('heading', { name: 'Your card payment is being checked' })).toBeInTheDocument();
    expect(screen.getByText(/\$552\.00 arrived on December 15.*\(\$412\.00\).*Please don't pay again/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /^Pay/ })).not.toBeInTheDocument();
  });

  it('still says what is due, and whom to call, when cards can\'t be taken', async () => {
    api.getPaymentPage.mockResolvedValue(page('due_no_card'));
    show();
    expect(await screen.findByText(/can't be paid by card at the moment/)).toHaveTextContent('To pay another way, call Saguaro Plumbing on (520) 555-0142.');
    expect(screen.getByText('$552.00')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /^Pay/ })).not.toBeInTheDocument();
  });

  it.each([
    ['a phone number', {}, 'call Saguaro Plumbing on (520) 555-0142.'],
    ['only an email address', { phone: null }, 'write to Saguaro Plumbing at office@saguaro.test.'],
    ['neither', { phone: null, email: null }, 'ask Saguaro Plumbing.'],
  ])('gives no second try after a refusal, but a way to reach a business with %s', async (_, given, reach) => {
    const first = page();
    const refused = { ...first, business: { ...first.business, ...given } };
    api.getPaymentPage.mockResolvedValue(refused);
    api.pressPay.mockResolvedValue({ outcome: 'refused', page: refused });
    show();
    await userEvent.click(await payButton('$552.00'));
    expect(await screen.findByText(/This invoice can't be paid by card\. Nothing was charged\./))
      .toHaveTextContent(`To pay another way, ${reach}`);
    expect(screen.getByText('$552.00')).toBeInTheDocument();
    expect(screen.queryByText(/try again/i)).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /^Pay/ })).not.toBeInTheDocument();
  });

  it('never asks for money that was given back: a paid invoice stays paid', async () => {
    api.getPaymentPage.mockResolvedValue(page('paid', {
      total: '1050.00', amountPaid: '800.00', amountDue: '0.00', paidAt: '2026-12-12T18:00:00Z',
    }, { refund: { paid: '1050.00', refunded: '250.00', at: '2026-12-22T18:00:00Z' } }));
    show();
    expect(await screen.findByRole('heading', { name: 'Paid in full' })).toBeInTheDocument();
    expect(screen.getByRole('status')).toHaveTextContent(
      '$1,050.00, December 12. $250.00 of it was returned to you on December 22. Nothing more is due on this invoice.');
    expect(screen.queryByRole('button', { name: /^Pay/ })).not.toBeInTheDocument();
  });

  it('asks for the part that was never paid, and its sums add up', async () => {
    api.getPaymentPage.mockResolvedValue(page('due', { total: '1000.00', amountPaid: '400.00', amountDue: '500.00' }, {
      refund: { paid: '500.00', refunded: '100.00', at: '2026-12-22T18:00:00Z' },
    }));
    show();
    expect(await payButton('$500.00')).toBeInTheDocument();
    expect(screen.getAllByRole('term').map((label) => label.textContent)).toEqual(['Invoice total', 'Paid so far']);
    expect(screen.getAllByRole('definition').map((value) => value.textContent)).toEqual(['$1,000.00', '−$500.00']);
    expect(screen.getByText('$100.00 of it was returned to you on December 22.')).toBeInTheDocument();
  });

  it('keeps a dead link apart from a page that did not load', async () => {
    api.getPaymentPage.mockRejectedValueOnce(new PaymentLinkMissingError());
    const dead = show();
    expect(await screen.findByRole('heading', { name: "This payment link doesn't work" })).toBeInTheDocument();
    dead.unmount();
    api.getPaymentPage.mockRejectedValueOnce(new Error('offline')).mockResolvedValueOnce(page());
    show();
    await userEvent.click(await screen.findByRole('button', { name: 'Try again' }));
    expect(await payButton('$552.00')).toBeInTheDocument();
  });
});
