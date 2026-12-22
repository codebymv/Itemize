/** What to tell someone whose plan has no emails left this month. Undefined for any other failure. */
export const emailLimitMessage = (error: unknown): string | undefined => (
  error instanceof Error && 'reason' in error && error.reason === 'EMAIL_USAGE_LIMIT_EXCEEDED'
    ? error.message
    : undefined
);
