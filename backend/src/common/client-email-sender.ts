const DEFAULT_SENDER = 'Itemize <noreply@itemize.cloud>';
const MAX_NAME = 70;

/**
 * A business name the mail provider will take as a sender name. It refuses the
 * whole message over double quotes and some other punctuation, so accents are
 * folded and only plain characters stay. A name with letters this alphabet
 * lacks gives null, since half a name would be worse than the usual sender.
 */
export const senderName = (value: unknown): string | null => {
  if (typeof value !== 'string') return null;
  const folded = value.normalize('NFKD').replace(/\p{M}+/gu, '')
    .replace(/[‘’ʼ]/g, "'").replace(/[‐-―]/g, '-')
    .replace(/ß/g, 'ss').replace(/[øØ]/g, (o) => (o === 'ø' ? 'o' : 'O'))
    .replace(/[łŁ]/g, (l) => (l === 'ł' ? 'l' : 'L')).replace(/[æÆ]/g, (a) => (a === 'æ' ? 'ae' : 'AE'));
  if (/[^\P{L}A-Za-z]/u.test(folded)) return null;
  const plain = folded
    // Initials and endings close up: A.B.C. Inc. becomes ABC Inc.
    .replace(/(?<=\b[A-Za-z])\.|\.(?=\s|$)/g, '')
    .replace(/[^A-Za-z0-9&'+!-]+/g, ' ').trim();
  if (!/[A-Za-z0-9]/.test(plain)) return null;
  return plain.length <= MAX_NAME ? plain : plain.slice(0, MAX_NAME + 1).replace(/\s+\S*$/, '').slice(0, MAX_NAME);
};

/**
 * Who a client sees an estimate or invoice come from: the business by name, at
 * the app's own verified address.
 */
export const clientEmailSender = (businessName?: unknown, configured = process.env.EMAIL_FROM): string => {
  const sender = configured?.trim() || DEFAULT_SENDER;
  const name = senderName(businessName);
  const mailbox = /<([^<>\s]+@[^<>\s]+)>$/.exec(sender)?.[1] ?? (/^[^<>\s]+@[^<>\s]+$/.test(sender) ? sender : null);
  return name && mailbox ? `${name} <${mailbox}>` : sender;
};
