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

export type DisputeWords = {
  title: string;
  /** Under the title in the app's notices, which have a line or two each. */
  notice: string;
  /** What happened, for a page that shows the amount already. Only while it is open. */
  story: string | null;
  /** What to do in Stripe, and by when. Only while Stripe waits for an answer. */
  deadline: string | null;
  /** All of it, for the email. */
  letter: string | null;
};

/** What the owner is told, in the app and by email. Null when there is nothing they need to know. */
export function disputeWords(facts: DisputeFacts): DisputeWords | null {
  const amount = money(facts.amount, facts.currency);
  const invoice = facts.invoiceNumber ? ` for ${facts.invoiceNumber}` : '';
  const day = facts.answerBy && until(facts.answerBy, facts.zone);
  const said = whatTheySaid(facts.reason);
  const open = (title: string, words: { asked: string; story: string; calm: string }, deadline: string | null): DisputeWords => ({
    title,
    notice: deadline ?? words.calm,
    story: words.story,
    deadline,
    letter: [words.asked, deadline].filter(Boolean).join(' '),
  });
  const over = (title: string, notice: string): DisputeWords => ({ title, notice, story: null, deadline: null, letter: null });
  switch (facts.stage) {
    case 'inquiry': {
      const story = (which: string) => [
        `The cardholder’s bank asks about the card payment of ${amount}${which}. The money is still yours.`, said && `${said}.`,
      ].filter(Boolean).join(' ');
      return open(
        `The bank asks about a card payment${invoice}`,
        { asked: story(invoice), story: story(''), calm: 'The money is still yours.' },
        day && `Answer in Stripe by ${day}, or it can become a dispute.`,
      );
    }
    case 'dispute': {
      const story = `${said ? `${said}, and` : 'The cardholder'} asked their bank for the money back. Stripe holds it until the bank decides.`;
      return open(
        `Card payment${invoice} disputed`,
        { asked: `The card payment of ${amount}${invoice} is disputed. ${story}`, story, calm: `Stripe holds ${amount} until the bank decides.` },
        day && `Answer in Stripe by ${day}, or the money goes back to the cardholder.`,
      );
    }
    case 'appeal': {
      const story = 'The dispute isn’t over. Stripe holds the money until it is.';
      return open(
        `The dispute${invoice} can be appealed`,
        { asked: `The card payment of ${amount}${invoice} is still disputed. ${story}`, story, calm: `Stripe holds ${amount} until the dispute is over.` },
        day && `You can appeal in Stripe until ${day}, for a fee.`,
      );
    }
    case 'won':
      return over(`Dispute${invoice} won`, `The ${amount} stays yours.`);
    case 'lost':
      return over(`Dispute${invoice} lost`, `${amount} went back to the cardholder${facts.invoiceNumber ? ' and isn’t owed again' : ''}.`);
    case 'inquiry_closed':
      return over(`The bank’s question${invoice} is closed`, 'It didn’t become a dispute.');
    default:
      return null;
  }
}
