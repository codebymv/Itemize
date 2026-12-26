import type { PoolClient } from 'pg';

type DocumentLine = { quantity: string; unitPrice: string; taxRate?: string | null };

export interface DocumentTotals {
  subtotal: string;
  taxAmount: string;
  discountAmount: string;
  total: string;
}

/**
 * What an estimate, an invoice or a repeat invoice adds up to.
 *
 * A line is taxed at the document's own rate when it has one, otherwise at the
 * line's. Converted estimates and repeat invoices carry their tax on the lines.
 *
 * Tax is owed on what the customer pays, so the discount comes off first. It is
 * spread over the lines by their amounts, which only shows when they are taxed
 * at different rates. The editor works out the same numbers in
 * useInvoiceCalculations.ts.
 */
export async function documentTotals(
  client: Pick<PoolClient, 'query'>,
  items: readonly DocumentLine[],
  { taxRate = '0', discountType, discountValue }: {
    taxRate?: string; discountType: string | null; discountValue: string;
  },
): Promise<DocumentTotals> {
  const result = await client.query<{
    subtotal: string;
    tax_amount: string;
    discount_amount: string;
    total: string;
  }>(
    `WITH lines AS (
       SELECT COALESCE(SUM(
         (item->>'quantity')::numeric * (item->>'unitPrice')::numeric
       ), 0)::numeric AS subtotal,
       COALESCE(SUM(
         (item->>'quantity')::numeric * (item->>'unitPrice')::numeric *
         CASE WHEN $2::numeric > 0 THEN $2::numeric
              ELSE COALESCE((item->>'taxRate')::numeric, 0) END / 100
       ), 0)::numeric AS full_tax
       FROM jsonb_array_elements($1::jsonb) item
     ), discounted AS (
       SELECT subtotal, full_tax,
         CASE
           WHEN $3::text = 'percent' THEN subtotal * $4::numeric / 100
           WHEN $3::text = 'fixed' THEN $4::numeric
           ELSE 0
         END AS discount
       FROM lines
     ), amounts AS (
       SELECT
         ROUND(subtotal, 2) AS subtotal,
         ROUND(CASE WHEN subtotal > 0
           THEN full_tax * (subtotal - discount) / subtotal
           ELSE full_tax
         END, 2) AS tax_amount,
         ROUND(discount, 2) AS discount_amount
       FROM discounted
     )
     SELECT subtotal::text, tax_amount::text, discount_amount::text,
            ROUND(subtotal - discount_amount + tax_amount, 2)::text AS total
     FROM amounts`,
    [JSON.stringify(items), taxRate, discountType, discountValue],
  );
  const [row] = result.rows;
  return {
    subtotal: row.subtotal,
    taxAmount: row.tax_amount,
    discountAmount: row.discount_amount,
    total: row.total,
  };
}
