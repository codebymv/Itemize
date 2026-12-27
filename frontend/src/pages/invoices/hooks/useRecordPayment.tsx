import { useState } from 'react';
import { useToast } from '@/hooks/use-toast';
import { useSingleFlightAction } from '@/hooks/useSingleFlightAction';
import { useStableMutationKey } from '@/hooks/useStableMutationKey';
import { storage } from '@/lib/storage';
import { recordPayment } from '@/services/invoicesApi';
import { RecordPaymentModal, type PaidInvoice, type PaymentData } from '../components/RecordPaymentModal';
import { PAYMENT_METHODS } from '../constants/paymentMethods';
import { formatCurrency } from '../utils/invoiceFormatters';
import { refusalText } from '../utils/refusal';

/** On this device, one per workspace. */
const lastMethod = (organizationId: number) => `itemize_payment_method_${organizationId}`;

/** Writing down a payment, from the list and from the invoice's own page: `open` shows the window, which is `paymentWindow`. */
export function useRecordPayment(organizationId: number | null | undefined, onChanged: () => void) {
    const { toast } = useToast();
    const [invoice, setInvoice] = useState<PaidInvoice | null>(null);
    const { pending: recording, run } = useSingleFlightAction();
    const { keyFor, reset } = useStableMutationKey('invoice-payment-record');

    const record = (payment: PaymentData) => run(async () => {
        if (!organizationId || !invoice) return;
        try {
            await recordPayment(invoice.id, payment, organizationId, keyFor(JSON.stringify([organizationId, invoice.id, payment])));
        } catch (error) {
            toast({ title: 'Error', description: refusalText(error, 'Failed to record payment'), variant: 'destructive' });
            // Only the answer may have been lost. The page behind shows whether the payment is in.
            onChanged();
            return;
        }
        reset();
        storage.setItem(lastMethod(organizationId), payment.payment_method);
        toast({ title: 'Payment recorded', description: `${formatCurrency(payment.amount, invoice.currency)} on ${invoice.invoice_number}.` });
        setInvoice(null);
        onChanged();
    });

    const remembered = organizationId ? storage.getItem(lastMethod(organizationId)) : null;
    return {
        open: setInvoice,
        paymentWindow: invoice && (
            <RecordPaymentModal
                key={invoice.id}
                invoice={invoice}
                method={PAYMENT_METHODS.find(({ value }) => value === remembered)?.value}
                recording={recording}
                onConfirm={(payment) => void record(payment)}
                onClose={() => {
                    if (recording) return;
                    // Closing the window ends this attempt: the next payment may look the same and is another one.
                    reset();
                    setInvoice(null);
                }}
            />
        ),
    };
}
