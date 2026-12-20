import { existsSync, readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import ts from 'typescript';
import { findDocsPath } from './docs.controller';
import { HELP_ARTICLES, helpArticle, helpArticles } from './help-corpus';

/**
 * Every file in the documentation tree is one of two things: a customer help
 * article, named in help-corpus.ts and public, or operational and never served.
 *
 * Operational files are recognised here, by the directory they sit in or by
 * name at the top of the tree. A file that is neither fails the first test
 * below, so the person who adds one has to say which it is.
 */
const OPERATIONAL_DIRECTORIES = new Set([
  'API', 'Config', 'Data', 'Dependencies', 'Deploy', 'Implementations', 'Product',
  'Routing', 'Security', 'Stack', 'Tests', 'Version', 'archive',
]);

/** The top of the tree is where help articles live, so a file there is decided by name. */
const OPERATIONAL_FILES = new Set([
  'admin-mfa-implementation-2026-09-14.md',
  'billing-entitlement-audit-2026-09-11.md',
  'billing-follow-up-2026-09-14.md',
  'billing-webhook-canonical-state-2026-09-11.md',
  'contact-quota-audit-2026-09-11.md',
  'delivery-recovery-production-verification-2026-09-12.md',
  'delivery-retry-audit-2026-09-12.md',
  'email-signature-allowance-audit-2026-09-11.md',
  'email-webhook-startup-recovery-2026-09-13.md',
  'estimate-booking-email-hardening-2026-09-13.md',
  'estimate-booking-live-journeys-2026-09-13.md',
  'estimate-review-attempt-fencing-2026-09-13.md',
  'forensic-ux-audit-report.md',
  'getting-started-github.md',
  'held-email-recovery-journey-2026-09-14.md',
  'launch-conformance-audit-2026-09-11.md',
  'launch-evidence-checklist-2026-09-14.md',
  'launch-hardening-2026-09-11.md',
  'marketing-audit-gleam-gap-analysis.md',
  'operational-readiness-review-2026-09-14.md',
  'production-billing-configuration-2026-09-14.md',
  'production-readiness-audit-2026-09-11.md',
  'production-verification-2026-09-13.md',
  'public-stripe-delivery-2026-09-14.md',
  'remaining-email-durable-recovery-2026-09-13.md',
  'remaining-email-journeys-audit-2026-09-13.md',
  'remaining-email-operator-recovery-2026-09-13.md',
  'responsive-conformance-audit-2026-09-11.md',
  'responsive-conformance-plan-2026-09-11.md',
  'responsive-rendered-audit-2026-09-13.md',
  'review-email-live-journey-2026-09-13.md',
  'review-email-polish-2026-09-13.md',
  'run-locally.md',
  'shared-resend-event-classification-2026-09-13.md',
  'stripe-sandbox-billing-verification-2026-09-11.md',
  'studio-checkout-return-journey-2026-09-14.md',
  'terms-of-service.md',
  'transactional-email-webhook-matching-2026-09-12.md',
  'transactional-email-width-audit-2026-09-13.md',
  'whiteboard-shared-journey-2026-09-14.md',
]);

/**
 * Links in a customer article that lead out of the corpus. Each is a dead end
 * for a customer until the article is edited, so a new one is a decision.
 */
const LINKS_OUT_OF_THE_CORPUS = new Set([
  // "Open API in the sidebar": the API folder is operational and is no longer listed or served.
  '!getting-started -> /help/API',
]);

const repositoryRoot = path.resolve(__dirname, '../../..');

/** The tree the endpoint reads, and the source it is synced from when the checkout has one. */
const trees = [...new Set([findDocsPath(), path.join(repositoryRoot, '!docs')])].filter(existsSync);

const filesIn = (directory: string, relative = ''): string[] =>
  readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const entryPath = relative ? `${relative}/${entry.name}` : entry.name;
    return entry.isDirectory() ? filesIn(path.join(directory, entry.name), entryPath) : [entryPath];
  });

const articleFiles = new Set(helpArticles.map((article) => article.fileName));

const decide = (file: string): 'customer' | 'operational' | 'undecided' => {
  const [first, ...rest] = file.split('/');
  if (rest.length === 0) {
    if (articleFiles.has(first)) return 'customer';
    return OPERATIONAL_FILES.has(first) ? 'operational' : 'undecided';
  }
  return OPERATIONAL_DIRECTORIES.has(first) ? 'operational' : 'undecided';
};

