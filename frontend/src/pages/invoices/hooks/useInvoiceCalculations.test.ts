import { describe, expect, it } from 'vitest';
import { calculateInvoiceTotals, type LineItem } from './useInvoiceCalculations';

const line = (quantity: number, unit_price: number, tax_rate: number): LineItem => ({
  id: `${quantity}-${unit_price}-${tax_rate}`, name: 'Work', description: '', quantity, unit_price, tax_rate,
});
const totals = (lineItems: LineItem[], taxRate = 0) =>
  calculateInvoiceTotals({ lineItems, taxRate, discountType: 'fixed', discountValue: 0 });

describe('invoice totals', () => {
  it("taxes each line at its own rate when the invoice has none", () => {
    expect(totals([line(1, 1000, 10), line(2, 40, 0)])).toMatchObject({ subtotal: 1080, taxAmount: 100, total: 1180 });
  });

  it("taxes every line at the invoice's own rate when it has one", () => {
    expect(totals([line(1, 1000, 10), line(1, 100, 0)], 5)).toMatchObject({ subtotal: 1100, taxAmount: 55, total: 1155 });
  });

  it('takes a percentage discount from the subtotal, after tax is worked out', () => {
    expect(calculateInvoiceTotals({
      lineItems: [line(1, 200, 10)], taxRate: 0, discountType: 'percent', discountValue: 25,
    })).toEqual({ subtotal: 200, taxAmount: 20, discountAmount: 50, total: 170 });
  });

  it('shows the cent the server saves', () => {
    // Rounding only at the end gives $8.33.
    expect(totals([line(0.75, 10.1, 10)])).toEqual({ subtotal: 7.58, taxAmount: 0.76, discountAmount: 0, total: 8.34 });
    expect(calculateInvoiceTotals({
      lineItems: [line(1.5, 33.33, 0)], taxRate: 8.25, discountType: 'percent', discountValue: 12.5,
    })).toEqual({ subtotal: 50, taxAmount: 4.12, discountAmount: 6.25, total: 47.87 });
    expect(totals([line(0.25, 0.1, 0)])).toMatchObject({ subtotal: 0.03, total: 0.03 });
    expect(totals([line(1, 1.15, 10)])).toMatchObject({ taxAmount: 0.12, total: 1.27 });
  });
});
