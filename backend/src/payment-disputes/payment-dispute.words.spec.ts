import { disputeStage, isOver } from './payment-dispute';
import { DisputeFacts, disputeWords } from './payment-dispute.words';

const facts = (changes: Partial<DisputeFacts> = {}): DisputeFacts => ({
  stage: 'dispute', amount: '1250.00', currency: 'USD', reason: 'fraudulent',
  // Six in the morning on January 9 in world time, and still January 8 in Arizona.
  answerBy: new Date('2027-01-09T06:59:00Z'), zone: 'America/Phoenix', invoiceNumber: 'INV-0042', ...changes,
});
const told = (changes?: Partial<DisputeFacts>) => {
  const words = disputeWords(facts(changes));
  return words && Object.fromEntries(Object.entries(words).map(([place, text]) => [place, text && text.replace(/\s/g, ' ')]));
};

describe('What the owner hears about a dispute', () => {
  it('keeps what happened and what to do apart, says only what to do in a notice, and all of it by email', () => {
    const happened = 'The cardholder says they didn’t make this payment, and asked their bank for the money back. Stripe holds it until the bank decides.';
    const deadline = 'Answer in Stripe by January 8 at 11:59 PM, or the money goes back to the cardholder.';
    expect(told()).toEqual({
      title: 'Card payment for INV-0042 disputed', notice: deadline, story: happened, deadline,
      letter: `The card payment of $1,250.00 for INV-0042 is disputed. ${happened} ${deadline}`,
    });
  });

  it('tells a question from a dispute, because the money is still there', () => {
    const deadline = 'Answer in Stripe by January 8 at 11:59 PM, or it can become a dispute.';
    expect(told({ stage: 'inquiry', reason: 'unrecognized' })).toEqual({
      title: 'The bank asks about a card payment for INV-0042', notice: deadline, deadline,
      story: 'The cardholder’s bank asks about the card payment of $1,250.00. The money is still yours. The cardholder doesn’t recognize this payment.',
      letter: 'The cardholder’s bank asks about the card payment of $1,250.00 for INV-0042. The money is still yours. The cardholder doesn’t recognize this payment. ' + deadline,
    });
  });

  it('says that an appeal is open to them and costs something', () => {
    expect(told({ stage: 'appeal' })).toMatchObject({
      title: 'The dispute for INV-0042 can be appealed',
      deadline: 'You can appeal in Stripe until January 8 at 11:59 PM, for a fee.',
      letter: 'The card payment of $1,250.00 for INV-0042 is still disputed. The dispute isn’t over. Stripe holds the money until it is. '
        + 'You can appeal in Stripe until January 8 at 11:59 PM, for a fee.',
    });
  });

  it('asks for nothing when the bank takes no answer, and names no invoice it does not know', () => {
    expect(told({ answerBy: null, reason: null, invoiceNumber: null })).toEqual({
      title: 'Card payment disputed', notice: 'Stripe holds $1,250.00 until the bank decides.', deadline: null,
      story: 'The cardholder asked their bank for the money back. Stripe holds it until the bank decides.',
      letter: 'The card payment of $1,250.00 is disputed. The cardholder asked their bank for the money back. Stripe holds it until the bank decides.',
    });
    expect(told({ stage: 'inquiry', answerBy: null })?.notice).toBe('The money is still yours.');
    expect(told({ stage: 'appeal', answerBy: null })?.notice).toBe('Stripe holds $1,250.00 until the dispute is over.');
  });

  it('says how it ended in one sentence, and writes no email about it', () => {
    expect(told({ stage: 'won' })).toEqual({ title: 'Dispute for INV-0042 won', notice: 'The $1,250.00 stays yours.', story: null, deadline: null, letter: null });
    expect(told({ stage: 'lost' })).toMatchObject({ title: 'Dispute for INV-0042 lost', notice: '$1,250.00 went back to the cardholder and isn’t owed again.', letter: null });
    expect(told({ stage: 'lost', invoiceNumber: null })?.notice).toBe('$1,250.00 went back to the cardholder.');
    expect(told({ stage: 'inquiry_closed' })).toMatchObject({ title: 'The bank’s question for INV-0042 is closed', notice: 'It didn’t become a dispute.' });
    expect(told({ stage: 'prevented' })).toBeNull();
  });

  it('takes a status it does not know for an open dispute, so nothing is booked for it', () => {
    expect(disputeStage('something_new')).toBe('dispute');
    expect(isOver(disputeStage('something_new'))).toBe(false);
    expect(['won', 'lost', 'warning_closed', 'prevented'].every((status) => isOver(disputeStage(status)))).toBe(true);
  });
});
