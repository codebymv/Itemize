import { useId, useState, type FormEvent } from 'react';
import { CalendarClock } from 'lucide-react';
import { Dialog } from '@/components/ui/dialog';
import { ModalBody, ModalContent, ModalFooter, ModalHeader } from '@/components/ui/modal';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { useFocusReturn } from '@/hooks/useFocusReturn';
import { formatCalendarDate } from '@/lib/calendar-date';
import type { Estimate } from '@/services/estimatesApi';
import { daysAfter } from '../utils/estimateDate';

/** A new estimate is good for this long too. */
const DAYS = 30;

interface NewEstimateDateProps {
    estimate: Pick<Estimate, 'valid_until' | 'customer_name'>;
    /** The business's own day, from the server. */
    today: string;
    sending: boolean;
    onClose: () => void;
    onSend: (validUntil: string) => void;
}

/** An estimate whose day has passed can't go out: the customer's link would already have ended. */
export function NewEstimateDateModal(props: NewEstimateDateProps) {
    const returnFocus = useFocusReturn();
    return (
        <Dialog open onOpenChange={(open) => { if (!open && !props.sending) props.onClose(); }}>
            <ModalContent size="sm" onCloseAutoFocus={returnFocus}>
                {/* When the day ends with this window open, it asks again from the new day. */}
                <NewDateForm key={props.today} {...props} />
            </ModalContent>
        </Dialog>
    );
}

function NewDateForm({ estimate, today, sending, onClose, onSend }: NewEstimateDateProps) {
    const field = useId();
    const [date, setDate] = useState(() => daysAfter(today, DAYS));
    const tooEarly = date !== '' && date < today;
    const submit = (event: FormEvent) => {
        event.preventDefault();
        if (date && !tooEarly && !sending) onSend(date);
    };
    return (
        <form onSubmit={submit} className="contents">
            <ModalHeader title="Choose a new date" icon={CalendarClock} />
            <ModalBody className="space-y-4">
                <p>
                    This estimate was valid until {formatCalendarDate(estimate.valid_until, { month: 'long', day: 'numeric', year: 'numeric' }, 'en-US')}.
                    After that day {estimate.customer_name?.trim() || 'your customer'} can’t open it or say yes.
                </p>
                <div className="space-y-2">
                    <Label htmlFor={field}>Valid until</Label>
                    <Input id={field} type="date" required min={today} value={date} onChange={(event) => setDate(event.target.value)}
                        aria-invalid={tooEarly || undefined} aria-describedby={tooEarly ? `${field}-error` : undefined} />
                    {tooEarly && <p id={`${field}-error`} role="alert" className="text-sm text-destructive">This day has passed too.</p>}
                </div>
            </ModalBody>
            <ModalFooter>
                <Button type="button" variant="outline" disabled={sending} onClick={onClose}>Cancel</Button>
                <Button type="submit" disabled={!date || tooEarly || sending} aria-busy={sending}>{sending ? 'Sending...' : 'Save and send'}</Button>
            </ModalFooter>
        </form>
    );
}
