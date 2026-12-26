import { useState } from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { QuantityInput } from './QuantityInput';

const setup = (start = 1) => {
  const changed = vi.fn();
  function Line() {
    const [quantity, setQuantity] = useState(start);
    return <QuantityInput aria-label="Quantity" value={quantity} onValueChange={(next) => { changed(next); setQuantity(next); }} />;
  }
  render(<Line />);
  return { field: screen.getByLabelText('Quantity'), changed };
};

describe('QuantityInput', () => {
  it('keeps part of an hour', () => {
    const { field, changed } = setup();
    fireEvent.change(field, { target: { value: '2.5' } });
    expect(changed).toHaveBeenLastCalledWith(2.5);
    fireEvent.blur(field);
    expect(field).toHaveValue(2.5);
  });

  it('can be emptied and retyped', () => {
    const { field, changed } = setup();
    fireEvent.change(field, { target: { value: '' } });
    expect(field).toHaveValue(null);
    fireEvent.change(field, { target: { value: '3' } });
    expect(field).toHaveValue(3);
    expect(changed).toHaveBeenLastCalledWith(3);
  });

  it.each(['', '0', '-2', '0.004'])('goes back to what it was when left as "%s"', (typed) => {
    const { field, changed } = setup(4);
    fireEvent.change(field, { target: { value: typed } });
    expect(changed).toHaveBeenLastCalledWith(4);
    fireEvent.blur(field);
    expect(field).toHaveValue(4);
  });

  it('goes back to 35, not to the 3 on the way, when 35 is deleted digit by digit', () => {
    const { field, changed } = setup(35);
    fireEvent.change(field, { target: { value: '3' } });
    fireEvent.change(field, { target: { value: '' } });
    fireEvent.blur(field);
    expect(field).toHaveValue(35);
    expect(changed).toHaveBeenLastCalledWith(35);
  });

  it('counts from the latest quantity after it was changed', () => {
    const { field } = setup(4);
    fireEvent.change(field, { target: { value: '6' } });
    fireEvent.blur(field);
    fireEvent.change(field, { target: { value: '' } });
    fireEvent.blur(field);
    expect(field).toHaveValue(6);
  });

  it('rounds to the two decimals an invoice stores', () => {
    const { field, changed } = setup();
    fireEvent.change(field, { target: { value: '1.333' } });
    expect(changed).toHaveBeenLastCalledWith(1.33);
    fireEvent.blur(field);
    expect(field).toHaveValue(1.33);
  });
});
