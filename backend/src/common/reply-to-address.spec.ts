import { replyToAddress } from './reply-to-address';

describe('replyToAddress', () => {
  it('uses the first usable address', () => {
    expect(replyToAddress(' studio@example.com ')).toBe('studio@example.com');
    expect(replyToAddress(null, '', 'first.last+jobs@mail.example.co.uk')).toBe('first.last+jobs@mail.example.co.uk');
    expect(replyToAddress('not an address', 'studio@example.com')).toBe('studio@example.com');
  });

  it.each([
    undefined, null, 7, '', 'studio', 'studio@example', 'studio@@example.com', 'studio@example..com',
    '.studio@example.com', 'a@example.com, b@example.com', 'Studio <studio@example.com>',
    'studio@example.com\r\nBcc: other@example.com', `${'a'.repeat(250)}@example.com`,
  ])('leaves out %p', (value) => {
    expect(replyToAddress(value)).toBeUndefined();
  });
});
