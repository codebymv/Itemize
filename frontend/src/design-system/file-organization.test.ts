import { readdirSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

const SRC = join(process.cwd(), 'src')

describe('file organization', () => {
  it('keeps every component in a lowercase feature folder', () => {
    const entries = readdirSync(join(SRC, 'components'), { withFileTypes: true })
    expect(entries.filter(entry => !entry.isDirectory()).map(entry => entry.name)).toEqual([])
    expect(entries.map(entry => entry.name).filter(name => name !== name.toLowerCase())).toEqual([])
  })

  it('keeps contexts in one folder', () => {
    expect(readdirSync(SRC)).toContain('contexts')
    expect(readdirSync(SRC)).not.toContain('context')
  })
})
