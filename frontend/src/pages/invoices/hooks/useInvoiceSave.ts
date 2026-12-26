/**
 * Hook for invoice save and send operations
 */

import { useNavigate } from 'react-router-dom';
import { useToast } from '@/hooks/use-toast';
import { useStableMutationKey } from '@/hooks/useStableMutationKey';
import { useSingleFlightAction } from '@/hooks/useSingleFlightAction';
import { toastMessages } from '@/constants/toastMessages';
import { emailLimitMessage } from '@/lib/clientEmailError';
import {
  createInvoice,
  updateInvoice,
  sendInvoice,
} from '@/services/invoicesApi';
import type { LineItem } from './useLineItems';

interface UseInvoiceSaveParams {
  organizationId: number | undefined;
  isNew: boolean;
  invoiceId?: string;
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

interface SendOptions {
  subject: string;
  message: string;
  ccEmails?: string[];
  includePaymentLink?: boolean;
  resend?: boolean;
  customerEmail?: string;
}

interface UseInvoiceSaveReturn {
  saving: boolean;
  handleSave: (data: InvoiceData, lineItems: LineItem[]) => Promise<void>;
  /** Says whether the server took it. If not, a corrected address may be saved all the same. */
  handleSendInvoice: (options: SendOptions) => Promise<boolean>;
}

const getApiErrorMessage = (error: unknown, fallback: string): string => {
  if (error && typeof error === 'object' && 'response' in error) {
    const response = (error as { response?: { data?: { error?: unknown } } }).response;
    if (typeof response?.data?.error === 'string') {
      return response.data.error;
    }
  }
  return fallback;
};

export function useInvoiceSave({
  organizationId,
  isNew,
  invoiceId,
}: UseInvoiceSaveParams): UseInvoiceSaveReturn {
  const { pending: saving, run } = useSingleFlightAction();
  const navigate = useNavigate();
  const { toast } = useToast();
  const {
    begin: beginInvoiceSend,
    release: releaseInvoiceSend,
    reset: resetInvoiceSend,
  } = useStableMutationKey('invoice-editor-send');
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
          navigate('/invoices');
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

  const handleSendInvoice = async (options: SendOptions) => {
    if (!organizationId || !invoiceId || isNew) return false;
    let accepted = false;
    const payload = {
      subject: options.subject,
      message: options.message,
      ccEmails: options.ccEmails,
      includePaymentLink: options.includePaymentLink,
      resend: options.resend ?? false,
      customerEmail: options.customerEmail,
    };
    await run(async () => {
      const idempotencyKey = beginInvoiceSend(JSON.stringify({
        organizationId,
        invoiceId,
        payload,
      }));
      if (!idempotencyKey) return;
      try {
        const result = await sendInvoice(
          parseInt(invoiceId), organizationId, payload, idempotencyKey,
        );
        resetInvoiceSend();
        accepted = true;

      // Show appropriate toast based on email status
      if (result.emailSent) {
        toast({
          title: 'Sent',
          description: 'Invoice email accepted by the delivery provider',
        });
      } else if (result.emailError) {
        toast({
          title: 'Sent with warning',
          description: `Invoice marked as sent but email failed: ${result.emailError}`,
          variant: 'destructive',
        });
      } else {
        toast({
          title: 'Sent',
          description:
            'Invoice marked as sent (email service not configured)',
        });
      }

        navigate('/invoices');
      } catch (error: unknown) {
        releaseInvoiceSend();
        const errorMessage = emailLimitMessage(error) ?? getApiErrorMessage(error, toastMessages.failedToSend('invoice'));
        toast({ title: 'Error', description: errorMessage, variant: 'destructive' });
      }
    });
    return accepted;
  };

  return {
    saving,
    handleSave,
    handleSendInvoice,
  };
}
