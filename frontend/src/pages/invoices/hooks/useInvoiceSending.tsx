import { useState } from 'react';
import { useToast } from '@/hooks/use-toast';
import { useSingleFlightAction } from '@/hooks/useSingleFlightAction';
import { useStableMutationKey } from '@/hooks/useStableMutationKey';
import { emailLimitMessage } from '@/lib/clientEmailError';
import { getInvoice, sendInvoice, type Invoice } from '@/services/invoicesApi';
import { SendInvoiceModal, type SendMode, type SendOptions } from '../components/SendInvoiceModal';
import { refusalText } from '../utils/refusal';

/** Sending an invoice or a reminder, from the list, the editor and the invoice's own page: `open` shows the window, which is `sendWindow`. */
export function useInvoiceSending(organizationId: number | null | undefined, { senderName, paymentLinksAvailable, onSent, onAddressSaved }: {
    senderName?: string;
    paymentLinksAvailable?: boolean;
    onSent: () => void;
    /** A corrected address is saved before the email goes out, so it can be new although sending failed. */
    onAddressSaved?: () => void;
}) {
    const { toast } = useToast();
    const [asked, setAsked] = useState<{ invoice: Invoice; mode: SendMode } | null>(null);
    const { pending: sending, run } = useSingleFlightAction();
    // Kept while the page is open, so pressing again after an answer that never came doesn't send a second email.
    const { keyFor, reset } = useStableMutationKey('invoice-send');

    const send = (options: SendOptions) => run(async () => {
        if (!organizationId || !asked) return;
        const { invoice, mode } = asked;
        const again = mode !== 'send';
        const payload = {
            subject: options.subject,
            message: options.message,
            ccEmails: options.ccEmails,
            includePaymentLink: options.includePaymentLink,
            // The server asks for this with every email after the first.
            resend: again,
            customerEmail: options.customerEmail,
        };
        try {
            const result = await sendInvoice(invoice.id, organizationId, payload, keyFor(JSON.stringify([organizationId, invoice.id, payload])));
            reset();
            if (result.emailSent) {
                toast(mode === 'reminder'
                    ? { title: 'Reminder sent', description: `Sent to ${options.customerEmail || invoice.customer_email || 'your customer'}.` }
                    : { title: again ? 'Resent' : 'Sent', description: 'Invoice email accepted by the delivery provider' });
            } else if (result.emailError) {
                toast({ title: 'Sent with warning', description: `Invoice ${again ? 'resent' : 'marked as sent'} but email failed: ${result.emailError}`, variant: 'destructive' });
            } else {
                toast({ title: again ? 'Resent' : 'Sent', description: `Invoice ${again ? 'resent' : 'marked as sent'}` });
            }
            setAsked(null);
            onSent();
        } catch (error) {
            // It definitely didn't go out, and the same key would only repeat that answer.
            if (['DEAD_LETTER', 'CANCELLED'].includes((error as { deliveryStatus?: string }).deliveryStatus ?? '')) reset();
            toast({ title: 'Error', description: emailLimitMessage(error) ?? refusalText(error, 'Failed to send invoice'), variant: 'destructive' });
            if (!invoice.email_return) return;
            const saved = await getInvoice(invoice.id, organizationId).catch(() => null);
            if (saved) setAsked((open) => (open?.invoice.id === saved.id ? { ...open, invoice: saved } : open));
            onAddressSaved?.();
        }
    });

    return {
        open: (invoice: Invoice, mode: SendMode) => setAsked({ invoice, mode }),
        sending,
        sendWindow: asked && (
            <SendInvoiceModal
                invoice={asked.invoice}
                mode={asked.mode}
                senderName={senderName}
                paymentLinksAvailable={paymentLinksAvailable}
                sending={sending}
                onSend={(options) => void send(options)}
                onClose={() => setAsked(null)}
            />
        ),
    };
}
