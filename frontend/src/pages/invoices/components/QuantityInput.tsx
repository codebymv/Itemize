import { useState } from 'react';
import { Input, type InputProps } from '@/components/ui/input';

interface QuantityInputProps extends Omit<InputProps, 'value' | 'onChange' | 'onBlur' | 'type'> {
  value: number;
  onValueChange: (quantity: number) => void;
}

/** A line's quantity. Hours come in parts, and the server keeps two decimals. */
const toQuantity = (text: string): number => {
  const quantity = Math.round(parseFloat(text) * 100) / 100;
  return quantity > 0 ? quantity : 1;
};

export function QuantityInput({ value, onValueChange, ...props }: QuantityInputProps) {
  // What is being typed stays as typed, so the field can be emptied or end in "2.".
  const [typed, setTyped] = useState<string | null>(null);

  return (
    <Input
      {...props}
      type="number"
      inputMode="decimal"
      min="0"
      step="any"
      value={typed ?? value}
      onChange={(event) => {
        setTyped(event.target.value);
        onValueChange(toQuantity(event.target.value));
      }}
      onBlur={() => setTyped(null)}
    />
  );
}
