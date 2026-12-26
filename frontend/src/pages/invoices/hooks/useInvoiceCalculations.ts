/**
 * Hook for invoice calculations (subtotal, tax, discount, total)
 */

import { useMemo } from 'react';

export interface LineItem {
  id: string;
  product_id?: number;
  name: string;
  description: string;
  quantity: number;
  unit_price: number;
  tax_rate: number;
}

interface UseInvoiceCalculationsParams {
  lineItems: ReadonlyArray<Pick<LineItem, 'quantity' | 'unit_price' | 'tax_rate'>>;
  taxRate: number;
  discountType: 'fixed' | 'percent';
  discountValue: number;
}

interface InvoiceCalculations {
  subtotal: number;
  taxAmount: number;
  discountAmount: number;
  total: number;
}

/**
 * The rate one line is taxed at: the invoice's own rate when it has one,
 * otherwise the line's. The server totals invoices by the same rule.
 */
export const effectiveTaxRate = (invoiceRate: number, lineRate: number): number =>
  invoiceRate > 0 ? invoiceRate : lineRate;

/** Quantities, prices and rates have two decimals. Whole hundredths add up without drifting. */
const hundredths = (value: number): bigint => BigInt(Math.round((Number(value) || 0) * 100));

/** `amount / parts` to the nearest whole number, halves away from zero as the database does. */
const divide = (amount: bigint, parts: bigint): number => {
  const half = amount < BigInt(0) ? -parts : parts;
  return Number((amount * BigInt(2) + half) / (parts * BigInt(2)));
};

/**
 * What an invoice, an estimate or a repeat invoice adds up to. Tax is owed on what
 * the customer pays, so the discount comes off first, spread over the lines by their
 * amounts. As on the server (document-totals.ts), the subtotal, the discount and the
 * tax are each rounded to the cent and the total is made of those, so the screen
 * shows what will be saved.
 */
export function calculateInvoiceTotals({
  lineItems,
  taxRate,
  discountType,
  discountValue,
}: UseInvoiceCalculationsParams): InvoiceCalculations {
  let amounts = BigInt(0);
  let taxes = BigInt(0);
  for (const item of lineItems) {
    const amount = hundredths(item.quantity) * hundredths(item.unit_price);
    amounts += amount;
    taxes += amount * hundredths(effectiveTaxRate(taxRate, item.tax_rate));
  }

  const cent = BigInt(100);
  const whole = BigInt(10_000);
  // The part of each amount that is still charged: `charged` out of `full`.
  const percent = discountType === 'percent';
  const full = percent ? whole : amounts;
  const charged = full - hundredths(discountValue) * (percent ? BigInt(1) : cent);

  const subtotal = divide(amounts, cent);
  const discount = percent
    ? divide(amounts * hundredths(discountValue), whole * cent)
    : Number(hundredths(discountValue));
  const tax = amounts > BigInt(0) ? divide(taxes * charged, full * whole * cent) : 0;

  return {
    subtotal: subtotal / 100,
    taxAmount: tax / 100,
    discountAmount: discount / 100,
    total: (subtotal - discount + tax) / 100,
  };
}

/** What one line shows: quantity times price, before tax, so the lines add up to the subtotal. */
export const lineAmount = ({ quantity, unit_price }: Pick<LineItem, 'quantity' | 'unit_price'>): number =>
  divide(hundredths(quantity) * hundredths(unit_price), BigInt(100)) / 100;

export function useInvoiceCalculations({
  lineItems,
  taxRate,
  discountType,
  discountValue,
}: UseInvoiceCalculationsParams): InvoiceCalculations {
  return useMemo(
    () => calculateInvoiceTotals({ lineItems, taxRate, discountType, discountValue }),
    [lineItems, taxRate, discountType, discountValue],
  );
}
