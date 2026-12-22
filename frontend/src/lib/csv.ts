import { saveFile } from './saveFile';

export type CsvValue = string | number | null | undefined;

const cell = (value: CsvValue): string => {
  if (value == null) return '';
  // A spreadsheet runs text that starts like a formula; a leading apostrophe keeps it text.
  const text = typeof value === 'string' && /^[=+\-@\t\r]/.test(value) ? `'${value}` : String(value);
  return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
};

export const toCsv = (rows: readonly CsvValue[][]): string =>
  rows.map((row) => row.map(cell).join(',')).join('\r\n');

/** Named for the day it was made. The mark at the start lets Excel read accents. */
export const saveCsv = (name: string, rows: readonly CsvValue[][]): void => saveFile(
  new Blob(['\uFEFF', toCsv(rows)], { type: 'text/csv;charset=utf-8' }),
  `${name}-${new Date().toISOString().slice(0, 10)}.csv`,
);
