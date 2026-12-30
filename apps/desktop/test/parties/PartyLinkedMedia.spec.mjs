import { mkdirSync, mkdtempSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it } from '@effect/vitest'
import * as Effect from 'effect/Effect'
import { vi } from 'vitest'
import { makePartyDownloads } from '../../src/main/lib/legacy/PartyDownloads.driver.js'
import { makePartyStorage } from '../../src/main/lib/legacy/PartyStorage.driver.js'
import { makeDownloadBatches } from '../../src/main/lib/parties/PartyDownloadBatches.js'
import { candidates } from '../../src/main/lib/parties/PartyDownloadCandidates.js'
import {
  deviceFromStamp,
  physicalStamp,
  probePhysicalFile
} from '../../src/main/lib/parties/PartyFilesNode.js'
import { readHealth, recoveryCandidates } from '../../src/main/lib/parties/PartyHealth.js'
import { scanLibrary } from '../../src/main/lib/parties/PartyScan.js'
import { makePartyServices } from '../../src/main/lib/parties/PartyServices.js'
import { TextId } from '../../src/main/lib/parties/PartyStore.js'
import { setDesktopTaskQueueRef } from '../../src/main/lib/queue-ref.js'
import { linkedSource } from '../../src/shared/PartyLinkedMedia.model.js'

const host = vi.hoisted(() => ({ root: '' }))
vi.mock('electron', () => ({ app: { getPath: () => host.root } }))
vi.mock('../../src/main/settings.compatibility.js', () => ({
  settingsManager: { getAll: () => ({ downloadPath: host.root }) }
}))
vi.mock('../../src/main/lib/task-queue-host.js', () => ({ isDesktopTaskQueueReady: () => true }))
vi.mock('../../src/main/utils/logger.js', () => ({
  scopedLoggers: { download: { warn: vi.fn() } }
}))
vi.mock('../../src/main/lib/command-utils.js', () => ({ toSharedSettings: (value) => value }))
vi.mock('../../src/main/lib/legacy/DownloadReconciliation.entry.js', () => ({
  previewSavedDownload: vi.fn(async () => 'missing')
}))

const all = { partyIds: [], accountIds: [], listings: [], policy: 'all', media: 'all' }
const idle = { phase: 'idle', checked: 0, total: 0, updatedAt: 0, scope: {} }
const clip = 'https://www.redgifs.com/watch/quietdemo'
// The mapper saves this short address of a submission.
const submission = (id) => `https://www.reddit.com/comments/${id}`
const profiles = {
  reddit: 'https://www.reddit.com/user/atlas',
  redgifs: 'https://www.redgifs.com/users/river'
}

