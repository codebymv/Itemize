import { useRef, useState } from 'react';
import { useToast } from '@/hooks/use-toast';
import { openedFrom } from '@/hooks/useFocusReturn';
import { useSingleFlightAction } from '@/hooks/useSingleFlightAction';
import { useStableMutationKey } from '@/hooks/useStableMutationKey';
import { formatCalendarDate } from '@/lib/calendar-date';
import { emailLimitMessage } from '@/lib/clientEmailError';
import { getEstimate, sendEstimate, updateEstimate, type Estimate } from '@/services/estimatesApi';
import { SendEstimateModal } from '../components/SendEstimateModal';
import { canBeSent, dateNotSaved, isDatePassed, isSentAgain, sendingOf } from '../utils/estimateDate';

/** Sending an estimate, from the list, its own page and the first screen: `open` shows the window, which is `sendWindow`. */
export function useEstimateSending(organizationId: number | null | undefined, onChanged: () => void) {
    const { toast } = useToast();
    const [estimate, setEstimate] = useState<Estimate | null>(null);
    const [opening, setOpening] = useState<number | null>(null);
    const latest = useRef(0);
    const [openedBy, setOpenedBy] = useState<Element | null>(null);
    const { pending: sending, run } = useSingleFlightAction();
    // Kept while the page is open, so pressing again after an answer that never came doesn't send a second email.
    const { keyFor, reset } = useStableMutationKey('estimate-send');

    const notAnyMore = ({ status }: Estimate) => toast({
        title: 'Nothing was sent',
        description: status === 'accepted' ? 'This estimate is already approved.' : status === 'declined' ? 'This estimate was declined.' : 'This estimate can’t be sent any more.',
    });
    const close = () => setEstimate(null);

    const open = async (id: number) => {
        if (!organizationId) return;
        const mine = ++latest.current;
        setOpenedBy(openedFrom());
        setOpening(id);
        const loaded = await getEstimate(id, organizationId).catch(() => null);
        // A window asked for after this one takes its place.
        if (mine !== latest.current) return;
        setOpening(null);
        if (!loaded) toast({ title: 'The estimate did not load', description: 'Try again.', variant: 'destructive' });
        else if (canBeSent(loaded)) setEstimate(loaded);
        else {
            notAnyMore(loaded);
            onChanged();
        }
    };

    const send = (newDay?: string) => run(async () => {
        if (!organizationId || !estimate) return;
        const { id, customer_email: email } = estimate;
        const again = sendingOf(estimate).way === 'again';
        let toSend = estimate;
        if (newDay && !again) {
            try {
                toSend = await updateEstimate(id, { valid_until: newDay }, organizationId);
            } catch (error) {
                toast(dateNotSaved(error));
                return;
            }
        }
        try {
            await sendEstimate(id, organizationId, keyFor([organizationId, id, toSend.updated_at, again && newDay].join(':')), again ? newDay : undefined);
            reset();
            toast(again
                ? { title: 'Sent again', description: `To ${email}, valid until ${formatCalendarDate(newDay!, { month: 'long', day: 'numeric' }, 'en-US')}.` }
                : { title: 'Sent', description: `To ${email}.` });
            close();
        } catch (error) {
            const rejected = error instanceof Error && error.name === 'EstimateDeliveryRejected';
            const passed = isDatePassed(error);
            if (rejected || passed) reset();
            if (isSentAgain(error)) {
                reset();
                close();
                toast({ title: 'Nothing was sent', description: 'This estimate was already sent again.' });
            } else {
                // The window goes on with what the server has now: a saved date stays, a passed one is asked for.
                const now = await getEstimate(id, organizationId).catch(() => null);
                if (now && !canBeSent(now)) {
                    close();
                    notAnyMore(now);
                } else {
                    if (now) setEstimate(now);
                    toast(passed
                        ? { title: 'It was not sent', description: 'The day it is valid until has passed. Choose a new one.', variant: 'destructive' }
                        : {
                            title: 'Delivery failed',
                            description: emailLimitMessage(error) ?? (rejected ? 'Delivery was rejected. Check the address before sending again.'
                                : 'Estimate delivery could not be confirmed. An unchanged retry is safe.'),
                            variant: 'destructive',
                        });
                }
            }
        }
        onChanged();
    });

    return {
        open: (id: number) => void open(id),
        /** The estimate whose window is on its way. */
        opening,
        sendWindow: estimate && (
            <SendEstimateModal key={estimate.id} estimate={estimate} sending={sending} openedBy={openedBy} onSend={(newDay) => void send(newDay)} onClose={close} />
        ),
    };
}
