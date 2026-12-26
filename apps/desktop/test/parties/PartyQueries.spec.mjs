// @vitest-environment happy-dom
import { it } from '@effect/vitest'
import * as MutableHashMap from 'effect/MutableHashMap'
import { act, createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeEach, expect, vi } from 'vitest'
import en from '../../../../packages/i18n/src/locales/en.json' with { type: 'json' }
import {
  failureCode,
  usePartyPages,
  usePartyPoll,
  usePartyQuery,
  usePartyRetained,
  usePartySearchField,
  usePartyStatus
} from '../../src/renderer/src/pages/parties/PartyQueries.js'
import { usePartyShortcuts } from '../../src/renderer/src/pages/parties/PartyShortcuts.js'
import { partyClient } from '../../src/renderer/src/runtime/PartyClient.entry.js'
import { FailureCode } from '../../src/shared/Parties.model.js'

vi.mock('../../src/renderer/src/runtime/PartyClient.entry.js', () => ({ partyClient: vi.fn() }))

let root
let host
let current
beforeEach(() => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true
  host = document.createElement('div')
  root = createRoot(host)
})
afterEach(async () => {
  await act(async () => root.unmount())
  vi.useRealTimers()
  globalThis.IS_REACT_ACT_ENVIRONMENT = false
})
/** Render one hook. Its latest answer is in `current`. */
const show = (useHook) => {
  const Probe = () => {
    current = useHook()
    return null
  }
  return (input) => act(async () => root.render(createElement(Probe, input)))
}
const page = (rows, next = null, revision = 1) => ({
  rows,
  next,
  revision,
  total: 9,
  partial: false
})

for (const [code, kept] of [
  ['unavailable', true],
  ['staleCursor', true],
  ['cancelled', true],
  ['space', true],
  ['missing', false],
  ['changed', false],
  ['conflict', false],
  ['invalid', false],
  ['recovery', false],
  ['cleanup', false],
  ['newer', false],
  ['unwritten', false],
  ['nameInUse', false]
]) {
  it(`${kept ? 'keeps' : 'drops'} loaded data after ${code}`, async () => {
    const load = vi.fn().mockResolvedValueOnce('first').mockRejectedValueOnce({ code })
    let revision = 1
    let scope = 'a'
    const render = show(() => usePartyQuery(scope, revision, load))
    await render()
    expect(current.data).toBe('first')
    revision = 2
    await render()
    expect(current).toMatchObject({ error: code, loading: false })
    expect(current.data).toBe(kept ? 'first' : undefined)
    // Another record never inherits data.
    load.mockRejectedValueOnce({ code })
    scope = 'b'
    await render()
    expect(current.data).toBeUndefined()
  })
}

it('undoes the depth of a failed next page and never reuses its cursor', async () => {
  const load = vi.fn(async (cursor) => (cursor ? page(['c'], null) : page(['a', 'b'], 'cursor-1')))
  let revision = 1
  const render = show(() => usePartyPages('list', revision, load))
  await render()
  load.mockRejectedValueOnce({ code: 'unavailable' })
  await act(async () => current.more())
  expect(load.mock.calls).toEqual([[], ['cursor-1']])
  expect(current.data.rows).toEqual(['a', 'b'])
  expect(current.error).toBe('unavailable')

  // Retry reads the depth that was loaded, not the page that failed.
  load.mockClear()
  load.mockResolvedValueOnce(page(['a', 'b'], 'cursor-2'))
  await act(async () => current.retry())
  expect(load.mock.calls).toEqual([[]])
  expect(current.error).toBeUndefined()

  load.mockClear()
  await act(async () => current.more())
  expect(load.mock.calls).toEqual([['cursor-2']])
  expect(current.data.rows).toEqual(['a', 'b', 'c'])

  // A new revision reads both pages again from the start.
  load.mockClear()
  load.mockImplementation(async (cursor) =>
    cursor ? page(['z'], null, 2) : page(['x', 'y'], 'cursor-3', 2)
  )
  revision = 2
  await render()
  expect(load.mock.calls).toEqual([[], ['cursor-3']])
  expect(current.data.rows).toEqual(['x', 'y', 'z'])
})

