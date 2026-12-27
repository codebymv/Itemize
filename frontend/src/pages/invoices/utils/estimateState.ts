import type { Estimate } from '@/services/estimatesApi';
import { daysPastDeadline } from './invoiceFormatters';

/** Its last day has passed and nobody answered. */
export const ranOut = ({ status, valid_until, as_of_date }: Pick<Estimate, 'status' | 'valid_until' | 'as_of_date'>): boolean =>
  status === 'expired' || (status === 'sent' && daysPastDeadline(valid_until, as_of_date) > 0);

/** The email never reached the customer, as far as the mail service says. Nothing once somebody answered. */
export function emailTrouble({ status, email_delivery_status: outcome }: Pick<Estimate, 'status' | 'email_delivery_status'>) {
  if (!['sent', 'expired'].includes(status)) return null;
  return outcome === 'bounced' || outcome === 'suppressed' || outcome === 'failed' ? outcome : null;
}
