import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import {
    AlertDialog,
    AlertDialogAction,
    AlertDialogCancel,
    AlertDialogContent,
    AlertDialogDescription,
    AlertDialogFooter,
    AlertDialogHeader,
    AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import { useToast } from '@/hooks/use-toast';
import { useSingleFlightAction } from '@/hooks/useSingleFlightAction';
import { useStableMutationKey } from '@/hooks/useStableMutationKey';
import { createRecurringTemplateFromInvoice, type Invoice } from '@/services/invoicesApi';
import { getRecurringInvoice, pauseRecurringInvoice, resumeRecurringInvoice } from '@/services/recurringInvoicesApi';
import { MakeRecurringModal, type RecurringOptions } from '../components/MakeRecurringModal';
import { getContactName } from '../utils/invoiceFormatters';

/** The schedule an invoice started or came from. Its windows are `scheduleWindows`. */
export function useRecurringSchedule(organizationId: number | null | undefined, invoice: Invoice | null | undefined, offered: boolean) {
    const { toast } = useToast();
    const [started, setStarted] = useState<number | null>(null);
    const [making, setMaking] = useState(false);
    const [pausing, setPausing] = useState(false);
    const { pending: saving, run } = useSingleFlightAction();
    const { keyFor, reset } = useStableMutationKey('recurring-invoice-clone');

    /** This invoice was made by a schedule. That schedule is changed on its own page. */
    const generated = Boolean(invoice?.recurring_template_id);
    const id = started ?? invoice?.recurring_source_template_id ?? invoice?.recurring_template_id ?? null;
    const query = useQuery({
        queryKey: ['recurring-schedule', organizationId, id],
        queryFn: ({ signal }) => getRecurringInvoice(id as number, organizationId ?? undefined, signal),
        enabled: Boolean(organizationId && id && offered),
    });
    const failed = (description: string) => toast({ title: 'Error', description, variant: 'destructive' });

    const make = (options: RecurringOptions) => run(async () => {
        if (!organizationId || !invoice) return;
        const { template_name, frequency, start_date, end_date } = options;
        const schedule = { template_name, frequency, start_date, end_date };
        try {
            const made = await createRecurringTemplateFromInvoice(invoice.id, schedule, keyFor(JSON.stringify([organizationId, invoice.id, schedule])), organizationId);
            reset();
            setStarted(made.recurring_template_id);
            setMaking(false);
            toast({ title: 'Recurring schedule created', description: 'The original invoice is unchanged. Future invoices will follow this schedule.' });
        } catch {
            failed('Recurring schedule creation could not be confirmed. An unchanged retry is safe.');
        }
    });
    const resume = () => run(async () => {
        if (!organizationId || !id) return;
        try {
            await resumeRecurringInvoice(id, organizationId);
            toast({ title: 'Schedule resumed', description: 'Future invoices will generate on schedule.' });
        } catch {
            failed('Failed to resume the schedule');
        }
        await query.refetch();
    });
    const pause = () => run(async () => {
        if (!organizationId || !id) return;
        try {
            await pauseRecurringInvoice(id, organizationId);
            setPausing(false);
            toast({ title: 'Schedule paused', description: 'Existing invoices are unchanged. No future invoices will generate until resumed.' });
        } catch {
            failed('Failed to pause the schedule');
        }
        await query.refetch();
    });

    return {
        id,
        generated,
        schedule: query.data,
        loading: query.isLoading,
        /** There is one, and it could not be read. */
        failed: query.isError && !query.data,
        retry: () => void query.refetch(),
        saving,
        start: () => setMaking(true),
        resume: () => void resume(),
        askToPause: () => setPausing(true),
        scheduleWindows: invoice && (
            <>
                {making && (
                    <MakeRecurringModal
                        open
                        onOpenChange={(open) => {
                            if (open || saving) return;
                            reset();
                            setMaking(false);
                        }}
                        onConfirm={(options) => void make(options)}
                        converting={saving}
                        invoiceNumber={invoice.invoice_number}
                        customerName={getContactName(invoice)}
                        total={invoice.total}
                        currency={invoice.currency}
                        itemCount={invoice.items?.length ?? 0}
                    />
                )}
                <AlertDialog open={pausing} onOpenChange={setPausing}>
                    <AlertDialogContent>
                        <AlertDialogHeader>
                            <AlertDialogTitle>Pause future invoices?</AlertDialogTitle>
                            <AlertDialogDescription>
                                Existing invoices and payments will remain unchanged. You can resume this schedule later.
                            </AlertDialogDescription>
                        </AlertDialogHeader>
                        <AlertDialogFooter>
                            <AlertDialogCancel disabled={saving}>Keep active</AlertDialogCancel>
                            <AlertDialogAction
                                onClick={(event) => {
                                    event.preventDefault();
                                    void pause();
                                }}
                                disabled={saving}
                            >
                                {saving ? 'Pausing...' : 'Pause schedule'}
                            </AlertDialogAction>
                        </AlertDialogFooter>
                    </AlertDialogContent>
                </AlertDialog>
            </>
        ),
    };
}
