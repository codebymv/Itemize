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
  lineItems: LineItem[];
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

export function calculateInvoiceTotals({
  lineItems,
  taxRate,
  discountType,
  discountValue,
}: UseInvoiceCalculationsParams): InvoiceCalculations {
  let subtotal = 0;
  let taxAmount = 0;
  for (const item of lineItems) {
    const amount = item.quantity * item.unit_price;
    subtotal += amount;
    taxAmount += amount * (effectiveTaxRate(taxRate, item.tax_rate) / 100);
  }

  // Either a fixed amount or a percentage of the subtotal
  const discountAmount =
    discountType === 'percent'
      ? subtotal * (discountValue / 100)
      : discountValue;

  return {
    subtotal,
    taxAmount,
    discountAmount,
    total: subtotal + taxAmount - discountAmount,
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
