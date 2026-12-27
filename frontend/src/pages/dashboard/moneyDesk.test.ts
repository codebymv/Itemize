import { readdirSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { MoneyDesk, MoneyDeskDebtor, MoneyDeskDocument } from '@/services/moneyDeskGraphql';
import { dialable, lateOrDue, moves, owedInAll, pile, rowsToShow, sumsOf } from './moneyDesk';

const debtor = (id: number, owed: string, late = true, currency = 'USD'): MoneyDeskDebtor => ({
  key: `${late}:${currency}:${id}`, late, name: `Customer ${id}`, phone: null, currency, owed,
  invoices: [{ id, number: `INV-${id}`, dueDate: '2026-12-01', daysLate: late ? 3 : 0, owed, emailReturned: false }],
});
const documents = (count: number, total = count) => ({
  total, rows: Array.from({ length: count }, (_, id): MoneyDeskDocument => ({ id, number: String(id), name: 'A', amount: '1.00', currency: 'USD', sentAt: null, viewedAt: null, validUntil: null })),
});
const desk = (debtors: MoneyDeskDebtor[], totals: MoneyDesk['totals']): MoneyDesk => ({
  asOfDate: '2026-12-26', totals, debtors, returnedEmails: [], drafts: documents(0), hasInvoices: true,
});

describe('what the first screen adds up', () => {
  it('keeps cents exact and never adds two currencies', () => {
    expect(sumsOf([{ currency: 'USD', a: '0.10' }, { currency: 'USD', a: '0.20' }, { currency: 'EUR', a: '4300.10' }, { currency: 'USD', a: '1284350.75' }], (row) => row.a))
      .toEqual([{ currency: 'USD', amount: 1284351.05 }, { currency: 'EUR', amount: 4300.1 }]);
  });

  it('takes the sum from the server, so rows and the rest always make up the heading', () => {
    const rows = Array.from({ length: 9 }, (_, index) => debtor(index, '10.01'));
    const all = desk(rows, [{ late: true, currency: 'USD', owed: '130.13', customers: 13 }, { late: false, currency: 'USD', owed: '7.00', customers: 1 }]);
    const late = pile(all, true, 8);
    expect(late).toMatchObject({ sums: [{ currency: 'USD', amount: 130.13 }], more: { count: 5, sums: [{ currency: 'USD', amount: 50.05 }] } });
    expect(late.debtors).toHaveLength(8);
    expect(owedInAll(all)).toEqual([{ currency: 'USD', amount: 137.13 }]);
    // A currency none of the shown rows is in is still named with the rest.
    expect(pile(desk(rows.slice(0, 8), [{ late: true, currency: 'USD', owed: '80.08', customers: 8 }, { late: true, currency: 'EUR', owed: '5.00', customers: 2 }]), true, 8).more)
      .toEqual({ count: 2, sums: [{ currency: 'EUR', amount: 5 }] });
  });

  it('never hides a single row', () => {
    expect([rowsToShow(8, 8), rowsToShow(9, 8), rowsToShow(10, 8)]).toEqual([8, 9, 8]);
  });

  it('puts approved estimates first, then invoices and estimates that were not sent, and counts what it leaves out', () => {
    const kinds = (invoices: number, estimates: number) => {
      const { rows, more } = moves({ ...desk([], []), drafts: documents(Math.min(invoices, 6), invoices) },
        { approved: documents(3), drafts: documents(Math.min(estimates, 6), estimates), waiting: documents(4), ranOut: documents(1), waitingSums: [], hasEstimates: true }, 5);
      return [...rows.map((row) => row.kind), more];
    };
    expect(kinds(9, 20)).toEqual(['approved', 'approved', 'approved', 'invoice', 'invoice', 27]);
    expect(kinds(1, 20)).toEqual(['approved', 'approved', 'approved', 'invoice', 'estimate', 19]);
    // The sixth one is shown, not announced.
    expect(kinds(1, 2)).toEqual(['approved', 'approved', 'approved', 'invoice', 'estimate', 'estimate', 0]);
    expect(moves(undefined, undefined, 5)).toEqual({ rows: [], more: 0 });
  });

  it('shows nothing after a gap, so the rest never pushes rows away that are already there', () => {
    const { rows, more } = moves({ ...desk([], []), drafts: documents(9) }, { approved: documents(6, 9), drafts: documents(2), waiting: documents(0), ranOut: documents(0), waitingSums: [], hasEstimates: true }, 55);
    expect(rows.map((row) => row.kind)).toEqual(Array(6).fill('approved'));
    expect(more).toBe(14);
  });

  it.each([
    ['(520) 555-0195', 'tel:5205550195'],
    ['+1 (520) 555-0100 ext. 22', 'tel:+15205550100'],
    ['cell 520.555.0101 / shop 520 555 0102', 'tel:5205550101'],
    ['Unit 4, 520 555 0103', 'tel:5205550103'],
    ['front gate', null], ['1', null], ['', null], [null, null],
  ])('dials %s as %s', (phone, expected) => { expect(dialable(phone)).toBe(expected); });

  it('counts no days itself', () => {
    const invoice = { id: 1, number: 'INV-1', dueDate: '2027-01-03', daysLate: 0, owed: '1.00', emailReturned: false };
    expect(lateOrDue({ ...invoice, daysLate: 1 }, true, '2026-12-26')).toBe('1 day late');
    expect(lateOrDue({ ...invoice, daysLate: 34 }, true, '2026-12-26')).toBe('34 days late');
    expect(lateOrDue(invoice, true, '2026-12-26')).toBe('Late');
    expect(lateOrDue(invoice, false, '2026-12-26')).toBe('Due Jan 3, 2027');
    expect(lateOrDue(invoice, false, '2027-01-02')).toBe('Due Jan 3');
  });

  it('asks no other clock: only the business\'s own day from the server decides what is late', () => {
    const own = readdirSync(__dirname).filter((file) => /^(MoneyDeskLists|ReminderWindow|OwedCard|moneyDesk)\.tsx?$/.test(file)).map((file) => resolve(__dirname, file));
    expect(own).toHaveLength(4);
    for (const file of [...own, resolve(__dirname, '../../services/moneyDeskGraphql.ts')]) {
      expect(readFileSync(file, 'utf8')).not.toMatch(/new Date\(\s*\)|Date\.now|performance\.now|differenceIn|isPast|isToday|getTimezoneOffset/);
    }
  });
});
