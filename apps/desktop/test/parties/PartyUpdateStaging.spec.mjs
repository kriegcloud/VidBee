import { createHash } from 'node:crypto'
import {
  chmodSync,
  existsSync,
  linkSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  symlinkSync,
  unlinkSync,
  utimesSync,
  writeFileSync
} from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, beforeEach, expect, it } from '@effect/vitest'
import {
  OnlyFansBrowserExecutor,
  OnlyFansProfiles
} from '@vidbee/browser-capture-legacy/onlyfans-profile'
import { isOutputComplete, virtualError } from '@vidbee/task-queue-legacy'
import Database from 'better-sqlite3'
import * as Effect from 'effect/Effect'
import { vi } from 'vitest'
import {
  galleryPartyOptions,
  makeStagedOriginals,
  partyPublication,
  publishPartyOriginal,
  verifiedPartyOriginal
} from '../../src/main/lib/legacy/PartyDestinations.driver.js'
import { makePartyStorage } from '../../src/main/lib/legacy/PartyStorage.driver.js'
import {
  canStage,
  collectStagedMembers,
  partyUpdateOption,
  stagePartyUpdates
} from '../../src/main/lib/legacy/PartyUpdateStaging.driver.js'
import { namedStamp } from '../../src/main/lib/parties/PartyFilesNode.js'
import { makePartyServices } from '../../src/main/lib/parties/PartyServices.js'
import { decidePartyUpdate } from '../../src/main/lib/parties/PartyUpdateFiles.js'
import { PartyFailure } from '../../src/shared/Parties.model.js'

/** Every change on the drive passes `step` first, so a test can act between two of them. */
const drive = vi.hoisted(() => ({ step: undefined, renumbered: 0n }))
vi.mock('node:fs/promises', async (importOriginal) => {
  const real = await importOriginal()
  const watch =
    (name, run) =>
    async (path, ...args) => {
      drive.step?.(name, path, ...args)
      return run(path, ...args)
    }
  const inspect = (run) => async (path, options) => {
    const info = await run(path, options)
    if (options?.bigint) {
      info.dev += drive.renumbered
    }
    return info
  }
  const changes = ['link', 'mkdir', 'rename', 'rm', 'rmdir', 'unlink', 'writeFile']
  return {
    ...real,
    ...Object.fromEntries(changes.map((name) => [name, watch(name, real[name])])),
    lstat: inspect(real.lstat),
    stat: inspect(real.stat),
    open: async (path, ...args) => {
      drive.step?.('open', path, ...args)
      const file = await real.open(path, ...args)
      const { stat, writeFile } = file
      file.stat = (options) => inspect(() => stat.call(file, options))(path, options)
      file.writeFile = watch('write', (data) => writeFile.call(file, data))
      return file
    }
  }
})

/** No test may open a site. A download without a saved member would start this browser. */
const browser = vi.hoisted(() => ({ launch: vi.fn() }))
vi.mock('playwright-core', () => ({ chromium: { launchPersistentContext: browser.launch } }))

let root
let dest
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'party-staging-'))
  dest = join(root, 'media')
  mkdirSync(dest)
})
afterEach(() => {
  Object.assign(drive, { step: undefined, renumbered: 0n })
  vi.unstubAllEnvs()
  vi.restoreAllMocks()
  rmSync(root, { recursive: true, force: true })
})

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
const saved = () =>
  readdirSync(dest)
    .filter((name) => name !== '.vidbee')
    .sort()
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

