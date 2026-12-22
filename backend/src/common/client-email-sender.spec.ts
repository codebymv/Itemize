import { clientEmailSender, senderName } from './client-email-sender';
import { senderMailbox } from '../email-webhooks/other-app-email-policy';

describe('client email sender', () => {
  it.each([
    ['Northside Plumbing', 'Northside Plumbing'],
    ["O'Brien & Sons", "O'Brien & Sons"],
    ['O’Brien – Roofing', "O'Brien - Roofing"],
    ['Café Noël', 'Cafe Noel'],
    ['Łukasz Møller Straße', 'Lukasz Moller Strasse'],
    ['Smith, Jones (Leeds) Ltd.', 'Smith Jones Leeds Ltd'],
    ['A.B.C. Services, Inc.', 'ABC Services Inc'],
    ['"Best" Cleaners?yes', 'Best Cleaners yes'],
    ['billing@bank.example', 'billing bank example'],
    ['Evil\r\nBcc: someone', 'Evil Bcc someone'],
    ['Ada <ada@example.com>', 'Ada ada example com'],
    ['  Two   spaces  ', 'Two spaces'],
    ['24/7 Locksmiths ⚡', '24 7 Locksmiths'],
  ])('shows %j as %j', (name, shown) => {
    expect(senderName(name)).toBe(shown);
    expect(clientEmailSender(name, 'Itemize <noreply@itemize.example>')).toBe(`${shown} <noreply@itemize.example>`);
  });

  it.each([null, undefined, '', '   ', '...', '東京デザイン', 'Студия 24', 42])('keeps the usual sender for %j', (name) => {
    expect(clientEmailSender(name, 'Itemize <noreply@itemize.example>')).toBe('Itemize <noreply@itemize.example>');
  });

  it('shortens a long name at a word', () => {
    const shown = senderName(`${'Very '.repeat(20)}Long Name`)!;
    expect(shown.length).toBeLessThanOrEqual(70);
    expect(shown).toMatch(/Very$/);
    expect(senderName('x'.repeat(300))).toHaveLength(70);
  });

  it('keeps the verified address, whichever way it is written, and never a second one', () => {
    expect(clientEmailSender('Ada', 'noreply@itemize.example')).toBe('Ada <noreply@itemize.example>');
    expect(clientEmailSender('Ada', 'not an address')).toBe('not an address');
    expect(clientEmailSender('Ada', undefined)).toBe('Ada <noreply@itemize.cloud>');
    expect(senderMailbox(clientEmailSender('Ada <x@y.example>', 'Itemize <noreply@itemize.example>')))
      .toBe('noreply@itemize.example');
  });
});
