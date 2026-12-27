import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Invoice, InvoiceEmailReturn } from '@/services/invoicesApi';
import { SendInvoiceModal, type SendMode } from './SendInvoiceModal';

const fixture = vi.hoisted(() => ({ links: false, connected: false, preview: vi.fn(), toast: vi.fn(), blocked: false }));
vi.mock('@/hooks/useOrganization', () => ({ useOrganization: () => ({ organizationId: 7 }) }));
vi.mock('@/hooks/use-toast', () => ({ useToast: () => ({ toast: fixture.toast }) }));
vi.mock('@/contexts/launch-access', () => ({ useLaunch: () => ({ has: () => fixture.links }) }));
vi.mock('@/contexts/SubscriptionContext', () => ({ useOnPaidPlan: () => true }));
vi.mock('@/services/invoicesApi', () => ({ getInvoiceEmailPreview: fixture.preview }));
vi.mock('./InvoiceDeliveryStatus', async () => {
  const { useEffect } = await import('react');
  return { InvoiceDeliveryStatus: ({ onBlocked, returned }: { onBlocked: (blocked: boolean) => void; returned?: string }) => {
    useEffect(() => onBlocked(fixture.blocked), [onBlocked]);
    return returned ? <p>{returned}</p> : null;
  } };
});
vi.mock('../hooks/usePaymentLinkAvailability', () => ({
  usePaymentLinkAvailability: () => ({ paymentLinksAvailable: fixture.connected, checkingPaymentLinks: false, paymentLinkCheckFailed: false }),
}));

const invoice = {
  id: 12, invoice_number: 'INV-00012', customer_name: 'Dana Reyes', customer_email: 'dana@example.com', status: 'sent', currency: 'EUR',
  issue_date: '2026-11-22', due_date: '2026-12-31', as_of_date: '2026-12-22', subtotal: 500, tax_amount: 0, discount_amount: 0,
  total: 500, amount_paid: 180, amount_refunded: 0, amount_due: 320, items: [{ name: 'Fence', description: 'Cedar', quantity: 2, unit_price: 250, tax_rate: 0 }],
  sender: { name: 'Alder Studio', email: 'hello@alder.example', default_notes: 'Thanks for having us.' },
} as unknown as Invoice;
const open = (mode: SendMode, over: Partial<Invoice> = {}) => {
  const [onSend, onClose] = [vi.fn(), vi.fn()];
  render(<MemoryRouter><SendInvoiceModal invoice={{ ...invoice, ...over }} mode={mode} senderName="Workspace" sending={false} onSend={onSend} onClose={onClose} /></MemoryRouter>);
  return { onSend, onClose };
};
const letter = () => (screen.getByLabelText('Message') as HTMLTextAreaElement).value;
const button = (name: string) => screen.getByRole('button', { name });

beforeEach(() => {
  Object.assign(fixture, { links: false, connected: false, blocked: false });
  fixture.preview.mockReset().mockResolvedValue({ html: '<p>Hi Dana</p>' });
  fixture.toast.mockReset();
});

