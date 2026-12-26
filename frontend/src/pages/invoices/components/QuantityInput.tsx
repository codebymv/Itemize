import { useRef, useState } from 'react';
import { Input, type InputProps } from '@/components/ui/input';

interface QuantityInputProps extends Omit<InputProps, 'value' | 'onChange' | 'onBlur' | 'type'> {
  value: number;
  onValueChange: (quantity: number) => void;
}

/** A line's quantity. Hours come in parts, and the server keeps two decimals. */
const toQuantity = (text: string): number | null => {
  const quantity = Math.round(parseFloat(text) * 100) / 100;
  return quantity > 0 ? quantity : null;
};

export function QuantityInput({ value, onValueChange, ...props }: QuantityInputProps) {
  // What is being typed stays as typed, so the field can be emptied or end in "2.".
  const [typed, setTyped] = useState<string | null>(null);
  // Deleting "35" passes through "3", so the last usable number is not the one from before.
  const before = useRef(value);

  return (
    <Input
      {...props}
      type="number"
      inputMode="decimal"
      min="0"
      step="any"
      value={typed ?? value}
      onChange={(event) => {
        if (typed === null) before.current = value;
        setTyped(event.target.value);
        // Nothing usable typed: the quantity it had comes back, never one nobody chose.
        onValueChange(toQuantity(event.target.value) ?? before.current);
      }}
      onBlur={() => setTyped(null)}
    />
  );
}
