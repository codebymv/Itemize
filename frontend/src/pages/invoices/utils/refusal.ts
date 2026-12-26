/** The server's reason for saying no. Nothing when a request simply didn't work. */
export const refusedAs = (error: unknown): unknown =>
    (error instanceof Error && 'reason' in error ? error.reason : undefined);

/** Why an invoice that somebody wanted to delete has to stay. Null when deleting simply didn't work. */
export const keptBecause = (error: unknown, invoiceNumber: string): string | null => {
    switch (refusedAs(error)) {
        case 'INVOICE_HAS_PAYMENT':
            return `${invoiceNumber} has a payment, so it can't be deleted.`;
        case 'INVOICE_CARD_PAGE_OPEN':
            return `Your customer may be paying ${invoiceNumber} by card right now, so it can't be deleted yet. Try again in a few minutes.`;
        default:
            return null;
    }
};
