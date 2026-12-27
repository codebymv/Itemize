import { Field, GraphQLISODateTime, ObjectType } from '@nestjs/graphql';

/** In the mail provider's terms. Only 'address' and 'blocked' rule the same address out. */
export type InvoiceEmailReturnCause = 'address' | 'temporary' | 'failed' | 'blocked' | 'unknown';
export type InvoiceEmailReturnRow = {
  deliveryId: number;
  to: string;
  addresses: string[];
  cause: InvoiceEmailReturnCause;
  at: string;
  reachedCustomer: boolean;
  arrivedBefore: boolean;
};

/** What came back of the latest email with an invoice. It says what the mail provider reported, not whether the customer has the invoice. */
@ObjectType()
export class InvoiceEmailReturn {
  /** The customer's address it went to. */
  @Field()
  to: string;

  /** The addresses that may have come back. More than one when the provider does not say which. */
  @Field(() => [String])
  addresses: string[];

  @Field()
  cause: string;

  @Field(() => GraphQLISODateTime)
  at: Date;

  /** Nothing speaks against the customer's own address: only a copy came back, or the email was opened. */
  @Field()
  reachedCustomer: boolean;

  /** An earlier email with this invoice was delivered or opened. */
  @Field()
  arrivedBefore: boolean;
}

/** The times of an invoice's emails, over all of them. The first one went out on the invoice's own `sentAt`. */
@ObjectType()
export class InvoiceEmailTimes {
  @Field(() => GraphQLISODateTime)
  lastSentAt: Date;

  /** The latest opening the mail provider reported. Without one nobody knows whether an email was read. */
  @Field(() => GraphQLISODateTime, { nullable: true })
  openedAt: Date | null;
}

/** SQL for one invoice: `$1` is its id and `$2` its organization. No row when no email went out. */
export const INVOICE_EMAIL_TIMES = `
  SELECT MAX(delivery.sent_at) AS "lastSentAt",
         MAX(GREATEST(opening.at, CASE WHEN receipt.provider_status IN ('opened', 'clicked') THEN receipt.provider_status_at END)) AS "openedAt"
  FROM invoice_email_deliveries delivery
  LEFT JOIN delivery_provider_receipts receipt ON receipt.source = 'invoice'
    AND receipt.delivery_id = delivery.id AND receipt.organization_id = delivery.organization_id
  LEFT JOIN LATERAL (SELECT MAX(event_created_at) AS at FROM email_webhook_events
    WHERE external_id = receipt.provider_id AND event_type IN ('email.opened', 'email.clicked')) opening ON TRUE
  WHERE delivery.invoice_id = $1 AND delivery.organization_id = $2 AND delivery.sent_at IS NOT NULL
  HAVING COUNT(*) > 0`;

/**
 * The one rule for a returned invoice email, as SQL. The list, the invoice and
 * the notice all use it, so they can't disagree. It reads every event of the
 * email: the receipt keeps only the last one, and a copy that bounces would
 * hide that the same email had been opened. Null when nothing came back.
 */
