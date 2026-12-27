import { Ban } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Dialog } from '@/components/ui/dialog';
import { ModalBody, ModalContent, ModalFooter, ModalHeader } from '@/components/ui/modal';
import { useReadOnlyArea } from '@/contexts/read-only-area';
import { useFocusReturn } from '@/hooks/useFocusReturn';
import type { Invoice } from '@/services/invoicesApi';
import { formatCurrency } from '../utils/invoiceFormatters';

export type CancellableInvoice = Pick<Invoice, 'id' | 'invoice_number' | 'amount_paid' | 'amount_due'>
    & Partial<Pick<Invoice, 'currency' | 'is_recurring_source'>>;

/** What cancelling does and what it leaves alone, before it happens. */
export function CancelInvoiceDialog({ invoice, cancelling, onConfirm, onClose }: {
    invoice: CancellableInvoice;
    cancelling: boolean;
    onConfirm: () => void;
    onClose: () => void;
}) {
    const returnFocus = useFocusReturn();
    const canReopen = !useReadOnlyArea();
    const { invoice_number: number, amount_due: due, amount_paid: kept, currency } = invoice;
    return (
        <Dialog open onOpenChange={(open) => { if (!open && !cancelling) onClose(); }}>
            <ModalContent size="md" onCloseAutoFocus={returnFocus} aria-describedby="cancel-invoice-facts">
                <ModalHeader icon={Ban} title={`Cancel ${number}?`} />
                <ModalBody>
                    <ul id="cancel-invoice-facts" className="list-disc space-y-2 pl-5 text-sm">
                        {due > 0 && <li>The {formatCurrency(due, currency)} {kept > 0 ? 'still open is' : 'is'} no longer owed.</li>}
                        {kept > 0 && <li>The {formatCurrency(kept, currency)} already paid stays on it. Cancelling gives nothing back.</li>}
                        <li>Your customer isn’t told. The link they have says that the invoice was cancelled, and takes no payment.</li>
                        {invoice.is_recurring_source && <li>Its recurring schedule goes on. You can pause it under Recurring schedules.</li>}
                        <li>{number} keeps its number, and you can open it again{canReopen ? '' : ' once you have a plan'}.</li>
                    </ul>
                </ModalBody>
                <ModalFooter>
                    <Button variant="outline" onClick={onClose} disabled={cancelling}>Keep it</Button>
                    <Button changes="stop" onClick={onConfirm} disabled={cancelling} aria-busy={cancelling || undefined}>
                        {cancelling ? 'Cancelling…' : 'Cancel invoice'}
                    </Button>
                </ModalFooter>
            </ModalContent>
        </Dialog>
    );
}
