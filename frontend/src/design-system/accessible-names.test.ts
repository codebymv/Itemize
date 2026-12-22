import { readdirSync, readFileSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import ts from 'typescript';
import { describe, expect, it } from 'vitest';

/**
 * An icon button and a select menu show no words of their own, so a screen
 * reader says only "button" or "combobox" unless the code names them. This
 * reads every component and lists the ones nobody named.
 */

const SRC = join(process.cwd(), 'src');

function components(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap(entry => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return components(path);
    return entry.name.endsWith('.tsx') && !entry.name.endsWith('.test.tsx') ? [path] : [];
  });
}

/** Words a person can read inside the element, or an expression that may render them. */
function hasWords(node: ts.Node): boolean {
  if (ts.isJsxText(node)) return node.text.trim().length > 0;
  if (ts.isJsxExpression(node)) {
    const inner = node.expression;
    return Boolean(inner && (ts.isStringLiteral(inner) || ts.isIdentifier(inner) || ts.isPropertyAccessExpression(inner) || ts.isTemplateExpression(inner)));
  }
  if (ts.isJsxAttributes(node)) return false;
  return ts.forEachChild(node, child => hasWords(child) || undefined) ?? false;
}

function unnamed(path: string): string[] {
  const source = readFileSync(path, 'utf8');
  if (!/size="icon|<SelectTrigger/.test(source)) return [];
  const file = ts.createSourceFile(path, source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const found: string[] = [];

  const visit = (node: ts.Node) => {
    if (ts.isJsxElement(node)) {
      const { tagName, attributes } = node.openingElement;
      const tag = tagName.getText();
      const attribute = (name: string) => attributes.properties.find(property => property.name?.getText() === name);
      const icon = tag === 'Button' && /^size="icon/.test(attribute('size')?.getText() ?? '');
      const named = attribute('aria-label') || attribute('aria-labelledby') || attributes.properties.some(ts.isJsxSpreadAttribute);
      // A label points at a select by id. A child that is itself the control (asChild) carries the name.
      const elsewhere = tag === 'SelectTrigger' ? attribute('id') : attribute('asChild') || node.children.some(hasWords);
      if ((icon || tag === 'SelectTrigger') && !named && !elsewhere) {
        const { line } = file.getLineAndCharacterOfPosition(node.getStart());
        found.push(`${relative(SRC, path).split(sep).join('/')}:${line + 1} <${tag}>`);
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(file);
  return found;
}

/** A label that names no field: clicking it does nothing and a screen reader never reads it with the field. */
function looseLabels(path: string): string[] {
  const source = readFileSync(path, 'utf8');
  if (!/<Label[\s>]/.test(source)) return [];
  const file = ts.createSourceFile(path, source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const found: string[] = [];
  const visit = (node: ts.Node) => {
    if (ts.isJsxElement(node) && node.openingElement.tagName.getText() === 'Label') {
      const tied = node.openingElement.attributes.properties.some(property =>
        ts.isJsxSpreadAttribute(property) || property.name?.getText() === 'htmlFor');
      const wraps = /<(Input|Checkbox|Switch|Textarea|RadioGroupItem|input|textarea|select)\b/.test(node.getText());
      if (!tied && !wraps) {
        const { line } = file.getLineAndCharacterOfPosition(node.getStart());
        found.push(`${relative(SRC, path).split(sep).join('/')}:${line + 1}`);
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(file);
  return found;
}

describe('accessible names', () => {
  it('ties every label to its field', () => {
    // A heading over a group or a read-only value is `LabelText`.
    expect(components(SRC).flatMap(looseLabels)).toEqual([]);
  });


  it('names every icon button and select menu', () => {
    expect(components(SRC).flatMap(unnamed)).toEqual([]);
  });
});