export function invoiceEmailReturnSql(invoice: string): string {
  const status = 'receipt.provider_status';
  return `(SELECT jsonb_build_object(
      'deliveryId', latest.id, 'to', latest.recipient_email, 'at', latest.bad_at, 'cause', latest.cause,
      'addresses', CASE WHEN latest.copy_only THEN to_jsonb(latest.named) ELSE jsonb_build_array(latest.recipient_email) || to_jsonb(latest.copies) END,
      'reachedCustomer', latest.copy_only OR latest.opened_at IS NOT NULL,
      'arrivedBefore', COALESCE(latest.arrived_before, FALSE))
    FROM (SELECT email.*, ROW_NUMBER() OVER (ORDER BY email.id DESC) AS newest,
        BOOL_OR(email.opened_at IS NOT NULL OR (email.delivered_at IS NOT NULL AND NOT email.returned))
          OVER (ORDER BY email.id ROWS BETWEEN UNBOUNDED PRECEDING AND 1 PRECEDING) AS arrived_before
      FROM (SELECT facts.*,
          -- With copies any bounce counts, whatever the other addresses did. Without, the last word does, and an opened email never came back.
          facts.bad_at IS NOT NULL AND (CARDINALITY(facts.copies) > 0 OR (facts.opened_at IS NULL AND facts.bad_at >= COALESCE(facts.delivered_at, facts.bad_at))) AS returned
        FROM (SELECT delivery.id, delivery.recipient_email, copy.copies,
            COALESCE(events.opened_at, CASE WHEN ${status} IN ('opened', 'clicked') THEN ${status}_at END) AS opened_at,
            COALESCE(events.delivered_at, receipt.delivered_at, CASE WHEN ${status} = 'delivered' THEN ${status}_at END) AS delivered_at,
            COALESCE(events.bad_at, receipt.bounced_at, CASE WHEN ${status} IN ('bounced', 'failed', 'suppressed') THEN ${status}_at END) AS bad_at,
            COALESCE(events.copy_only, FALSE) AS copy_only, STRING_TO_ARRAY(events.named, ',') AS named,
            CASE WHEN 'suppressed' IN (LOWER(events.bad->>'bounceSubType'), REPLACE(events.bad_type, 'email.', ''), ${status}) THEN 'blocked'
              WHEN 'failed' IN (REPLACE(events.bad_type, 'email.', ''), ${status}) THEN 'failed'
              WHEN LOWER(events.bad->>'bounceType') = 'permanent' THEN 'address'
              WHEN LOWER(events.bad->>'bounceType') IN ('transient', 'temporary') THEN 'temporary' ELSE 'unknown' END AS cause
          FROM invoice_email_deliveries delivery
          LEFT JOIN delivery_provider_receipts receipt ON receipt.source = 'invoice' AND receipt.delivery_id = delivery.id AND receipt.organization_id = delivery.organization_id
          CROSS JOIN LATERAL (SELECT COALESCE(ARRAY_AGG(LOWER(item.address)), '{}') AS copies
            FROM JSONB_ARRAY_ELEMENTS_TEXT(CASE JSONB_TYPEOF(delivery.payload->'ccEmails') WHEN 'array' THEN delivery.payload->'ccEmails' ELSE '[]' END) AS item(address)
            WHERE LOWER(item.address) <> LOWER(delivery.recipient_email)) copy
          CROSS JOIN LATERAL (SELECT
              MAX(event_created_at) FILTER (WHERE event_type IN ('email.opened', 'email.clicked')) AS opened_at,
              MAX(event_created_at) FILTER (WHERE event_type = 'email.delivered') AS delivered_at,
              MAX(event_created_at) FILTER (WHERE bad) AS bad_at,
              (ARRAY_AGG(details ORDER BY event_created_at DESC) FILTER (WHERE bad))[1] AS bad,
              (ARRAY_AGG(event_type ORDER BY event_created_at DESC) FILTER (WHERE bad))[1] AS bad_type,
              -- The provider's docs leave open whether "to" is everyone or only the address concerned. Naming only copies is clear either way.
              BOOL_AND(COALESCE(STRING_TO_ARRAY(LOWER(details->>'to'), ',') <@ copy.copies, FALSE)) FILTER (WHERE bad) AS copy_only,
              STRING_AGG(DISTINCT LOWER(details->>'to'), ',') FILTER (WHERE bad) AS named
            FROM (SELECT *, event_type IN ('email.bounced', 'email.failed', 'email.suppressed') AS bad FROM email_webhook_events WHERE external_id = receipt.provider_id) event) events
          WHERE delivery.invoice_id = ${invoice}.id AND delivery.organization_id = ${invoice}.organization_id
        ) facts) email) latest
    WHERE latest.newest = 1 AND latest.returned)`;
}

export const mapInvoiceEmailReturn = (row: InvoiceEmailReturnRow | null | undefined): InvoiceEmailReturn | null => (row ? {
  to: row.to, addresses: row.addresses, cause: row.cause, at: new Date(row.at), reachedCustomer: row.reachedCustomer, arrivedBefore: row.arrivedBefore,
} : null);

const either = (addresses: string[]) => addresses.join(', ').replace(/, ([^,]*)$/, ' or $1');

/** The words for the bell. The invoice's own page says the same with its date. */
export function invoiceEmailReturnNotice(invoiceNumber: string, row: InvoiceEmailReturnRow): { title: string; body: string } {
  if (row.addresses.length > 1) {
    return {
      title: `An address on invoice ${invoiceNumber} came back`,
      body: `It was ${either(row.addresses)}. The mail service doesn't say which.`,
    };
  }
  if (row.cause === 'failed') return { title: `Invoice ${invoiceNumber} was not sent`, body: `The email to ${row.to} could not be sent. The address may be right.` };
  if (row.cause === 'blocked') return { title: `Invoice ${invoiceNumber} was not sent`, body: `The mail service blocks ${row.to}.` };
  return {
    title: `Invoice ${invoiceNumber} came back`,
    body: {
      address: `The mail service can't deliver to ${row.to}.`,
      temporary: `The email to ${row.to} came back. The mail service calls it temporary.`,
      unknown: `The email to ${row.to} came back. The mail service doesn't say why.`,
    }[row.cause],
  };
}
