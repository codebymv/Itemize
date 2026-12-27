/** The server's reason for saying no. Nothing when a request simply didn't work. */
export const refusedAs = (error: unknown): unknown =>
    (error instanceof Error && 'reason' in error ? error.reason : undefined);

const SAYS_WHY: unknown[] = [
    'INVOICE_HAS_PAYMENT', 'INVOICE_WAS_SENT', 'INVOICE_BEING_PAID', 'INVOICE_NOT_CANCELLABLE',
    'PAYMENT_BY_CARD', 'PAYMENT_NOT_COUNTED', 'READ_ONLY_MEMBER',
];

/** The server's own words when it said no for a reason. Null when a request simply didn't work, so it can be tried again. */
export const refusedBecause = (error: unknown): string | null =>
    (error instanceof Error && SAYS_WHY.includes(refusedAs(error)) ? `${error.message}.` : null);

/** Why an invoice that somebody wanted to delete has to stay. Null when deleting simply didn't work. */
export const keptBecause = (error: unknown, invoiceNumber: string): string | null =>
    (refusedAs(error) === 'INVOICE_CARD_PAGE_OPEN'
        ? `Your customer may be paying ${invoiceNumber} by card right now, so it can't be deleted yet. Try again in a few minutes.`
        : refusedBecause(error));

/** What the server says about a request that failed, or `fallback` when it says nothing. */
export const refusalText = (error: unknown, fallback: string): string => {
    if (!error || typeof error !== 'object') return fallback;
    const { response, message } = error as { response?: { data?: { error?: string } }; message?: string };
    return response?.data?.error || message || fallback;
};
