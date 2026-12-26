import { getApiUrl } from '@/lib/api';

export type PaymentPageState =
  | 'due' | 'due_no_card' | 'in_review' | 'paid' | 'part_refunded' | 'refunded' | 'cancelled' | 'nothing_due';

export type PaymentPage = {
  state: PaymentPageState;
  business: { name: string; phone: string | null; email: string | null; logoUrl: string | null };
  invoice: {
    number: string;
    currency: string;
    total: string;
    amountPaid: string;
    amountDue: string;
    dueDate: string | null;
    paidAt: string | null;
  };
  told: { amount: string; currency: string; at: string; byEmail: boolean } | null;
  held: { amount: string; currency: string; at: string } | null;
  refund: { paid: string; refunded: string; at: string | null } | null;
};

export type PaymentPress =
  | { outcome: 'checkout'; url: string }
  | { outcome: 'changed' | 'confirming' | 'refused' | 'unreachable'; page: PaymentPage };

/** The link itself is wrong or its invoice is gone. Anything else is worth another try. */
export class PaymentLinkMissingError extends Error {}

const request = async <T,>(token: string, body?: { amount: string; currency: string }): Promise<T> => {
  const response = await fetch(
    `${getApiUrl()}/api/public/invoice-pages/${encodeURIComponent(token)}${body ? '/pay' : ''}`,
    {
      method: body ? 'POST' : 'GET',
      credentials: 'omit',
      headers: { Accept: 'application/json', ...(body ? { 'Content-Type': 'application/json' } : {}) },
      ...(body ? { body: JSON.stringify(body) } : {}),
      referrerPolicy: 'no-referrer',
    },
  );
  if (response.status === 404) throw new PaymentLinkMissingError();
  const payload = await response.json().catch(() => ({})) as { success?: boolean; data?: T };
  if (!response.ok || !payload.success || !payload.data) throw new Error('The payment page is unavailable');
  return payload.data;
};

export const getPaymentPage = (token: string) => request<PaymentPage>(token);

/** Sends the amount the customer is looking at, so nobody is taken to another one unasked. */
export const pressPay = (token: string, seen: { amount: string; currency: string }) =>
  request<PaymentPress>(token, seen);
