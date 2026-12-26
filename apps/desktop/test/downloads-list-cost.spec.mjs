import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { afterEach, expect, it } from '@effect/vitest'
import { vi } from 'vitest'
import { resolveDownloadPlatform } from '../../../packages/ui/src/lib/download-platform'
import { formatDateTime } from '../../../packages/ui/src/lib/format-date-time'
import { downloadHistorySelectedRecords } from '../src/renderer/src/components/download/UnifiedDownloadHistoryPresentation.model'
import { formatRowDate } from '../src/renderer/src/lib/row-date-format'
import { groupPartyProfile } from '../src/renderer/src/pages/parties/PartyShortcuts.model'
import { makeDownloadLedger } from '../src/renderer/src/store/DownloadLedger.model'
import '../src/renderer/src/store/download-live-patch'

vi.mock('electron', () => ({ app: { getPath: () => '/fixture' } }))
vi.mock('../src/main/utils/logger', () => ({ scopedLoggers: { thumbnail: { error: vi.fn() } } }))

afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
})

const row = (id, status = 'completed') => ({ id, createdAt: 1, status })
const keys = (ledger) => ledger.recordEntries().map(([key]) => key)

it('keeps the row order through replacement, bulk removal and adding again', () => {
  const ledger = makeDownloadLedger()
  for (const id of ['a', 'b', 'c', 'd']) {
    ledger.addHistory(row(id))
  }
  const [a, b, c, d] = keys(ledger)
  const before = ledger.recordEntries()
  ledger.addHistory(row('b', 'error'))
  expect(keys(ledger)).toEqual([a, b, c, d])
  ledger.removeHistory(['a', 'c', 'absent'])
  expect(keys(ledger)).toEqual([b, d])
  ledger.addHistory(row('a'))
  expect(keys(ledger)).toEqual([b, d, a])
  expect(before).toHaveLength(4)
})

it('replaces and clears a long history without one scan per row', () => {
  const rows = Array.from({ length: 2000 }, (_, index) => row(`h${index}`))
  const ledger = makeDownloadLedger()
  ledger.replaceHistory(rows)
  // Vitest itself uses these methods, so a plain counter replaces them and not a spy.
  const { includes, push } = Array.prototype
  let calls = 0
  Array.prototype.push = function (...items) {
    calls += 1
    return push.apply(this, items)
  }
  Array.prototype.includes = function (...items) {
    calls += 1
    return includes.apply(this, items)
  }
  try {
    ledger.replaceHistory(rows)
    ledger.clearHistory()
  } finally {
    Object.assign(Array.prototype, { includes, push })
  }
  expect(calls).toBeLessThan(rows.length * 20)
  expect(keys(ledger)).toEqual([])
})

it('does not report a record change when an unknown download is removed', () => {
  const ledger = makeDownloadLedger()
  ledger.addDownload(row('a', 'downloading'))
  ledger.updateDownload({ id: 'a', changes: { progress: { percent: 5 } } })
  const { recordsGeneration } = ledger
  expect(ledger.removeDownload('b')).toMatchObject({ live: false, records: false })
  expect(ledger.recordsGeneration).toBe(recordsGeneration)
  expect(ledger.removeDownload('a')).toMatchObject({ live: true, records: true })
})

it('picks the selected records in toolbar order, first match first, without reading an unselected history', () => {
  const records = [
    { id: 'a', n: 1 },
    { id: 'b', n: 2 },
    { id: 'a', n: 3 }
  ]
  const pick = (selected) =>
    downloadHistorySelectedRecords(records, ['b', 'missing', 'a'], new Set(selected))
  expect(pick(['a', 'b', 'missing'])).toEqual([records[1], records[0]])
  expect(pick(['a'])).toEqual([records[0]])
  const unread = new Proxy([], {
    get: () => {
      throw new Error('The history was read')
    }
  })
  expect(downloadHistorySelectedRecords(unread, ['a'], new Set())).toEqual([])
})

it('resolves each host once and stays bounded', () => {
  const first = resolveDownloadPlatform('https://www.example-one.test/a?b=1')
  expect(first).toEqual({ ...first, domain: 'example-one.test', key: 'example-one.test' })
  expect(resolveDownloadPlatform('https://www.example-one.test/other')).toBe(first)
  expect(resolveDownloadPlatform('https://youtu.be/a').key).toBe('youtube')
  for (let index = 0; index < 600; index += 1) {
    resolveDownloadPlatform(`https://host-${index}.test/`)
  }
  const again = resolveDownloadPlatform('https://www.example-one.test/a')
  expect(again).not.toBe(first)
  expect(again).toEqual(first)
})

