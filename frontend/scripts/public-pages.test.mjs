import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { pageTitle } from '../src/lib/pageTitle';
import { PUBLIC_PAGES, SITE, describePage } from './public-pages.mjs';

const shell = readFileSync('index.html', 'utf8');
const read = (html) => new DOMParser().parseFromString(html, 'text/html');
const meta = (doc, key) => doc.querySelector(`meta[name="${key}"],meta[property="${key}"]`)?.getAttribute('content');

describe('what each public page says before the app runs', () => {
  it.each(PUBLIC_PAGES)('names $path as the app does', ({ path, title }) => {
    expect(pageTitle(path) ?? pageTitle(`${path}/sample`)).toBe(title);
  });

  it('gives a listed page its own title, description and address', () => {
    const doc = read(describePage(shell, '/help/estimates'));
    expect(doc.title).toBe('Help | Itemize');
    for (const key of ['og:title', 'twitter:title']) expect(meta(doc, key)).toBe(doc.title);
    for (const key of ['description', 'og:description', 'twitter:description']) expect(meta(doc, key)).toContain('estimates and invoices');
    expect(doc.querySelector('link[rel="canonical"]').href).toBe(`${SITE}/help/estimates`);
    expect(meta(doc, 'og:url')).toBe(`${SITE}/help/estimates`);
    expect(meta(doc, 'robots')).toBeUndefined();
    expect(doc.documentElement.dataset.homeTitle).toBe(read(shell).title);
  });

  it('keeps a private link out of search and never repeats its address', () => {
    const html = describePage(shell, '/estimate/secret-token');
    const doc = read(html);
    expect(doc.title).toBe('Your estimate | Itemize');
    expect(meta(doc, 'robots')).toBe('noindex');
    expect(meta(doc, 'og:image')).toBeUndefined();
    expect(html).not.toContain('secret-token');
  });

  it('cannot be made to write markup from the address', () => {
    expect(describePage(shell, '/help/"><script>x</script>')).not.toContain('<script>x');
  });

  it('leaves the home page as it is written', () => {
    expect(describePage(shell, '/home')).toBe(shell);
  });

  it('lists exactly the pages open to search in the sitemap', () => {
    const listed = [...readFileSync('public/sitemap.xml', 'utf8').matchAll(/<loc>([^<]+)<\/loc>/g)].map(([, url]) => url);
    expect(listed).toEqual([`${SITE}/home`, ...PUBLIC_PAGES.filter((page) => page.listed).map((page) => SITE + page.path)]);
    expect(readFileSync('public/robots.txt', 'utf8')).toContain(`Sitemap: ${SITE}/sitemap.xml`);
  });
});
