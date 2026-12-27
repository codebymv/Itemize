import { Undo2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Dialog } from '@/components/ui/dialog';
import { ModalBody, ModalContent, ModalFooter, ModalHeader } from '@/components/ui/modal';
import { useFocusReturn } from '@/hooks/useFocusReturn';
import { shortDay } from '@/lib/calendar-date';
import type { Payment } from '@/services/invoicesApi';
import { paidHow } from '../utils/invoiceAccount';
import { formatCurrency } from '../utils/invoiceFormatters';

export type WrittenPayment = Pick<Payment, 'id' | 'amount' | 'currency' | 'payment_method' | 'paid_at' | 'created_at'>
    & { invoice_number?: string };

/** What marking a payment as a mistake does, before it happens. */
export function PaymentMistakeDialog({ payment, marking, onConfirm, onClose }: {
    payment: WrittenPayment;
    marking: boolean;
    onConfirm: () => void;
    onClose: () => void;
}) {
    const returnFocus = useFocusReturn();
    return (
        <Dialog open onOpenChange={(open) => { if (!open && !marking) onClose(); }}>
            <ModalContent size="md" onCloseAutoFocus={returnFocus} aria-describedby="payment-mistake-facts">
                <ModalHeader
                    icon={Undo2}
                    title="Entered by mistake?"
                    description={`${paidHow(payment.payment_method)}, ${formatCurrency(payment.amount, payment.currency)}, ${shortDay(payment.paid_at ?? payment.created_at)}`}
                />
                <ModalBody>
                    <ul id="payment-mistake-facts" className="list-disc space-y-2 pl-5 text-sm">
                        <li>For a payment that was never made. It stays on record with your name and today’s date, and counts nowhere.</li>
                        {payment.invoice_number && <li>{payment.invoice_number} goes back to what it was without this payment, even if that is late.</li>}
                        <li>This can’t be undone. If the payment was real after all, record it again.</li>
                    </ul>
                </ModalBody>
                <ModalFooter>
                    <Button variant="outline" onClick={onClose} disabled={marking}>Keep it</Button>
                    <Button changes="stop" onClick={onConfirm} disabled={marking} aria-busy={marking || undefined}>
                        {marking ? 'Marking…' : 'Mark as a mistake'}
                    </Button>
                </ModalFooter>
            </ModalContent>
        </Dialog>
    );
}
