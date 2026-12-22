const LABEL = '[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?';
const ATOM = "[A-Za-z0-9!#$%&'*+/=?^_`{|}~-]+";
const ADDRESS = new RegExp(`^${ATOM}(?:\\.${ATOM})*@${LABEL}(?:\\.${LABEL})+$`);

/**
 * Where a client's reply should go. The mail provider refuses a whole message
 * over one malformed address, so anything doubtful is left out instead.
 */
export const replyToAddress = (...candidates: unknown[]): string | undefined => {
  for (const candidate of candidates) {
    const address = typeof candidate === 'string' ? candidate.trim() : '';
    if (address.length <= 254 && ADDRESS.test(address)) return address;
  }
  return undefined;
};
