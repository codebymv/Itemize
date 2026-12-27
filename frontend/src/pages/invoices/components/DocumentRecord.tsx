import type { ReactNode } from 'react';
import { Link } from 'react-router-dom';

export const recordRowClass = 'grid grid-cols-[minmax(0,1fr)_auto] items-baseline gap-x-3 gap-y-0.5 py-2.5';

/**
 * A document the customer already has: read here, not edited. One layout for
 * estimates and invoices, with the document as the customer sees it beside it.
 */
export function DocumentRecord({ name: known, contactId, email, phone, figure, note, fact, actions, history, children }: {
  /** From `getContactName`, which says "Unknown" for an empty one. */
  name: string;
  contactId?: number;
  email?: string | null;
  phone?: string | null;
  figure: string;
  /** The state in words, once. */
  note: ReactNode;
  /** What is known about the email that carried it. */
  fact?: ReactNode;
  actions?: ReactNode;
  history: ReactNode;
  /** The document. */
  children: ReactNode;
}) {
  const named = known !== 'Unknown';
  const name = named ? known : email || 'No customer';
  return (
    <div className="@container">
      <div className="grid gap-x-10 gap-y-8 @[56rem]:grid-cols-[minmax(20rem,26rem)_minmax(0,1fr)]">
        <div className="min-w-0">
          <h2 className="break-words text-2xl font-semibold leading-tight">
            {contactId
              ? <Link to={`/contacts/${contactId}`} className="-my-2 inline-block rounded-sm py-2 underline-offset-4 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">{name}</Link>
              : name}
          </h2>
          {((named && email) || phone) && (
            <p className="mt-1 break-words text-sm text-muted-foreground">
              {named && email}{named && email && phone && ' · '}
              {phone && <a href={`tel:${phone.replace(/[^+\d]/g, '')}`} className="touch-target-mobile inline-flex items-center whitespace-nowrap underline underline-offset-4">{phone}</a>}
            </p>
          )}
          <p className="mt-5 flex flex-wrap items-baseline gap-x-3">
            <span className="text-3xl font-bold tabular-nums">{figure}</span>
            {note}
          </p>
          {fact && <div className="mt-2 max-w-prose break-words text-sm text-muted-foreground">{fact}</div>}
          {actions}
          {history}
        </div>
        <div className="min-w-0">{children}</div>
      </div>
    </div>
  );
}
