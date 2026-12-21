import { readdirSync, readFileSync } from 'node:fs'
import { join, relative, sep } from 'node:path'
import { describe, expect, it } from 'vitest'

const SRC = join(process.cwd(), 'src')
const read = (path: string) => readFileSync(join(SRC, path), 'utf8')
const files = (function walk(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap(entry => {
    const path = join(dir, entry.name)
    if (entry.isDirectory()) return walk(path)
    return /\.tsx$/.test(entry.name) && !/\.test\.tsx$/.test(entry.name) ? [relative(SRC, path).split(sep).join('/')] : []
  })
})(SRC)
const using = (pattern: RegExp, skip = (_path: string) => false) =>
  files.filter(path => !skip(path) && pattern.test(read(path))).sort()

const isPrimitive = (path: string) => path.startsWith('components/ui/')
const isCanvas = (path: string) => /\/(?:nodes|Canvas)\//.test(path)
// Marketing pages may use larger corners for cards and product frames.
const isMarketing = (path: string) => /^pages\/(?:Home\.tsx|home\/)|^components\/marketing\//.test(path)

describe('button and field contract', () => {
  it('colors buttons with a variant', () => {
    expect(using(/<Button\b[^>]*className="(?:[^"]*\s)?bg-(?:primary|blue-600|destructive|red-600)[\s"]/)).toEqual([])
  })

  it('lets the button space its icon', () => {
    expect(using(/<Button\b[^>]*>\s*(?:\{[^{}]*\}\s*)?<[A-Z]\w*[^>]*className="[^"]*\bm[lr]-\d/)).toEqual([])
  })

  it('uses the shared text area and select', () => {
    expect(using(/<textarea\b/, path => isPrimitive(path) || isCanvas(path))).toEqual([])
    expect(using(/<select\b/, isPrimitive)).toEqual([])
  })

  it('sets the font in one place', () => {
    expect(using(/font-raleway|\bfont-light\b/)).toEqual([])
  })

  it('keeps corners at 8px or less outside marketing pages and chat bubbles', () => {
    expect(using(/\brounded(?:-[tblr]{1,2})?-(?:xl|2xl|3xl)\b/, path => isCanvas(path) || isMarketing(path))).toEqual([
      // A phone-shaped preview and a text message bubble.
      'pages/chat-widget/ChatWidgetPreview.tsx',
      'pages/sms-templates/SMSTemplateEditorPage.tsx',
    ])
  })
})
