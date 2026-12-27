import { useState } from 'react';
import { useToast } from '@/hooks/use-toast';
import { useSingleFlightAction } from '@/hooks/useSingleFlightAction';
import { cancelRecordedPayment } from '@/services/invoicePaymentsApi';
import { PaymentMistakeDialog, type WrittenPayment } from '../components/PaymentMistakeDialog';
import { formatCurrency } from '../utils/invoiceFormatters';
import { refusedBecause } from '../utils/refusal';

/** Marking a payment somebody wrote down as never made, from the invoice and from the payments page: `ask` shows the window, which is `mistakeWindow`. */
export function usePaymentMistake(organizationId: number | null | undefined, onChanged: () => void) {
    const { toast } = useToast();
    const [payment, setPayment] = useState<WrittenPayment | null>(null);
    const { pending: marking, run } = useSingleFlightAction();

    const mark = () => run(async () => {
        if (!organizationId || !payment) return;
        try {
            await cancelRecordedPayment(payment.id, organizationId);
            toast({ title: 'Marked as entered by mistake', description: `The ${formatCurrency(payment.amount, payment.currency)} counts nowhere any more.` });
            setPayment(null);
        } catch (error) {
            const refused = refusedBecause(error);
            toast({ title: 'Not marked', description: refused ?? 'That didn’t go through. Try again.', variant: 'destructive' });
            // Asking again would get the same answer.
            if (refused) setPayment(null);
        }
        onChanged();
    });

    return {
        ask: setPayment,
        mistakeWindow: payment && (
            <PaymentMistakeDialog payment={payment} marking={marking} onConfirm={() => void mark()} onClose={() => setPayment(null)} />
        ),
    };
}
