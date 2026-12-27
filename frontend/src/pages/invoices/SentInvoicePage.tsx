import { useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { Ban, Bell, Copy, Download, FileSignature, Receipt, RefreshCw, Repeat, Trash2 } from 'lucide-react';
import { PageLayout } from '@/components/layout/PageLayout';
import { ShellBackButton } from '@/components/layout/ShellBackButton';
import { Button } from '@/components/ui/button';
import { DeleteDialog } from '@/components/ui/delete-dialog';
import { DropdownMenuItem, DropdownMenuSeparator } from '@/components/ui/dropdown-menu';
import { useLaunch } from '@/contexts/launch-access';
import { useLeftOut } from '@/contexts/read-only-area';
import { useToast } from '@/hooks/use-toast';
import { useClientEmail } from '@/hooks/useClientEmail';
import { useOrganization } from '@/hooks/useOrganization';
import { useSingleFlightAction } from '@/hooks/useSingleFlightAction';
import { deleteInvoice, downloadInvoicePdf, type Invoice } from '@/services/invoicesApi';
import { answerInStripe } from '@/services/paymentDispute';
import type { InvoiceEditorBootstrapData } from '@/services/salesDocumentEditorGraphql';
import { InvoiceRecord } from './components/InvoiceRecord';
import { OverdueInvoiceDialog } from './components/OverdueInvoiceDialog';
import { RecordMenu } from './components/RecordMenu';
import { RecurringScheduleCard } from './components/RecurringScheduleCard';
import { ReferencedIn } from './components/ReferencedIn';
import type { SendMode } from './components/SendInvoiceModal';
import { awaitsPayment, canCancelInvoice, canEditInvoice, canMoveDueDate } from './constants/invoiceConstants';
import { useInvoiceCancelling } from './hooks/useInvoiceCancelling';
import { useInvoiceSending } from './hooks/useInvoiceSending';
import { usePaymentMistake } from './hooks/usePaymentMistake';
import { useRecordPayment } from './hooks/useRecordPayment';
import { useRecurringSchedule } from './hooks/useRecurringSchedule';
import { copyPath } from './utils/documentCopy';
import { customerMayMiss } from './utils/emailReturn';
import { invoiceDaysLate } from './utils/invoiceAccount';
import { keptBecause } from './utils/refusal';

/** An invoice the customer has: read here, and changed only where the server still takes a change. */
export function SentInvoicePage({ invoice, data, onChanged }: {
    invoice: Invoice;
    data: Pick<InvoiceEditorBootstrapData, 'settings' | 'referencedBy'>;
    /** Something was sent, paid or changed, and the page has to be read again. */
    onChanged: () => void;
}) {
    const navigate = useNavigate();
    const [, setSearchParams] = useSearchParams();
    const { toast } = useToast();
    const { organizationId, organization } = useOrganization();
    const access = useLaunch();
    const { offered: emailOffered, guard: guardSend } = useClientEmail('invoiceDelivery');
    const [dateOpen, setDateOpen] = useState(false);
    const [deleting, setDeleting] = useState(false);
    const { pending: downloading, run: runDownload } = useSingleFlightAction();

    const canChange = !useLeftOut(true);
    const canStop = !useLeftOut('stop');
    const awaiting = awaitsPayment(invoice);
    const canSend = canChange && emailOffered && awaiting;
    const canRecord = canChange && awaiting && access.has('manualPayments');
    const cancelled = invoice.status === 'cancelled';
    const canCancel = canStop && canCancelInvoice(invoice.status);
    const canDelete = canChange && cancelled && invoice.deletable;
    const canSign = canChange && !cancelled && access.has('signatures');
    const missed = awaiting && customerMayMiss(invoice.email_return) ? invoice.email_return : null;
    // The mail service won't take this address, so the first way out is around it.
    const blocked = missed?.cause === 'blocked';

    const recurring = useRecurringSchedule(organizationId, invoice, access.has('recurring'));
    const canRepeat = canChange && access.has('recurring') && !recurring.id && !['cancelled', 'refunded'].includes(invoice.status);
    const { open: openPayment, paymentWindow } = useRecordPayment(organizationId, onChanged);
    const { ask: askToCancel, reopen, pending: reopening, cancelWindow } = useInvoiceCancelling(organizationId, onChanged);
    const { ask: askAboutMistake, mistakeWindow } = usePaymentMistake(organizationId, onChanged);
    const { open: openSend, sendWindow } = useInvoiceSending(organizationId, {
        senderName: organization?.name,
        paymentLinksAvailable: Boolean(data.settings?.stripe_connected),
        onSent: onChanged,
        onAddressSaved: onChanged,
    });
    const send = (mode: SendMode) => guardSend(() => openSend(invoice, mode));

    const download = () => runDownload(async () => {
        if (!organizationId) return;
        try {
            await downloadInvoicePdf(invoice.id, organizationId);
        } catch {
            toast({ title: 'Error', description: 'Failed to download invoice PDF', variant: 'destructive' });
        }
    });

    const confirmDelete = async () => {
        if (!organizationId) return false;
        try {
            await deleteInvoice(invoice.id, organizationId);
        } catch (error) {
            const refused = keptBecause(error, invoice.invoice_number);
            if (refused) onChanged();
            return refused ? { refused } : false;
        }
        navigate('/invoices');
        return true;
    };

    // One filled button: what helps most in this state. The rest of what is likely stands beside it, everything else is in More.
    const pdf = { label: 'Download PDF', onClick: () => void download() };
    const pay = { label: 'Record payment', onClick: () => openPayment(invoice) };
    // Stripe takes the answer, and only the owner has the account there.
    const answerable = organization?.role === 'owner' && invoice.payments?.some(({ dispute }) => dispute?.answer_by);
    const buttons = [
        answerable && { label: 'Answer in Stripe', onClick: answerInStripe },
        blocked ? pdf : missed && canSend && { label: 'Check address and resend', onClick: () => send('resend') },
        canRecord && pay,
        !missed && canSend && { label: 'Send reminder', onClick: () => send('reminder') },
    ].filter((button) => Boolean(button)) as { label: string; onClick: () => void }[];
    if (!buttons.length) buttons.push(pdf);
    if (cancelled && canChange) buttons.push({ label: 'Open again', onClick: () => void reopen(invoice) });

    const change = !canChange ? null
        : canMoveDueDate(invoice.status, invoiceDaysLate(invoice)) ? { label: 'Change due date or notes', onClick: () => setDateOpen(true) }
            : canEditInvoice(invoice.status) ? { label: 'Change this invoice', onClick: () => setSearchParams({ edit: '1' }) } : null;

    return (
        <PageLayout
            title="INVOICE"
            icon={<Receipt className="h-5 w-5 flex-shrink-0 text-icon-accent" />}
            leading={<ShellBackButton label="Back to invoices" onClick={() => navigate('/invoices')} />}
            headerTools={{
                primaryAction: (
                    <RecordMenu label="Invoice actions" changes={canCancel ? 'stop' : true}>
                        <DropdownMenuItem onClick={pdf.onClick} disabled={downloading} className="group/menu">
                            <Download className="mr-2 h-4 w-4" />Download PDF
                        </DropdownMenuItem>
                        <DropdownMenuItem changes onClick={() => navigate(copyPath('invoices', invoice.id))} className="group/menu">
                            <Copy className="mr-2 h-4 w-4" />Duplicate
                        </DropdownMenuItem>
                        {canRepeat && (
                            <DropdownMenuItem onClick={recurring.start} className="group/menu">
                                <Repeat className="mr-2 h-4 w-4" />Make Recurring
                            </DropdownMenuItem>
                        )}
                        {(canSend || canSign) && <DropdownMenuSeparator />}
                        {canSend && (
                            <>
                                {missed && (
                                    <DropdownMenuItem onClick={() => send('reminder')} className="group/menu">
                                        <Bell className="mr-2 h-4 w-4" />Send Reminder
                                    </DropdownMenuItem>
                                )}
                                {(!missed || blocked) && (
                                    <DropdownMenuItem onClick={() => send('resend')} className="group/menu">
                                        <RefreshCw className="mr-2 h-4 w-4" />Resend Invoice
                                    </DropdownMenuItem>
                                )}
                            </>
                        )}
                        {canSign && (
                            <DropdownMenuItem onClick={() => navigate(`/documents/new?invoiceId=${invoice.id}`)} className="group/menu">
                                <FileSignature className="mr-2 h-4 w-4" />Send for Signature
                            </DropdownMenuItem>
                        )}
                        {(canCancel || canDelete) && <DropdownMenuSeparator />}
                        {canCancel && (
                            <DropdownMenuItem onClick={() => askToCancel(invoice)} className="group/menu">
                                <Ban className="mr-2 h-4 w-4" />Cancel invoice
                            </DropdownMenuItem>
                        )}
                        {canDelete && (
                            <DropdownMenuItem onClick={() => setDeleting(true)} variant="destructive">
                                <Trash2 className="mr-2 h-4 w-4" />Delete
                            </DropdownMenuItem>
                        )}
                    </RecordMenu>
                ),
            }}
        >
            <InvoiceRecord
                invoice={invoice}
                senderName={organization?.name}
                onMistake={canStop ? (payment) => askAboutMistake({ ...payment, invoice_number: invoice.invoice_number }) : undefined}
                actions={(
                    <>
                        <div className="mt-4 flex flex-wrap gap-2">
                            {buttons.map(({ label, onClick }, index) => (
                                <Button key={label} variant={index === 0 ? 'default' : 'outline'} onClick={onClick} disabled={(label === pdf.label && downloading) || (cancelled && reopening)}>{label}</Button>
                            ))}
                        </div>
                        {change && <Button variant="link" className="mt-1 px-0" onClick={change.onClick}>{change.label}</Button>}
                    </>
                )}
            >
                {access.has('recurring') && recurring.id && <RecurringScheduleCard recurring={recurring} className="mt-6" />}
                <ReferencedIn sources={data.referencedBy} className="mt-6" />
            </InvoiceRecord>

            {sendWindow}
            {paymentWindow}
            {cancelWindow}
            {mistakeWindow}
            <DeleteDialog
                open={deleting}
                onOpenChange={setDeleting}
                onConfirm={confirmDelete}
                itemType="invoice"
                itemTitle={invoice.invoice_number}
            />
            {recurring.scheduleWindows}
            <OverdueInvoiceDialog
                invoice={dateOpen ? invoice : null}
                organizationId={organizationId ?? undefined}
                onClose={() => setDateOpen(false)}
                onSaved={onChanged}
            />
        </PageLayout>
    );
}
