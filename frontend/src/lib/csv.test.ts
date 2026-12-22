import { describe, expect, it } from 'vitest';
import { toCsv } from './csv';

describe('toCsv', () => {
  it('quotes what would break a row and leaves numbers alone', () => {
    expect(toCsv([['Name', 'Total'], ['Reyes, "Dana"\nSuite 4', -12.5], [null, undefined]]))
      .toBe('Name,Total\r\n"Reyes, ""Dana""\nSuite 4",-12.5\r\n,');
  });

  it('keeps text that looks like a formula as text', () => {
    expect(toCsv([['=HYPERLINK("http://x")', '+1', '-1', '@a']])).toBe('"\'=HYPERLINK(""http://x"")",\'+1,\'-1,\'@a');
  });
});
