/**
 * Hook for managing invoice form field state
 */

import { useState, useCallback } from 'react';
import { calculateDueDate, getTodayDateString } from '../utils/invoiceFormatters';

export interface InvoiceFormSource {
  invoice_number?: string;
  business_id?: number;
  issue_date?: string;
  created_at?: string;
  due_date?: string;
  payment_terms?: number | string;
  currency?: string;
  notes?: string;
  terms_and_conditions?: string;
  discount_type?: 'fixed' | 'percent';
  discount_value?: number;
  tax_rate?: number;
}

interface UseInvoiceFormReturn {
  invoiceNumber: string;
  issueDate: string;
  dueDate: string;
  paymentTerms: number;
  currency: string;
  notes: string;
  termsAndConditions: string;
  discountType: 'fixed' | 'percent';
  discountValue: number;
  taxRate: number;
  selectedBusinessId: number | undefined;
  setInvoiceNumber: (value: string) => void;
  setIssueDate: (value: string) => void;
  setDueDate: (value: string) => void;
  setPaymentTerms: (value: number) => void;
  setCurrency: (value: string) => void;
  setNotes: (value: string) => void;
  setTermsAndConditions: (value: string) => void;
  setDiscountType: (value: 'fixed' | 'percent') => void;
  setDiscountValue: (value: number) => void;
  setTaxRate: (value: number) => void;
  setSelectedBusinessId: (value: number | undefined) => void;
  handlePaymentTermsChange: (newTerms: number) => void;
  loadInvoiceData: (invoice: InvoiceFormSource) => void;
  startInvoice: (defaults: InvoiceFormSource) => void;
}

/** Zero days is a real term (due on receipt), so only a missing or unreadable one falls back. */
const readTerms = (terms: number | string | undefined): number => {
  const days = terms === undefined || terms === '' ? NaN : Number(terms);
  return Number.isInteger(days) && days >= 0 ? days : 30;
};

export function useInvoiceForm(): UseInvoiceFormReturn {
  const [invoiceNumber, setInvoiceNumber] = useState('');
  const [issueDate, setIssueDate] = useState('');
  const [dueDate, setDueDate] = useState('');
  const [paymentTerms, setPaymentTerms] = useState<number>(30);
  const [currency, setCurrency] = useState('USD');
  const [notes, setNotes] = useState('');
  const [termsAndConditions, setTermsAndConditions] = useState('');
  const [discountType, setDiscountType] = useState<'fixed' | 'percent'>('fixed');
  const [discountValue, setDiscountValue] = useState(0);
  const [taxRate, setTaxRate] = useState(0);
  const [selectedBusinessId, setSelectedBusinessId] = useState<number | undefined>();

  // Handler for payment terms change - recalculate due date
  const handlePaymentTermsChange = useCallback(
    (newTerms: number) => {
      setPaymentTerms(newTerms);
      if (issueDate) {
        setDueDate(calculateDueDate(issueDate, newTerms));
      }
    },
    [issueDate]
  );

  // Load existing invoice data
  const loadInvoiceData = useCallback((invoice: InvoiceFormSource) => {
    setInvoiceNumber(invoice.invoice_number || '');
    setSelectedBusinessId(invoice.business_id);
    setIssueDate(invoice.issue_date?.split('T')[0] || invoice.created_at?.split('T')[0] || '');
    setDueDate(invoice.due_date?.split('T')[0] || '');
    setPaymentTerms(readTerms(invoice.payment_terms));
    setCurrency(invoice.currency || 'USD');
    setNotes(invoice.notes || '');
    setTermsAndConditions(invoice.terms_and_conditions || '');
    setDiscountType(invoice.discount_type || 'fixed');
    setDiscountValue(invoice.discount_value || 0);
    setTaxRate(invoice.tax_rate || 0);
  }, []);

  // A new invoice is dated today and carries whatever it starts from: the workspace defaults or a copy.
  const startInvoice = useCallback((defaults: InvoiceFormSource) => {
    const today = getTodayDateString();
    loadInvoiceData({
      ...defaults,
      invoice_number: '',
      issue_date: today,
      due_date: calculateDueDate(today, readTerms(defaults.payment_terms)),
    });
  }, [loadInvoiceData]);

  return {
    invoiceNumber,
    issueDate,
    dueDate,
    paymentTerms,
    currency,
    notes,
    termsAndConditions,
    discountType,
    discountValue,
    taxRate,
    selectedBusinessId,
    setInvoiceNumber,
    setIssueDate,
    setDueDate,
    setPaymentTerms,
    setCurrency,
    setNotes,
    setTermsAndConditions,
    setDiscountType,
    setDiscountValue,
    setTaxRate,
    setSelectedBusinessId,
    handlePaymentTermsChange,
    loadInvoiceData,
    startInvoice,
  };
}
