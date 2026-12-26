import { describe, expect, it } from 'vitest';
import type { InvoiceEmailReturn } from '@/services/invoicesApi';
import { addressRuledOut, customerMayMiss, returnLabel, returnStory } from './emailReturn';

const mail = (over: Partial<InvoiceEmailReturn> = {}): InvoiceEmailReturn => ({
  to: 'greg@example.com', addresses: ['greg@example.com'], cause: 'address', at: '2026-12-20T15:00:00Z',
  reached_customer: false, arrived_before: false, ...over,
});
const both = ['greg@example.com', 'books@example.com'];

describe('words for an invoice email that came back', () => {
  it.each([
    ['address', 'Email came back', "The email to greg@example.com came back on Dec 20. The mail service can't deliver to that address."],
    ['temporary', 'Email came back', 'The email to greg@example.com came back on Dec 20. The mail service calls it temporary, so the address may be right.'],
    ['unknown', 'Email came back', "The email to greg@example.com came back on Dec 20. The mail service doesn't say why."],
    ['failed', 'Email not sent', 'The email to greg@example.com could not be sent on Dec 20. The address may be right.'],
    ['blocked', 'Email blocked', "The email to greg@example.com didn't go out on Dec 20. The mail service blocks that address."],
  ] as const)('says what is known for %s', (cause, label, story) => {
    expect(returnLabel(mail({ cause }))).toBe(label);
    expect(returnStory(mail({ cause }))).toBe(story);
  });

  it('names every address when the mail service does not say which one', () => {
    const several = mail({ addresses: both });
    expect(returnLabel(several)).toBe('An address came back');
    expect(returnStory(several)).toBe("An address on the last email came back on Dec 20: greg@example.com or books@example.com. The mail service doesn't say which.");
    expect(addressRuledOut(several, 'greg@example.com')).toBe(false);
  });

  it('does not worry the owner about a copy, or about an email that was opened', () => {
    const copy = mail({ addresses: ['books@example.com'], reached_customer: true });
    expect(customerMayMiss(copy)).toBe(false);
    expect(returnStory(copy)).toBe('The copy to books@example.com came back on Dec 20.');
    expect(returnStory(mail({ addresses: both, reached_customer: true }))).toBe('The email was opened, and an address on it came back on Dec 20: greg@example.com or books@example.com.');
    expect(customerMayMiss(undefined)).toBe(false);
  });

  it('says so when an earlier email did arrive', () => {
    const reminder = mail({ cause: 'temporary', arrived_before: true });
    expect(returnLabel(reminder)).toBe('Last email came back');
    expect(returnStory(reminder)).toMatch(/An earlier email was delivered\.$/);
  });

  it('rules out the same address only when the mail service did', () => {
    expect(addressRuledOut(mail(), ' Greg@Example.com ')).toBe(true);
    expect(addressRuledOut(mail({ cause: 'blocked' }), 'greg@example.com')).toBe(true);
    expect(addressRuledOut(mail({ cause: 'temporary' }), 'greg@example.com')).toBe(false);
    expect(addressRuledOut(mail(), 'greg.nolan@example.com')).toBe(false);
  });
});
