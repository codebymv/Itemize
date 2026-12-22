import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';

const CURRENCIES: Record<string, string> = {
  USD: 'USD ($) - U.S. dollar',
  EUR: 'EUR (€) - Euro',
  GBP: 'GBP (£) - British pound',
  CAD: 'CAD ($) - Canadian dollar',
  AUD: 'AUD ($) - Australian dollar',
};

export function CurrencySelect({ value, onChange, disabled }: {
  value: string;
  onChange: (currency: string) => void;
  disabled?: boolean;
}) {
  const codes = value in CURRENCIES ? Object.keys(CURRENCIES) : [value, ...Object.keys(CURRENCIES)];
  return (
    <Select value={value} onValueChange={onChange} disabled={disabled}>
      <SelectTrigger aria-label="Currency" className="h-8 w-36 text-xs">
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        {codes.map((code) => (
          <SelectItem key={code} value={code}>{CURRENCIES[code] ?? code}</SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}
