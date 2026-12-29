import {
  existsSync,
  linkSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync
} from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { afterEach, beforeEach, expect, it } from '@effect/vitest'
import { virtualError } from '@vidbee/task-queue-legacy'
import Database from 'better-sqlite3'
import { vi } from 'vitest'
import {
  canStage,
  collectStagedMembers,
  partyUpdateOption,
  stagePartyUpdates
} from '../../src/main/lib/legacy/PartyUpdateStaging.driver.js'
import { namedStamp } from '../../src/main/lib/parties/PartyFilesNode.js'
import { PartyFailure } from '../../src/shared/Parties.model.js'

let root
let dest
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'party-staging-'))
  dest = join(root, 'media')
  mkdirSync(dest)
})
afterEach(() => rmSync(root, { recursive: true, force: true }))

const ref = (changes) =>
  partyUpdateOption('task', {
    version: 1,
    updateId: 'u',
    partyId: 'p',
    accountId: 'a',
    mappedId: 'm',
    receipt: null,
    path: dest,
    volume: String(statSync(dest, { bigint: true }).dev),
    ...changes
  })
const input = (options) => ({
  url: 'https://www.facebook.com/photo?fbid=1',
  kind: 'facebook-gallery',
  options: { customDownloadPath: dest, downloadPath: dest, partyUpdate: ref(), ...options }
})
const added = { outcome: 'new', former: [] }
const makeHost = (changes) => ({
  plan: vi.fn(async () => ({ wanted: [] })),
  decide: vi.fn(async (_ref, files) => ({ decisions: files.map(() => added), missing: [] })),
  record: vi.fn(async () => undefined),
  offer: vi.fn(),
  waitMs: 1,
  ...changes
})
const output = (paths, extra) => ({
  filePath: paths[0],
  size: paths.reduce((sum, path) => sum + statSync(path).size, 0),
  durationMs: null,
  sha256: null,
  outputDirectory: dirname(paths[0]),
  fileCount: paths.length,
  ...extra
})
/** Run one attempt whose downloader writes its files with `write`. */
const attempt = (host, write, task = input(), context = {}) => {
  const events = { onSpawn: vi.fn(), onProgress: vi.fn(), onStd: vi.fn(), onFinish: vi.fn() }
  const done = Promise.withResolvers()
  const ids = { taskId: 'task', attemptId: 'attempt', attemptNumber: 1, ...context }
  const executor = {
    run: vi.fn((ctx, inner) => {
      const end = (result) =>
        inner.onFinish({ ...ids, result, closedAt: 1, stdoutTail: 'out', stderrTail: '' })
      void Promise.resolve(write(ctx)).then((result) => {
        if ('category' in result) {
          end({ type: 'error', error: result, exitCode: 1 })
          return
        }
        const { paths, metadata, ...saved } = result
        collectStagedMembers(host.offer)({
          taskId: ids.taskId,
          attemptId: ids.attemptId,
          paths,
          ...(metadata ? { metadata } : {})
        })
        end({ type: 'success', output: output(paths, saved) })
      })
      return { cancel: vi.fn(async () => undefined), pause: vi.fn(async () => undefined) }
    })
  }
  events.onFinish.mockImplementation((event) => done.resolve(event.result))
  const handle = stagePartyUpdates(executor, host).run({ ...ids, input: task }, events)
  return { done: done.promise, handle, events, executor }
}
const gallery = (files) => (ctx) => {
  const folder = ctx.input.options.customDownloadPath
  const paths = Object.entries(files).map(([name, bytes]) => {
    const path = join(folder, name)
    mkdirSync(dirname(path), { recursive: true })
    writeFileSync(path, bytes)
    return path
  })
  return { paths }
}
const saved = () => readdirSync(dest).filter((name) => name !== '.vidbee')
const read = (name) => readFileSync(join(dest, name), 'utf8')

it('passes every other task through, also one that copied the options of an update', async () => {
  const host = makeHost()
  for (const task of [input({ partyUpdate: undefined }), input()]) {
    const write = gallery({ 'a.jpg': 'a' })
    const context = { taskId: 'manual' }
    const { done, executor, events } = attempt(host, write, task, context)
    expect((await done).output.filePath).toBe(join(dest, 'a.jpg'))
    expect(executor.run.mock.calls[0][0].input).toBe(task)
    expect(executor.run.mock.calls[0][1]).toBe(events)
  }
  expect(host.plan).not.toHaveBeenCalled()
  expect(host.offer).toHaveBeenCalledTimes(2)
  expect(existsSync(join(dest, '.vidbee'))).toBe(false)
})

