/**
 * The time zone a device names at sign-up, or null when nothing can be built on it. It only
 * ever fills in a setting, so a bad one is dropped and never stops a sign-up.
 *
 * "UTC" is dropped too. Browsers that hide where they are say so, and with it an invoice
 * would turn late at 5 PM in Arizona. Nobody's own clock is lost: London is "Europe/London".
 */
export function deviceTimeZone(value: unknown): string | null {
  const zone = typeof value === 'string' ? value.trim() : '';
  if (zone.length > 64 || !/^[A-Za-z_]+\/[A-Za-z0-9_+/-]+$/.test(zone) || /^etc\//i.test(zone)) return null;
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: zone }).format();
    return zone;
  } catch {
    return null;
  }
}
