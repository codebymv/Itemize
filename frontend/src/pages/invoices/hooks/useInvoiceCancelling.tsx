import { useState } from 'react';
import { useToast } from '@/hooks/use-toast';
import { useSingleFlightAction } from '@/hooks/useSingleFlightAction';
import { cancelInvoice, reopenInvoice } from '@/services/invoicesApi';
import { CancelInvoiceDialog, type CancellableInvoice } from '../components/CancelInvoiceDialog';
import { formatCurrency } from '../utils/invoiceFormatters';
import { refusedBecause } from '../utils/refusal';

/** Cancelling an invoice and taking that back, from the list and from the invoice's own page: `ask` shows the window, which is `cancelWindow`. */
export function useInvoiceCancelling(organizationId: number | null | undefined, onChanged: () => void) {
    const { toast } = useToast();
    const [asked, setAsked] = useState<CancellableInvoice | null>(null);
    const { pending, run } = useSingleFlightAction();

    const cancel = () => run(async () => {
        if (!organizationId || !asked) return;
        const { id, invoice_number: number } = asked;
        try {
            await cancelInvoice(id, organizationId);
            toast({ title: `${number} is cancelled` });
            setAsked(null);
        } catch (error) {
            const refused = refusedBecause(error);
            toast({ title: `${number} wasn’t cancelled`, description: refused ?? 'That didn’t go through. Try again.', variant: 'destructive' });
            // Asking again would get the same answer.
            if (refused) setAsked(null);
        }
        onChanged();
    });

    // Without a question first: cancelling takes it back, and nobody is written to either way.
    const reopen = (invoice: Pick<CancellableInvoice, 'id' | 'invoice_number' | 'currency'>) => run(async () => {
        if (!organizationId) return;
        const { id, invoice_number: number, currency } = invoice;
        try {
            const { amount_due: due } = await reopenInvoice(id, organizationId);
            toast({ title: `${number} is open again`, description: due > 0 ? `${formatCurrency(due, currency)} is owed on it.` : undefined });
        } catch (error) {
            toast({ title: `${number} wasn’t opened again`, description: refusedBecause(error) ?? 'That didn’t go through. Try again.', variant: 'destructive' });
        }
        onChanged();
    });

    return {
        ask: setAsked,
        reopen,
        pending,
        cancelWindow: asked && (
            <CancelInvoiceDialog invoice={asked} cancelling={pending} onConfirm={() => void cancel()} onClose={() => setAsked(null)} />
        ),
    };
}
