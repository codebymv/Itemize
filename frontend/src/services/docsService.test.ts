import { describe, expect, it } from 'vitest';
import {
  DEVELOPERS_FOLDER_PATH,
  formatDocName,
  groupHelpStructure,
  helpSectionOffered,
  parentPaths,
  trimHelpContent,
} from './docsService';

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