it('adds only the proven files, with their notes, and reports their final version', async () => {
  const host = makeHost({
    decide: async (_ref, files) => ({
      decisions: files.map((_, index) => (index === 1 ? added : { reason: 'unproven' })),
      missing: []
    })
  })
  const { done } = attempt(host, (ctx) => {
    const { paths } = gallery({ 'f/1.webp': 'one', 'f/2.webp': 'two' })(ctx)
    writeFileSync(`${paths[0]}.source.json`, 'note one')
    writeFileSync(`${paths[1]}.source.json`, 'note two')
    writeFileSync(join(dirname(paths[1]), '2.jpg'), 'an unlisted picture')
    return { paths, metadata: [{ path: paths[1], metadata: '{"a":1}' }] }
  })
  const final = join(dest, 'f', '2.webp')
  expect(await done).toMatchObject({
    type: 'success',
    output: { filePath: final, fileCount: 1, size: 3, outputDirectory: join(dest, 'f') }
  })
  expect(readdirSync(join(dest, 'f')).sort()).toEqual(['2.webp', '2.webp.source.json'])
  expect(host.offer).toHaveBeenCalledExactlyOnceWith({
    taskId: 'task',
    attemptId: 'attempt',
    paths: [final],
    metadata: [{ path: final, metadata: '{"a":1}' }]
  })
  expect(statSync(final).nlink).toBe(1)
  expect(host.record.mock.calls[0][1]).toMatchObject({
    files: [{ outcome: 'new' }],
    unresolved: [{ reason: 'unproven' }]
  })
})

it('never replaces a file, a link or a folder that has the name', async () => {
  writeFileSync(join(dest, 'a.jpg'), 'mine')
  symlinkSync(join(root, 'nowhere'), join(dest, 'b.jpg'))
  mkdirSync(join(dest, 'c.jpg'))
  const host = makeHost()
  for (const linker of [undefined, async () => Promise.reject(noLinks())]) {
    const { done } = attempt(
      { ...host, ...(linker ? { link: linker } : {}) },
      gallery({ 'a.jpg': 'other', 'b.jpg': 'b', 'c.jpg': 'c' })
    )
    expect(await done).toMatchObject({
      type: 'error',
      error: { retryable: false, rawMessage: expect.stringContaining('party-update:conflict') }
    })
    expect(read('a.jpg')).toBe('mine')
    expect(existsSync(join(root, 'nowhere'))).toBe(false)
    expect(readdirSync(join(dest, 'c.jpg'))).toEqual([])
  }
  expect(host.offer).not.toHaveBeenCalled()
  expect(saved().sort()).toEqual(['a.jpg', 'b.jpg', 'c.jpg'])
})
const noLinks = () => Object.assign(new Error('no links here'), { code: 'EPERM' })

it('copies without replacing on a drive that has no hard links', async () => {
  writeFileSync(join(dest, 'b.jpg'), 'mine')
  const host = makeHost({ link: async () => Promise.reject(noLinks()) })
  const { done } = attempt(host, gallery({ 'a.jpg': 'a', 'b.jpg': 'b' }))
  expect(await done).toMatchObject({ type: 'success', output: { fileCount: 1 } })
  expect(read('a.jpg')).toBe('a')
  expect(read('b.jpg')).toBe('mine')
})

it('gives a lost file its former name and refuses while its drive is away', async () => {
  const lost = join(dest, 'album', 'my own name.jpg')
  mkdirSync(dirname(lost))
  writeFileSync(lost, 'old')
  const stamp = await namedStamp(lost)
  rmSync(lost)
  const decide = (former) => async () => ({
    decisions: [{ outcome: 'restored', former: [{ path: lost, stamp: former }] }],
    missing: []
  })
  const away = makeHost({ decide: decide(stamp.replace(/^1:\d+/, '1:1')) })
  expect(await attempt(away, gallery({ 'x.jpg': 'back' })).done).toMatchObject({
    error: { rawMessage: expect.stringContaining('party-update:offline') }
  })
  expect(existsSync(lost)).toBe(false)
  const host = makeHost({ decide: decide(stamp) })
  expect((await attempt(host, gallery({ 'x.jpg': 'back' })).done).output.filePath).toBe(lost)
  expect(readFileSync(lost, 'utf8')).toBe('back')
})