/** A real library, map reader and queue adapter. Only the queue itself is a list of tasks. */
const fixture = Effect.fnUntraced(function* () {
  const root = mkdtempSync(join(tmpdir(), 'party-linked-'))
  host.root = root
  const storage = makePartyStorage(root)
  yield* Effect.addFinalizer(() =>
    Effect.sync(() => {
      storage.close()
      rmSync(root, { recursive: true, force: true })
    })
  )
  const db = yield* storage.open
  const probe = (path, stamp) =>
    Effect.promise(() => probePhysicalFile(path, deviceFromStamp(stamp)))
  const files = {
    probe,
    inspect: (path) =>
      Effect.sync(() => {
        const info = statSync(path, { bigint: true, throwIfNoEntry: false })
        return info ? physicalStamp(info) : null
      }),
    verify: (path) => Effect.succeed(path.length.toString(16).padStart(64, '0'))
  }
  const app = makePartyServices({ db, storage, files, liveTask: () => false })
  const tasks = new Map()
  const queue = {
    list: () => ({ tasks: [...tasks.values()], nextCursor: null }),
    get: (id) => tasks.get(id),
    on: () => undefined,
    subscription: () => null,
    setMaxPerGroup: async () => undefined,
    add: async (request) => {
      tasks.set(request.id, { ...request, kind: request.input.kind, status: 'queued' })
      return { id: request.id }
    }
  }
  setDesktopTaskQueueRef(queue)
  const f = { root, db, app, tasks, storage }
  f.map = (site, owner, category, items) => {
    mkdirSync(join(root, 'social-profiles'), { recursive: true })
    writeFileSync(
      join(root, 'social-profiles', `${site}.json`),
      JSON.stringify({
        platform: site,
        profileUrl: profiles[site],
        owner,
        updatedAt: Date.now(),
        categories: {
          [category]: {
            state: 'complete',
            items: items.map((item) => ({ author: owner, images: 0, videos: 1, ...item }))
          }
        }
      })
    )
  }
  f.reddit = (items) =>
    f.map(
      'reddit',
      // The mapper names a user by its path, because a subreddit can share the name.
      'user/atlas',
      'submitted',
      items.map(([id, externalUrl, originalAuthor]) => ({
        id,
        url: submission(id),
        externalUrl,
        originalAuthor
      }))
    )
  f.redgifs = () => f.map('redgifs', 'river', 'posts', [{ id: 'QuietDemo', url: clip }])
  /** The queue finished this address with one file. */
  f.done = (id, url) => {
    const filePath = join(root, `${id}.mp4`)
    writeFileSync(filePath, id)
    tasks.set(id, {
      id,
      kind: 'video',
      parentId: null,
      input: { url, kind: 'video' },
      status: 'completed',
      createdAt: 1,
      enteredStatusAt: 3,
      updatedAt: 3,
      output: { filePath, size: 1, durationMs: null, sha256: null }
    })
    return filePath
  }
  f.scan = () => scanLibrary({ services: app, userData: root, queue, files })
  /** Link the mapped accounts to parties, as the user does. */
  f.claim = Effect.fnUntraced(function* (owners) {
    for (const [site, party] of Object.entries(owners)) {
      yield* db.exec("INSERT OR IGNORE INTO party VALUES(?,?,'person',?)", party, party, party)
      yield* db.exec('INSERT INTO claim SELECT id,? FROM account WHERE site=?', party, site)
    }
    yield* db.advance()
  })
  f.states = Effect.fnUntraced(function* () {
    const { rows } = yield* readHealth(app, {}, idle)
    return Object.fromEntries(rows.map((row) => [`${row.site}:${row.post}`, row.state]))
  })
  f.batches = makeDownloadBatches(makePartyDownloads(root))
  return f
})
const scenario = (name, test) => it.live(name, Effect.fnUntraced(test, Effect.scoped), 30_000)

it('resolves only an address that names one publication of another site', () => {
  const link = { site: 'redgifs', post: 'quietdemo', url: clip, author: null }
  for (const externalUrl of [
    'https://redgifs.com/watch/QuietDemo',
    'https://v3.redgifs.com/watch/quietdemo#rel=user',
    'https://www.redgifs.com/ifr/QuietDemo',
    'https://i.redgifs.com/i/quietdemo.jpg'
  ]) {
    expect(linkedSource({ externalUrl })).toEqual(link)
  }
  expect(linkedSource({ externalUrl: clip, originalAuthor: ' river ' })).toEqual({
    ...link,
    author: 'river'
  })
  const reference = { site: null, post: null, author: null }
  for (const url of [
    'https://imgur.com/a/demo',
    'https://www.redgifs.com/users/river',
    'https://redgifs.com.example.org/watch/quietdemo',
    submission('other'),
    'https://onlyfans.com/123/river'
  ]) {
    expect(linkedSource({ externalUrl: url })).toEqual({ ...reference, url })
  }
  expect(linkedSource({ originalAuthor: 'river' })).toEqual({
    ...reference,
    url: null,
    author: 'river'
  })
  for (const externalUrl of [
    undefined,
    null,
    '',
    'demo',
    'javascript:alert(1)',
    'https://a:b@x.com/'
  ]) {
    expect(linkedSource({ externalUrl })).toBeUndefined()
  }
})

scenario(
  'upgrades a version 26 library without losing mapped posts or inventing links',
  function* () {
    const f = yield* fixture()
    f.reddit([['one', clip, 'river']])
    yield* f.scan()
    yield* f.db.exec('DROP TABLE mapped_link')
    yield* f.db.exec('PRAGMA user_version=26')
    f.storage.close()
    const db = yield* f.storage.open
    expect(yield* db.number('SELECT user_version n FROM pragma_user_version')).toBe(27)
    expect(yield* db.number("SELECT count(*) n FROM mapped_post WHERE post='one'")).toBe(1)
    expect(yield* db.number('SELECT count(*) n FROM mapped_link')).toBe(0)
  }
)