describe('SendInvoiceModal', () => {
  it('says what goes to whom, and shows the document with it', () => {
    open('send', { amount_paid: 0, amount_due: 500 });
    const dialog = screen.getByRole('dialog', { name: 'Send invoice INV-00012' });
    expect(dialog).toHaveAccessibleDescription('€500.00 to Dana Reyes at dana@example.com');
    for (const words of ['Alder Studio', 'hello@alder.example', 'INVOICE', 'Fence', 'Cedar', 'December 31, 2026']) expect(within(dialog).getByText(words)).toBeInTheDocument();
    // The invoice has no notes of its own, so its PDF prints the saved ones.
    expect(within(dialog).getByText('Thanks for having us.')).toBeInTheDocument();
    expect(within(dialog).queryByText('Paid')).toBeNull();
    // Reading comes first. No field takes the keyboard.
    expect(dialog).toHaveFocus();
    for (const gone of ['Desktop', 'Mobile', 'Hide preview', 'Show preview']) expect(screen.queryByRole('button', { name: gone })).toBeNull();
  });

  it('writes the first email from the one who is on the invoice', async () => {
    const { onSend } = open('send', { amount_paid: 0, amount_due: 500 });
    expect(screen.getByLabelText('Subject')).toHaveValue('Invoice INV-00012 from Alder Studio');
    expect(letter()).toBe('Hi Dana Reyes,\n\nPlease find your invoice for €500.00 attached.\n\nPayment is due by December 31, 2026.\n\nThank you,\nAlder Studio');
    await userEvent.type(screen.getByLabelText('Message'), '\nSee you Friday.');
    await userEvent.click(button('Send invoice'));
    expect(onSend).toHaveBeenCalledWith({ subject: 'Invoice INV-00012 from Alder Studio', message: `${letter()}`, ccEmails: [], includePaymentLink: false });
    expect(letter()).toMatch(/See you Friday\.$/);
  });

  it('names what is still owed once something is paid, on the line, in the email and on the document', () => {
    open('resend');
    expect(screen.getByRole('dialog', { name: 'Resend invoice INV-00012' })).toHaveAccessibleDescription('€320.00 still owed of €500.00, to Dana Reyes at dana@example.com');
    expect(letter()).toContain('Please find your invoice for €500.00 attached. €320.00 of it is still owed.');
    expect(screen.getByText('Paid').parentElement).toHaveTextContent('Paid-€180.00');
    expect(screen.getByText('Amount due').parentElement).toHaveTextContent('Amount due€320.00');
  });

  it('does not say a day still comes when a late invoice goes out again', () => {
    open('resend', { due_date: '2026-12-10' });
    expect(letter()).toContain('Payment was due by December 10, 2026.');
  });

  it('writes a reminder for what is still owed once the invoice is overdue', async () => {
    const { onSend } = open('reminder', { due_date: '2026-12-10' });
    expect(screen.getByRole('dialog', { name: 'Send reminder INV-00012' })).toHaveAccessibleDescription('€320.00 to Dana Reyes at dana@example.com');
    expect(screen.getByLabelText('Subject')).toHaveValue('Reminder: invoice INV-00012 is overdue');
    expect(letter()).toContain('€320.00 is still owed on invoice INV-00012. Payment was due by December 10, 2026.');
    expect(letter()).toContain('Alder Studio');
    // A reminder is worded, so the email comes before the document.
    expect(screen.getByLabelText('Message').compareDocumentPosition(screen.getByText('INVOICE'))).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
    await userEvent.click(button('Send reminder'));
    expect(onSend).toHaveBeenCalledWith(expect.objectContaining({ subject: 'Reminder: invoice INV-00012 is overdue' }));
  });

  it.each([
    ['2026-12-23', 'is overdue'],
    ['2026-12-22', 'is due December 22, 2026'],
    ['2026-12-21', 'is due December 22, 2026'],
  ])('asks the date of the business, not of this device: on %s there it %s', (asOfDate, says) => {
    open('reminder', { due_date: '2026-12-22', as_of_date: asOfDate });
    expect(screen.getByLabelText('Subject')).toHaveValue(`Reminder: invoice INV-00012 ${says}`);
  });

  it('can\'t send while an earlier email is still on its way, nor without an address', () => {
    fixture.blocked = true;
    open('resend');
    expect(button('Resend invoice')).toBeDisabled();
  });

  it('says what is missing when the customer has no address', () => {
    open('send', { customer_email: undefined });
    expect(screen.getByRole('dialog')).toHaveAccessibleDescription('Dana Reyes has no email address. Add one to the invoice first.');
    expect(button('Send invoice')).toBeDisabled();
  });

  it('sends copies, also the one that is typed and not added, and never drops half an address silently', async () => {
    const { onSend } = open('send');
    await userEvent.click(button('Send a copy to someone'));
    const field = screen.getByLabelText('Copy to');
    expect(field).toHaveFocus();
    await userEvent.type(field, 'books@example.com{Enter}');
    expect(field).toHaveValue('');
    await userEvent.type(field, 'wrong@example.com');
    await userEvent.click(button('Add another copy'));
    await userEvent.click(button('Remove wrong@example.com'));
    await userEvent.type(field, 'office@');
    expect(field).toBeInvalid();
    expect(screen.getByText('This isn’t a whole email address yet.')).toBeInTheDocument();
    expect(button('Send invoice')).toBeDisabled();
    await userEvent.type(field, 'example.com');
    await userEvent.click(button('Send invoice'));
    expect(onSend).toHaveBeenCalledWith(expect.objectContaining({ ccEmails: ['books@example.com', 'office@example.com'] }));
  });

  it('shows the finished email in its own page, and says so when that fails', async () => {
    const page = { opener: window, document: { write: vi.fn(), close: vi.fn() }, close: vi.fn() };
    const opened = vi.spyOn(window, 'open').mockReturnValue(page as unknown as Window);
    open('send');
    await userEvent.click(button('See the email'));
    await waitFor(() => expect(page.document.write).toHaveBeenCalledWith(expect.stringContaining('Hi Dana')));
    expect(page.opener).toBeNull();
    expect(fixture.preview).toHaveBeenCalledWith(expect.objectContaining({ subject: 'Invoice INV-00012 from Alder Studio', includePaymentLink: false }));
    fixture.preview.mockRejectedValue(new Error('down'));
    await userEvent.click(button('See the email'));
    await waitFor(() => expect(fixture.toast).toHaveBeenCalledWith(expect.objectContaining({ title: 'The email could not be shown' })));
    expect(page.close).toHaveBeenCalledTimes(1);
    opened.mockRestore();
  });

  it('adds a button to pay online only where Stripe is connected', async () => {
    fixture.links = true;
    const { onSend } = open('send');
    expect(screen.getByRole('checkbox', { name: 'Add a button to pay online' })).toBeDisabled();
    expect(screen.getByRole('link', { name: 'Connect Stripe first' })).toHaveAttribute('href', '/payment-settings');
    await userEvent.click(button('Send invoice'));
    expect(onSend).toHaveBeenLastCalledWith(expect.objectContaining({ includePaymentLink: false }));
  });

  it('sends the button to pay online when it is ticked', async () => {
    Object.assign(fixture, { links: true, connected: true });
    const { onSend } = open('reminder');
    await userEvent.click(screen.getByRole('checkbox', { name: 'Add a button to pay online' }));
    await userEvent.click(button('Send reminder'));
    expect(onSend).toHaveBeenCalledWith(expect.objectContaining({ includePaymentLink: true }));
  });

  it('closes on Not yet and on Escape, and brings a phone to the words', async () => {
    const { onSend, onClose } = open('send');
    await userEvent.click(button('Change it'));
    expect(screen.getByLabelText('Message')).toHaveFocus();
    await userEvent.click(button('Not yet'));
    await act(async () => { await userEvent.keyboard('{Escape}'); });
    expect(onClose).toHaveBeenCalledTimes(2);
    expect(onSend).not.toHaveBeenCalled();
  });

  describe('after an email came back', () => {
    const returned: InvoiceEmailReturn = {
      to: 'dana@example.com', addresses: ['dana@example.com'], cause: 'address', at: '2026-12-12T15:00:00Z', reached_customer: false, arrived_before: false,
    };

    it('opens with the address ready to change, and sends a late invoice to the new one', async () => {
      const { onSend } = open('resend', { email_return: returned, contact_email: 'Dana@example.com' });
      const to = screen.getByLabelText('Send it to');
      expect(to).toHaveValue('dana@example.com');
      expect(to).toHaveFocus();
      expect(screen.getByText('Enter another address to send it.')).toBeInTheDocument();
      expect(button('Resend invoice')).toBeDisabled();

      await userEvent.clear(to);
      await userEvent.type(to, 'dana.reyes@example.com');
      expect(screen.getByText('Saved on this invoice and on the contact when you send.')).toBeInTheDocument();
      expect(screen.getByRole('dialog')).toHaveAccessibleDescription('€320.00 still owed of €500.00, to Dana Reyes at dana.reyes@example.com');
      await userEvent.click(button('Resend invoice'));
      expect(onSend).toHaveBeenCalledWith(expect.objectContaining({ customerEmail: 'dana.reyes@example.com' }));
    });

    it('does not promise to change a contact that has another address', async () => {
      open('resend', { email_return: returned, contact_email: 'office@example.com' });
      await userEvent.type(screen.getByLabelText('Send it to'), '.au');
      expect(screen.getByText('Saved on this invoice when you send.')).toBeInTheDocument();
    });

    it('lets the same address go again when it may be right', async () => {
      const { onSend } = open('resend', { email_return: { ...returned, cause: 'temporary' } });
      await userEvent.click(button('Resend invoice'));
      expect(onSend.mock.calls[0][0]).not.toHaveProperty('customerEmail');
    });

    it('leaves the address as it is when only a copy came back', () => {
      open('resend', { email_return: { ...returned, addresses: ['books@example.com'], reached_customer: true } });
      expect(screen.queryByLabelText('Send it to')).not.toBeInTheDocument();
      expect(button('Resend invoice')).toBeEnabled();
    });
  });
});