it('waits longer after each failed poll and returns to the normal pace', async () => {
  vi.useFakeTimers()
  const load = vi.fn().mockResolvedValueOnce({ running: true })
  await show(() => {
    const query = usePartyQuery('job', 1, load)
    usePartyPoll(query, query.data?.running, 1000)
    return query
  })()
  const after = async (ms, calls) => {
    await act(async () => vi.advanceTimersByTimeAsync(ms))
    expect(load).toHaveBeenCalledTimes(calls)
  }
  await after(0, 1)
  load.mockRejectedValue({ code: 'missing' })
  await after(999, 1)
  await after(1, 2)
  // These failures drop the data, and polling goes on all the same.
  expect(current.data).toBeUndefined()
  await after(1999, 2)
  await after(1, 3)
  await after(3999, 3)
  await after(1, 4)
  for (const calls of [5, 6, 7, 8]) {
    await after(30_000, calls)
  }
  load.mockResolvedValueOnce({ running: true }).mockResolvedValueOnce({ running: false })
  await after(30_000, 9)
  await after(1000, 10)
  await after(120_000, 10)
})

it('holds rows for the same group only and never holds an empty list', async () => {
  const answers = { one: page(['a']), empty: page([]) }
  let scope = 'one'
  let group = 'party'
  const load = vi.fn(() =>
    answers[scope] ? Promise.resolve(answers[scope]) : new Promise(() => {})
  )
  const render = show(() => usePartyRetained(usePartyQuery(scope, 1, load), group))
  await render()
  expect(current).toMatchObject({ held: false, data: { rows: ['a'] } })
  scope = 'two'
  await render()
  expect(current).toMatchObject({ held: true, loading: true, data: { rows: ['a'] } })
  scope = 'other-party'
  group = 'other'
  await render()
  expect(current).toMatchObject({ held: false, data: undefined })
  scope = 'empty'
  await render()
  scope = 'three'
  await render()
  expect(current).toMatchObject({ held: false, data: undefined })
})

it('settles on the last typed text, or at once on Enter', async () => {
  vi.useFakeTimers()
  let typed = ''
  const render = show(() => usePartySearchField(typed))
  const type = async (text, ms) => {
    typed = text
    await render()
    await act(async () => vi.advanceTimersByTimeAsync(ms))
  }
  const press = (key, isComposing = false) =>
    act(async () => current.onKeyDown({ key, nativeEvent: { isComposing } }))
  await render()
  await type('a', 100)
  await type('ab', 249)
  expect(current.search).toBe('')
  await act(async () => vi.advanceTimersByTimeAsync(1))
  expect(current.search).toBe('ab')
  await type('abc', 10)
  await press('b')
  await press('Enter', true)
  expect(current.search).toBe('ab')
  await press('Enter')
  expect(current.search).toBe('abc')
  // The timer of an older text never replaces a newer one.
  await type('abcd', 200)
  await type('abcde', 100)
  await press('Enter')
  await act(async () => vi.advanceTimersByTimeAsync(1000))
  expect(current.search).toBe('abcde')
  await type('', 0)
  expect(current.search).toBe('')
})

it('shows every failure of the library with a text of its own', () => {
  for (const code of FailureCode.literals) {
    expect(failureCode({ code })).toBe(code)
    expect(en.parties).toHaveProperty(`error_${code}`)
  }
})

it('draws nothing again for an unchanged status', async () => {
  vi.useFakeTimers()
  const answer = (result) => ({
    revision: 1,
    pending: 0,
    recentMaintenance: [{ id: 'backup', result }]
  })
  const read = vi.fn(async () => answer('done'))
  partyClient.mockResolvedValue({ 'Parties.Status': read })
  let renders = 0
  await show(() => {
    renders += 1
    return usePartyStatus()
  })()
  const poll = () => act(async () => vi.advanceTimersByTimeAsync(600))
  await poll()
  await poll()
  const settled = renders
  const { status } = current
  read.mockClear()
  await poll()
  await poll()
  expect(read).toHaveBeenCalledTimes(2)
  expect(renders).toBe(settled)

  // An equal answer after a failure still clears the error.
  read.mockRejectedValueOnce({ code: 'unavailable' })
  await poll()
  expect(current.error).toBe('unavailable')
  await poll()
  expect(current).toMatchObject({ error: undefined, status })
  expect(current.status).toBe(status)

  read.mockResolvedValue(answer('failed'))
  await poll()
  expect(current.status.recentMaintenance[0].result).toBe('failed')
})

