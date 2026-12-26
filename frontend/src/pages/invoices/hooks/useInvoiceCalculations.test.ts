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

  it('takes the discount off before tax', () => {
    const lineItems = [line(1, 200, 10)];
    const once = { subtotal: 200, discountAmount: 50, taxAmount: 15, total: 165 };
    expect(calculateInvoiceTotals({ lineItems, taxRate: 0, discountType: 'percent', discountValue: 25 })).toEqual(once);
    expect(calculateInvoiceTotals({ lineItems, taxRate: 0, discountType: 'fixed', discountValue: 50 })).toEqual(once);
    expect(calculateInvoiceTotals({ lineItems, taxRate: 10, discountType: 'fixed', discountValue: 50 })).toEqual(once);
  });

  it('spreads the discount over lines with different tax', () => {
    // Half of what is charged is taxed, so half of the $50 comes off the taxed half.
    expect(calculateInvoiceTotals({
      lineItems: [line(1, 100, 10), line(1, 100, 0)], taxRate: 0, discountType: 'fixed', discountValue: 50,
    })).toEqual({ subtotal: 200, discountAmount: 50, taxAmount: 7.5, total: 157.5 });
  });

  it('charges no tax on a free job, and never goes wrong without lines', () => {
    expect(calculateInvoiceTotals({ lineItems: [line(1, 200, 10)], taxRate: 0, discountType: 'percent', discountValue: 100 }))
      .toEqual({ subtotal: 200, discountAmount: 200, taxAmount: 0, total: 0 });
    expect(calculateInvoiceTotals({ lineItems: [], taxRate: 10, discountType: 'fixed', discountValue: 5 }))
      .toEqual({ subtotal: 0, discountAmount: 5, taxAmount: 0, total: -5 });
  });

  it('shows the cent the server saves', () => {
    // Rounding only at the end gives $8.33.
    expect(totals([line(0.75, 10.1, 10)])).toEqual({ subtotal: 7.58, taxAmount: 0.76, discountAmount: 0, total: 8.34 });
    expect(calculateInvoiceTotals({
      lineItems: [line(1.5, 33.33, 0)], taxRate: 8.25, discountType: 'percent', discountValue: 12.5,
    })).toEqual({ subtotal: 50, taxAmount: 3.61, discountAmount: 6.25, total: 47.36 });
    expect(totals([line(0.25, 0.1, 0)])).toMatchObject({ subtotal: 0.03, total: 0.03 });
    expect(totals([line(1, 1.15, 10)])).toMatchObject({ taxAmount: 0.12, total: 1.27 });
  });
});
