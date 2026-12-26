/**
 * Line items table for invoice editor
 * Manages product/service line items with quantity, price, and amounts
 */

import type { WheelEvent } from 'react';
import { ListChecks, Plus, Trash2 } from 'lucide-react';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { LabelText } from '@/components/ui/label';
import { Badge } from '@/components/ui/badge';
import { ProductCatalogPicker } from './ProductCatalogPicker';
import { QuantityInput } from './QuantityInput';
import { calculateInvoiceTotals } from '../hooks/useInvoiceCalculations';

export interface LineItem {
  id: string;
  product_id?: number;
  name: string;
  description: string;
  quantity: number;
  unit_price: number;
  tax_rate: number;
}

interface Product {
  id: number;
  name: string;
  description?: string;
  price: number;
  tax_rate?: number;
  sku?: string;
}

interface LineItemsTableProps {
  lineItems: LineItem[];
  organizationId: number | null;
  currency: string;
  showTaxRate?: boolean;
  onAddLineItem: () => void;
  onRemoveLineItem: (itemId: string) => void;
  onUpdateLineItem: (itemId: string, updates: Partial<LineItem>) => void;
  onProductSelect: (lineItemId: string, product: Product | null) => void;
}

export function LineItemsTable({
  lineItems,
  organizationId,
  currency,
  showTaxRate = false,
  onAddLineItem,
  onRemoveLineItem,
  onUpdateLineItem,
  onProductSelect,
}: LineItemsTableProps) {
  // A focused number changes when the page is scrolled over it, so it lets go first.
  const letGo = (event: WheelEvent<HTMLInputElement>) => event.currentTarget.blur();

  const formatCurrency = (amount: number) => {
    return new Intl.NumberFormat('en-US', {
      style: 'currency',
      currency: currency,
    }).format(amount);
  };

  return (
    <Card>
      <CardHeader>
        <div className="flex items-center justify-between gap-3">
          <CardTitle className="flex items-center gap-2">
            <ListChecks className="h-4 w-4 text-icon-accent" aria-hidden="true" />
            Line Items
          </CardTitle>
          <Badge variant="secondary">{lineItems.length}</Badge>
        </div>
      </CardHeader>
      <CardContent surface="inset">
        {/* Table Header */}
        <div className="hidden grid-cols-12 gap-3 border-b pb-2 text-xs font-medium uppercase tracking-wider text-muted-foreground lg:grid">
          <div className={showTaxRate ? 'col-span-4' : 'col-span-5'}>Items</div>
          <div className="col-span-2 text-center">Quantity</div>
          <div className="col-span-2 text-right">Price</div>
          {showTaxRate && <div className="col-span-1 text-right">Tax</div>}
          <div className="col-span-2 text-right">Amount</div>
          <div className="col-span-1"></div>
        </div>

        {/* Line Items */}
        <div className="divide-y">
          {lineItems.map((item, index) => (
            <div key={item.id} className="grid grid-cols-1 items-start gap-3 py-4 lg:grid-cols-12">
              {/* Item Name & Description */}
              <div className={showTaxRate ? 'space-y-2 lg:col-span-4' : 'space-y-2 lg:col-span-5'}>
                <LabelText className="text-xs text-muted-foreground lg:hidden">Item</LabelText>
                <ProductCatalogPicker
                  organizationId={organizationId}
                  selectedProductId={item.product_id}
                  selectedName={item.name}
                  label={`Product for ${item.name || `line ${index + 1}`}`}
                  onSelect={(product) => onProductSelect(item.id, product)}
                />
                <Input
                  value={item.name}
                  onChange={(e) =>
                    onUpdateLineItem(item.id, { name: e.target.value })
                  }
                  placeholder="Item name"
                  aria-label={`Name of line ${index + 1}`}
                  className="h-9 text-sm"
                />
                <Input
                  value={item.description}
                  onChange={(e) =>
                    onUpdateLineItem(item.id, { description: e.target.value })
                  }
                  placeholder="Description (optional)"
                  aria-label={`Description for ${item.name || `line ${index + 1}`}`}
                  className="h-8 text-sm text-muted-foreground"
                />
              </div>

              {/* Quantity */}
              <div className="space-y-2 lg:col-span-2">
                <LabelText className="text-xs text-muted-foreground lg:hidden">Quantity</LabelText>
                <QuantityInput
                  value={item.quantity}
                  onValueChange={(quantity) => onUpdateLineItem(item.id, { quantity })}
                  onWheel={letGo}
                  className="h-9 text-center"
                  aria-label={`Quantity for ${item.name || `line ${index + 1}`}`}
                />
              </div>

              {/* Price */}
              <div className="space-y-2 lg:col-span-2">
                <LabelText className="text-xs text-muted-foreground lg:hidden">Price</LabelText>
                <Input
                  type="number"
                  min="0"
                  step="0.01"
                  onWheel={letGo}
                  value={item.unit_price || ''}
                  onChange={(e) =>
                    onUpdateLineItem(item.id, {
                      unit_price:
                        e.target.value === '' ? 0 : parseFloat(e.target.value),
                    })
                  }
                  className="h-9 text-right"
                  aria-label={`Price for ${item.name || `line ${index + 1}`}`}
                />
              </div>

              {showTaxRate && (
                <div className="space-y-2 lg:col-span-1">
                  <LabelText className="text-xs text-muted-foreground lg:hidden">Tax %</LabelText>
                  <Input
                    type="number"
                    min="0"
                    max="100"
                    step="0.1"
                    onWheel={letGo}
                    value={item.tax_rate || ''}
                    onChange={(e) =>
                      onUpdateLineItem(item.id, {
                        tax_rate: e.target.value === '' ? 0 : parseFloat(e.target.value),
                      })
                    }
                    className="h-9 text-right"
                    aria-label={`Tax rate for ${item.name || 'line item'}`}
                  />
                </div>
              )}

              {/* Amount */}
              <div className="flex items-center justify-between pt-1 font-medium lg:col-span-2 lg:block lg:pt-2 lg:text-right">
                <span className="text-xs font-normal text-muted-foreground lg:hidden">Amount</span>
                <span>
                  {/* Before tax, so the lines add up to the subtotal. */}
                  {formatCurrency(calculateInvoiceTotals({ lineItems: [item], taxRate: 0, discountType: 'fixed', discountValue: 0 }).subtotal)}
                </span>
              </div>

              {/* Delete */}
              <div className="flex justify-end pt-1 lg:col-span-1 lg:justify-center">
                {lineItems.length > 1 && (
                  <Button
                    variant="ghost"
                    size="iconCompact"
                    onClick={() => onRemoveLineItem(item.id)}
                    aria-label={`Remove ${item.name || `line ${index + 1}`}`}
                  >
                    <Trash2 className="h-4 w-4 text-muted-foreground hover:text-destructive" />
                  </Button>
                )}
              </div>
            </div>
          ))}
        </div>

        {/* Add Item Button */}
        <Button
          variant="outline"
          className="mt-4 text-icon-accent"
          onClick={onAddLineItem}
        >
          <Plus />
          Add an item
        </Button>
      </CardContent>
    </Card>
  );
}
