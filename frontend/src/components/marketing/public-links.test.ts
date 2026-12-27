import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const SRC = resolve(__dirname, '../..');
const PUBLIC = resolve(SRC, '../public');
const HELP = resolve(SRC, '../../!docs');

const read = (file: string) => readFileSync(file, 'utf8');
const pages = (folder: string): string[] => readdirSync(folder, { withFileTypes: true }).flatMap((entry) => {
  const path = join(folder, entry.name);
  if (entry.isDirectory()) return pages(path);
  return /\.tsx?$/.test(entry.name) && !entry.name.includes('.test.') ? [path] : [];
});

/** The header, the footer and every page a visitor can read without an account. */
const files = [...['components/marketing', 'pages/home', 'pages/legal'].flatMap((folder) => pages(join(SRC, folder))), join(SRC, 'pages/Home.tsx')];
const source = files.map(read).join('\n');

const routes = [...read(join(SRC, 'App.tsx')).matchAll(/<Route\s+path="([^"]+)"/g)]
  .map(([, path]) => new RegExp(`^${path.replace(/:[^/]+/g, '[^/]+').replace('*', '.*')}$`));

const places = [...new Set([...source.matchAll(/(['"`])(\/(?:[a-z!][^'"`\s$]*)?)\1/gi)].map(([, , place]) => place))].sort();
// The route "/help/*" is a pattern and no link to an article.
const helpLinks = [...new Set(pages(SRC).flatMap((file) =>
  [...read(file).matchAll(/['"`]\/help\/([^'"`\s$?#*]+)/g)].map(([, article]) => article)))].sort();
const sections = [...read(join(SRC, 'components/marketing/LandingNav.tsx')).matchAll(/\{ id: '([^']+)'/g)].map(([, id]) => id);

describe('the links of the public pages', () => {
  it('finds them, so that an empty list never counts as a good one', () => {
    expect(places).toEqual(expect.arrayContaining(['/help', '/legal/privacy', '/legal/terms', '/login', '/status']));
    expect(helpLinks).toContain('!billing');
    expect(sections).toContain('pricing');
  });

  it.each(places)('leads to a page or a file that exists: %s', (place) => {
    const [path] = place.split(/[?#]/);
    expect(routes.some((route) => route.test(path)) || existsSync(join(PUBLIC, path))).toBe(true);
  });

  // The help route takes any address, so the article itself has to be there. Only those that start with ! are served.
  it.each(helpLinks)('opens a help article that is served: %s', (article) => {
    expect(article.startsWith('!') && existsSync(join(HELP, `${article}.md`))).toBe(true);
  });

  it.each(sections)('jumps to a section of the homepage: %s', (id) => {
    expect(source).toContain(`id="${id}"`);
  });
});