scenario('keeps a mapped comment separate from a submission with the same ID', function* () {
  const f = yield* fixture()
  f.map('reddit', 'user/atlas', 'saved', [
    { id: 'abc123', url: submission('abc123') },
    { id: 'abc123', url: `${submission('def456')}/comment/abc123`, externalUrl: clip }
  ])
  yield* f.scan()
  expect(yield* f.db.number('SELECT count(*) n FROM mapped_post')).toBe(2)
  expect(
    yield* f.db.number(
      "SELECT count(*) n FROM mapped_post m JOIN mapped_link l ON m.id=l.mapped_id WHERE m.post='comment:abc123'"
    )
  ).toBe(1)
})

scenario('one RedGIFs file covers every Reddit post that links to it', function* () {
  const f = yield* fixture()
  f.reddit([
    ['one', clip, 'river'],
    ['two', 'https://redgifs.com/ifr/QuietDemo'],
    ['other', 'https://imgur.com/a/demo', 'lake']
  ])
  f.redgifs()
  const path = f.done('saved', clip)
  yield* f.scan()
  yield* f.claim({ reddit: 'p', redgifs: 'q' })
  yield* f.scan()
  expect(yield* f.states()).toEqual({
    'redgifs:quietdemo': 'present',
    'reddit:one': 'present',
    'reddit:two': 'present',
    'reddit:other': 'never'
  })
  // One file with a source for each post, and no second copy of it.
  expect(yield* f.db.number('SELECT count(*) n FROM content')).toBe(1)
  expect(yield* f.db.number('SELECT count(*) n FROM observation')).toBe(3)
  const revision = (yield* f.db.metadata).revision
  yield* f.scan()
  expect((yield* f.db.metadata).revision).toBe(revision)
  // The author of the clip stays a reference. Only the user links accounts.
  expect(yield* f.db.number("SELECT count(*) n FROM account WHERE handle='lake'")).toBe(0)
  const { rows } = yield* f.app.library.mapped(1, { partyId: 'p' })
  expect(Object.fromEntries(rows.map(({ post, link }) => [post, link]))).toEqual({
    one: { url: clip, author: 'river' },
    two: { url: clip, author: null },
    other: { url: 'https://imgur.com/a/demo', author: 'lake' }
  })
  const { media, sources } = yield* readHealth(f.app, {}, idle)
  expect(media).toEqual({ listed: 4, saved: 3, missing: 1, uncounted: 0, sourceChanged: 0 })
  expect(sources.find(({ site }) => site === 'reddit').media).toMatchObject({
    saved: 2,
    missing: 1
  })
  // A lost file is repaired by its one recorded download, whichever account asks.
  rmSync(path)
  yield* f.scan()
  for (const partyId of ['p', 'q']) {
    expect((yield* recoveryCandidates(f.app, { partyId })).map(({ id }) => id)).toEqual(['saved'])
  }
  const lost = (yield* candidates(f.app, all)).filter(({ kind }) => kind === 'missing')
  expect(new Set(lost.map(({ key }) => key)).size).toBe(1)
  expect(lost).toHaveLength(3)
})

scenario('an account without a RedGIFs map downloads the original once', function* () {
  const f = yield* fixture()
  f.reddit([
    ['one', clip],
    ['two', clip],
    ['plain', undefined]
  ])
  yield* f.scan()
  yield* f.claim({ reddit: 'p' })
  const preview = yield* f.batches.preview(f.app, all, 1)
  expect(preview).toMatchObject({ eligible: 2, shared: 1 })
  yield* f.batches.start(f.app, { token: preview.token }, 1)
  for (let index = 0; index < 3; index += 1) {
    yield* f.batches.step(f.app)
  }
  const queued = [...f.tasks.values()]
  expect(queued.map(({ input }) => input.url).sort()).toEqual([submission('plain'), clip].sort())
  const original = queued.find(({ input }) => input.url === clip)
  // One of the posts that asked for the original stays on record. Their order is not fixed.
  expect(original.input.options.sourceContext).toMatchObject({
    site: 'reddit',
    post: expect.stringMatching(/^(?:one|two)$/)
  })
  // Its file then stands for both posts, although nobody mapped the RedGIFs account.
  f.done(original.id, clip)
  yield* f.scan()
  expect(yield* f.states()).toMatchObject({ 'reddit:one': 'present', 'reddit:two': 'present' })
  expect(yield* f.db.number("SELECT count(*) n FROM account WHERE site='redgifs'")).toBe(0)
})

