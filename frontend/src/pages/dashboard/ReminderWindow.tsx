import { useState } from 'react';
import { useToast } from '@/hooks/use-toast';
import { useStableMutationKey } from '@/hooks/useStableMutationKey';
import { emailLimitMessage } from '@/lib/clientEmailError';
import { getApiErrorMessage } from '@/lib/error-messages';
import { SendInvoiceModal, type SendOptions } from '@/pages/invoices/components/SendInvoiceModal';
import { getContactName } from '@/pages/invoices/utils/invoiceFormatters';
import { sendInvoice, type Invoice } from '@/services/invoicesApi';

/** The same reminder window as in the invoice list. */
export function ReminderWindow({ invoice, organizationId, senderName, onClose, onSent }: {
  invoice: Invoice;
  organizationId: number;
  senderName?: string;
  onClose: () => void;
  onSent: () => void;
}) {
  const { toast } = useToast();
  const [sending, setSending] = useState(false);
  // The keyboard goes back to the button that opened this.
  const [opener] = useState(() => document.activeElement);
  const close = () => {
    onClose();
    setTimeout(() => { if (opener instanceof HTMLElement) opener.focus(); });
  };
  const attempt = useStableMutationKey('invoice-send');

  const send = async ({ subject, message, ccEmails, includePaymentLink, customerEmail }: SendOptions) => {
    const payload = { subject, message, ccEmails, includePaymentLink, resend: true, customerEmail };
    const key = attempt.begin(JSON.stringify({ organizationId, invoiceId: invoice.id, payload }));
    if (!key) return;
    setSending(true);
    try {
      const { emailSent, emailError } = await sendInvoice(invoice.id, organizationId, payload, key);
      attempt.reset();
      toast(emailSent
        ? { title: 'Reminder sent', description: `Sent to ${customerEmail || invoice.customer_email || 'your customer'}.` }
        : { title: 'The reminder was not sent', description: emailError || 'Try again from the invoice.', variant: 'destructive' });
      onSent();
      close();
    } catch (error) {
      attempt.release();
      toast({ title: 'Error', description: emailLimitMessage(error) ?? getApiErrorMessage(error, 'Failed to send invoice'), variant: 'destructive' });
    } finally {
      setSending(false);
    }
  };

  return (
    <SendInvoiceModal
      open
      mode="reminder"
      onOpenChange={(open) => { if (!open && !sending) close(); }}
      onSend={(options) => void send(options)}
      sending={sending}
      invoice={invoice}
      invoiceId={invoice.id}
      invoiceNumber={invoice.invoice_number}
      customerName={getContactName(invoice)}
      customerEmail={invoice.customer_email || ''}
      amountDue={invoice.amount_due}
      total={invoice.total}
      currency={invoice.currency}
      dueDate={invoice.due_date}
      business={invoice.business}
      senderName={senderName}
      emailReturn={invoice.email_return}
      contactEmail={invoice.contact_email}
    />
  );
}