it('keeps the publication of each gallery member when checking a mixed transfer', async () => {
  const decide = vi.fn(async (_ref, files) => ({
    decisions: files.map((file) => (file.post === 'photo:1' ? added : { reason: 'unrelated' })),
    missing: []
  }))
  const host = makeHost({ decide })
  const { done } = attempt(host, (ctx) => {
    const { paths } = gallery({ 'a.jpg': 'a', 'b.jpg': 'b' })(ctx)
    const metadata = paths.map((path, index) => ({
      path,
      metadata: JSON.stringify({
        site: 'facebook',
        page: `https://www.facebook.com/photo/?fbid=${index + 1}`,
        post: `photo:${index + 1}`,
        nativePost: null,
        member: '1',
        ordinal: 1,
        expected: 1,
        publishedAt: null,
        author: { handle: 'rei', native: null },
        caption: '',
        commentCount: null,
        hashtags: [],
        coauthors: [],
        fileTags: [],
        postTags: [],
        embedding: 'receipt'
      })
    }))
    return { paths, metadata }
  })
  const result = await done
  expect(decide.mock.calls[0][1].map(({ member, post }) => [member, post])).toEqual([
    ['1', 'photo:1'],
    ['1', 'photo:2']
  ])
  expect(result).toMatchObject({ type: 'success', output: { fileCount: 1 } })
  expect(saved()).toEqual(['a.jpg'])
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
  expect(saved()).toEqual(['a.jpg', 'b.jpg', 'c.jpg'])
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
      expect(saved()).toEqual(['a.jpg', 'b.jpg'])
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

const sha = (bytes) => createHash('sha256').update(bytes).digest('hex')
/** Make `dest` the folder of a party in a private profile. The worker runs without a tagging program. */
const withParty = (folders = {}) => {
  const profile = join(root, 'profile')
  mkdirSync(profile)
  const saved = { 'party:p': dest, ...folders }
  writeFileSync(join(profile, 'party-destinations.json'), JSON.stringify(saved))
  vi.spyOn(process, 'cwd').mockReturnValue(fileURLToPath(new URL('../..', import.meta.url)))
  vi.stubEnv('VIDBEE_EXIFTOOL', join(root, 'no-exiftool'))
  return { profile, originals: () => makeStagedOriginals(profile) }
}
/** What the gallery hook leaves beside a file that it tagged. */
const note = (path, bytes, more) =>
  writeFileSync(
    join(dirname(path), `.vidbee-origin-${sha(path.split('/').at(-1))}`),
    JSON.stringify({ sha: sha(bytes), size: bytes.length, source: null, member: null, ...more })
  )
const tree = (folder = dest) => readdirSync(folder, { recursive: true }).sort()

it('keeps every inner publication away from the private folder', async () => {
  const { profile } = withParty()
  const stage = join(dest, '.vidbee', 'party-update', 'task', '0')
  mkdirSync(stage, { recursive: true })
  writeFileSync(join(dest, 'prior.mp4'), 'same')
  const target = join(stage, 'new.mp4')
  writeFileSync(`${target}.part`, 'same')
  expect(partyPublication(profile, stage)).toBeUndefined()
  expect(
    await publishPartyOriginal(profile, stage, target, 'https://onlyfans.com/1/a')
  ).toBeUndefined()
  expect(existsSync(`${target}.part`)).toBe(true)
  const options = galleryPartyOptions(profile, stage).join(' ')
  expect(options).toContain('party_publication.py:stage')
  expect(options).not.toMatch(/:publish|:prepare|publication=/)
  expect(galleryPartyOptions(profile, dest).join(' ')).toContain('party_publication.py:publish')
  expect(partyPublication(profile, dest).root).toBe(dest)
})

it.each(['worker', 'fallback'])('reuses an identical original with the %s', async (how) => {
  const { originals, profile } = withParty()
  if (how === 'fallback') {
    vi.stubEnv('VIDBEE_COLLECTION_PYTHON', join(root, 'no-python'))
  }
  mkdirSync(join(dest, 'old'))
  const prior = join(dest, 'old', 'prior.jpg')
  writeFileSync(prior, 'received')
  writeFileSync(`${prior}.source.json`, 'their note')
  const before = statSync(prior, { bigint: true })
  const page = 'https://www.facebook.com/photo/?fbid=1'
  const run = () =>
    attempt(host, (ctx) => {
      const result = gallery({ 'f/1.jpg': 'received and tagged' })(ctx)
      writeFileSync(`${result.paths[0]}.source.json`, 'our note')
      note(result.paths[0], 'received', { source: page, member: '1' })
      return result
    })
  const host = makeHost({ originals })
  expect(await run().done).toMatchObject({
    type: 'success',
    output: { filePath: prior, size: 8, fileCount: 1 }
  })
  expect(tree().filter((name) => !name.startsWith('.vidbee'))).toEqual([
    'old',
    'old/prior.jpg',
    'old/prior.jpg.source.json'
  ])
  expect(readFileSync(`${prior}.source.json`, 'utf8')).toBe('their note')
  expect(statSync(prior, { bigint: true }).ino).toBe(before.ino)
  expect(host.record).toHaveBeenLastCalledWith('task', {
    files: [{ sha: sha('received'), outcome: 'copy' }],
    unresolved: []
  })
  expect(host.offer.mock.calls[0][0].paths).toEqual([prior])
  if (how === 'worker') {
    const db = new Database(join(profile, 'party-originals.sqlite'), { readonly: true })
    expect(db.prepare('SELECT path,source,tagged FROM sources').all()).toEqual([
      { path: prior, source: page, tagged: sha('received') }
    ])
    expect(db.prepare('SELECT source,member,path FROM gallery_members').all()).toEqual([
      { source: page, member: '1', path: prior }
    ])
    // The ID of a gallery file is no receipt of a browser download.
    expect(db.prepare('SELECT * FROM profile_members').all()).toEqual([])
    db.close()
  }
  // A cancelled update never takes a file back that was there before.
  rmSync(join(dest, '.vidbee'), { recursive: true })
  let again
  host.record.mockImplementation(async (_id, { files }) => {
    if (files.length) {
      await again.handle.cancel()
    }
  })
  again = run()
  expect(await again.done).toEqual({ type: 'cancelled' })
  expect(readFileSync(prior, 'utf8')).toBe('received')
})

it('places what the party lacks and links its source', async () => {
  const { originals, profile } = withParty()
  const host = makeHost({ originals })
  const page = 'https://www.facebook.com/photo/?fbid=2'
  const { done } = attempt(host, (ctx) => {
    const result = gallery({ '2.jpg': 'tagged' })(ctx)
    note(result.paths[0], 'raw', { source: page })
    return result
  })
  expect((await done).output.filePath).toBe(join(dest, '2.jpg'))
  expect(host.record.mock.calls[0][1].files).toEqual([{ sha: sha('tagged'), outcome: 'new' }])
  const db = new Database(join(profile, 'party-originals.sqlite'), { readonly: true })
  expect(db.prepare('SELECT origin,path,tagged FROM originals').all()).toEqual([
    { origin: sha('raw'), path: join(dest, '2.jpg'), tagged: sha('tagged') }
  ])
  db.close()
  expect(saved()).toEqual(['2.jpg'])
})

const page = 'https://onlyfans.com/123/sample'
const photo = 'OnlyFans/sample/photos/123_456.jpg'
const photoTask = () => ({
  ...input({ onlyFansProfile: 'https://onlyfans.com/sample', onlyFansMediaId: '456' }),
  kind: 'social-media',
  url: page
})
/** The real browser executor with a saved map, which looks for the saved member of the party first. */
const browserDownload = (profile) => (ctx) => {
  const maps = join(root, 'maps')
  mkdirSync(maps, { recursive: true })
  const item = { id: '456', postId: '123', category: 'photos', state: 'available' }
  writeFileSync(
    join(maps, 'sample.json'),
    JSON.stringify({
      ...{ username: 'sample', profileUrl: 'https://onlyfans.com/sample', state: 'complete' },
      ...{ updatedAt: 1, pages: 1, items: [{ ...item, downloaded: true }] }
    })
  )
  const profiles = new OnlyFansProfiles(maps, () => dest, undefined, {
    lookup: (...request) => verifiedPartyOriginal(profile, ...request),
    missing: () => false,
    restore: async () => undefined
  })
  const executor = new OnlyFansBrowserExecutor(profiles, { run: vi.fn() }, () => dest)
  const ignored = { onSpawn: vi.fn(), onProgress: vi.fn(), onStd: vi.fn() }
  return new Promise((resolve) => {
    const onFinish = ({ result }) =>
      resolve(
        result.type === 'success'
          ? { paths: [result.output.filePath], outputDirectory: undefined, ...result.output }
          : result.error
      )
    executor.run(ctx, { ...ignored, onFinish })
  })
}
/** Save the photo as an ordinary download does, with the receipt of its member. */
const savePhoto = async (profile) => {
  const path = join(dest, photo)
  mkdirSync(dirname(path), { recursive: true })
  writeFileSync(`${path}.part`, 'photo')
  await publishPartyOriginal(profile, dest, path, page, '456')
  return path
}
const complete = ({ output: result }) =>
  isOutputComplete('social-media', result, { filePresent: existsSync })

it('takes the saved member of a browser download without a transfer', async () => {
  const { originals, profile } = withParty()
  const prior = await savePhoto(profile)
  writeFileSync(`${prior}.source.json`, 'their note')
  const stamp = await namedStamp(prior)
  const host = makeHost({ originals })
  const result = await attempt(host, browserDownload(profile), photoTask()).done
  expect(result).toMatchObject({
    type: 'success',
    output: { filePath: prior, memberPaths: [prior], size: 5, fileCount: 1, skippedCount: 1 }
  })
  expect(complete(result)).toBe(true)
  expect(host.record).toHaveBeenLastCalledWith('task', {
    files: [{ sha: sha('photo'), member: '456', outcome: 'copy' }],
    unresolved: []
  })
  expect(host.offer.mock.calls[0][0].paths).toEqual([prior])
  // Neither the file nor the note beside it changed, and there is no second copy.
  expect(await namedStamp(prior)).toBe(stamp)
  expect(readFileSync(`${prior}.source.json`, 'utf8')).toBe('their note')
  expect(readdirSync(dirname(prior)).sort()).toEqual(['123_456.jpg', '123_456.jpg.source.json'])
  expect(saved()).toEqual(['OnlyFans'])
  expect(await verifiedPartyOriginal(profile, dest, page, '456', false)).toEqual({
    path: prior,
    size: 5
  })
  expect(browser.launch).not.toHaveBeenCalled()
})

it('gives a lost file its former name from the saved member', async () => {
  const { originals, profile } = withParty()
  const prior = await savePhoto(profile)
  const former = await lose('album/my own name.jpg')
  const decide = async () => ({ decisions: [{ outcome: 'restored', former }], missing: [] })
  const host = makeHost({ originals, decide })
  const result = await attempt(host, browserDownload(profile), photoTask()).done
  expect(result).toMatchObject({ type: 'success', output: { filePath: former[0].path } })
  // The queue accepts a photo without a list only in the shape of a saved one.
  expect(complete(result)).toBe(true)
  expect([prior, former[0].path].map((path) => readFileSync(path, 'utf8'))).toEqual([
    'photo',
    'photo'
  ])
  expect(browser.launch).not.toHaveBeenCalled()
})

const photoTransfer = (ctx) => {
  const { paths } = gallery({ [photo]: 'photo' })(ctx)
  const manifestPath = `${paths[0]}.manifest.json`
  writeFileSync(manifestPath, JSON.stringify({ files: paths, posts: 1, images: 1, videos: 0 }))
  const summary = {
    ...{ posts: 1, images: 1, videos: 0, downloaded: 1, existing: 0, failed: 0 },
    ...{ totalSize: 5, reason: 'exhausted', startedAt: 1, manifestPath }
  }
  return { paths, collectionSummary: summary }
}

it('saves the receipt of a new browser file for later downloads', async () => {
  const { originals, profile } = withParty()
  const result = await attempt(makeHost({ originals }), photoTransfer, photoTask()).done
  expect(complete(result)).toBe(true)
  const final = join(dest, photo)
  const lookup = (member) => verifiedPartyOriginal(profile, dest, page, member, false)
  expect(await lookup('456')).toEqual({ path: final, size: 5 })
  expect(await lookup('457')).toBeUndefined()
  const db = new Database(join(profile, 'party-originals.sqlite'), { readonly: true })
  expect(db.prepare('SELECT source,member,path,tagged FROM profile_members').all()).toEqual([
    { source: page, member: '456', path: final, tagged: sha('photo') }
  ])
  expect(db.prepare('SELECT * FROM gallery_members').all()).toEqual([])
  db.close()
  // The next update needs no transfer.
  rmSync(join(dest, '.vidbee'), { recursive: true })
  const again = await attempt(makeHost({ originals }), browserDownload(profile), photoTask()).done
  expect(again).toMatchObject({ type: 'success', output: { filePath: final, skippedCount: 1 } })
  expect(browser.launch).not.toHaveBeenCalled()
})

it('knows the browser file that a killed run placed when it finds it as the saved member', async () => {
  const { originals, profile } = withParty()
  let settled = false
  const first = makeHost({
    originals,
    record: async (_id, { files }) => {
      settled ||= files.length > 0
    }
  })
  const dead = await killed(
    () => settled,
    () => attempt(first, photoTransfer, photoTask()).done
  )
  expect(dead).toBe(true)
  // Without its staged file the retry has to acquire the photo again.
  unlinkSync(join(dest, '.vidbee', 'party-update', 'task', '0', photo))
  const host = makeHost({ originals })
  const result = await attempt(host, browserDownload(profile), photoTask()).done
  expect(result).toMatchObject({ type: 'success', output: { filePath: join(dest, photo) } })
  expect(complete(result)).toBe(true)
  expect(outcomes(host)).toEqual(['new'])
  expect(saved()).toEqual(['OnlyFans'])
  expect(browser.launch).not.toHaveBeenCalled()
})

it('asks the library about the received bytes and about the original before it reuses one', async () => {
  const { originals } = withParty()
  writeFileSync(join(dest, 'hidden.jpg'), 'raw')
  const hides = (hidden) => async (_ref, files) => ({
    decisions: files.map((file) => (file.sha === hidden ? { reason: 'excluded' } : added)),
    missing: []
  })
  const run = (host, bytes, origin) =>
    attempt(host, (ctx) => {
      const result = gallery({ 'x.jpg': bytes })(ctx)
      if (origin) {
        note(result.paths[0], origin)
      }
      return result
    }).done
  const refused = {
    type: 'error',
    error: { rawMessage: expect.stringContaining('party-update:excluded') }
  }
  expect(
    await run(makeHost({ originals, decide: hides(sha('raw')) }), 'tagged', 'raw')
  ).toMatchObject(refused)
  // The original has another source embedded, so only the search tells which content it has now.
  const found = { path: join(dest, 'hidden.jpg'), sha: sha('raw') }
  const search = () => ({ ...originals(), find: async () => [found] })
  expect(
    await run(makeHost({ originals: search, decide: hides(sha('raw')) }), 'other')
  ).toMatchObject(refused)
  expect(saved()).toEqual(['hidden.jpg'])
})

/** Run with the real decisions about a post whose first photo is kept and whose second one was forgotten. */
const withDecisions = (kept, forgotten, run) =>
  Effect.runPromise(
    Effect.gen(function* () {
      const storage = makePartyStorage(root)
      yield* Effect.addFinalizer(() => Effect.sync(storage.close))
      const db = yield* storage.open
      const link = `{"accountId":"a","accountVersion":1,"link":"1.0","site":"instagram","url":"url","name":"rei"}`
      for (const statement of [
        "INSERT INTO party VALUES('p','Rei','person','first')",
        "INSERT INTO account(id,site,handle,url) VALUES('a','instagram','rei','url')",
        "INSERT INTO claim VALUES('a','p')",
        "INSERT INTO mapped_post(id,observed_id,listing,post,url) VALUES('m','a','posts','1','url')",
        `INSERT INTO party_update(id,party_id,request_id,started,body)
        VALUES('u','p','test',1,'{"generation":0,"links":[${link}]}')`,
        `INSERT INTO content(id,kind,sha) VALUES('kept','image','${kept}')`,
        `INSERT INTO occurrence(id,item_id,path,stamp,saved)
        VALUES('kept','kept','${join(dest, 'kept.jpg')}','1:1:1:1:1:1',5)`,
        `INSERT INTO observation(id,occurrence_id,observed_id,account_id,listing,post,member,task_id,reason,state)
        VALUES('kept','kept','a','a','posts','1','1','old','test','supported')`,
        `INSERT INTO ignored VALUES('${forgotten}')`,
        `INSERT INTO forgotten_file(task_id,sha,files) VALUES('old','${forgotten}',1)`
      ]) {
        yield* db.exec(statement)
      }
      yield* db.advance()
      const app = makePartyServices({ db, storage, files: {}, liveTask: () => false })
      const decide = (target, files) => Effect.runPromise(decidePartyUpdate(app, target, files))
      yield* Effect.promise(() => run(decide))
    }).pipe(Effect.scoped)
  )
/** Three photos with an embedded source. The third one is new at the site. */
const taggedPost = (ctx) => {
  const result = gallery(
    Object.fromEntries(
      ['kept', 'forgotten', 'fresh'].map((name, index) => [
        `2026-01-02_${index + 1}.jpg`,
        `${name} tagged`
      ])
    )
  )(ctx)
  for (const path of result.paths) {
    note(path, readFileSync(path, 'utf8').replace('tagged', 'raw'))
  }
  return result
}

it.each([
  ['tagged', 'tagged'],
  ['tagged', 'raw'],
  ['raw', 'tagged'],
  ['raw', 'raw']
])(
  'adds a new photo when the library knows the %s companion and the %s forgotten photo',
  async (kept, forgotten) => {
    const { originals } = withParty()
    const task = { ...input(), kind: 'instagram-profile-category' }
    await withDecisions(sha(`kept ${kept}`), sha(`forgotten ${forgotten}`), async (decide) => {
      const host = makeHost({ originals, decide })
      expect(await attempt(host, taggedPost, task).done).toMatchObject({ type: 'success' })
      expect(host.record).toHaveBeenLastCalledWith('task', {
        files: [{ sha: sha('fresh tagged'), member: '3', outcome: 'new' }],
        unresolved: [{ reason: 'forgotten', member: '2' }]
      })
      expect(saved()).toEqual(['2026-01-02_3.jpg'])

      // The party has the new photo already, but with the source of another post in it.
      rmSync(join(dest, '.vidbee'), { recursive: true })
      const prior = join(dest, 'prior.jpg')
      renameSync(join(dest, '2026-01-02_3.jpg'), prior)
      writeFileSync(prior, 'fresh elsewhere')
      const found = { path: prior, sha: sha('fresh elsewhere') }
      const search = () => ({ ...originals(), find: async () => [found] })
      const again = makeHost({ originals: search, decide })
      expect(await attempt(again, taggedPost, task).done).toMatchObject({
        type: 'success',
        output: { filePath: prior }
      })
      expect(saved()).toEqual(['prior.jpg'])
    })
  }
)

it('leaves a new photo out while the forgotten one came back with other bytes', async () => {
  const task = { ...input(), kind: 'instagram-profile-category' }
  await withDecisions(sha('kept tagged'), sha('forgotten before'), async (decide) => {
    const host = makeHost({ decide })
    expect(await attempt(host, taggedPost, task).done).toMatchObject({
      error: { rawMessage: expect.stringContaining('party-update:unproven') }
    })
    expect(saved()).toEqual([])
  })
})

it('publishes nothing of a transfer that failed or that belongs to another party', async () => {
  const inner = join(dest, 'theirs')
  const { originals } = withParty({ 'party:q': inner })
  mkdirSync(inner)
  writeFileSync(join(inner, 'same.jpg'), 'same')
  const host = makeHost({ originals })
  const failed = attempt(host, (ctx) => {
    gallery({ 'a.jpg': 'a' })(ctx)
    return virtualError('auth-required', 'stopped after the first file')
  })
  expect(await failed.done).toMatchObject({ type: 'error' })
  expect(tree()).toEqual(['theirs', 'theirs/same.jpg'])
  expect(await attempt(host, gallery({ 'theirs/b.jpg': 'b' })).done).toMatchObject({
    error: { rawMessage: expect.stringContaining('party-update:conflict') }
  })
  // The other party has these bytes, but this one does not.
  const { output: own } = await attempt(host, gallery({ 'c.jpg': 'same' })).done
  expect(own.filePath).toBe(join(dest, 'c.jpg'))
  expect(readdirSync(inner)).toEqual(['same.jpg'])
})

it('adds the same bytes once when two updates bring them together', async () => {
  const { originals } = withParty()
  const runs = ['one', 'two'].map((taskId) => {
    const task = input({ partyUpdate: { ...ref(), taskId } })
    return attempt(makeHost({ originals }), gallery({ [`${taskId}.jpg`]: 'same' }), task, {
      taskId,
      attemptId: taskId
    }).done
  })
  const [first, second] = await Promise.all(runs)
  expect(first.output.filePath).toBe(second.output.filePath)
  expect(saved()).toHaveLength(1)
})

it.each(['replaced', 'edited'])('leaves a file alone that was %s before a cancel', async (how) => {
  let run
  const record = async (_id, { files }) => {
    if (files.length) {
      if (how === 'replaced') {
        // The drive often gives the new file the number of the old one.
        rmSync(join(dest, '.vidbee'), { recursive: true })
        unlinkSync(join(dest, 'a.jpg'))
      }
      writeFileSync(join(dest, 'a.jpg'), 'mine')
      await run.handle.cancel()
    }
  }
  run = attempt(makeHost({ record }), gallery({ 'a.jpg': 'a' }))
  expect(await run.done).toEqual({ type: 'cancelled' })
  expect(read('a.jpg')).toBe('mine')
})

it('does not remove the folder of a retry when the finished run cleans up', async () => {
  const timers = vi.spyOn(globalThis, 'setTimeout')
  const host = makeHost()
  expect(await attempt(host, gallery({ 'a.jpg': 'a' })).done).toMatchObject({ type: 'success' })
  const cleanups = (count) =>
    vi.waitFor(() => {
      const found = timers.mock.calls.filter(([, time]) => time === 10_000)
      expect(found).toHaveLength(count)
      return found[count - 1][0]
    })
  const late = await cleanups(1)
  rmSync(join(dest, '.vidbee', 'party-update', 'task', 'journal.json'))
  const again = attempt(host, async (ctx) => {
    const result = gallery({ 'b.jpg': 'b' })(ctx)
    await late()
    expect(existsSync(result.paths[0])).toBe(true)
    return result
  })
  expect(await again.done).toMatchObject({ type: 'success' })
  await (await cleanups(2))()
  expect(tree()).toEqual(['a.jpg', 'b.jpg'])
})

it('sweeps only old folders that hold nothing but an update', async () => {
  const parent = join(dest, '.vidbee', 'party-update')
  const long = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000)
  const stage = (name, files, owner = name) => {
    mkdirSync(join(parent, name, '0'), { recursive: true })
    writeFileSync(join(parent, name, '0', 'x.jpg'), 'abc')
    if (owner) {
      files['owner.json'] = JSON.stringify({ version: 1, task: owner })
    }
    for (const [file, bytes] of Object.entries(files)) {
      writeFileSync(join(parent, name, file), bytes)
    }
    for (const entry of ['', ...tree(join(parent, name)).reverse()]) {
      utimesSync(join(parent, name, entry), long, long)
    }
    utimesSync(join(parent, name), long, long)
  }
  writeFileSync(join(dest, 'cut.jpg'), 'ab')
  writeFileSync(join(dest, 'other.jpg'), 'xy')
  const claim = (name) => {
    const info = statSync(join(dest, name), { bigint: true })
    return {
      to: join(dest, name),
      born: String(info.birthtimeNs),
      from: join(parent, 'old', '0', 'x.jpg')
    }
  }
  const journal = {
    ...{ version: 1, path: dest, files: [], slots: [{ from: join(parent, 'old', '0'), to: dest }] },
    output: { filePath: '', size: 0, durationMs: null, sha256: null },
    claims: [claim('cut.jpg'), claim('other.jpg')]
  }
  stage('old', { 'journal.json': JSON.stringify(journal) })
  stage('strange', { 'letter.txt': 'keep' })
  stage('unmarked', {}, null)
  stage('renamed', {}, 'another')
  stage('busy', {})
  utimesSync(join(parent, 'busy', '0', 'x.jpg'), new Date(), new Date())
  expect(await attempt(makeHost(), gallery({ 'a.jpg': 'a' })).done).toMatchObject({
    type: 'success'
  })
  expect(readdirSync(parent).sort()).toEqual(['busy', 'renamed', 'strange', 'task', 'unmarked'])
  expect(readFileSync(join(parent, 'strange', 'letter.txt'), 'utf8')).toBe('keep')
  // The copy that the killed app cut off is gone. The file that took the other name since is not.
  expect(saved()).toEqual(['a.jpg', 'other.jpg'])
})

it('refuses a private folder with other content and makes nothing behind a link', async () => {
  const stage = join(dest, '.vidbee', 'party-update', 'task')
  mkdirSync(stage, { recursive: true })
  writeFileSync(join(stage, 'letter.txt'), 'keep')
  const host = makeHost()
  const refused = { error: { category: 'permission-denied' } }
  expect(await attempt(host, gallery({ 'a.jpg': 'a' })).done).toMatchObject(refused)
  expect(readFileSync(join(stage, 'letter.txt'), 'utf8')).toBe('keep')
  rmSync(join(dest, '.vidbee'), { recursive: true })
  const outside = join(root, 'outside')
  mkdirSync(outside)
  symlinkSync(outside, join(dest, '.vidbee'))
  expect(await attempt(host, gallery({ 'a.jpg': 'a' })).done).toMatchObject(refused)
  expect(readdirSync(outside)).toEqual([])
  rmSync(join(dest, '.vidbee'))
  symlinkSync(outside, join(dest, 'album'))
  expect(await attempt(host, gallery({ 'album/new/a.jpg': 'a' })).done).toMatchObject({
    error: { rawMessage: expect.stringContaining('party-update:conflict') }
  })
  expect(readdirSync(outside)).toEqual([])
})

it('finishes a copy that was cut off, but not over a file that is not its own', async () => {
  const link = async () => Promise.reject(noLinks())
  for (const [there, expected] of [
    ['lon', 'success'],
    ['own', 'error']
  ]) {
    const stage = await interrupted('before', link)
    writeFileSync(join(stage, '0', 'a.jpg'), 'long')
    writeFileSync(join(dest, 'a.jpg'), there)
    const info = statSync(join(dest, 'a.jpg'), { bigint: true })
    const path = join(stage, 'journal.json')
    const journal = JSON.parse(readFileSync(path, 'utf8'))
    journal.files = journal.files.slice(0, 1).map((file) => ({ ...file, sha: sha('long') }))
    journal.claims = [
      {
        to: join(dest, 'a.jpg'),
        from: join(stage, '0', 'a.jpg'),
        born: String(info.birthtimeNs)
      }
    ]
    writeFileSync(path, JSON.stringify(journal))
    const { done } = attempt(makeHost({ link }), gallery({}))
    expect((await done).type).toBe(expected)
    expect(read('a.jpg')).toBe(expected === 'success' ? 'long' : 'own')
    rmSync(join(dest, 'a.jpg'))
    rmSync(join(dest, '.vidbee'), { recursive: true, force: true })
  }
})

it('ignores a journal that leads out of the folders of its task', async () => {
  const stage = await interrupted('before')
  const outside = join(root, 'outside')
  const path = join(stage, 'journal.json')
  const journal = JSON.parse(readFileSync(path, 'utf8'))
  journal.slots[0].to = outside
  writeFileSync(path, JSON.stringify(journal))
  const { done, executor } = attempt(makeHost(), gallery({ 'a.jpg': 'a' }))
  expect((await done).output.filePath).toBe(join(dest, 'a.jpg'))
  expect(executor.run).toHaveBeenCalledOnce()
  expect(existsSync(outside)).toBe(false)
})

it.skipIf(process.getuid?.() === 0)(
  'leaves no part of a copy that cannot be finished',
  async () => {
    const stage = join(dest, '.vidbee', 'party-update', 'task')
    const link = async () => {
      // The journal cannot be saved any more, as on a full drive.
      chmodSync(stage, 0o500)
      throw noLinks()
    }
    const record = async () => {
      chmodSync(stage, 0o700)
    }
    const { done } = attempt(makeHost({ link, record }), gallery({ 'new/a.jpg': 'long' }))
    expect(await done).toMatchObject({
      error: { rawMessage: expect.stringContaining('party-update:storage') }
    })
    expect(tree()).toEqual([])
  }
)

/** The same files under other names. They keep their identity, as they do when an app is killed. */
const twin = (from, to) => {
  mkdirSync(to)
  for (const entry of readdirSync(from, { withFileTypes: true })) {
    const make = entry.isDirectory() ? twin : linkSync
    make(join(from, entry.name), join(to, entry.name))
  }
}
/** Kill a run right before one of its steps and leave the drive as it was then. Tells whether that step came. */
const killed = async (at, run) => {
  const copy = join(root, 'copy')
  let count = 0
  let dead = false
  drive.step = (...step) => {
    count += 1
    if (!dead && at(step, count)) {
      twin(dest, copy)
      dead = true
    }
    if (dead) {
      throw Object.assign(new Error('killed'), { code: 'EIO' })
    }
  }
  await run()
  drive.step = undefined
  if (dead) {
    rmSync(dest, { recursive: true })
    renameSync(copy, dest)
  }
  return dead
}
const pair = { 'a.jpg': 'long a', 'b.jpg': 'long b' }
const beforeSecond = ([name, path, to]) =>
  (name === 'link' && to === join(dest, 'b.jpg')) ||
  (name === 'open' && path === join(dest, 'b.jpg'))
const noTransfer = () => virtualError('unknown', 'no transfer expected')
const outcomes = (host) => host.record.mock.lastCall[1].files.map(({ outcome }) => outcome)
const copying = { link: async () => Promise.reject(noLinks()) }

it.each([
  ['linked', {}],
  ['copied', copying]
])(
  'continues after a kill at any step while files are %s',
  { timeout: 30_000 },
  async (_how, link) => {
    const run = (host = makeHost(link)) => attempt(host, gallery(pair)).done
    const refuse = async (_ref, files) => ({
      decisions: files.map(() => ({ reason: 'excluded' })),
      missing: []
    })
    const reset = () => {
      rmSync(dest, { recursive: true })
      mkdirSync(dest)
    }
    let steps = 0
    while (await killed((_step, count) => count === steps + 1, run)) {
      steps += 1
      const host = makeHost(link)
      expect(await run(host), `step ${steps}`).toMatchObject({ output: { fileCount: 2 } })
      expect(saved().map(read), `step ${steps}`).toEqual(['long a', 'long b'])
      if (host.record.mock.calls.length) {
        expect(outcomes(host), `step ${steps}`).toEqual(['new', 'new'])
      }
      // If the library refuses the files by then, no part of one keeps its name.
      reset()
      await killed((_step, count) => count === steps, run)
      await run(makeHost({ ...link, decide: refuse }))
      expect(['long a', 'long b'], `step ${steps}`).toEqual(
        expect.arrayContaining(saved().map(read))
      )
      // The next run can be killed as well.
      reset()
      await killed(beforeSecond, run)
      await killed((_step, count) => count === steps, run)
      expect(await run(), `step ${steps}`).toMatchObject({ output: { fileCount: 2 } })
      expect(saved().map(read), `step ${steps}`).toEqual(['long a', 'long b'])
      reset()
    }
    expect(steps).toBeGreaterThan(15)
  }
)

/** Kill a run that copies `a.jpg`, after its first bytes. */
const cutOff = async () => {
  const staged = join(dest, '.vidbee', 'party-update', 'task', '0', 'a.jpg')
  const place = join(dest, 'a.jpg')
  const reads = ([name, path]) => name === 'open' && path === staged && existsSync(place)
  await killed(reads, () => attempt(makeHost(copying), gallery({ 'a.jpg': 'long' })).done)
  writeFileSync(place, 'lon', { flag: 'r+' })
  return { staged, place }
}

it('replaces its cut-off copy also when the drive got another number', async () => {
  await cutOff()
  drive.renumbered = 1n
  const volume = String(statSync(dest, { bigint: true }).dev + 1n)
  const host = makeHost(copying)
  const { done } = attempt(host, noTransfer, input({ partyUpdate: ref({ volume }) }))
  expect(await done).toMatchObject({ type: 'success' })
  expect(read('a.jpg')).toBe('long')
  expect(outcomes(host)).toEqual(['new'])
})

it('keeps a file that takes the name while a cut-off copy is compared', async () => {
  const { staged, place } = await cutOff()
  let compared = false
  drive.step = (name, path, flags) => {
    if (name === 'open' && path === place && flags !== 'wx') {
      compared = true
    } else if (name === 'open' && path === staged && compared) {
      compared = false
      unlinkSync(place)
      writeFileSync(place, 'mine')
    }
  }
  expect(await attempt(makeHost(copying), noTransfer).done).toMatchObject({
    error: { rawMessage: expect.stringContaining('party-update:conflict') }
  })
  expect(read('a.jpg')).toBe('mine')
})

it('can use its folder again after a full drive stopped a retry', async () => {
  await killed(beforeSecond, () => attempt(makeHost(), gallery(pair)).done)
  drive.step = (name) => {
    if (name === 'write' || name === 'writeFile') {
      throw Object.assign(new Error('full'), { code: 'ENOSPC' })
    }
  }
  expect(await attempt(makeHost(), noTransfer).done).toMatchObject({
    error: { category: 'disk-full' }
  })
  drive.step = undefined
  const { done, executor } = attempt(makeHost(), noTransfer)
  expect(await done).toMatchObject({ type: 'success', output: { fileCount: 2 } })
  expect(executor.run).not.toHaveBeenCalled()
})

it.each(['present', 'changed'])(
  'counts a file that a killed run gave back and the library calls %s',
  async (reason) => {
    const [former] = await lose('album/my own name.jpg')
    const decide = (first) => async () => ({ decisions: [first, added], missing: [] })
    const lost = makeHost({ decide: decide({ outcome: 'restored', former: [former] }) })
    await killed(beforeSecond, () => attempt(lost, gallery(pair)).done)
    expect(readFileSync(former.path, 'utf8')).toBe('long a')
    const host = makeHost({ decide: decide({ reason }) })
    expect((await attempt(host, noTransfer).done).output.memberPaths).toEqual([
      former.path,
      join(dest, 'b.jpg')
    ])
    expect(host.record.mock.lastCall[1]).toMatchObject({
      files: [{ outcome: 'restored' }, { outcome: 'new' }],
      unresolved: []
    })
    // Another file at that place is no result of this task.
    rmSync(dest, { recursive: true })
    mkdirSync(dest)
    await lose('album/my own name.jpg')
    await killed(beforeSecond, () => attempt(lost, gallery(pair)).done)
    unlinkSync(former.path)
    writeFileSync(former.path, 'theirs')
    await attempt(host, noTransfer).done
    expect(outcomes(host)).toEqual(['new'])
    expect(readFileSync(former.path, 'utf8')).toBe('theirs')
  }
)

it('knows its own file when a damaged stage needs another transfer', async () => {
  await killed(beforeSecond, () => attempt(makeHost(), gallery(pair)).done)
  writeFileSync(join(dest, '.vidbee', 'party-update', 'task', '0', 'b.jpg'), 'damaged')
  const host = makeHost()
  const { done, executor } = attempt(host, gallery(pair))
  expect(await done).toMatchObject({ type: 'success' })
  expect(executor.run).toHaveBeenCalledOnce()
  expect(outcomes(host)).toEqual(['new', 'new'])
})

/** Places of files that are gone, as the library has them on record. */
const lose = async (...names) => {
  const former = []
  for (const name of names) {
    const path = join(dest, name)
    mkdirSync(dirname(path), { recursive: true })
    writeFileSync(path, 'old')
    former.push({ path, stamp: await namedStamp(path) })
    rmSync(path)
  }
  return former
}

it('adds no second copy when a lost file comes back at another of its places', async () => {
  const former = await lose('one/a.jpg', 'two/a.jpg')
  const [one, two] = former.map(({ path }) => path)
  const run = async (bytes) => {
    const decide = async () => {
      writeFileSync(two, bytes)
      return { decisions: [{ outcome: 'restored', former }], missing: [] }
    }
    const host = makeHost({ decide })
    const result = await attempt(host, gallery({ 'x.jpg': 'back' })).done
    return { ...result, outcomes: outcomes(host) }
  }
  expect(await run('back')).toMatchObject({ output: { filePath: two }, outcomes: ['copy'] })
  expect(existsSync(one)).toBe(false)
  // A file with other bytes is not the lost one. It stays, and the free place is right.
  rmSync(join(dest, '.vidbee'), { recursive: true })
  expect(await run('theirs')).toMatchObject({ output: { filePath: one }, outcomes: ['restored'] })
  expect(readFileSync(two, 'utf8')).toBe('theirs')
})

it('gives a lost file its former name before a new file of the post can take it', async () => {
  const former = await lose('f/1.jpg')
  const decide = async () => ({
    decisions: [added, { outcome: 'restored', former }, added],
    missing: []
  })
  const host = makeHost({ decide })
  const files = { 'f/1.jpg': 'new', 'f/2.jpg': 'back', 'f/0.jpg': 'other' }
  expect((await attempt(host, gallery(files)).done).output.memberPaths).toEqual([
    former[0].path,
    join(dest, 'f', '0.jpg')
  ])
  expect(readFileSync(former[0].path, 'utf8')).toBe('back')
  expect(host.record.mock.lastCall[1]).toMatchObject({
    files: [{ outcome: 'restored' }, { outcome: 'new' }],
    unresolved: [{ reason: 'conflict' }]
  })
})

/** One of several updates that run at the same time. */
const update = (taskId, host, files) =>
  attempt(host, gallery(files), input({ partyUpdate: { ...ref(), taskId } }), {
    taskId,
    attemptId: taskId
  })

it('leaves out what the owner hides while the update waits for another one', async () => {
  const [entered, release] = [Promise.withResolvers(), Promise.withResolvers()]
  const find = async (_folder, files) => {
    entered.resolve()
    await release.promise
    return files.map(() => undefined)
  }
  const { originals } = withParty()
  const slow = makeHost({ originals: () => ({ ...originals(), find }) })
  const first = update('one', slow, { 'a.jpg': 'a' })
  await entered.promise
  let answer = added
  const decide = async () => ({ decisions: [answer], missing: [] })
  const second = update('two', makeHost({ originals, decide }), { 'b.jpg': 'b' })
  // It checked its file and is about to wait.
  await vi.waitFor(() => expect(second.events.onStd).toHaveBeenCalledTimes(2))
  answer = { reason: 'excluded' }
  release.resolve()
  expect(await first.done).toMatchObject({ type: 'success' })
  expect(await second.done).toMatchObject({
    error: { rawMessage: expect.stringContaining('party-update:excluded') }
  })
  expect(saved()).toEqual(['a.jpg'])
})

it('keeps the file of a cancelled update that another one uses by then', async () => {
  const { originals } = withParty()
  let second
  const record = async (_id, { files }) => {
    if (files.length) {
      second = await update('two', makeHost({ originals }), { 'two.jpg': 'same' }).done
      await first.handle.cancel()
    }
  }
  const first = update('one', makeHost({ originals, record }), { 'one.jpg': 'same', 'x.jpg': 'x' })
  expect(await first.done).toEqual({ type: 'cancelled' })
  expect(second.output.filePath).toBe(join(dest, 'one.jpg'))
  expect(saved()).toEqual(['one.jpg'])
})

it('leaves an empty replacement at the name of a cut-off copy', async () => {
  const { place } = await cutOff()
  renameSync(place, join(root, 'part'))
  writeFileSync(place, '')
  const identity = statSync(place, { bigint: true }).ino
  const result = await attempt(makeHost(copying), noTransfer).done
  expect(read('a.jpg')).toBe('')
  expect(statSync(place, { bigint: true }).ino).toBe(identity)
  expect(result).toMatchObject({
    error: { rawMessage: expect.stringContaining('party-update:conflict') }
  })
})

it('keeps a completed file when a resumed run is cancelled before reporting', async () => {
  await killed(beforeSecond, () => attempt(makeHost(), gallery(pair)).done)
  const existing = statSync(join(dest, 'a.jpg'), { bigint: true })
  const host = makeHost({
    record: async (_id, { files }) => {
      if (files.length) {
        await retry.handle.cancel()
      }
    }
  })
  const retry = attempt(host, noTransfer)
  expect(await retry.done).toEqual({ type: 'cancelled' })
  expect(saved()).toEqual(['a.jpg'])
  expect(read('a.jpg')).toBe('long a')
  expect(statSync(join(dest, 'a.jpg'), { bigint: true }).ino).toBe(existing.ino)
})
