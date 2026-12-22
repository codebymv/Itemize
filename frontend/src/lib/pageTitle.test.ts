import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { matchPath } from 'react-router-dom';
import { describe, expect, it } from 'vitest';

import { PAGE_TITLES, pageTitle } from './pageTitle';

const APP = readFileSync(join(process.cwd(), 'src/App.tsx'), 'utf8');

// Addresses that render a page of their own, not a redirect. The home page keeps the title in index.html.
const pages = [...APP.matchAll(/<Route path="([^"]+)" element=\{(.*?)\} \/>/g)]
  .filter(([, , element]) => !/Redirect|<Navigate|<NotFound|<Home /.test(element))
  .map(([, path]) => path);

describe('page titles', () => {
  it('reads every page from the router', () => {
    expect(pages.length).toBeGreaterThan(60);
  });

  it.each(pages)('names %s', path => {
    const address = path.replace(/:\w+/g, 'sample').replace('*', 'sample');
    const own = PAGE_TITLES.find(([pattern]) => pattern === path);
    expect(own, `${path} has no title in lib/pageTitle.ts`).toBeDefined();
    expect(pageTitle(address)).toBe(own?.[1]);
  });

  it('leaves the home page and unknown addresses to the default title', () => {
    expect(pageTitle('/home')).toBeNull();
    expect(pageTitle('/nowhere')).toBeNull();
  });

  it('has no title that an earlier pattern hides', () => {
    for (const [index, [path]] of PAGE_TITLES.entries()) {
      const address = path.replace(/:\w+/g, 'sample').replace('*', 'sample');
      expect(PAGE_TITLES.findIndex(([pattern]) => matchPath(pattern, address)), path).toBe(index);
    }
  });
});
