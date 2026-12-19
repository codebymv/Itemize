import { Capability } from './capabilities';
import { defaultSet } from './policy';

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
 * signs up can use. Pilots are opened one workspace at a time, so they are
 * never described. Undefined when nothing is fenced.
 */
export function publicOffer(): string | undefined {
  const offered = defaultSet();
  if (offered === undefined) return undefined;
  const tools = offered.map((capability) => described[capability]).filter((phrase): phrase is string => Boolean(phrase));
  const scope = tools.length
    ? `Anyone who signs up can use ${tools.join(', ')}.`
    : 'New workspaces are opened by the Itemize team.';
  return `Itemize is a workspace for a service business. ${scope} Any other tool is opened one workspace at a time by the Itemize team, so do not describe or promise one.`;
}