it('reloads at most every two seconds during a scan and at once after it', async () => {
  vi.useFakeTimers()
  let status = { revision: 1, scanning: false }
  partyClient.mockResolvedValue({ 'Parties.Status': async () => status })
  const load = vi.fn(async () => page(['a'], null, status.revision))
  await show(() => {
    const index = usePartyStatus()
    return { ...index, rows: usePartyPages('list', index.revision, load) }
  })()
  const after = (ms) => act(async () => vi.advanceTimersByTimeAsync(ms))
  const shown = []
  const record = () => {
    if (shown.at(-1) !== current.revision) {
      shown.push(current.revision)
    }
  }
  await after(0)
  expect(current.revision).toBe(1)
  await after(3000)

  // Each poll of the next six seconds finds a newer revision.
  load.mockClear()
  for (let step = 0; step < 10; step += 1) {
    status = { revision: status.revision + 1, scanning: true }
    await after(600)
    record()
    expect(current.status.revision).toBe(status.revision)
  }
  expect(load.mock.calls.length).toBeGreaterThanOrEqual(3)
  expect(load.mock.calls.length).toBeLessThanOrEqual(4)
  expect(shown).toHaveLength(load.mock.calls.length)

  // The own write of the window does not wait, also when a poll saw its revision first.
  const write = () => act(async () => current.acceptRevision(status.revision))
  status = { revision: status.revision + 1, scanning: true }
  await write()
  expect(current.revision).toBe(status.revision)
  status = { revision: status.revision + 1, scanning: true }
  await after(600)
  expect(current.revision).toBe(status.revision - 1)
  await write()
  expect(current.revision).toBe(status.revision)

  // The last revision of a scan shows with the first answer that says the scan ended.
  status = { revision: status.revision + 1, scanning: true }
  await after(600)
  expect(current.revision).toBe(status.revision - 1)
  load.mockClear()
  status = { ...status, scanning: false }
  await after(600)
  expect(current.revision).toBe(status.revision)
  expect(load).toHaveBeenCalledTimes(1)
  await after(6000)
  expect(load).toHaveBeenCalledTimes(1)
})

it('reads only the next page of rows that are newer than the shown revision', async () => {
  const load = vi.fn(async (cursor) => page([cursor ?? 'a'], cursor ? null : 'next', 7))
  await show(() => usePartyPages('list', 5, load))()
  load.mockClear()
  await act(async () => current.more())
  expect(load.mock.calls).toEqual([['next']])
  expect(current.data.rows).toEqual(['a', 'next'])
})

it('shows the data of the last visit at once, marks it as old and reads it again', async () => {
  const kept = MutableHashMap.empty()
  let revision = 1
  let answer = page(['c'], null)
  const load = vi.fn(async (cursor) => (cursor ? answer : page(['a', 'b'], 'cursor-1')))
  const open = async (scope = 'party') => {
    await act(async () => root.unmount())
    root = createRoot(host)
    const render = show(() => usePartyPages(scope, revision, load, true, kept))
    await render()
    return render
  }
  await open()
  expect(current.data.rows).toEqual(['a', 'b'])
  await act(async () => current.more())
  expect(current).toMatchObject({ loading: false, data: { rows: ['a', 'b', 'c'] } })

  // Back again. Nothing is read before the revision is known, and then the same depth once.
  revision = -1
  load.mockClear()
  answer = page(['d'], null)
  const render = await open()
  expect(current).toMatchObject({ loading: true, stale: true, data: { rows: ['a', 'b', 'c'] } })
  expect(load).not.toHaveBeenCalled()
  revision = 1
  await render()
  expect(load.mock.calls).toEqual([[], ['cursor-1']])
  expect(current.data.rows).toEqual(['a', 'b', 'd'])
  expect(current.loading).toBe(false)
  expect(current.stale).toBeFalsy()

  // Another party has nothing to show, and only the last eight are kept.
  for (const scope of ['1', '2', '3', '4', '5', '6', '7', '8']) {
    revision = -1
    const next = await open(scope)
    expect(current.data).toBeUndefined()
    revision = 1
    await next()
  }
  expect(MutableHashMap.size(kept)).toBe(8)
  expect(MutableHashMap.has(kept, 'party')).toBe(false)

  // A party that is gone does not come back.
  load.mockRejectedValueOnce({ code: 'missing' })
  await open('8')
  expect(current).toMatchObject({ data: undefined, error: 'missing' })
  expect(MutableHashMap.has(kept, '8')).toBe(false)
})

