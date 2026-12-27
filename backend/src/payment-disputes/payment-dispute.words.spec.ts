import { disputeStage, isOver } from './payment-dispute';
import { DisputeFacts, disputeNotice } from './payment-dispute.words';

const facts = (changes: Partial<DisputeFacts> = {}): DisputeFacts => ({
  stage: 'dispute', amount: '1250.00', currency: 'USD', reason: 'fraudulent',
  // Six in the morning on January 9 in world time, and still January 8 in Arizona.
  answerBy: new Date('2027-01-09T06:59:00Z'), zone: 'America/Phoenix', invoiceNumber: 'INV-0042', ...changes,
});
const said = (changes?: Partial<DisputeFacts>) => {
  const notice = disputeNotice(facts(changes));
  return notice && `${notice.title}. ${notice.body}`.replace(/\s/g, ' ');
};

describe('What the owner hears about a dispute', () => {
  it('says what happened, what the cardholder said, and until when Stripe wants an answer', () => {
    expect(said()).toBe('Card payment for INV-0042 disputed. The card payment of $1,250.00 for INV-0042 is disputed. '
      + 'The cardholder asked their bank for it back, and Stripe has taken the money until the bank decides. '
      + 'The cardholder says they didn’t make this payment. Answer in Stripe by January 8 at 11:59 PM, or the money goes back to the cardholder.');
    expect(said({ stage: 'inquiry', reason: 'general' })).toBe('The bank asks about a card payment for INV-0042. '
      + 'The cardholder’s bank asks about the card payment of $1,250.00 for INV-0042. The money is still yours. '
      + 'Answer in Stripe by January 8 at 11:59 PM, or it can become a dispute.');
    expect(said({ stage: 'appeal' })).toBe('The dispute for INV-0042 can be appealed. '
      + 'The dispute over the card payment of $1,250.00 for INV-0042 isn’t over. '
      + 'You can appeal in Stripe until January 8 at 11:59 PM. Stripe charges a fee for that.');
  });

  it('asks for nothing when the bank takes no answer, and names no invoice it does not know', () => {
    expect(said({ answerBy: null, reason: null, invoiceNumber: null })).toBe('Card payment disputed. '
      + 'The card payment of $1,250.00 is disputed. The cardholder asked their bank for it back, and Stripe has taken the money until the bank decides.');
  });

  it('says how it ended', () => {
    expect(said({ stage: 'won' })).toBe('Dispute for INV-0042 won. The bank decided for you. The card payment of $1,250.00 for INV-0042 stays yours.');
    expect(said({ stage: 'lost' })).toBe('Dispute for INV-0042 lost. The card payment of $1,250.00 for INV-0042 went back to the cardholder. The invoice doesn’t ask for it again.');
    expect(said({ stage: 'inquiry_closed' })).toBe('The bank’s question for INV-0042 is closed. The bank’s question about the card payment of $1,250.00 for INV-0042 is closed without a dispute.');
    expect(said({ stage: 'prevented' })).toBeNull();
  });

  it('takes a status it does not know for an open dispute, so nothing is booked for it', () => {
    expect(disputeStage('something_new')).toBe('dispute');
    expect(isOver(disputeStage('something_new'))).toBe(false);
    expect(['won', 'lost', 'warning_closed', 'prevented'].every((status) => isOver(disputeStage(status)))).toBe(true);
  });
});
