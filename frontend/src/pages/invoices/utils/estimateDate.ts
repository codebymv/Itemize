import type { Estimate } from '@/services/estimatesApi';
import { daysPastDeadline } from './invoiceFormatters';
import { refusedAs } from './refusal';

/** A calendar day some days after another. No clock is asked: both are the business's own days. */
export function daysAfter(day: string, days: number): string {
    const date = new Date(`${day.slice(0, 10)}T00:00:00Z`);
    date.setUTCDate(date.getUTCDate() + days);
    return date.toISOString().slice(0, 10);
}

/** For the first time, once more while the customer can still answer, or again after it ran out. */
export function sendingOf(estimate: Pick<Estimate, 'status' | 'valid_until' | 'as_of_date'>) {
    const today = estimate.as_of_date ?? new Date().toISOString().slice(0, 10);
    const passed = daysPastDeadline(estimate.valid_until, today) > 0;
    const way = estimate.status === 'draft' ? 'first' as const : passed ? 'again' as const : 'resend' as const;
    return { way, today, needsDay: passed };
}

/** Somebody may have answered it while the page was open. */
export const canBeSent = ({ status }: Pick<Estimate, 'status'>): boolean => ['draft', 'sent', 'expired'].includes(status);

/** The server won't send an estimate whose day has passed. */
export const isDatePassed = (error: unknown): boolean => refusedAs(error) === 'ESTIMATE_DATE_PASSED';
/** Another person sent it again a moment ago. */
export const isSentAgain = (error: unknown): boolean => refusedAs(error) === 'ESTIMATE_NOT_RUN_OUT';

/** An estimate can't be changed any more once an email with it went out, or may have gone out. */
export const dateNotSaved = (error: unknown) => ({
    title: 'The new date was not saved',
    description: refusedAs(error) === 'NOT_EDITABLE'
        ? 'An email with this estimate may already have gone out. Duplicate it to send it with a new date.'
        : 'Nothing was sent.',
    variant: 'destructive' as const,
});