it('keeps the shared list of X untouched and lists only what it added', async () => {
  const assets = (file, entries) => {
    mkdirSync(dirname(file), { recursive: true })
    const db = new Database(file)
    db.pragma('journal_mode=WAL')
    db.exec(
      'CREATE TABLE assets(id TEXT PRIMARY KEY,path TEXT,size INTEGER,sha256 TEXT,width INTEGER,height INTEGER,quality TEXT,origin_sha256 TEXT)'
    )
    for (const [id, path] of entries) {
      db.prepare('INSERT INTO assets(id,path) VALUES(?,?)').run(id, path)
    }
    db.close()
  }
  const shared = join(dest, '.vidbee', 'social-media.sqlite')
  assets(shared, [['twitter:123:1:image', join(dest, 'X/1.jpg')]])
  const before = readFileSync(shared)
  const decide = vi.fn(async () => ({
    decisions: [{ reason: 'present' }, added],
    missing: []
  }))
  const host = makeHost({ decide })
  const task = {
    ...input({ socialMedia: {} }),
    kind: 'social-media',
    url: 'https://x.com/a/status/123'
  }
  const { done } = attempt(
    host,
    (ctx) => {
      const { paths } = gallery({ 'X/1.jpg': '1', 'X/2.jpg': '2' })(ctx)
      const manifestPath = join(
        ctx.input.options.customDownloadPath,
        '.vidbee',
        'social-media.sqlite'
      )
      assets(manifestPath, [
        ['twitter:123:1:image', paths[0]],
        ['twitter:123:2:image', paths[1]]
      ])
      const summary = {
        ...{ posts: 1, images: 2, videos: 0, downloaded: 2, existing: 0, failed: 0 },
        ...{ totalSize: 2, reason: 'exhausted', startedAt: 1, manifestPath }
      }
      return { paths, filePath: manifestPath, collectionSummary: summary }
    },
    task
  )
  const result = await done
  expect(decide.mock.calls[0][1].map(({ member, post }) => [member, post])).toEqual([
    ['twitter:123:1:image', '123'],
    ['twitter:123:2:image', '123']
  ])
  const { manifestPath, images } = result.output.collectionSummary
  expect(images).toBe(1)
  expect(dirname(manifestPath)).toBe(join(dest, '.vidbee'))
  const db = new Database(manifestPath, { readonly: true })
  expect(db.prepare('SELECT id,path FROM assets').all()).toEqual([
    { id: 'twitter:123:2:image', path: join(dest, 'X/2.jpg') }
  ])
  db.close()
  expect(readFileSync(shared)).toEqual(before)
  expect(existsSync(join(dest, 'X/1.jpg'))).toBe(false)
})

it('names the final file in the list of a browser download', async () => {
  const host = makeHost()
  const { done } = attempt(
    host,
    (ctx) => {
      const { paths } = gallery({ 'OnlyFans/1_42.jpg': 'x' })(ctx)
      const manifestPath = `${paths[0]}.manifest.json`
      writeFileSync(manifestPath, JSON.stringify({ files: paths, posts: 1, images: 1, videos: 0 }))
      const summary = {
        ...{ posts: 1, images: 1, videos: 0, downloaded: 1, existing: 0, failed: 0 },
        ...{ totalSize: 1, reason: 'exhausted', startedAt: 1, manifestPath }
      }
      return { paths, collectionSummary: summary }
    },
    input({ onlyFansMediaId: '42' })
  )
  const { output: result } = await done
  const final = join(dest, 'OnlyFans/1_42.jpg')
  expect(result.collectionSummary.manifestPath).toBe(`${final}.manifest.json`)
  expect(JSON.parse(readFileSync(`${final}.manifest.json`, 'utf8')).files).toEqual([final])
  expect(host.decide.mock.calls[0][1][0].member).toBe('42')
})

it.each(['cancel', 'pause'])('takes back its own files when a %s comes last', async (how) => {
  writeFileSync(join(dest, 'b.jpg'), 'b')
  let handle
  const record = vi.fn(async (_id, { files }) => {
    if (files.length) {
      expect(saved().sort()).toEqual(['a.jpg', 'b.jpg'])
      await handle[how]()
    }
  })
  const host = makeHost({ record })
  const run = attempt(host, gallery({ 'a.jpg': 'a', 'b.jpg': 'b' }))
  handle = run.handle
  expect(await run.done).toEqual({ type: 'cancelled' })
  // The same bytes were there before, so that file is not taken back.
  expect(readdirSync(dest)).toEqual(['b.jpg'])
  expect(host.offer).not.toHaveBeenCalled()
  expect(record).toHaveBeenLastCalledWith('task', { files: [], unresolved: [] })
})

