import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import request from 'supertest';
import { DocsController, findDocsPath } from './docs.controller';
import { DocsModule } from './docs.module';
import { HELP_ARTICLES, helpArticles } from './help-corpus';
// The module object itself, so a spy sees the calls the controller makes.
import fsPromises = require('node:fs/promises');

type Entry = { name: string; path: string; type: string; excerpt?: string | null; _rawName?: string };

const tree = findDocsPath();

const filesIn = (directory: string, relative = ''): string[] =>
  readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const entryPath = relative ? `${relative}/${entry.name}` : entry.name;
    return entry.isDirectory() ? filesIn(path.join(directory, entry.name), entryPath) : [entryPath];
  });

const articleFiles = new Set(helpArticles.map((article) => article.fileName));
const articlePaths = new Set<string>(HELP_ARTICLES);
const everyFile = filesIn(tree);
/** Everything in the tree that is not a customer article: the operational documents. */
const otherFiles = everyFile.filter((file) => !articleFiles.has(file));
const read = (file: string): string => readFileSync(path.join(tree, file), 'utf8');
const articleText = new Map(helpArticles.map((article) => [article.path, read(article.fileName)]));

const notFound = (requested: string) => ({ error: 'Document not found', path: requested });

/** For the tests that make a request or more for every file in the tree. */
const WHOLE_TREE = 120_000;

