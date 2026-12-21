import { describe, expect, it } from 'vitest';

import { daysPastDeadline, formatCurrency, formatDateOnly, getContactName } from './invoiceFormatters';

describe('formatDateOnly', () => {
  it('preserves a calendar date from a date-only value', () => {
    expect(formatDateOnly('2026-09-20')).toBe('9/20/2026');
  });

  it('does not shift an ISO midnight value into the previous day', () => {
    expect(formatDateOnly('2026-09-20T00:00:00.000Z')).toBe('9/20/2026');
  });

  it('returns an unrecognized value unchanged', () => {
    expect(formatDateOnly('Not scheduled')).toBe('Not scheduled');
  });
});

describe('document lists', () => {
  it('keeps today valid and counts calendar days across a month boundary', () => {
    expect(daysPastDeadline('2026-12-31', '2026-12-31')).toBe(0);
    expect(daysPastDeadline('2026-12-31T00:00:00Z', '2027-01-01')).toBe(1);
    expect(daysPastDeadline('2027-01-02', '2027-01-01')).toBe(0);
  });

  it('prefers the document name and preserves the currency when formatting totals', () => {
    expect(getContactName({ customer_name: 'Acme', contact_first_name: 'Lee' })).toBe('Acme');
    expect(getContactName({ customer_name: ' ', contact_last_name: 'Chen' })).toBe('Chen');
    expect(getContactName({})).toBe('Unknown');
    expect(formatCurrency(125, 'EUR')).toBe('€125.00');
  });
});
