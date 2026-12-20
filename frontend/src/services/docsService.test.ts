import { afterEach, describe, expect, it, vi } from 'vitest';
import api from '../lib/api';
import {
  DEVELOPERS_FOLDER_PATH,
  docsService,
  formatDocName,
  groupHelpStructure,
  helpSectionOffered,
  parentPaths,
  trimHelpContent,
} from './docsService';

vi.mock('../lib/api', () => ({ default: { get: vi.fn() } }));

describe('help docs tree helpers', () => {
  it('strips bang and dollar prefixes from display names', () => {
    expect(formatDocName('!getting-started')).toBe('Getting Started');
    expect(formatDocName('!$welcome')).toBe('Welcome');
  });

  it('pins bang-prefixed files above Developers', () => {
    const grouped = groupHelpStructure([
      { name: 'API', path: 'API', type: 'folder', children: [] },
      { name: 'Getting Started', path: '!getting-started', type: 'file' },
      { name: 'Workspace', path: '!workspace', type: 'file' },
    ]);
    expect(grouped).toEqual([
      { name: 'Getting Started', path: '!getting-started', type: 'file' },
      { name: 'Workspace', path: '!workspace', type: 'file' },
      {
        name: 'Developers',
        path: DEVELOPERS_FOLDER_PATH,
        type: 'folder',
        children: [{ name: 'API', path: 'API', type: 'folder', children: [] }],
      },
    ]);
  });

  it('opens ancestor folders and Developers for API paths', () => {
    expect(parentPaths('!workspace')).toEqual([]);
    expect(parentPaths('API/contracts/invoices-graphql-cutover')).toEqual([
      'API',
      'API/contracts',
      DEVELOPERS_FOLDER_PATH,
    ]);
  });
});

describe('help sections for a workspace with a limited set of tools', () => {
  const offered = new Set(['private', 'invoices']);
  const has = (tool: string) => offered.has(tool);

  it('offers a section when its tool is offered and every section that describes no single tool', () => {
    expect(helpSectionOffered('!workspace', has)).toBe(true);
    expect(helpSectionOffered('!invoices', has)).toBe(true);
    expect(helpSectionOffered('!signatures', has)).toBe(false);
    expect(helpSectionOffered('!sharing', has)).toBe(false);
    expect(helpSectionOffered('!getting-started', has)).toBe(true);
    expect(helpSectionOffered('!billing', has)).toBe(true);
    expect(helpSectionOffered('API/api-overview', has)).toBe(true);
  });

  it('drops the list entries that point at a section that is not offered', () => {
    const article = [
      '# Getting Started',
      '',
      'Itemize keeps client work in one place.',
      '',
      '- **Workspace** — lists and notes',
      '- **Signatures** — send documents to sign',
      '* **Sharing** — publish with a link',
      '',
      '## Guides',
      '',
      '- [Workspace](/help/!workspace)',
      '- [Invoices](/help/!invoices)',
      '- [Signatures](/help/!signatures)',
      '- [Billing](/help/!billing)',
      '  - [Sharing](/help/!sharing)',
      '',
      'See [Billing](/help/!billing) for details.',
    ];

    expect(trimHelpContent(article.join('\n'), has).split('\n')).toEqual([
      '# Getting Started',
      '',
      'Itemize keeps client work in one place.',
      '',
      '- **Workspace** — lists and notes',
      '',
      '## Guides',
      '',
      '- [Workspace](/help/!workspace)',
      '- [Invoices](/help/!invoices)',
      '- [Billing](/help/!billing)',
      '',
      'See [Billing](/help/!billing) for details.',
    ]);
  });

  it('reads articles with either line ending', () => {
    const article = '- [Invoices](/help/!invoices)\r\n- [Signatures](/help/!signatures)\r\n- [Billing](/help/!billing)\r\n';

    expect(trimHelpContent(article, has)).toBe('- [Invoices](/help/!invoices)\r\n- [Billing](/help/!billing)\r\n');
  });

  it('returns an article unchanged when every section is offered', () => {
    const article = '- [Signatures](/help/!signatures)\n- [Sharing](/help/!sharing)\n';

    expect(trimHelpContent(article, () => true)).toBe(article);
  });
});

describe('help when the server does not answer', () => {
  const get = vi.mocked(api.get);

  afterEach(() => {
    vi.restoreAllMocks();
    get.mockReset();
  });

  it('falls back to the customer articles the server lists, and to nothing else', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    get.mockRejectedValue(new Error('Network Error'));

    const structure = await docsService.getDocStructure();

    expect(get).toHaveBeenCalledWith('/docs/structure');
    expect(structure).toEqual([
      { name: 'Getting Started', path: '!getting-started', type: 'file' },
      { name: 'Workspace', path: '!workspace', type: 'file' },
      { name: 'Invoices', path: '!invoices', type: 'file' },
      { name: 'Signatures', path: '!signatures', type: 'file' },
      { name: 'Billing', path: '!billing', type: 'file' },
      { name: 'Sharing', path: '!sharing', type: 'file' },
    ]);
    // Nothing is left to group under Developers.
    expect(groupHelpStructure(structure)).toEqual(structure);
  });

  it('asks for an article by the path in its address', async () => {
    get.mockResolvedValue({ data: { content: '# Billing' } });

    await expect(docsService.getDocContent('!billing')).resolves.toBe('# Billing');
    expect(get).toHaveBeenCalledWith('/docs/content?path=!billing');
  });

  it('shows a way back when the server refuses a document that is not a customer article', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    get.mockRejectedValue(Object.assign(new Error('Request failed with status code 404'), {
      response: { status: 404, data: { error: 'Document not found', path: 'API/api-overview' } },
    }));

    const content = await docsService.getDocContent('API/api-overview');

    expect(content).toContain('could not be loaded');
    expect(content).toContain('[Help home](/help/!getting-started)');
  });
});