it('shows one current page on return when a scan refuses every second page', async () => {
  const kept = MutableHashMap.empty()
  let library = 1
  let scanning = false
  const load = vi.fn((cursor) => {
    const [number, revision] = cursor ? cursor.split(':').map(Number) : [1, library]
    if (revision !== library) {
      return Promise.reject({ code: 'staleCursor' })
    }
    // Each file that a scan finishes raises the revision, so the next cursor is refused.
    if (scanning) {
      library += 1
    }
    return Promise.resolve(page([number], `${number + 1}:${revision}`, revision))
  })
  await show(() => usePartyPages('party', 1, load, true, kept))()
  await act(async () => current.more())
  await act(async () => current.more())
  expect(current.data.rows).toEqual([1, 2, 3])

  await act(async () => root.unmount())
  root = createRoot(host)
  scanning = true
  load.mockClear()
  await show(() => usePartyPages('party', 1, load, true, kept))()
  expect(current).toMatchObject({ loading: false, data: { pages: 1, rows: [1] } })
  expect(current.error).toBeUndefined()
  expect(current.stale).toBeFalsy()
  expect(load.mock.calls).toEqual([[], ['2:1'], []])

  // After the scan more pages load as usual.
  scanning = false
  await act(async () => current.more())
  expect(current).toMatchObject({ loading: false, data: { pages: 2, rows: [1, 2] } })
})

it('reads once when the first status arrives, also when it fails', async () => {
  vi.useFakeTimers()
  for (const status of [
    async () => ({ revision: 7 }),
    () => Promise.reject({ code: 'unavailable' })
  ]) {
    await act(async () => root.unmount())
    root = createRoot(host)
    partyClient.mockResolvedValue({ 'Parties.Status': status })
    const load = vi.fn(async () => 'answer')
    await show(() => usePartyQuery('one', usePartyStatus().revision, load))()
    await act(async () => vi.advanceTimersByTimeAsync(3000))
    expect(load).toHaveBeenCalledTimes(1)
    expect(current.data).toBe('answer')
  }
})

it('keeps the shortcuts of known links while a changed list is looked up', async () => {
  const profile = (url, owner = null) => ({ url, owner, state: owner ? 'claimed' : 'unclaimed' })
  const answers = []
  const resolve = vi.fn(
    ({ urls }) => new Promise((done, fail) => answers.push({ urls, done, fail }))
  )
  partyClient.mockResolvedValue({ 'Parties.ResolveAccounts': resolve })
  let urls = ['a', 'b']
  const render = show(() => usePartyShortcuts(urls))
  await render()
  expect(current).toBeUndefined()
  await act(async () => answers.shift().done([profile('a'), profile('b')]))
  urls = ['b', 'c']
  await render()
  expect(answers[0].urls).toEqual(['b', 'c'])
  expect(current.get('b')).toEqual(profile('b'))
  // The new answer replaces the older one, also when a link has no shortcut any more.
  await act(async () => answers.shift().done([{ ...profile('b'), state: 'ignored' }, profile('c')]))
  expect(current.get('b')).toBeUndefined()
  expect(current.get('c')).toEqual(profile('c'))
  // A link that left the list is still known when it comes back.
  expect(current.get('a')).toEqual(profile('a'))
  urls = ['a']
  await render()
  await act(async () => answers.shift().fail({ code: 'unavailable' }))
  expect(current).toBeUndefined()
})