scenario('prefers the RedGIFs post over posts that link to it', function* () {
  const f = yield* fixture()
  f.reddit([['one', clip]])
  f.redgifs()
  yield* f.scan()
  yield* f.claim({ reddit: 'p', redgifs: 'p' })
  const preview = yield* f.batches.preview(f.app, all, 1)
  expect(preview).toMatchObject({ eligible: 1, posts: 2, shared: 1 })
  const saved = yield* f.db.rows(
    TextId,
    "SELECT candidate->>'$.site' id FROM download_item UNION ALL SELECT site FROM download_part ORDER BY id"
  )
  expect(saved.map(({ id }) => id)).toEqual(['reddit', 'redgifs', 'redgifs'])
})

scenario('waits for a download of the same post that uses its Reddit address', function* () {
  const f = yield* fixture()
  f.reddit([['one', clip]])
  yield* f.scan()
  yield* f.claim({ reddit: 'p' })
  f.tasks.set('running', {
    id: 'running',
    kind: 'social-media',
    status: 'running',
    input: { url: 'https://www.reddit.com/r/demo/comments/one/title/', kind: 'social-media' }
  })
  expect(yield* f.batches.preview(f.app, all, 1)).toMatchObject({ eligible: 0, duplicates: 1 })
})

scenario('a changed link drops its old file but keeps what the user decided', function* () {
  const f = yield* fixture()
  f.reddit([
    ['one', clip],
    ['two', clip]
  ])
  f.redgifs()
  f.done('saved', clip)
  yield* f.scan()
  yield* f.claim({ reddit: 'p', redgifs: 'q' })
  yield* f.scan()
  yield* f.db.exec("UPDATE observation SET state='dismissed',version=2 WHERE post='two'")
  yield* f.db.advance()
  yield* f.scan()
  expect(yield* f.states()).toMatchObject({ 'reddit:one': 'present', 'reddit:two': 'never' })
  const next = 'https://www.redgifs.com/watch/otherdemo'
  f.reddit([
    ['one', next],
    ['two', next]
  ])
  yield* f.scan()
  expect(yield* f.states()).toMatchObject({
    'reddit:one': 'never',
    'redgifs:quietdemo': 'present'
  })
  expect(yield* f.db.number("SELECT count(*) n FROM observation WHERE post='two'")).toBe(1)
  // A map without the field, such as one of an older version, does not remove what is known.
  f.reddit([['one', undefined]])
  yield* f.scan()
  expect(yield* f.db.number('SELECT count(*) n FROM mapped_link WHERE url=?', next)).toBe(2)
  yield* f.db.validate()
})

scenario('counts posts whose source withdrew a file apart from changed files', function* () {
  const f = yield* fixture()
  const post = {
    profile: { site: 'instagram', account: 'atlas', url: 'https://www.instagram.com/atlas/' },
    listing: 'posts',
    post: 'Demo',
    url: 'https://www.instagram.com/p/Demo/'
  }
  yield* f.app.evidence.importInventory([], [{ ...post, expected: 2, members: ['1', '2'] }])
  yield* f.claim({ instagram: 'p' })
  yield* f.app.evidence.importInventory([], [{ ...post, expected: 1, members: ['1'] }])
  const { counts, media } = yield* readHealth(f.app, {}, idle)
  expect(counts.changed).toBe(0)
  expect(media).toEqual({ listed: 1, saved: 0, missing: 1, uncounted: 0, sourceChanged: 1 })
})
