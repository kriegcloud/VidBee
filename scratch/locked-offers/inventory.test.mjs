import { expect, it } from '@effect/vitest'
import { compare, rank, summarize, report, csv, observeRow, sampleLinks, anchorPosition } from './inventory.mjs'

const a = { id: '1', cents: 1100, photos: 10 }
const b = { id: '2', cents: 1200, photos: 20 }

it('keeps equally priced messages distinct and skips zero-photo bundles', () => {
  expect(rank([a, b, a, { ...b, id: '3' }, { ...a, id: '4', photos: 0 }]).map(x => x.id))
    .toEqual(['2', '3', '1'])
})
it('compares before rounding and rejects conflicting observations', () => {
  expect(rank([{ ...a, cents: 601 }, b])[0]).toBe(b)
  expect(() => rank([a, { ...a, photos: 1 }])).toThrow()
})
it('detects missing middle messages and mismatched counts in equal sized feeds', () => {
  const chat = new Map([['1', a], ['2', b], ['4', a]])
  const gallery = new Map([['1', a], ['3', b], ['4', b]])
  expect(compare(chat, gallery).map(x => x.issue)).toEqual(['chat only', 'different count or price', 'gallery only'])
})


const mixed = {
  ...a, date: '2026-01-01T00:00:00Z', count: 3, view: false, previews: [10],
  media: [{ type: 'photo', id: 10 }, { type: 'photo', id: 11, view: false },
    { type: 'video', id: 12, view: false }]
}

it('counts locked photos separately from previews and videos', () => {
  const result = summarize([mixed, { ...mixed, id: '2', opened: true }, { ...mixed, id: '3', cents: 0 }])
  expect(Array.from(result.offers.values())).toEqual([{ ...a, date: mixed.date, photos: 1, videos: 1 }])
})
it('flags incomplete counts and preserves a partial scan warning', () => {
  const source = { pages: 1, ended: false, rows: [mixed, { ...mixed, id: '2', count: 4 }] }
  const output = report(source, source, 'https://example.org/chat/7')
  expect(output).toContain('PARTIAL')
  expect(output).toContain('Unresolved chat offer 2')
  expect(output).toContain('https://example.org/chat/7/?firstId=1')
  expect(output).toContain('$11.0000')
})

it('distinguishes zero-attachment paid messages from gallery gaps', () => {
  const empty = { ...mixed, id: '3', media: [], count: 0, purchase: true, opened: false }
  const source = { pages: 1, ended: true, rows: [mixed, empty] }
  const output = report(source, { ...source, rows: [] }, 'https://example.org/chat/7')
  expect(output).toContain('1 locked media offer differences')
  expect(output).toContain('1 media message differences')
  expect(output).toContain('?firstId=3')
  expect(output).not.toContain('Unresolved chat offer')
})

it('exports a spreadsheet row with an exact message URL', () => {
  const output = csv({ rows: [mixed] }, 'https://example.org/chat/7')
  expect(output).toContain('11.00,1,1,11.000000,https://example.org/chat/7/?firstId=1')
})

it('reports video-only differences', () => {
  expect(compare(new Map([['1', { ...a, videos: 1 }]]), new Map([['1', { ...a, videos: 2 }]])))
    .toEqual([{ id: '1', issue: 'different count or price' }])
})

it('rejects changed observations before overwriting a checkpoint', () => {
  const rows = new Map([['1', JSON.parse(JSON.stringify(mixed))]])
  observeRow(rows, mixed)
  for (const change of [{ cents: 5 }, { opened: true }, { media: [] }, { previews: [] }]) {
    expect(() => observeRow(rows, { ...mixed, ...change })).toThrow('Offer changed')
    expect(rows.get('1')).toBe(mixed)
  }
})

it('labels each exported row with the chat scan status', () => {
  for (const ended of [false, true]) {
    const output = csv({ rows: [mixed], ended }, 'https://example.org/chat/7')
    expect(output.split('\r\n')[1].split(',')[0]).toBe(ended ? 'complete' : 'partial')
  }
})

it('fails verification when nothing was checked', () => {
  expect(() => sampleLinks([], new Set())).toThrow('No links checked')
})

it('locates the requested message between identical offers and rejects ambiguous pages', () => {
  const same = { ...a, id: '3' }
  expect(anchorPosition('1', [a, same], [a, b])).toEqual({ index: 1, total: 3 })
  expect(() => anchorPosition('1', [a], [b])).toThrow('Wrong anchor')
  expect(() => anchorPosition('1', [a, same], [a, same])).toThrow('Ambiguous')
})
