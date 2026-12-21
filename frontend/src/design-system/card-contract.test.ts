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
const using = (pattern: RegExp) => files.filter(path => pattern.test(read(path))).sort()

// Canvas cards are resizable objects on a board, so they own their title and padding.
const CANVAS_CARDS = [
  'components/canvas/ListCard/ListCardHeader.tsx',
  'components/canvas/NoteCard/NoteCard.tsx',
  'components/canvas/VaultCard/VaultCard.tsx',
  'components/canvas/WhiteboardCard/WhiteboardCard.tsx',
  'components/canvas/WireframeCard/WireframeCard.tsx',
]

describe('card contract', () => {
  it('sizes titles by name', () => {
    expect(using(/<CardTitle\b[^>]*className=[^>]*\btext-(?:xs|sm|base|lg|xl|[2-9]xl)\b/)).toEqual(CANVAS_CARDS)
  })

  it('takes padding from the card, not from its parts', () => {
    expect(using(/<Card(?:Header|Content|Footer)\b[^>]*className=[^>]*(?<![\w:-])(?:sm:|md:)?p-\d/)).toEqual([])
  })

  it('keeps sign-in pages on the shared shell', () => {
    for (const page of ['Login', 'Register', 'ForgotPassword', 'ResetPassword', 'VerifyEmail', 'OrganizationInvite', 'RecoverAccount']) {
      const source = read(`pages/${page}.tsx`)
      expect(source, page).toContain('<AuthCard')
      expect(source, page).not.toContain('textwhite.png')
      expect(source, page).not.toMatch(/<h1\b|<CardTitle\b/)
    }
  })

  it('names the brand action once', () => {
    expect(read('components/ui/button.tsx')).toContain('brand: `')
    expect(using(/<Button\b[^>]*className=[^>]*from-blue-600 to-indigo-600/)).toEqual([])
  })
})
