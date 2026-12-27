import { Banknote, Building, CreditCard, FileText, HelpCircle } from 'lucide-react';

/** The ways a payment can be written down by hand. */
export const PAYMENT_METHODS = [
    { value: 'cash', label: 'Cash', icon: Banknote },
    { value: 'check', label: 'Check', icon: FileText },
    { value: 'bank_transfer', label: 'Bank Transfer', icon: Building },
    { value: 'card', label: 'Card', icon: CreditCard },
    { value: 'other', label: 'Other', icon: HelpCircle },
] as const;