describe('help endpoint', () => {
  let app: INestApplication;
  const http = () => request(app.getHttpServer());
  const content = (requested: string) => http().get('/docs/content').query({ path: requested });
  /** The query exactly as written, for forms a client library would not produce. */
  const rawContent = (query: string) => http().get(`/docs/content?${query}`);
  const search = (term: string) => http().get('/docs/search').query({ q: term });

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({ imports: [DocsModule] }).compile();
    app = moduleRef.createNestApplication({ logger: false });
    // Listening once keeps the hundreds of requests below from each binding a port of their own.
    await app.listen(0, '127.0.0.1');
  });

  afterAll(async () => {
    await app.close();
  });

  it('reads a tree that holds the corpus and operational documents beside it', () => {
    expect(everyFile.filter((file) => articleFiles.has(file)).length).toBe(HELP_ARTICLES.length);
    expect(otherFiles.length).toBeGreaterThan(100);
    expect(otherFiles.some((file) => !file.endsWith('.md'))).toBe(true);
  });

  describe('content', () => {
    it.each(helpArticles.map((article) => [article.path, article.fileName]))(
      'serves %s, with or without the extension',
      async (articlePath, fileName) => {
        const stats = statSync(path.join(tree, fileName));
        for (const requested of [articlePath, fileName]) {
          const response = await content(requested).expect(200);
          expect(response.body).toEqual({
            content: read(fileName),
            path: requested,
            lastModified: stats.mtime.toISOString(),
            size: stats.size,
          });
        }
      },
    );

    it('serves an article however its exact name is encoded', async () => {
      for (const query of ['path=!billing', 'path=%21billing', 'path=%21%62illing', 'path=%21billing%2Emd']) {
        const response = await rawContent(query).expect(200);
        expect(response.body.content).toBe(articleText.get('!billing'));
      }
    });

    it('refuses every other file in the tree by its path', async () => {
      const served: string[] = [];
      let requests = 0;
      for (const file of otherFiles) {
        const forms = new Set([file, file.replace(/\.md$/, ''), `${file}.md`, file.replace(/\.[^./]+$/, '')]);
        for (const requested of forms) {
          const response = await content(requested);
          requests += 1;
          if (response.status !== 404 || 'content' in response.body) served.push(requested);
          else expect(response.body).toEqual(notFound(requested));
        }
      }
      expect(requests).toBeGreaterThan(otherFiles.length * 2);
      expect(served).toEqual([]);
    }, WHOLE_TREE);

    it('answers for a refused document as it does for one that does not exist', async () => {
      const refused = 'API/api-overview';
      const missing = 'API/api-overvlew';
      expect(otherFiles).toContain(`${refused}.md`);
      expect(everyFile).not.toContain(`${missing}.md`);

      const [a, b] = [await content(refused), await content(missing)];
      expect(a.status).toBe(404);
      expect(b.status).toBe(a.status);
      expect(a.body).toEqual(notFound(refused));
      expect(b.body).toEqual(notFound(missing));
      expect(Object.keys(b.headers).sort()).toEqual(Object.keys(a.headers).sort());
      expect(b.headers['content-type']).toBe(a.headers['content-type']);
      expect(b.headers['content-length']).toBe(a.headers['content-length']);
    });

    it('does not ask the file system about a document outside the corpus', async () => {
      const calls: string[] = [];
      const target = fsPromises as unknown as Record<string, (...args: unknown[]) => unknown>;
      const spies = ['access', 'lstat', 'open', 'opendir', 'readdir', 'readFile', 'realpath', 'stat'].map((name) => {
        const original = target[name];
        return jest.spyOn(target, name).mockImplementation((...args: unknown[]) => {
          calls.push(`${name} ${String(args[0])}`);
          return original.apply(fsPromises, args);
        });
      });
      try {
        for (const requested of ['API/api-overview', 'API/api-overview.md', 'Security/security-overview', 'no-such-document',
          '../docs/!billing', '!billing/../!invoices', 'terms-of-service']) {
          await content(requested).expect(404);
        }
        expect(calls).toEqual([]);

        await content('!billing').expect(200);
        expect(calls.length).toBeGreaterThan(0);
      } finally {
        spies.forEach((spy) => spy.mockRestore());
      }
    });

    it('normalises nothing, so a path that only resolves to an article is unknown', async () => {
      for (const requested of [
        './!billing', '/!billing', '!billing/', '!billing/.', 'x/../!billing', '!invoices/../!billing', '../docs/!billing',
        '!billing.md/', '!billing.md.md', '!billing.MD', '!BILLING', '!Billing', '!billing.', '!billing.md.', '!billing ',
        ' !billing', '!billing.md ', '!billing.md::$DATA', '!billing::$DATA', '!BILLI~1.MD', 'billing', '!!billing',
        '!billing\u0000', '!billing\u0000.md', '!billing.md\u0000', '!billing\n', '\uFF01billing', '!billing.markdown',
        '!billing.txt', '!billing.json', '!billing.md.bak', '!billing.md~', path.join(tree, '!billing.md'),
        `file://${path.join(tree, '!billing.md').replaceAll('\\', '/')}`,
      ]) {
        const response = await content(requested);
        expect([requested, response.status]).toEqual([requested, 404]);
        expect(response.body).toEqual(notFound(requested));
      }
    });

    it('refuses traversal, separators, casing and extensions aimed at an operational document', async () => {
      const absolute = path.join(tree, 'API', 'api-overview.md');
      for (const requested of [
        '../docs/API/api-overview', '../../backend/docs/API/api-overview', '../!docs/API/api-overview',
        '!billing/../API/api-overview', '!billing.md/../API/api-overview.md', 'x/../API/api-overview',
        './API/api-overview', '/API/api-overview', '//API/api-overview', 'API//api-overview', 'API/./api-overview',
        'API/contracts/../api-overview', 'API\\api-overview', '..\\docs\\API\\api-overview', '.\\API\\api-overview',
        absolute, absolute.replaceAll('\\', '/'), `file://${absolute.replaceAll('\\', '/')}`,
        'api/api-overview', 'API/API-OVERVIEW', 'Api/Api-Overview', 'API/api-overview.MD', 'API/api-overview.Md',
        'API/api-overview.md.md', 'API/api-overview.markdown', 'API/api-overview.txt', 'API/api-overview.',
        'API/api-overview.md.', 'API/api-overview.md ', 'API/api-overview ', 'API/api-overview.md::$DATA',
        'API/api-overview.md/', 'API/api-overview/', 'API/api-overview\u0000', 'API/api-overview.md\u0000.md',
        'API/api-overview\u0000.md', '!billing\u0000/../API/api-overview', 'API/api-overview\n', 'API/api-overview\r\n',
        'API\u2215api-overview', 'API\uFF0Fapi-overview', 'API\u2044api-overview', 'API/generated/rest-surface.json',
        'API/generated/rest-surface', 'API/graphql-operation-overrides.json', 'archive/ts-nest-rewrite', 'archive',
        'API', 'API/', 'API/contracts', '.', '..', '/', '\\', '*', '**/*', '!*', '%', '%2e%2e%2f', 'terms-of-service',
      ]) {
        const response = await content(requested);
        expect([requested, response.status]).toEqual([requested, 404]);
        expect(response.body).toEqual(notFound(requested));
      }
    });

    it('refuses the same aims however the request encodes them', async () => {
      const queries: Array<[string, number]> = [
        // One decoding gives the plain path, which is refused like the plain path.
        ['path=API%2Fapi-overview', 404], ['path=API%2fapi-overview%2emd', 404], ['path=%41PI/api-overview', 404],
        ['path=%2e%2e%2fdocs%2fAPI%2fapi-overview', 404], ['path=..%2f..%2fbackend%2fdocs%2fAPI%2fapi-overview', 404],
        ['path=..%5cdocs%5cAPI%5capi-overview', 404], ['path=%21billing%2f..%2fAPI%2fapi-overview', 404],
        // Encoded twice, so one decoding leaves an encoded name.
        ['path=API%252Fapi-overview', 404], ['path=%252e%252e%252fdocs%252fAPI%252fapi-overview', 404],
        ['path=%2521billing', 404], ['path=%25%32%31billing', 404],
        // Overlong and broken sequences, NUL and line breaks.
        ['path=..%c0%af..%c0%afdocs%c0%afAPI%c0%afapi-overview', 404], ['path=API%c0%afapi-overview', 404],
        ['path=API/api-overview%00', 404], ['path=API/api-overview%00.md', 404], ['path=API/api-overview.md%00', 404],
        ['path=!billing%00', 404], ['path=API/api-overview%0a', 404], ['path=API/api-overview%0d%0a', 404],
        ['path=%ff%fe', 404], ['path=%', 404], ['path=%zz', 404], ['path=+!billing', 404], ['path=!billing+', 404],
        ['path=API/api-overview;.md', 404], ['path=API/api-overview%3F.md', 404], ['path=API/api-overview%23.md', 404],
        // No single path at all.
        ['path=', 400], ['', 400], ['Path=!billing', 400], ['PATH=API/api-overview', 400],
        ['path=!billing&path=API/api-overview', 400], ['path=API/api-overview&path=!billing', 400],
        ['path[]=API/api-overview', 400], ['path[0]=API/api-overview', 400], ['path[path]=API/api-overview', 400],
      ];
      for (const [query, status] of queries) {
        const response = await rawContent(query);
        expect([query, response.status]).toEqual([query, status]);
        expect(response.body).not.toHaveProperty('content');
        if (status === 400) expect(response.body).toEqual({ error: 'Path parameter is required' });
        else expect(response.body.error).toBe('Document not found');
      }
    });

    it('answers under no other route for a file of the tree', async () => {
      for (const file of ['!billing.md', 'API/api-overview.md', 'terms-of-service.md', 'API/generated/rest-surface.json']) {
        const encoded = file.split('/').map(encodeURIComponent).join('/');
        for (const route of [`/docs/${encoded}`, `/docs/content/${encoded}`, `/${encoded}`, `/docs/raw/${encoded}`,
          `/docs/structure/${encoded}`, `/docs/search/${encoded}`, `/api/docs/content?path=${encodeURIComponent(file)}`,
          `/help/${encoded}`, `/!docs/${encoded}`]) {
          const response = await http().get(route);
          expect([route, response.status]).toEqual([route, 404]);
          expect(response.text).not.toContain(read(file).slice(0, 40));
        }
      }
    });
  });

  describe('structure', () => {
    it('lists the corpus and nothing else, as the help navigation has always received it', async () => {
      const response = await http().get('/docs/structure').expect(200);
      expect(response.body).toEqual([
        { name: 'Billing', path: '!billing', type: 'file', _rawName: '!billing.md' },
        { name: 'Getting Started', path: '!getting-started', type: 'file', _rawName: '!getting-started.md' },
        { name: 'Invoices', path: '!invoices', type: 'file', _rawName: '!invoices.md' },
        { name: 'Sharing', path: '!sharing', type: 'file', _rawName: '!sharing.md' },
        { name: 'Signatures', path: '!signatures', type: 'file', _rawName: '!signatures.md' },
        { name: 'Workspace', path: '!workspace', type: 'file', _rawName: '!workspace.md' },
      ]);
    });

    it('lists no other file of the tree, whatever the request adds', async () => {
      const unlisted = new Set(otherFiles.flatMap((file) => [file, file.replace(/\.[^./]+$/, '')]));
      for (const suffix of ['', '?path=API', '?all=true', '?include=operational&depth=9', '/', '?path=../']) {
        const response = await http().get(`/docs/structure${suffix}`).expect(200);
        const text = JSON.stringify(response.body);
        expect((response.body as Entry[]).map((entry) => entry.path).sort()).toEqual([...HELP_ARTICLES].sort());
        expect((response.body as Entry[]).filter((entry) => unlisted.has(entry.path))).toEqual([]);
        expect(text).not.toContain('children');
        expect(text).not.toContain('folder');
      }
    });
  });

  describe('search', () => {
    /** What the legacy search returned for an article: a match on its name or anywhere in its text. */
    const expected = (term: string): string[] => {
      const needle = term.trim().toLowerCase();
      return helpArticles
        .filter((article) => article.path.toLowerCase().includes(needle)
          || (articleText.get(article.path) as string).toLowerCase().includes(needle))
        .map((article) => article.path);
    };

    const excerptComesFrom = (entry: Entry): boolean => {
      if (entry.excerpt === null || entry.excerpt === undefined) return true;
      const text = entry.excerpt.replace(/^\.\.\./, '').replace(/\.\.\.$/, '');
      return (articleText.get(entry.path) as string).includes(text);
    };

    it.each([
      'invoice', 'Invoices', 'SIGNATURE', 'Solo', 'Studio', 'canvas', 'Stripe', 'allowance', 'frame', 'public link',
      'billing', '!', '!bill', 'getting', 'workspace', 'UTC', '$290', '/help/!', 'e', ' the ',
    ])('finds %j in the articles that hold it, as before', async (term) => {
      const response = await search(term).expect(200);
      const results = response.body as Entry[];
      expect(expected(term).length).toBeGreaterThan(0);
      expect(results.map((entry) => entry.path)).toEqual(expected(term));
      for (const entry of results) {
        expect(Object.keys(entry)).toEqual(['name', 'path', 'type', 'excerpt']);
        expect(entry.type).toBe('file');
        expect(entry.name).toBe(helpArticles.find((article) => article.path === entry.path)?.name);
        expect(excerptComesFrom(entry)).toBe(true);
        if (entry.excerpt) expect(entry.excerpt.toLowerCase()).toContain(term.trim().toLowerCase());
      }
    });

    it('returns nothing for terms that only operational documents hold', async () => {
      const customer = [...articleText.values(), ...HELP_ARTICLES].join('\n').toLowerCase();
      const words = new Set<string>();
      for (const file of otherFiles) {
        for (const word of read(file).match(/[A-Za-z_][A-Za-z0-9_]{5,}/g) ?? []) {
          if (!customer.includes(word.toLowerCase())) words.add(word);
        }
      }
      const only = [...words].sort();
      expect(only.length).toBeGreaterThan(200);
      // A spread of them, and a few that name what the operational documents are about.
      const step = Math.ceil(only.length / 60);
      const sample = only.filter((_, index) => index % step === 0);
      for (const term of [...sample, ...['Railway', 'DATABASE_URL', 'JWT_SECRET', 'webhook'].filter((word) => words.has(word))]) {
        const response = await search(term).expect(200);
        expect([term, response.body]).toEqual([term, []]);
      }
    }, WHOLE_TREE);

    it('finds no other file of the tree by its name or by its own words', async () => {
      const leaked: string[] = [];
      let searches = 0;
      for (const file of otherFiles) {
        const stem = (file.split('/').pop() as string).replace(/\.[^.]+$/, '');
        const heading = /^#\s+(.{4,60})/m.exec(read(file))?.[1]?.trim();
        for (const term of new Set([stem, file.replace(/\.[^./]+$/, ''), ...(heading ? [heading] : [])])) {
          const response = await search(term).expect(200);
          searches += 1;
          for (const entry of response.body as Entry[]) {
            if (!articlePaths.has(entry.path) || !excerptComesFrom(entry)) leaked.push(`${term} -> ${entry.path}`);
          }
        }
      }
      expect(searches).toBeGreaterThan(otherFiles.length);
      expect(leaked).toEqual([]);
    }, WHOLE_TREE);

    it('requires one search term', async () => {
      for (const query of ['', 'q=', 'q=%20%20', 'Q=invoice', 'q=invoice&q=Railway', 'q[]=Railway', 'q[q]=Railway']) {
        const response = await http().get(`/docs/search?${query}`);
        expect([query, response.status]).toEqual([query, 400]);
        expect(response.body).toEqual({ error: 'Query parameter is required' });
      }
    });
  });

  describe('a tree that changes', () => {
    let directory: string;
    let original: string;
    const controller = () => app.get(DocsController) as unknown as { docsBasePath: string };

    beforeAll(() => {
      directory = mkdtempSync(path.join(os.tmpdir(), 'itemize-help-corpus-'));
      mkdirSync(path.join(directory, 'Deploy'));
      mkdirSync(path.join(directory, '!invoices.md'));
      writeFileSync(path.join(directory, '!billing.md'), '# Billing\n\nPlans are billed per organization.\n');
      writeFileSync(path.join(directory, '!refunds.md'), '# Refunds\n\nunpublished-refund-policy\n');
      writeFileSync(path.join(directory, 'incident-notes.md'), '# Incident notes\n\noperator-only-marker\n');
      writeFileSync(path.join(directory, 'Deploy/runbook.md'), '# Runbook\n\noperator-only-marker\n');
      writeFileSync(path.join(directory, '!billing.md.bak'), 'operator-only-marker\n');
      original = controller().docsBasePath;
      controller().docsBasePath = directory;
    });

    afterAll(() => {
      controller().docsBasePath = original;
      rmSync(directory, { recursive: true, force: true });
    });

    it('does not publish a file that is added to it until the file is on the list', async () => {
      for (const requested of ['!refunds', '!refunds.md', 'incident-notes', 'Deploy/runbook', '!billing.md.bak']) {
        const response = await content(requested).expect(404);
        expect(response.body).toEqual(notFound(requested));
      }
      const structure = await http().get('/docs/structure').expect(200);
      expect(structure.body).toEqual([{ name: 'Billing', path: '!billing', type: 'file', _rawName: '!billing.md' }]);
      for (const term of ['refund', 'unpublished-refund-policy', 'operator-only-marker', 'runbook', 'incident']) {
        expect((await search(term).expect(200)).body).toEqual([]);
      }
      expect(((await search('organization').expect(200)).body as Entry[]).map((entry) => entry.path)).toEqual(['!billing']);
    });

    it('answers for an article that is missing from it as for any unknown document', async () => {
      const response = await content('!workspace').expect(404);
      expect(response.body).toEqual(notFound('!workspace'));
      expect(((await search('workspace').expect(200)).body as Entry[])).toEqual([]);
    });

    it('lists and searches only what it can read as a file', async () => {
      // "!invoices.md" is a directory here.
      const structure = await http().get('/docs/structure').expect(200);
      expect((structure.body as Entry[]).map((entry) => entry.path)).not.toContain('!invoices');
      expect((await search('invoices').expect(200)).body).toEqual([]);
      const response = await content('!invoices');
      expect(response.status).toBe(500);
      expect(response.body).not.toHaveProperty('content');
    });
  });
});
