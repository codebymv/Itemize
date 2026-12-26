import type { InvoiceEmailReturn } from '@/services/invoicesApi';

/**
 * Words for an invoice email that came back. They say what the mail service
 * reported and nothing more: whether the customer has the invoice is something
 * only a person can say.
 */
type Return = InvoiceEmailReturn | null | undefined;

const day = (at: string) => new Date(at).toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
const joined = (addresses: string[], word: string) => addresses.join(', ').replace(/, ([^,]*)$/, ` ${word} $1`);

/** The customer may be without this email. A returned copy, or an email that was opened, is no reason to worry. */
export const customerMayMiss = (mail: Return): mail is InvoiceEmailReturn => Boolean(mail && !mail.reached_customer);

/** The mail service will not deliver there, today or tomorrow. */
export const addressRuledOut = (mail: Return, address: string): boolean => Boolean(
  customerMayMiss(mail)
  && mail.addresses.length === 1
  && (mail.cause === 'address' || mail.cause === 'blocked')
  && address.trim().toLowerCase() === mail.to.toLowerCase(),
);

/** The few words for a row. */
export function returnLabel(mail: InvoiceEmailReturn): string {
  if (mail.addresses.length > 1) return 'An address came back';
  if (mail.arrived_before) return 'Last email came back';
  if (mail.cause === 'blocked') return 'Email blocked';
  return mail.cause === 'failed' ? 'Email not sent' : 'Email came back';
}

/** What happened, and who says so. */
export function returnStory(mail: InvoiceEmailReturn): string {
  const on = day(mail.at);
  if (mail.reached_customer) {
    return mail.addresses.includes(mail.to)
      ? `The email was opened, and an address on it came back on ${on}: ${joined(mail.addresses, 'or')}.`
      : `The copy to ${joined(mail.addresses, 'and')} came back on ${on}.`;
  }
  const story = mail.addresses.length > 1
    ? `An address on the last email came back on ${on}: ${joined(mail.addresses, 'or')}. The mail service doesn't say which.`
    : {
        address: `The email to ${mail.to} came back on ${on}. The mail service can't deliver to that address.`,
        temporary: `The email to ${mail.to} came back on ${on}. The mail service calls it temporary, so the address may be right.`,
        failed: `The email to ${mail.to} could not be sent on ${on}. The address may be right.`,
        blocked: `The email to ${mail.to} didn't go out on ${on}. The mail service blocks that address.`,
        unknown: `The email to ${mail.to} came back on ${on}. The mail service doesn't say why.`,
      }[mail.cause];
  return mail.arrived_before ? `${story} An earlier email was delivered.` : story;
}
