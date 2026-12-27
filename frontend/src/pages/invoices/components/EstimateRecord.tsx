import type { ReactNode } from 'react';
import { EmailDeliveryStatus } from '@/components/email/EmailDeliveryStatus';
import { shortDay } from '@/lib/calendar-date';
import type { Estimate } from '@/services/estimatesApi';
import { emailTrouble, ranOut } from '../utils/estimateState';
import { formatCurrency, getContactName } from '../utils/invoiceFormatters';
import { EstimatePaper } from './DocumentPaper';
import { DocumentRecord } from './DocumentRecord';

function StateInWords({ estimate }: { estimate: Estimate }) {
  if (ranOut(estimate)) return <span className="text-destructive">ran out {shortDay(estimate.valid_until)}</span>;
  switch (estimate.status) {
    case 'accepted': return <span className="text-green-800 dark:text-green-400">approved</span>;
    case 'declined': return <span className="text-destructive">declined</span>;
    case 'sent': return <span>open until {shortDay(estimate.valid_until)}</span>;
    case 'draft': return <span>not confirmed as sent</span>;
    default: return <span>approval unknown</span>;
  }
}

/** "2:14 PM", kept on one line. */
const timeOf = (at: string) => new Date(at).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' }).replace(/\s/, '\u00a0');

/** What happened to it, oldest first. Only what the app saw or a person wrote down. */
function steps(estimate: Estimate): { at: string; text: ReactNode; more?: ReactNode }[] {
  const { sent_at: sent, viewed_at: viewed, declined_at: declined, approval_details: approval, customer_name: customer } = estimate;
  // Only an owner or an admin is told who wrote it down and why.
  const approvedAt = estimate.status === 'accepted' && (approval?.approvedAt ?? estimate.accepted_at);
  const outcome = estimate.email_delivery_status;
  return [
    ...(sent ? [{
      at: sent,
      text: `Sent to ${estimate.customer_email || 'the customer'}`,
      // "Email accepted" by the mail service would read as the customer's yes.
      more: outcome && outcome !== 'sent' && !emailTrouble(estimate) && <EmailDeliveryStatus status={outcome} />,
    }] : []),
    ...(viewed ? [{ at: viewed, text: 'Opened by the customer' }] : []),
    ...(approvedAt ? [{
      at: approvedAt,
      text: estimate.approval_method === 'manual'
        ? `Approval recorded by ${approval?.recordedByName || 'your team'} at ${timeOf(approvedAt)}`
        : `Approved online by ${customer || 'the customer'} at ${timeOf(approvedAt)}`,
      more: approval?.reason && <span className="whitespace-pre-wrap text-sm text-muted-foreground">{approval.reason}</span>,
    }] : []),
    ...(declined ? [{ at: declined, text: `Declined by the customer at ${timeOf(declined)}` }] : []),
  ].sort((a, b) => Date.parse(a.at) - Date.parse(b.at));
}

function troubleStory(estimate: Estimate): string | null {
  const to = estimate.customer_email || 'the customer';
  switch (emailTrouble(estimate)) {
    case 'bounced': return `The email to ${to} came back, so the customer may not have this estimate.`;
    case 'suppressed': return `The email to ${to} didn’t go out. The mail service blocks that address.`;
    case 'failed': return `The email to ${to} could not be sent. The address may be right.`;
    default: return null;
  }
}

/** An estimate the customer has: what became of it, and the paper they read. */
export function EstimateRecord({ estimate, senderName, actions, children }: {
  estimate: Estimate;
  senderName?: string;
  actions?: ReactNode;
  /** Below what happened. */
  children?: ReactNode;
}) {
  const trouble = troubleStory(estimate);
  const happened = steps(estimate);
  return (
    <DocumentRecord
      name={getContactName(estimate)}
      contactId={estimate.contact_id ?? undefined}
      email={estimate.customer_email}
      phone={estimate.customer_phone}
      figure={formatCurrency(estimate.total, estimate.currency)}
      note={<StateInWords estimate={estimate} />}
      fact={trouble ? <p role="status" className="text-destructive">{trouble}</p>
        : estimate.status === 'draft' ? <p>The email with it is on its way, or nobody can say yet whether it went out. If it fails, you can edit this estimate again.</p>
          : estimate.status === 'unknown' ? <p>The original approval could not be verified.</p> : null}
      actions={actions}
      history={(
        <>
          {happened.length > 0 && (
            <ol className="mt-6 divide-y border-t" aria-label="What happened">
              {happened.map(({ at, text, more }) => (
                <li key={at + text} className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 py-2.5">
                  <span className="min-w-[3.5rem] text-sm leading-6 text-muted-foreground">{shortDay(at)}</span>
                  <span className="min-w-0 break-words">{text}{more && <span className="block">{more}</span>}</span>
                </li>
              ))}
            </ol>
          )}
          {children}
        </>
      )}
    >
      <EstimatePaper estimate={estimate} senderName={senderName} />
    </DocumentRecord>
  );
}
