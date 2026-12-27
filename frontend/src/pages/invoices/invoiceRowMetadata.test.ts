import { describe, expect, it } from 'vitest';
import { getPaidAgeLabel } from './invoiceRowMetadata';

describe('invoice row age metadata', () => {
  const now = new Date(2026, 7, 28, 20).getTime();

  it('renders paid age from the authoritative payment timestamp', () => {
    expect(getPaidAgeLabel(new Date(2026, 7, 25, 21).toISOString(), now)).toBe('Paid 3d ago');
  });

  it('says today and yesterday instead of counting', () => {
    expect(getPaidAgeLabel(new Date(2026, 7, 28, 12).toISOString(), now)).toBe('Paid today');
    expect(getPaidAgeLabel(new Date(2026, 7, 27, 23).toISOString(), now)).toBe('Paid yesterday');
  });

  it('takes a day somebody wrote down as that day, also west of Greenwich', () => {
    expect(getPaidAgeLabel('2026-08-28T00:00:00.000Z', now)).toBe('Paid today');
    expect(getPaidAgeLabel('2026-08-14T00:00:00.000Z', now)).toBe('Paid 14d ago');
  });

  it('omits missing or invalid payment timestamps', () => {
    expect(getPaidAgeLabel(undefined, now)).toBeNull();
    expect(getPaidAgeLabel('not-a-date', now)).toBeNull();
  });
});
