const MAIN = 'https://itemize.cloud';

/** Sign-in and saved data belong to the main address, so www only forwards there. */
export function mainAddress(host, urlPath) {
  if ((host || '').toLowerCase().split(':')[0] !== 'www.itemize.cloud') return null;
  // Joined as text: `new URL('//evil.example', MAIN)` would leave the site.
  return MAIN + (urlPath.startsWith('/') ? urlPath : '/');
}