it('decides the profile of a group once per record array, and only when all agree', () => {
  const url = 'https://www.instagram.com/northline/'
  const post = { url: 'https://www.instagram.com/northline/reel/C123/' }
  let reads = 0
  const counted = {
    get url() {
      reads += 1
      return url
    }
  }
  const group = [counted, post]
  const profile = groupPartyProfile(group)
  const read = reads
  expect(profile).toBeDefined()
  expect(groupPartyProfile(group)).toBe(profile)
  expect(reads).toBe(read)
  expect(groupPartyProfile([post, { url: 'https://example.test/' }])).toBeUndefined()
  expect(groupPartyProfile([post, { ...post, origin: 'subscription' }])).toBeUndefined()
  expect(groupPartyProfile([])).toBeUndefined()
})

it('formats dates in the language of the app, with one shared formatter', () => {
  const date = new Date(2026, 1, 3, 14, 5)
  const row = { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' }
  const full = { dateStyle: 'medium', timeStyle: 'short' }
  const expected = (language, options) => new Intl.DateTimeFormat(language, options).format(date)
  for (const language of ['ar', 'de', 'en']) {
    expect(formatRowDate(date, language)).toBe(expected(language, row))
    expect(formatDateTime(date, language)).toBe(expected(language, full))
    expect(formatRowDate(date, language)).toBe(expected(language, row))
  }
  expect(formatRowDate(date, 'ar')).not.toBe(formatRowDate(date, 'en'))

  vi.useFakeTimers({ now: new Date(2026, 1, 3, 15), toFake: ['Date'] })
  formatDateTime(date, 'en')
  const make = vi.spyOn(Intl, 'DateTimeFormat')
  formatDateTime(date.getTime(), 'en')
  formatDateTime(date, 'en')
  expect(make).not.toHaveBeenCalled()
  // The time zone of the system can change, and a formatter keeps the one it was built with.
  vi.setSystemTime(Date.now() + 60_001)
  formatDateTime(date, 'en')
  expect(make).toHaveBeenCalledTimes(1)
  // Setting the clock back must not keep it any longer.
  vi.setSystemTime(Date.now() - 3_600_000)
  formatDateTime(date, 'en')
  expect(make).toHaveBeenCalledTimes(2)
  const offset = new Date().getTimezoneOffset()
  vi.spyOn(Date.prototype, 'getTimezoneOffset').mockReturnValue(offset + 60)
  formatDateTime(date, 'en')
  formatDateTime(date, 'en')
  expect(make).toHaveBeenCalledTimes(3)

  const invalid = new Date(Number.POSITIVE_INFINITY)
  expect(formatRowDate(invalid, 'en')).toBe('Invalid Date')
  expect(() => formatDateTime(invalid, 'en')).toThrow(RangeError)
})

it('formats the first date of all without a language', async () => {
  vi.resetModules()
  const fresh = await import('../../../packages/ui/src/lib/format-date-time')
  const options = { dateStyle: 'medium', timeStyle: 'short' }
  const date = new Date(2026, 1, 3, 14, 5)
  expect(fresh.formatDateTime(date, undefined)).toBe(
    new Intl.DateTimeFormat(undefined, options).format(date)
  )
})

it('checks a cached picture by its first bytes and still drops a wrong one', async () => {
  const { ThumbnailCache } = await import('../src/main/lib/thumbnail-cache')
  const { createHash } = await import('node:crypto')
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'vidbee-thumb-'))
  try {
    const cache = new ThumbnailCache(root)
    const url = 'https://example.test/a.png'
    const base = path.join(root, 'thumbnails', createHash('sha1').update(url).digest('hex'))
    const png = Buffer.concat([
      Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
      Buffer.alloc(300_000)
    ])
    await fs.mkdir(path.dirname(base))
    await fs.writeFile(`${base}.jpg`, png)
    await fs.writeFile(`${base}.png`, png)
    const whole = vi.spyOn(fs, 'readFile')
    expect(await cache.cachedPath(url)).toBe(`${base}.png`)
    expect(whole).not.toHaveBeenCalled()
    await expect(fs.stat(`${base}.jpg`)).rejects.toThrow('ENOENT')
  } finally {
    await fs.rm(root, { recursive: true })
  }
})
