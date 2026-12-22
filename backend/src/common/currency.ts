import { itemizeGraphqlError } from './graphql-error';

/** A three-letter currency code, or nothing when the caller left the choice to the workspace default. */
export const optionalCurrency = (value: string | null | undefined): string | undefined => {
  const code = String(value ?? '').trim().toUpperCase();
  if (!code) return undefined;
  if (!/^[A-Z]{3}$/.test(code)) {
    throw itemizeGraphqlError(
      'currency must be a three-letter code',
      'BAD_USER_INPUT',
      { field: 'currency', reason: 'INVALID_CURRENCY' },
    );
  }
  return code;
};
