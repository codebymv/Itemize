/**
 * What a search result or a shared link says about each page that opens without
 * signing in. The app itself renames the tab once it runs (src/lib/pageTitle.ts);
 * crawlers and message previews only read the page as it is sent.
 */
export const SITE = 'https://itemize.cloud';

export const PUBLIC_PAGES = [
  { path: '/register', title: 'Create your account', description: 'Start with the Free plan, or try Solo for 14 days. No card needed.', listed: true },
  { path: '/login', title: 'Sign in', description: 'Sign in to your Itemize workspace.', listed: true },
  { path: '/help', title: 'Help', description: 'How to add clients, send estimates and invoices, and record payments in Itemize.', listed: true },
  { path: '/status', title: 'Status', description: 'Whether Itemize is working right now.', listed: true },
  { path: '/legal/terms', title: 'Terms of Service', description: 'The terms for using Itemize.', listed: true },
  { path: '/legal/privacy', title: 'Privacy Policy', description: 'What Itemize collects, why, and how to have it removed.', listed: true },
  // Sent to one person: the preview says what it is, and search engines are asked to leave it out.
  { path: '/estimate', title: 'Your estimate', description: 'Open this estimate to read it and reply.' },
  { path: '/pay', title: 'Pay your invoice', description: 'Open this page to see what is due and pay by card.' },
  { path: '/invoice/payment/success', title: 'Payment received', description: 'Your payment for this invoice.' },
  { path: '/invoice/payment/cancelled', title: 'Payment not completed', description: 'This invoice has not been paid.' },
  { path: '/invite', title: 'Join an organization', description: 'You have been invited to a workspace on Itemize.' },
  { path: '/shared/list', title: 'Shared list', description: 'A list shared with you from Itemize.' },
  { path: '/shared/note', title: 'Shared note', description: 'A note shared with you from Itemize.' },
  { path: '/shared/whiteboard', title: 'Shared whiteboard', description: 'A whiteboard shared with you from Itemize.' },
  { path: '/shared/wireframe', title: 'Shared wireframe', description: 'A wireframe shared with you from Itemize.' },
  { path: '/shared/vault', title: 'Shared vault', description: 'A vault shared with you from Itemize.' },
  { path: '/sign', title: 'Sign a document', description: 'Open this document to read and sign it.' },
  { path: '/verify-email', title: 'Confirm your email', description: 'Confirm the email address on your Itemize account.' },
  { path: '/forgot-password', title: 'Forgot password', description: 'Get a link to choose a new Itemize password.' },
  { path: '/reset-password', title: 'Choose a new password', description: 'Choose a new password for your Itemize account.' },
  { path: '/recover-account', title: 'Recover your account', description: 'Get back into your Itemize account.' },
];

export const findPublicPage = (pathname) =>
  PUBLIC_PAGES.find(({ path }) => pathname === path || pathname.startsWith(`${path}/`));

const escapeHtml = (text) => text.replace(/[&<>"']/g, (mark) => `&#${mark.charCodeAt(0)};`);

/** The shell with this page's own title, description and address in place of the home page's. */
export function describePage(html, pathname) {
  const page = findPublicPage(pathname);
  if (!page) return html;
  const home = html.match(/<title>([\s\S]*?)<\/title>/)[1];
  const title = escapeHtml(`${page.title} | Itemize`);
  const description = escapeHtml(page.description);
  const address = escapeHtml(SITE + pathname);
  const described = html
    .replace('<html ', `<html data-home-title="${home}" `)
    .replace(/<title>[\s\S]*?<\/title>/, () => `<title>${title}</title>`)
    .replace(/(<meta (?:property|name)="(?:og|twitter):title" content=")[^"]*/g, (_, start) => start + title)
    .replace(/(<meta (?:property|name)="(?:description|(?:og|twitter):description)" content=")[^"]*/g, (_, start) => start + description);
  if (page.listed) {
    return described
      .replace(/(<link rel="canonical" href=")[^"]*/, (_, start) => start + address)
      .replace(/(<meta property="og:url" content=")[^"]*/, (_, start) => start + address);
  }
  // The home page's picture and address would be wrong on something private.
  return described
    .replace(/\s*<(?:link rel="canonical"|meta property="og:(?:url|image[^"]*)"|meta name="twitter:image")[^>]*>/g, '')
    .replace('content="summary_large_image"', 'content="summary"')
    .replace('<meta property="og:type"', '<meta name="robots" content="noindex" />\n    <meta property="og:type"');
}
