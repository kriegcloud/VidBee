import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, expect, it } from '@effect/vitest'
import { vi } from 'vitest'

const directory = mkdtempSync(join(tmpdir(), 'vidbee-database-cache-'))
vi.mock('../src/main/lib/database-path', () => ({
  getDatabaseFilePath: () => join(directory, 'vidbee.db')
}))
vi.mock('../src/main/logging/ElectronLog.driver', () => {
  const scoped = { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() }
  return { electronLog: { ...scoped, scope: () => scoped } }
})

const { getDatabaseConnection } = await import('../src/main/lib/database')

afterAll(() => {
  getDatabaseConnection().sqlite.close()
  rmSync(directory, { recursive: true, force: true })
})

it('the connection that lives as long as the app keeps at most 4 MB of pages', () => {
  const { sqlite } = getDatabaseConnection()
  expect(sqlite.pragma('cache_size', { simple: true })).toBe(-4096)
  expect(sqlite.pragma('journal_mode', { simple: true })).toBe('wal')
  expect(sqlite.pragma('foreign_keys', { simple: true })).toBe(1)
})
