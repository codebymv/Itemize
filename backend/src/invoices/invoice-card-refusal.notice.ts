import { CheckoutRefusalReason } from './invoice-delivery.providers';

/** What the owner can do about it. The app knows that Pay was pressed, not by whom. */
const WHAT_TO_DO: Record<CheckoutRefusalReason, string> = {
  amount_too_small: 'The amount is less than Stripe takes by card. Ask for it another way, or add it to a later invoice.',
  amount_too_large: 'The amount is more than Stripe takes in one card payment. Ask for it another way, or split it over two invoices.',
  account_not_ready: "Your Stripe account can't take card payments yet. Sign in to Stripe and finish what it asks for. Until then, agree on another way to pay.",
  account_access: 'Itemize has no access to your Stripe account any more. Connect it again in Payments settings. Until then, agree on another way to pay.',
  other: 'Sign in to Stripe to see if your account needs something, and agree on another way to pay. Support has been told too.',
};

export const cardRefusalNotice = (
  reason: CheckoutRefusalReason,
  invoice: { id: number; number: string; amount: string; currency: string },
): { title: string; body: string; href: string } => {
  const amount = new Intl.NumberFormat('en-US', { style: 'currency', currency: invoice.currency })
    .format(Number(invoice.amount));
  return {
    title: `Stripe won't take a card payment for ${invoice.number}`,
    body: `Someone pressed Pay for ${amount}, and Stripe turned it down. Nothing was charged. ${WHAT_TO_DO[reason]}`,
    href: reason === 'account_access' ? '/payment-settings' : `/invoices/${invoice.id}`,
  };
};
