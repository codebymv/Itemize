import { useState } from 'react';
import { Dialog } from '@/components/ui/dialog';
import {
  ModalBody,
  ModalContent,
  ModalFooter,
  ModalHeader,
} from '@/components/ui/modal';
import type { Invoice } from '@/services/invoicesApi';
import { PAYMENT_METHODS } from '../constants/paymentMethods';
import { formatCurrency, getContactName, getTodayDateString } from '../utils/invoiceFormatters';
import { Button } from '@/components/ui/button';
import { useFocusReturn } from '@/hooks/useFocusReturn';
import { cn } from '@/lib/utils';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import {
    Select,
    SelectContent,
    SelectItem,
    SelectTrigger,
    SelectValue,
} from '@/components/ui/select';
import { Textarea } from '@/components/ui/textarea';
import { DollarSign, Calendar } from 'lucide-react';

/** What the window needs to know. A list row has it too, for when the details could not be loaded. */
export type PaidInvoice = Pick<Invoice, 'id' | 'invoice_number' | 'total' | 'amount_paid' | 'amount_refunded' | 'amount_due' | 'customer_name' | 'contact_first_name' | 'contact_last_name'>
    & { currency?: string };

interface RecordPaymentModalProps {
    invoice: PaidInvoice;
    /** How the last payment was made. Most customers of one business pay the same way. */
    method?: PaymentData['payment_method'];
    recording: boolean;
    onConfirm: (paymentData: PaymentData) => void;
    onClose: () => void;
}

export interface PaymentData {
    amount: number;
    payment_method: 'cash' | 'check' | 'bank_transfer' | 'card' | 'other';
    payment_date: string;
    notes?: string;
}

/** "$", or the letters of a currency that has no sign of its own here. */
const signOf = (currency: string) => new Intl.NumberFormat('en-US', { style: 'currency', currency })
    .formatToParts(0).find(({ type }) => type === 'currency')?.value ?? currency;

/** Mounted while it is open, so it always starts with the invoice it was opened for. */
export function RecordPaymentModal({ invoice, method = 'cash', recording, onConfirm, onClose }: RecordPaymentModalProps) {
    const currency = invoice.currency || 'USD';
    const due = Number(invoice.amount_due) || 0;
    // Everything the customer paid, also what went back since: it is not owed again.
    const paid = (Number(invoice.amount_paid) || 0) + (Number(invoice.amount_refunded) || 0);
    const [amount, setAmount] = useState(due.toFixed(2));
    const [paymentMethod, setPaymentMethod] = useState<PaymentData['payment_method']>(method);
    const [paymentDate, setPaymentDate] = useState(() => getTodayDateString());
    const [notes, setNotes] = useState('');
    const customer = getContactName(invoice);
    const returnFocus = useFocusReturn();

    const handleSubmit = () => {
        if (!isValid) return;
        onConfirm({ amount: parsedAmount, payment_method: paymentMethod, payment_date: paymentDate, notes: notes.trim() || undefined });
    };

    const parsedAmount = parseFloat(amount) || 0;
    const isValid = parsedAmount > 0 && Boolean(paymentDate);
    const left = Math.round((due - parsedAmount) * 100) / 100;

    return (
        <Dialog open onOpenChange={(open) => { if (!open) onClose(); }}>
            <ModalContent size="md" onCloseAutoFocus={returnFocus}>
                <ModalHeader
                  icon={DollarSign}
                  title="Record payment"
                  description={<>{invoice.invoice_number}{customer !== 'Unknown' && ` · ${customer}`}</>}
                />

                <ModalBody className="space-y-4">
                    {/* Invoice Summary */}
                    <div className="rounded-lg border bg-muted/30 p-3 space-y-2">
                        <div className="flex justify-between text-sm">
                            <span className="text-muted-foreground">Invoice Total</span>
                            <span className="font-medium">{formatCurrency(Number(invoice.total) || 0, currency)}</span>
                        </div>
                        {paid > 0 && (
                            <div className="flex justify-between text-sm">
                                <span className="text-muted-foreground">Already Paid</span>
                                <span className="font-medium text-green-800 dark:text-green-300">-{formatCurrency(paid, currency)}</span>
                            </div>
                        )}
                        <div className="flex justify-between text-sm pt-2 border-t">
                            <span className="font-medium">Amount Due</span>
                            <span className="font-bold text-lg">{formatCurrency(due, currency)}</span>
                        </div>
                    </div>

                    {/* Amount */}
                    <div className="space-y-2">
                        <Label htmlFor="amount">Payment Amount *</Label>
                        <div className="relative">
                            <span aria-hidden="true" className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-sm text-muted-foreground">{signOf(currency)}</span>
                            <Input
                                id="amount"
                                type="number"
                                step="0.01"
                                min="0.01"
                                value={amount}
                                onChange={(e) => setAmount(e.target.value)}
                                className="pl-10"
                                placeholder="0.00"
                            />
                        </div>
                        {parsedAmount > 0 && (
                            <p className={cn('text-xs', left > 0 ? 'text-amber-700 dark:text-amber-400' : left < 0 ? 'text-destructive' : 'text-green-800 dark:text-green-400')}>
                                {left > 0 ? `Partial payment - ${formatCurrency(left, currency)} will remain due`
                                    : left < 0 ? `That is ${formatCurrency(-left, currency)} more than is owed`
                                        : 'This will mark the invoice as fully paid'}
                            </p>
                        )}
                    </div>

                    {/* Payment Method */}
                    <div className="space-y-2">
                        <Label htmlFor="paymentMethod">Payment Method *</Label>
                        <Select value={paymentMethod} onValueChange={(v) => setPaymentMethod(v as typeof paymentMethod)}>
                            <SelectTrigger id="paymentMethod">
                                <SelectValue placeholder="Select payment method" />
                            </SelectTrigger>
                            <SelectContent>
                                {PAYMENT_METHODS.map((opt) => {
                                    const Icon = opt.icon;
                                    return (
                                        <SelectItem key={opt.value} value={opt.value}>
                                            <div className="flex items-center gap-2">
                                                <Icon className="h-4 w-4" />
                                                {opt.label}
                                            </div>
                                        </SelectItem>
                                    );
                                })}
                            </SelectContent>
                        </Select>
                    </div>

                    {/* Payment Date */}
                    <div className="space-y-2">
                        <Label htmlFor="paymentDate">Payment Date *</Label>
                        <div className="relative">
                            <Calendar className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
                            <Input
                                id="paymentDate"
                                type="date"
                                value={paymentDate}
                                onChange={(e) => setPaymentDate(e.target.value)}
                                className="pl-10"
                            />
                        </div>
                    </div>

                    {/* Notes */}
                    <div className="space-y-2">
                        <Label htmlFor="notes">Reference / Notes (Optional)</Label>
                        <Textarea
                            id="notes"
                            value={notes}
                            onChange={(e) => setNotes(e.target.value)}
                            placeholder="Check number, transaction ID, or any notes..."
                            rows={2}
                        />
                    </div>
                </ModalBody>
                <ModalFooter>
                    <Button variant="outline" onClick={onClose} disabled={recording}>
                        Cancel
                    </Button>
                    <Button
                        onClick={handleSubmit}
                        disabled={!isValid || recording}
                    >
                        {recording ? 'Recording...' : `Record ${formatCurrency(parsedAmount, currency)}`}
                    </Button>
                </ModalFooter>
            </ModalContent>
        </Dialog>
    );
}
