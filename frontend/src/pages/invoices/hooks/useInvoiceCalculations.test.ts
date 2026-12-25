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
});
