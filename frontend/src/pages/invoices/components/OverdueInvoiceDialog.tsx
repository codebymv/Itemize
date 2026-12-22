import { useEffect, useState } from 'react';
import { CalendarClock } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Dialog } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { ModalBody, ModalContent, ModalFooter, ModalHeader } from '@/components/ui/modal';
import { Textarea } from '@/components/ui/textarea';
import { useToast } from '@/hooks/use-toast';
import { updateInvoice, type Invoice } from '@/services/invoicesApi';

export type OverdueInvoice = Pick<Invoice, 'id' | 'invoice_number' | 'issue_date' | 'due_date' | 'notes'>;

interface OverdueInvoiceDialogProps {
    /** The dialog is open while there is one. */
    invoice: OverdueInvoice | null;
    organizationId?: number;
    onClose: () => void;
    onSaved: (invoice: Invoice) => void;
}

const day = (value: string | undefined) => (value ?? '').slice(0, 10);

/** The two things that may change on an overdue invoice. */
export function OverdueInvoiceDialog({ invoice, organizationId, onClose, onSaved }: OverdueInvoiceDialogProps) {
    const { toast } = useToast();
    const [dueDate, setDueDate] = useState('');
    const [notes, setNotes] = useState('');
    const [saving, setSaving] = useState(false);

    useEffect(() => {
        if (!invoice) return;
        setDueDate(day(invoice.due_date));
        setNotes(invoice.notes ?? '');
    }, [invoice]);

    const issued = day(invoice?.issue_date);
    const tooEarly = Boolean(dueDate) && dueDate < issued;
    const changed = dueDate !== day(invoice?.due_date) || notes !== (invoice?.notes ?? '');

    const save = async () => {
        if (!invoice || saving) return;
        setSaving(true);
        try {
            const updated = await updateInvoice(invoice.id, { due_date: dueDate, notes }, organizationId);
            toast({ title: 'Invoice updated' });
            onSaved(updated);
            onClose();
        } catch (error) {
            toast({
                title: 'Invoice not updated',
                description: error instanceof Error && error.message ? error.message : 'Try again.',
                variant: 'destructive',
            });
        } finally {
            setSaving(false);
        }
    };

    return (
        <Dialog open={invoice !== null} onOpenChange={(open) => { if (!open && !saving) onClose(); }}>
            <ModalContent size="md">
                <ModalHeader
                    icon={CalendarClock}
                    title="Change due date or notes"
                    description={<>Invoice <span className="font-semibold">{invoice?.invoice_number}</span></>}
                />
                <ModalBody className="space-y-4">
                    <div className="space-y-2">
                        <Label htmlFor="overdue-due-date">Due date</Label>
                        <Input
                            id="overdue-due-date"
                            type="date"
                            min={issued}
                            value={dueDate}
                            onChange={(event) => setDueDate(event.target.value)}
                            aria-invalid={tooEarly || undefined}
                            aria-describedby={tooEarly ? 'overdue-due-date-error' : undefined}
                            className="w-full sm:w-56"
                        />
                        {tooEarly && (
                            <p id="overdue-due-date-error" className="text-sm text-destructive">
                                Choose a date on or after the issue date.
                            </p>
                        )}
                    </div>
                    <div className="space-y-2">
                        <Label htmlFor="overdue-notes">Notes</Label>
                        <Textarea
                            id="overdue-notes"
                            value={notes}
                            onChange={(event) => setNotes(event.target.value)}
                            rows={4}
                        />
                    </div>
                </ModalBody>
                <ModalFooter>
                    <Button variant="outline" onClick={onClose} disabled={saving}>Cancel</Button>
                    <Button onClick={() => void save()} disabled={saving || !dueDate || tooEarly || !changed} aria-busy={saving || undefined}>
                        {saving ? 'Saving...' : 'Save changes'}
                    </Button>
                </ModalFooter>
            </ModalContent>
        </Dialog>
    );
}
