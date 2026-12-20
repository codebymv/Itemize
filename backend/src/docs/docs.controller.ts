/**
 * Help-center API, ported from the legacy origin
 * (backend/src/routes/docs.js): markdown content reads, the structure
 * listing and content search with excerpts. Reads the synced docs mirror
 * (backend/docs) in deployments and the !docs source when running inside
 * the monorepo.
 *
 * The routes are public and the tree they read also holds operational
 * records, so each of them answers for the customer help corpus alone.
 * See help-corpus.ts.
 */
import { Controller, Get, Query, Res } from '@nestjs/common';
import { Response } from 'express';
import { existsSync, statSync } from 'node:fs';
import { readFile, stat } from 'node:fs/promises';
import * as path from 'node:path';
import { Public } from '../common/metadata';
import { HelpArticle, helpArticle, helpArticles } from './help-corpus';

type DocEntry = {
  name: string;
  path: string;
  type: 'file';
  excerpt?: string | null;
  _rawName?: string;
};

export const findDocsPath = (): string => {
  const candidates = [
    path.resolve(__dirname, '../../docs'),
    path.resolve(__dirname, '../../../docs'),
    path.resolve(__dirname, '../../../!docs'),
    path.resolve(process.cwd(), 'docs'),
    path.resolve(process.cwd(), '../!docs'),
  ];
  for (const candidate of candidates) {
    try {
      if (existsSync(candidate) && statSync(candidate).isDirectory()) {
        return candidate;
      }
    } catch {
      // keep looking
    }
  }
  return candidates[0];
};

const extractExcerpt = (
  content: string,
  query: string,
  contextLength = 100,
): string | null => {
  const index = content.toLowerCase().indexOf(query.toLowerCase());
  if (index === -1) return null;
  const start = Math.max(0, index - contextLength);
  const end = Math.min(content.length, index + query.length + contextLength);
  let excerpt = content.substring(start, end);
  if (start > 0) excerpt = '...' + excerpt;
  if (end < content.length) excerpt = excerpt + '...';
  return excerpt;
};

@Controller('docs')
@Public()
export class DocsController {
  private readonly docsBasePath = findDocsPath();

  /** An article's file. The name comes from the corpus and never from the request. */
  private fileOf(article: HelpArticle): string {
    return path.join(this.docsBasePath, article.fileName);
  }

  /**
   * The one answer for anything that is not a readable article of the corpus.
   * A document outside the corpus gets it before the file system is asked, so
   * it cannot be told apart from a document that does not exist.
   */
  private notFound(response: Response, docPath: string): void {
    response.status(404).json({ error: 'Document not found', path: docPath });
  }

  @Get('content')
  async content(
    @Query('path') docPath: unknown,
    @Res() response: Response,
  ): Promise<void> {
    try {
      if (typeof docPath !== 'string' || docPath.length === 0) {
        response.status(400).json({ error: 'Path parameter is required' });
        return;
      }
      const article = helpArticle(docPath);
      if (!article) {
        this.notFound(response, docPath);
        return;
      }
      try {
        const file = this.fileOf(article);
        const content = await readFile(file, 'utf-8');
        const stats = await stat(file);
        response.status(200).json({
          content,
          path: docPath,
          lastModified: stats.mtime.toISOString(),
          size: stats.size,
        });
      } catch (fileError) {
        if ((fileError as NodeJS.ErrnoException).code === 'ENOENT') {
          this.notFound(response, docPath);
        } else {
          response.status(500).json({
            error: 'Internal server error',
            message: 'Failed to read document due to unexpected file error',
          });
        }
      }
    } catch {
      response.status(500).json({
        error: 'Internal server error',
        message: 'Failed to read document due to general error',
      });
    }
  }

  @Get('structure')
  async structure(@Res() response: Response): Promise<void> {
    try {
      const structure: DocEntry[] = [];
      for (const article of helpArticles) {
        const present = await stat(this.fileOf(article)).then(
          (stats) => stats.isFile(),
          () => false,
        );
        if (!present) continue;
        structure.push({
          name: article.name,
          path: article.path,
          type: 'file',
          _rawName: article.fileName,
        });
      }
      response.status(200).json(structure);
    } catch {
      response.status(500).json({
        error: 'Internal server error',
        message: 'Failed to build documentation structure',
      });
    }
  }

  @Get('search')
  async search(
    @Query('q') query: unknown,
    @Res() response: Response,
  ): Promise<void> {
    try {
      if (typeof query !== 'string' || query.trim().length === 0) {
        response.status(400).json({ error: 'Query parameter is required' });
        return;
      }
      const term = query.trim();
      const lowered = term.toLowerCase();
      const results: DocEntry[] = [];
      for (const article of helpArticles) {
        let content: string;
        try {
          content = await readFile(this.fileOf(article), 'utf-8');
        } catch {
          // unreadable file: skip, like the legacy route
          continue;
        }
        const nameMatch = article.path.toLowerCase().includes(lowered);
        const contentMatch = content.toLowerCase().includes(lowered);
        if (nameMatch || contentMatch) {
          results.push({
            name: article.name,
            path: article.path,
            type: 'file',
            excerpt: contentMatch ? extractExcerpt(content, term) : null,
          });
        }
      }
      response.status(200).json(results);
    } catch {
      response.status(500).json({
        error: 'Internal server error',
        message: 'Failed to search documents',
      });
    }
  }
}
