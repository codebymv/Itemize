import { Capability } from './capabilities';
import { defaultSet, describeEnvironment } from './policy';

const described: Partial<Record<Capability, string>> = {
  crm: 'client contacts and follow-up tasks',
  estimates: 'estimates and a record of their approval',
  invoices: 'invoices with a PDF',
  manualPayments: 'a record of payments received',
  private: 'private lists and notes',
  pipeline: 'a deal pipeline',
  analytics: 'reports',
  sharing: 'read-only share links',
  pages: 'landing pages',
};

/**
 * The product facts the public assistant may state: only what anyone who
 * signs up can use, and what buying a plan adds. Pilots are opened one
 * workspace at a time, so they are never described. Undefined when nothing is
 * fenced.
 */
export function publicOffer(): string | undefined {
  const offered = defaultSet();
  if (offered === undefined) return undefined;
  const tools = offered.map((capability) => described[capability]).filter((phrase): phrase is string => Boolean(phrase));
  const scope = tools.length
    ? `Anyone who signs up can use ${tools.join(', ')}.`
    : 'New workspaces are opened by the Itemize team.';
  const sold = new Set(describeEnvironment().pilots.filter((pilot) => pilot.selfServe && pilot.ready).map((pilot) => pilot.capability));
  const extras = [
    sold.has('estimateDelivery') && 'emailing estimates to clients',
    sold.has('invoiceDelivery') && 'emailing invoices to clients',
    sold.has('team') && 'team members on the Studio plan',
  ].filter((phrase): phrase is string => Boolean(phrase));
  const plans = sold.has('checkout')
    ? ` Anyone can buy a plan in Settings without talking to anyone.${extras.length ? ` A paid plan adds ${extras.join(', ')}.` : ''}`
    : '';
  return `Itemize is a workspace for a service business. ${scope}${plans} Any other tool is not generally available, so do not describe or promise one.`;
}