describe('customer help corpus', () => {
  it('finds a documentation tree to check', () => {
    expect(trees.length).toBeGreaterThan(0);
    for (const tree of trees) expect(filesIn(tree).length).toBeGreaterThan(HELP_ARTICLES.length);
  });

  it('decides every file in the tree: a customer article or operational', () => {
    const undecided = trees.flatMap((tree) => filesIn(tree)
      .filter((file) => decide(file) === 'undecided')
      .map((file) => `${path.relative(repositoryRoot, tree).replaceAll('\\', '/')}/${file}`));

    if (undecided.length > 0) {
      throw new Error([
        'These files are neither customer help articles nor recognised as operational:',
        ...undecided.map((file) => `  ${file}`),
        'Decide for each. A customer article is added to HELP_ARTICLES in',
        'backend/src/docs/help-corpus.ts and becomes public. Anything else is added to',
        'OPERATIONAL_FILES or OPERATIONAL_DIRECTORIES in this file and is never served.',
      ].join('\n'));
    }
  });

  it('counts no file as both', () => {
    expect([...articleFiles].filter((file) => OPERATIONAL_FILES.has(file))).toEqual([]);
    expect(HELP_ARTICLES.filter((article) => OPERATIONAL_DIRECTORIES.has(article))).toEqual([]);
  });

  it('names each article once, by a plain name at the top of the tree', () => {
    expect(new Set(HELP_ARTICLES).size).toBe(HELP_ARTICLES.length);
    // The help page pins what starts with "!". Nothing in a name can lead into a directory.
    for (const article of HELP_ARTICLES) expect(article).toMatch(/^![a-z0-9]+(?:-[a-z0-9]+)*$/);
  });

  it('keeps every article in the tree it is served from', () => {
    for (const tree of trees) {
      const present = new Set(filesIn(tree));
      expect(helpArticles.filter((article) => !present.has(article.fileName)).map((article) => article.path))
        .toEqual([]);
    }
  });

  it('resolves an article by its exact path, with or without the extension, and nothing else', () => {
    for (const article of helpArticles) {
      expect(helpArticle(article.path)).toBe(article);
      expect(helpArticle(article.fileName)).toBe(article);
      expect(helpArticle(article.path.toUpperCase())).toBeUndefined();
      expect(helpArticle(`${article.fileName}.md`)).toBeUndefined();
      expect(helpArticle(`./${article.path}`)).toBeUndefined();
      expect(helpArticle(`/${article.path}`)).toBeUndefined();
      expect(helpArticle(`${article.path}/`)).toBeUndefined();
      expect(helpArticle(` ${article.path}`)).toBeUndefined();
      expect(helpArticle(article.path.slice(1))).toBeUndefined();
    }
    for (const value of ['', '.md', '!', 'toString', '__proto__', 'constructor', undefined, null, 7, {}, ['!billing']]) {
      expect(helpArticle(value)).toBeUndefined();
    }
  });
});

describe('the help page and the corpus', () => {
  const servicePath = path.join(repositoryRoot, 'frontend/src/services/docsService.ts');

  const source = () => {
    expect(existsSync(servicePath)).toBe(true);
    const text = readFileSync(servicePath, 'utf8');
    return { text, file: ts.createSourceFile(servicePath, text, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS) };
  };

  it('falls back to a section list that is exactly the corpus', () => {
    const { file } = source();
    const constants = new Map<string, string>();
    const paths: string[] = [];
    let folders = 0;

    const visit = (node: ts.Node, inFallback: boolean): void => {
      if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name) && node.initializer
        && ts.isStringLiteralLike(node.initializer)) {
        constants.set(node.name.text, node.initializer.text);
      }
      const here = inFallback || (ts.isMethodDeclaration(node) && node.name.getText(file) === 'getStaticStructure');
      if (here && ts.isPropertyAssignment(node)) {
        const name = node.name.getText(file);
        const value = ts.isStringLiteralLike(node.initializer)
          ? node.initializer.text
          : constants.get(node.initializer.getText(file));
        if (name === 'path') paths.push(value ?? `unresolved: ${node.initializer.getText(file)}`);
        if (name === 'type' && value !== 'file') folders += 1;
        if (name === 'children') folders += 1;
      }
      ts.forEachChild(node, (child) => visit(child, here));
    };
    visit(file, false);

    expect(folders).toBe(0);
    expect([...paths].sort()).toEqual([...HELP_ARTICLES].sort());
  });

  it('names no help section and no help link outside the corpus', () => {
    const { text } = source();
    const sections = [...text.matchAll(/(['"`])(![A-Za-z0-9-]+)\1/g)].map((match) => match[2]);
    const links = [...text.matchAll(/\/help\/([^)\s'"`$]+)/g)].map((match) => match[1]);

    expect(sections.length).toBeGreaterThan(0);
    expect(links.length).toBeGreaterThan(0);
    expect([...new Set([...sections, ...links])].filter((name) => !helpArticle(name))).toEqual([]);
  });
});

describe('links in the customer articles', () => {
  const targetsIn = (markdown: string): string[] => [
    // [text](target) and ![alt](target), with an optional title
    ...[...markdown.matchAll(/!?\[[^\]]*\]\(\s*<?([^)\s>]+)>?[^)]*\)/g)].map((match) => match[1]),
    // [label]: target
    ...[...markdown.matchAll(/^\s*\[[^\]]+\]:\s*<?(\S+?)>?\s*$/gm)].map((match) => match[1]),
    // raw HTML
    ...[...markdown.matchAll(/\b(?:href|src)\s*=\s*["']([^"']+)["']/gi)].map((match) => match[1]),
  ];

  /** Another site, another page of the app and an anchor in the same article are not documents of the tree. */
  const pointsIntoTheTree = (target: string): boolean =>
    !/^(?:[a-z][a-z0-9+.-]*:|\/\/|#)/i.test(target) && (!target.startsWith('/') || /^\/(?:help|docs)(?:\/|$)/.test(target));

  const insideTheCorpus = (target: string): boolean => {
    const help = /^\/help\/([^?#]+)/.exec(target);
    if (!help) return false;
    try {
      return Boolean(helpArticle(decodeURIComponent(help[1])));
    } catch {
      return false;
    }
  };

  it('lead to other articles of the corpus, apart from the ones already recorded', () => {
    const served = findDocsPath();
    const leaving = helpArticles.flatMap((article) => {
      const markdown = readFileSync(path.join(served, article.fileName), 'utf8');
      return targetsIn(markdown)
        .filter((target) => pointsIntoTheTree(target) && !insideTheCorpus(target))
        .map((target) => `${article.path} -> ${target}`);
    });

    expect([...new Set(leaving)].filter((link) => !LINKS_OUT_OF_THE_CORPUS.has(link))).toEqual([]);
  });

  it('are read from articles that do link to each other', () => {
    const served = findDocsPath();
    const all = helpArticles.flatMap((article) =>
      targetsIn(readFileSync(path.join(served, article.fileName), 'utf8')));
    expect(all.filter(insideTheCorpus).length).toBeGreaterThan(5);
  });
});
