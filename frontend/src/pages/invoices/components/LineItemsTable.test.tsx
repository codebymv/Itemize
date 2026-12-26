import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { LineItemsTable } from './LineItemsTable';

vi.mock('./ProductCatalogPicker', () => ({ ProductCatalogPicker: () => null }));

const show = (showTaxRate: boolean) => {
  const onUpdateLineItem = vi.fn();
  render(
    <LineItemsTable
      lineItems={[{ id: 'a', name: 'Deck repair', description: '', quantity: 2.5, unit_price: 400, tax_rate: 10 }]}
      organizationId={1}
      currency="USD"
      showTaxRate={showTaxRate}
      onAddLineItem={vi.fn()}
      onRemoveLineItem={vi.fn()}
      onUpdateLineItem={onUpdateLineItem}
      onProductSelect={vi.fn()}
    />,
  );
  return onUpdateLineItem;
};

describe('LineItemsTable', () => {
  it.each([true, false])('shows a line before tax, so the lines add up to the subtotal (tax column: %s)', (showTaxRate) => {
    show(showTaxRate);
    expect(screen.getByText('$1,000.00')).toBeInTheDocument();
    expect(screen.queryByText('$1,100.00')).not.toBeInTheDocument();
  });

  it('lets go of a number when the page is scrolled over it, so its value stays', () => {
    show(true);
    for (const name of ['Quantity for Deck repair', 'Price for Deck repair', 'Tax rate for Deck repair']) {
      const field = screen.getByLabelText(name);
      field.focus();
      expect(field).toHaveFocus();
      fireEvent.wheel(field);
      expect(field).not.toHaveFocus();
    }
  });
});
