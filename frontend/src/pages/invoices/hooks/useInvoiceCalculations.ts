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
const hundredths = (value: number): number => Math.round((Number(value) || 0) * 100);

/**
 * What an invoice, an estimate or a repeat invoice adds up to. As on the server,
 * the subtotal, the tax and the discount are each rounded to the cent and the
 * total is made of those, so the screen shows what will be saved.
 */
export function calculateInvoiceTotals({
  lineItems,
  taxRate,
  discountType,
  discountValue,
}: UseInvoiceCalculationsParams): InvoiceCalculations {
  let amounts = 0;
  let taxes = 0;
  for (const item of lineItems) {
    const amount = hundredths(item.quantity) * hundredths(item.unit_price);
    amounts += amount;
    taxes += amount * hundredths(effectiveTaxRate(taxRate, item.tax_rate));
  }

  const subtotal = Math.round(amounts / 100);
  const tax = Math.round(taxes / 1_000_000);
  const discount = discountType === 'percent'
    ? Math.round((amounts * hundredths(discountValue)) / 1_000_000)
    : hundredths(discountValue);

  return {
    subtotal: subtotal / 100,
    taxAmount: tax / 100,
    discountAmount: discount / 100,
    total: (subtotal + tax - discount) / 100,
  };
}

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
