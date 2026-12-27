import { DisputeStage, whatTheySaid } from './payment-dispute';

export type DisputeFacts = {
  stage: DisputeStage;
  amount: string;
  currency: string;
  reason: string | null;
  answerBy: Date | null;
  /** The business's own time zone. */
  zone: string;
  invoiceNumber: string | null;
};

const money = (amount: string, currency: string): string =>
  new Intl.NumberFormat('en-US', { style: 'currency', currency }).format(Number(amount));

/** With the time, because Stripe counts to the minute and the day alone would promise the evening. */
const until = (moment: Date, timeZone: string): string => new Intl.DateTimeFormat('en-US', {
  month: 'long', day: 'numeric', hour: 'numeric', minute: '2-digit', timeZone,
}).format(moment);

/** What the owner is told, in the app and by email. Null when there is nothing they need to know. */
export function disputeNotice(facts: DisputeFacts): { title: string; body: string } | null {
  const amount = money(facts.amount, facts.currency);
  const invoice = facts.invoiceNumber ? ` for ${facts.invoiceNumber}` : '';
  const payment = `The card payment of ${amount}${invoice}`;
  const day = facts.answerBy && until(facts.answerBy, facts.zone);
  const said = whatTheySaid(facts.reason);
  const sentences = (...parts: (string | null | false)[]) => parts.filter(Boolean).join(' ');
  switch (facts.stage) {
    case 'inquiry':
      return {
        title: `The bank asks about a card payment${invoice}`,
        body: sentences(
          `The cardholder’s bank asks about the card payment of ${amount}${invoice}. The money is still yours.`, said,
          day && `Answer in Stripe by ${day}, or it can become a dispute.`,
        ),
      };
    case 'dispute':
      return {
        title: `Card payment${invoice} disputed`,
        body: sentences(
          `${payment} is disputed. The cardholder asked their bank for it back, and Stripe has taken the money until the bank decides.`, said,
          day && `Answer in Stripe by ${day}, or the money goes back to the cardholder.`,
        ),
      };
    case 'appeal':
      return {
        title: `The dispute${invoice} can be appealed`,
        body: sentences(
          `The dispute over the card payment of ${amount}${invoice} isn’t over.`,
          day && `You can appeal in Stripe until ${day}. Stripe charges a fee for that.`,
        ),
      };
    case 'won':
      return { title: `Dispute${invoice} won`, body: `The bank decided for you. ${payment} stays yours.` };
    case 'lost':
      return {
        title: `Dispute${invoice} lost`,
        body: `${payment} went back to the cardholder.${facts.invoiceNumber ? ' The invoice doesn’t ask for it again.' : ''}`,
      };
    case 'inquiry_closed':
      return {
        title: `The bank’s question${invoice} is closed`,
        body: `The bank’s question about the card payment of ${amount}${invoice} is closed without a dispute.`,
      };
    default:
      return null;
  }
}
