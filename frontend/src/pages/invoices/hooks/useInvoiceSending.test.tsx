import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, expect, it, vi } from 'vitest';
import { getInvoice, sendInvoice, type Invoice } from '@/services/invoicesApi';
import type { SendMode, SendOptions } from '../components/SendInvoiceModal';
import { useInvoiceSending } from './useInvoiceSending';

const toast = vi.hoisted(() => vi.fn());
vi.mock('@/hooks/use-toast', () => ({ useToast: () => ({ toast }) }));
vi.mock('@/services/invoicesApi', () => ({ getInvoice: vi.fn(), sendInvoice: vi.fn() }));
// The window has its own tests. Here it only says yes, with these words.
const words = vi.hoisted(() => ({ now: {} as object }));
vi.mock('../components/SendInvoiceModal', () => ({
  SendInvoiceModal: ({ invoice, onSend, onClose }: { invoice: Invoice; onSend: (options: SendOptions) => void; onClose: () => void }) => (
    <div role="dialog">{invoice.customer_email}<button onClick={() => onSend(words.now as SendOptions)}>Send</button><button onClick={onClose}>Not yet</button></div>
  ),
}));

const invoice = { id: 41, invoice_number: 'INV-41', customer_email: 'dana@example.com' } as Invoice;
const onSent = vi.fn();
const onAddressSaved = vi.fn();
function Page({ mode, asked = invoice }: { mode: SendMode; asked?: Invoice }) {
  const { open, sendWindow } = useInvoiceSending(7, { onSent, onAddressSaved });
  return <><button onClick={() => open(asked, mode)}>Open</button>{sendWindow}</>;
}
const press = (name: string) => userEvent.click(screen.getByRole('button', { name }));
const keys = () => vi.mocked(sendInvoice).mock.calls.map(([, , , key]) => key);

beforeEach(() => {
  vi.resetAllMocks();
  words.now = { subject: 'Invoice', message: 'Please review' };
  vi.mocked(sendInvoice).mockResolvedValue({ emailSent: true } as Awaited<ReturnType<typeof sendInvoice>>);
});

it.each([true, false])('keeps the payment link choice %s', async (includePaymentLink) => {
  words.now = { ...words.now, includePaymentLink };
  render(<Page mode="send" />);
  await press('Open');
  await press('Send');
  expect(sendInvoice).toHaveBeenCalledWith(41, 7, expect.objectContaining({ includePaymentLink, resend: false }), expect.any(String));
});

it.each([['resend', 'Resent'], ['reminder', 'Reminder sent']] as const)('says with a %s that it goes out again, which the server requires', async (mode, title) => {
  render(<Page mode={mode} />);
  await press('Open');
  await press('Send');
  expect(sendInvoice).toHaveBeenCalledWith(41, 7, expect.objectContaining({ resend: true }), expect.any(String));
  await waitFor(() => expect(toast).toHaveBeenCalledWith(expect.objectContaining({ title })));
  expect(onSent).toHaveBeenCalledTimes(1);
  expect(screen.queryByRole('dialog')).toBeNull();
});

it('sends no second email when the answer never came, also after closing the window', async () => {
  vi.mocked(sendInvoice).mockRejectedValueOnce(new Error('No connection'));
  render(<Page mode="reminder" />);
  await press('Open');
  await press('Send');
  expect(toast).toHaveBeenLastCalledWith(expect.objectContaining({ description: 'No connection', variant: 'destructive' }));
  await press('Not yet');
  await press('Open');
  await press('Send');
  expect(keys()[1]).toBe(keys()[0]);
  // That one went out, so the next reminder is a new email.
  await press('Open');
  await press('Send');
  expect(keys()[2]).not.toBe(keys()[0]);
});

it.each(['DEAD_LETTER', 'CANCELLED'])('starts over once an email definitely did not go out: %s', async (deliveryStatus) => {
  vi.mocked(sendInvoice).mockRejectedValueOnce(Object.assign(new Error('Rejected'), { deliveryStatus }));
  render(<Page mode="resend" />);
  await press('Open');
  await press('Send');
  await press('Send');
  expect(keys()[1]).not.toBe(keys()[0]);
});

it('goes on with the corrected address, which is saved before the email goes out', async () => {
  vi.mocked(sendInvoice).mockRejectedValueOnce(new Error('No connection'));
  vi.mocked(getInvoice).mockResolvedValue({ ...invoice, customer_email: 'dana.reyes@example.com' });
  render(<Page mode="resend" asked={{ ...invoice, email_return: { to: 'dana@example.com' } } as Invoice} />);
  await press('Open');
  await press('Send');
  expect(await screen.findByText(/dana\.reyes@example\.com/)).toBeInTheDocument();
  expect(onAddressSaved).toHaveBeenCalledTimes(1);
  expect(onSent).not.toHaveBeenCalled();
});
