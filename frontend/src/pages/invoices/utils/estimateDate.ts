/** A calendar day some days after another. No clock is asked: both are the business's own days. */
export function daysAfter(day: string, days: number): string {
    const date = new Date(`${day.slice(0, 10)}T00:00:00Z`);
    date.setUTCDate(date.getUTCDate() + days);
    return date.toISOString().slice(0, 10);
}

const refusedAs = (error: unknown): unknown => (error instanceof Error && 'reason' in error ? error.reason : undefined);

/** The server won't send an estimate whose day has passed. */
export const isDatePassed = (error: unknown): boolean => refusedAs(error) === 'ESTIMATE_DATE_PASSED';

/** An estimate can't be changed any more once an email with it went out, or may have gone out. */
export const dateNotSaved = (error: unknown) => ({
    title: 'The new date was not saved',
    description: refusedAs(error) === 'NOT_EDITABLE'
        ? 'An email with this estimate may already have gone out. Duplicate it to send it with a new date.'
        : 'Nothing was sent.',
    variant: 'destructive' as const,
});