/** What a killed app leaves: the state of the disk at one moment of a run. */
const interrupted = async (moment, link) => {
  const stage = join(dest, '.vidbee', 'party-update', 'task')
  const copy = join(root, 'snapshot')
  const { cpSync } = await import('node:fs')
  const snapshot = () => cpSync(stage, copy, { recursive: true })
  const host = makeHost({
    ...(link ? { link } : {}),
    decide: async (_ref, files) => {
      if (moment === 'before') {
        snapshot()
        throw PartyFailure.make({ code: 'changed' })
      }
      return { decisions: files.map(() => added), missing: [] }
    },
    offer: () => moment === 'reported' && snapshot()
  })
  await attempt(host, gallery({ 'a.jpg': 'a', 'b.jpg': 'b' })).done
  rmSync(stage, { recursive: true, force: true })
  mkdirSync(dirname(stage), { recursive: true })
  cpSync(copy, stage, { recursive: true })
  return stage
}

it('finishes after an interruption without another transfer', async () => {
  const stage = await interrupted('before')
  // One file already had its name when the app was killed.
  linkSync(join(stage, '0', 'a.jpg'), join(dest, 'a.jpg'))
  const host = makeHost()
  const { done, executor } = attempt(host, () => virtualError('unknown', 'no transfer expected'))
  expect(await done).toMatchObject({ type: 'success', output: { fileCount: 2 } })
  expect(executor.run).not.toHaveBeenCalled()
  expect([read('a.jpg'), read('b.jpg')]).toEqual(['a', 'b'])
  expect(statSync(join(dest, 'a.jpg')).nlink).toBe(1)

  rmSync(join(dest, 'a.jpg'))
  rmSync(join(dest, 'b.jpg'))
  await interrupted('reported')
  const again = attempt(makeHost(), () => virtualError('unknown', 'no transfer expected'))
  expect(await again.done).toMatchObject({ type: 'success', output: { fileCount: 2 } })
  expect(again.executor.run).not.toHaveBeenCalled()
  expect(saved()).toHaveLength(2)
})

it('starts over when a file of the interrupted run is gone or damaged', async () => {
  const stage = await interrupted('before')
  writeFileSync(join(stage, '0', 'a.jpg'), 'damaged')
  const { done, executor } = attempt(makeHost(), gallery({ 'a.jpg': 'a', 'b.jpg': 'b' }))
  expect(await done).toMatchObject({ type: 'success' })
  expect(executor.run).toHaveBeenCalledOnce()
  expect(read('a.jpg')).toBe('a')
})

it('leaves nothing behind when the transfer, the drive or the library fails', async () => {
  const folder = join(dest, 'new', 'folder')
  const task = input({ customDownloadPath: folder, downloadPath: folder })
  const signedOut = virtualError('auth-required', 'sign in')
  const host = makeHost()
  expect(await attempt(host, () => signedOut, task).done).toEqual({
    type: 'error',
    error: signedOut,
    exitCode: null
  })
  expect(readdirSync(dest)).toEqual([])
  expect(host.decide).not.toHaveBeenCalled()

  const other = attempt(host, gallery({}), input({ partyUpdate: ref({ volume: '1' }) }))
  expect(await other.done).toMatchObject({ error: { category: 'permission-denied' } })
  expect(other.executor.run).not.toHaveBeenCalled()

  const gone = makeHost({
    plan: async () => Promise.reject(PartyFailure.make({ code: 'missing' }))
  })
  const unlinked = attempt(gone, gallery({}))
  expect(await unlinked.done).toMatchObject({
    error: { rawMessage: expect.stringContaining('withdrawn') }
  })
  expect(unlinked.executor.run).not.toHaveBeenCalled()
  expect(readdirSync(dest)).toEqual([])

  let asked = 0
  const late = makeHost({
    plan: async () => {
      asked += 1
      return asked < 3 ? Promise.reject(PartyFailure.make({ code: 'unavailable' })) : { wanted: [] }
    }
  })
  expect(await attempt(late, gallery({ 'a.jpg': 'a' })).done).toMatchObject({ type: 'success' })
})

it('refuses a stage behind a symbolic link and options that leave the folder', async () => {
  const outside = join(root, 'outside')
  mkdirSync(outside)
  symlinkSync(outside, join(dest, '.vidbee'))
  const run = attempt(makeHost(), gallery({ 'a.jpg': 'a' }))
  expect(await run.done).toMatchObject({ error: { category: 'permission-denied' } })
  expect(run.executor.run).not.toHaveBeenCalled()
  expect(canStage({ ...input(), rawArgs: ['-o', '/x'] })).toBe(false)
  expect(canStage(input({ customFilenameTemplate: '../x.%(ext)s' }))).toBe(false)
  expect(canStage(input({ customFilenameTemplate: '1.%(ext)s' }))).toBe(true)
})
