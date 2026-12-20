/**
 * The customer help corpus.
 *
 * The documentation tree on disk holds the customer help articles next to
 * operational records: audits, security notes, deployment and test records.
 * The help endpoint is public, so it answers for the articles named here and
 * for nothing else in that tree.
 *
 * A file added to the tree is not public until its name is added to this
 * list. help-corpus.spec.ts fails for a file that is neither named here nor
 * recognised as operational, so that someone decides which it is.
 */
export const HELP_ARTICLES = [
  '!getting-started',
  '!billing',
  '!invoices',
  '!sharing',
  '!signatures',
  '!workspace',
] as const;

export type HelpArticle = {
  /** The path the article is requested and linked by. */
  path: string;
  /** The file in the root of the documentation tree. Never taken from a request. */
  fileName: string;
  /** The title shown in the help navigation. */
  name: string;
};

const EXTENSION = '.md';

export const formatName = (name: string): string =>
  name
    .replace(/^!+/, '')
    .replace(/^\$+/, '')
    .replace(/-/g, ' ')
    .replace(/\b\w/g, (letter) => letter.toUpperCase());

/** The corpus in the order the help navigation lists it. */
export const helpArticles: readonly HelpArticle[] = HELP_ARTICLES
  .map((path) => ({ path, fileName: `${path}${EXTENSION}`, name: formatName(path) }))
  .sort((a, b) => a.name.localeCompare(b.name));

const byPath = new Map(helpArticles.map((article) => [article.path, article]));

/**
 * The article a request names, or nothing.
 *
 * The request has to spell an article's path exactly, with or without the
 * extension. Nothing is normalised: another casing, an encoded or relative
 * form, a trailing separator and a path that only resolves to an article are
 * all unknown. The file that is read comes from the list, so a request never
 * reaches the file system with a name of its own.
 */
export function helpArticle(requested: unknown): HelpArticle | undefined {
  if (typeof requested !== 'string') return undefined;
  const path = requested.endsWith(EXTENSION) ? requested.slice(0, -EXTENSION.length) : requested;
  return byPath.get(path);
}
