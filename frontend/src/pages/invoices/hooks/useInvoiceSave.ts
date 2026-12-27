/**
 * Hook for saving an invoice
 */

import { useNavigate } from 'react-router-dom';
import { useToast } from '@/hooks/use-toast';
import { useStableMutationKey } from '@/hooks/useStableMutationKey';
import { useSingleFlightAction } from '@/hooks/useSingleFlightAction';
import { toastMessages } from '@/constants/toastMessages';
import {
  createInvoice,
  updateInvoice,
} from '@/services/invoicesApi';
import type { LineItem } from './useLineItems';

interface UseInvoiceSaveParams {
  organizationId: number | undefined;
  isNew: boolean;
  invoiceId?: string;
  /** After a change to an existing invoice was saved. */
  onUpdated: () => Promise<void> | void;
}

interface InvoiceData {
  contact_id?: number | null;
  business_id?: number;
  customer_name?: string;
  customer_email?: string;
  customer_phone?: string;
  customer_address?: string;
  issue_date: string;
  due_date: string;
  payment_terms: string | number;
  currency: string;
  tax_rate: number;
  items: Array<{
    product_id?: number;
    name: string;
    description: string;
    quantity: number;
    unit_price: number;
    tax_rate: number;
  }>;
  discount_type: 'fixed' | 'percent';
  discount_value: number;
  notes?: string;
  terms_and_conditions?: string;
}

interface UseInvoiceSaveReturn {
  saving: boolean;
  handleSave: (data: InvoiceData, lineItems: LineItem[]) => Promise<void>;
}

export function useInvoiceSave({
  organizationId,
  isNew,
  invoiceId,
  onUpdated,
}: UseInvoiceSaveParams): UseInvoiceSaveReturn {
  const { pending: saving, run } = useSingleFlightAction();
  const navigate = useNavigate();
  const { toast } = useToast();
  const {
    begin: beginInvoiceCreate,
    release: releaseInvoiceCreate,
    reset: resetInvoiceCreate,
  } = useStableMutationKey('invoice-editor-create');

  const handleSave = async (data: InvoiceData, lineItems: LineItem[]) => {
    if (!organizationId) return;

    const validItems = lineItems.filter((i) => i.name.trim());
    if (validItems.length === 0) {
      toast({
        title: 'Error',
        description: 'Add at least one line item',
        variant: 'destructive',
      });
      return;
    }

    await run(async () => {
      let createAttemptStarted = false;
      try {
        const invoiceData = {
        ...data,
        payment_terms: String(data.payment_terms ?? ''),
        items: validItems.map((item) => ({
          product_id: item.product_id,
          name: item.name,
          description: item.description,
          quantity: item.quantity,
          unit_price: item.unit_price,
          // An invoice's own rate replaces the rates on its lines.
          tax_rate: data.tax_rate > 0 ? 0 : item.tax_rate,
        })),
      };

        if (isNew) {
          const idempotencyKey = beginInvoiceCreate(JSON.stringify({
            organizationId,
            invoice: invoiceData,
          }));
          if (!idempotencyKey) return;
          createAttemptStarted = true;
          await createInvoice(invoiceData, idempotencyKey, organizationId);
          resetInvoiceCreate();
          toast({
            title: 'Created',
            description: toastMessages.created('invoice'),
          });
          navigate('/invoices');
        } else if (invoiceId) {
          await updateInvoice(parseInt(invoiceId), invoiceData, organizationId);
          toast({ title: 'Saved', description: toastMessages.saved('invoice') });
          await onUpdated();
        }
      } catch (error) {
        if (createAttemptStarted) releaseInvoiceCreate();
        toast({
          title: 'Error',
          description: toastMessages.failedToSave('invoice'),
          variant: 'destructive',
        });
      }
    });
  };

  return {
    saving,
    handleSave,
  };
}
