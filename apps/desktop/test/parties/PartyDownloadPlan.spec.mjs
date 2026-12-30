import { mkdirSync, mkdtempSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it } from '@effect/vitest'
import * as Effect from 'effect/Effect'
import * as Option from 'effect/Option'
import * as TestClock from 'effect/testing/TestClock'
import { makePartyStorage } from '../../src/main/lib/legacy/PartyStorage.driver.js'
import { makeDownloadBatches } from '../../src/main/lib/parties/PartyDownloadBatches.js'
import { repeatsFiles } from '../../src/main/lib/parties/PartyDownloadCandidates.js'
import {
  deviceFromStamp,
  physicalStamp,
  probePhysicalFile
} from '../../src/main/lib/parties/PartyFilesNode.js'
import { makePartyServices } from '../../src/main/lib/parties/PartyServices.js'

const all = { partyIds: [], accountIds: [], listings: [], policy: 'all', media: 'all' }
const people = [
  ['alice', 'x-alice'],
  ['bob', 'x-bob'],
  ['carol', 'x-carol']
]
const link = (post) => `https://x.com/river/status/${post}`

/** A real library with real files in a folder of its own, and a queue that only remembers what it was given. */
const fixture = Effect.fnUntraced(function* () {
  const root = mkdtempSync(join(tmpdir(), 'party-download-plan-'))
  const storage = makePartyStorage(root)
  yield* Effect.addFinalizer(() =>
    Effect.sync(() => {
      storage.close()
      rmSync(root, { recursive: true, force: true })
    })
  )
  const probed = []
  const files = {
    probe: (path, stamp) =>
      Effect.promise(() => {
        probed.push(path)
        return probePhysicalFile(path, deviceFromStamp(stamp))
      })
  }
  const open = Effect.fnUntraced(function* () {
    const db = yield* storage.open
    return makePartyServices({ db, storage, files, liveTask: () => false })
  })
  const f = { root, storage, probed, files, app: yield* open() }
  // The saved plan starts with a complete library scan unless a test opens a gap.
  yield* f.app.db.exec('UPDATE library SET last_refresh=500')
  for (const [party, account] of people) {
    yield* f.app.db.exec('INSERT INTO party VALUES(?,?,?,?)', party, party, 'person', party)
    yield* f.app.db.exec(
      'INSERT INTO account(id,site,handle,url) VALUES(?,?,?,?)',
      account,
      'x',
      party,
      `https://x.com/${party}`
    )
    yield* f.app.db.exec('INSERT INTO claim VALUES(?,?)', account, party)
  }
  const volume = String(statSync(root).dev)
  const folders = {}
  f.folders = folders
  const folderOf = (party) => {
    const path = join(root, folders[party] ?? 'media')
    mkdirSync(path, { recursive: true })
    return path
  }
  const calls = []
  const statuses = {}
  const receipts = {}
  const members = {}
  const sizes = {}
  const problems = {}
  const boundOf = (row) => (row.receipt ? sizes[row.receipt] : row.expected) ?? null
  const port = {
    prepare: (_, row) =>
      Effect.sync(() => ({
        state: 'eligible',
        files: boundOf(row),
        target: { path: folderOf(row.partyId), free: 1000, volume },
        ...(members[row.post] ? { members: members[row.post] } : {})
      })),
    // The checks that the queue adapter makes with the present state of the post.
    admit: (_, row, target, task, retry, approval) =>
      Effect.sync(() => {
        const problem = problems[row.post]
        if (problem) {
          return problem
        }
        if (approval.fixed && folderOf(row.partyId) !== target.path) {
          return 'destination'
        }
        const bound = boundOf(row)
        if (
          (approval.files !== null && (bound === null || bound > approval.files)) ||
          (!approval.gallery && repeatsFiles({ ...row, files: bound }))
        ) {
          return 'wider'
        }
        calls.push({ post: row.post, party: row.partyId, path: target.path, task, retry, approval })
        statuses[task] = 'queued'
        return 'queued'
      }),
    blocked: (row) =>
      Effect.succeed(problems.drive ?? (row.post === problems.full ? 'space' : undefined)),
    status: (task) => statuses[task] ?? 'unavailable',
    cause: () => Option.none(),
    receipt: (task) => (task in receipts ? receipts[task] : null)
  }
  Object.assign(f, { calls, statuses, receipts, members, sizes, problems, port, volume, folderOf })
  f.api = makeDownloadBatches(port)
  f.map = (party, posts, extra = {}) =>
    f.app.evidence.importInventory(
      [],
      posts.map((post) => ({
        profile: { site: 'x', account: party, url: `https://x.com/${party}` },
        listing: 'posts',
        post,
        url: link(post),
        expected: 1,
        media: 'image',
        ...extra
      }))
    )
  /** Record files of a saved post. Those in `lost` went to the trash since. */
  f.save = Effect.fnUntraced(function* (party, post, task, names, lost = []) {
    const { db } = f.app
    for (const name of names) {
      const path = join(folderOf(party), name)
      writeFileSync(path, name)
      const stamp = physicalStamp(statSync(path, { bigint: true }))
      yield* db.exec("INSERT INTO content(id,kind) VALUES(?,'image')", name)
      yield* db.exec(
        'INSERT INTO occurrence(id,item_id,path,stamp,saved,available) VALUES(?,?,?,?,10,?)',
        name,
        name,
        path,
        stamp,
        Number(!lost.includes(name))
      )
      yield* db.exec(
        `INSERT INTO observation(id,occurrence_id,observed_id,account_id,listing,post,member,task_id,reason,state)
        VALUES(?,?,?,?,'posts',?,?,?,'download','supported')`,
        name,
        name,
        `x-${party}`,
        `x-${party}`,
        post,
        name,
        task
      )
      if (lost.includes(name)) {
        renameSync(path, `${path}.trash`)
      }
    }
    yield* db.advance()
  })
  f.preview = (scope = all) => f.api.preview(f.app, scope, 1)
  f.start = (preview, choices = {}) => f.api.start(f.app, { token: preview.token, ...choices }, 1)
  f.step = () => f.api.step(f.app)
  f.verify = () => f.api.verify(f.app, files)
  f.batch = (id, input = {}) => Effect.map(f.api.list(f.app, { id, ...input }), ([batch]) => batch)
  /** Close the library and open it again, as after a restart. */
  f.reopen = Effect.fnUntraced(function* () {
    storage.close()
    f.app = yield* open()
    f.api = makeDownloadBatches(port)
    yield* f.api.interrupt(f.app)
  })
  /** The queue finished a task with these files. */
  f.finish = (call, names, { count = names.length, saved = names } = {}) => {
    const paths = names.map((name) => join(call.path, name))
    for (const name of saved) {
      writeFileSync(join(call.path, name), name)
    }
    statuses[call.task] = 'completed'
    receipts[call.task] = { created: 1, completed: 2, primary: paths[0], paths, count }
  }
  return f
})
const checked = (states) => ({
  waiting: 0,
  complete: 0,
  incomplete: 0,
  unavailable: 0,
  unknown: 0,
  ...states
})
const plan = (name, test, timeout = 30_000) =>
  it.effect(name, Effect.fnUntraced(test, Effect.scoped), timeout)

plan('holds unverified posts out of the plan until the first scan finishes', function* () {
  const f = yield* fixture()
  yield* f.app.db.exec('UPDATE library SET last_refresh=NULL')
  yield* f.map('alice', ['unverified'])
  expect(yield* f.preview()).toMatchObject({ posts: 0, eligible: 0 })
  yield* f.app.db.exec('UPDATE library SET last_refresh=500')
  expect(yield* f.preview()).toMatchObject({ posts: 1, eligible: 1 })
  expect(f.calls).toEqual([])
})

plan(
  'counts posts, downloads and files apart and queues nothing before the approval',
  function* () {
    const f = yield* fixture()
    const posts = Array.from({ length: 12 }, (_, index) => `p${index}`)
    yield* f.map('alice', posts.slice(1))
    yield* f.map('alice', posts.slice(0, 1), { expected: 7 })
    f.members.p0 = Array.from({ length: 7 }, (_, index) => `m${index}`)
    const preview = yield* f.preview()
    expect(preview).toMatchObject({
      posts: 12,
      eligible: 18,
      files: { known: 18, unknown: 0 },
      unknownSizes: 18,
      destinations: [{ downloads: 18, free: 1000 }],
      parties: [
        { partyId: 'alice', name: 'alice', posts: 12, downloads: 18, shared: 0, galleries: 0 }
      ]
    })
    yield* f.step()
    expect(f.calls).toEqual([])

    yield* f.map('bob', ['hundred'])
    f.members.hundred = Array.from({ length: 100 }, (_, index) => `h${index}`)
    expect(yield* f.preview({ ...all, partyIds: ['bob'] })).toMatchObject({
      posts: 1,
      eligible: 100
    })
    yield* f.map('carol', ['gallery'], { expected: 5 })
    yield* f.map('carol', ['open'], { expected: null })
    const gallery = yield* f.preview({ ...all, partyIds: ['carol'] })
    expect(gallery).toMatchObject({ posts: 2, eligible: 2, files: { known: 5, unknown: 1 } })
    expect(yield* f.start(gallery)).toMatchObject({ posts: 2, total: 2, pending: 2 })
  }
)

plan('checks only the files of a finished gallery and never downloads a gap again', function* () {
  const f = yield* fixture()
  yield* f.map('alice', ['gallery', 'whole', 'open'], { expected: 3 })
  yield* f.app.db.exec("UPDATE mapped_post SET expected=NULL WHERE post='open'")
  yield* f.save('bob', 'other', 'unrelated', ['unrelated.jpg'])
  rmSync(join(f.folderOf('bob'), 'unrelated.jpg'))
  const { id } = yield* f.start(yield* f.preview())
  yield* f.step()
  const call = (post) => f.calls.find((entry) => entry.post === post)
  f.finish(call('gallery'), ['1', '2', '3'], { saved: ['1', '2'] })
  f.finish(call('whole'), ['4', '5', '6'])
  f.finish(call('open'), ['7', '8'], { count: null })
  yield* f.step()
  // The transfer is reported at once. The check follows.
  expect(yield* f.batch(id)).toMatchObject({
    phase: 'complete',
    completed: 3,
    files: { ...checked({ waiting: 3 }), present: 0, missing: 0, expected: null }
  })
  yield* f.verify()
  const batch = yield* f.batch(id)
  expect(batch.files).toEqual({
    ...checked({ complete: 1, incomplete: 1, unknown: 1 }),
    present: 7,
    missing: 1,
    expected: null
  })
  const filesOf = (post) => batch.items.find((item) => item.post === post).files
  expect(filesOf('gallery')).toEqual({ state: 'incomplete', present: 2, missing: 1, expected: 3 })
  expect(filesOf('whole')).toEqual({ state: 'complete', present: 3, missing: 0, expected: 3 })
  expect(filesOf('open')).toEqual({ state: 'unknown', present: 2, missing: 0, expected: null })
  expect(batch.items[0].post).toBe('gallery')
  // Nothing else was looked at, not even a file that is gone.
  expect(f.probed.some((path) => path.endsWith('unrelated.jpg'))).toBe(false)
  expect(
    yield* f.app.db.number("SELECT available n FROM occurrence WHERE id='unrelated.jpg'")
  ).toBe(1)
  const { length } = f.probed
  yield* TestClock.adjust('2 minutes')
  yield* f.verify()
  yield* f.step()
  expect(f.probed).toHaveLength(length)
  expect(f.calls).toHaveLength(3)
})

plan('calls no file missing while its drive is away and looks again later', function* () {
  const f = yield* fixture()
  yield* f.map('alice', ['gallery'], { expected: 2 })
  const { prepare } = f.port
  f.port.prepare = (...input) =>
    Effect.map(prepare(...input), (next) => ({
      ...next,
      target: { ...next.target, volume: '999999999' }
    }))
  f.api = makeDownloadBatches(f.port)
  const { id } = yield* f.start(yield* f.preview())
  yield* f.step()
  f.finish(f.calls[0], ['1', '2'], { saved: [] })
  yield* f.step()
  yield* f.verify()
  expect((yield* f.batch(id)).files).toMatchObject({ unavailable: 1, incomplete: 0, missing: 0 })
  f.finish(f.calls[0], ['1', '2'])
  yield* f.verify()
  expect((yield* f.batch(id)).files.unavailable).toBe(1)
  yield* TestClock.adjust('61 seconds')
  yield* f.verify()
  expect((yield* f.batch(id)).files).toMatchObject({ complete: 1, present: 2, expected: 2 })
  expect(f.calls).toHaveLength(1)
})

plan('finds files that the library renamed after the download', function* () {
  const f = yield* fixture()
  yield* f.map('alice', ['gallery'], { expected: 2 })
  const { id } = yield* f.start(yield* f.preview())
  yield* f.step()
  const [call] = f.calls
  f.finish(call, ['1', '2'])
  yield* f.save('alice', 'gallery', call.task, ['new-1', 'new-2'])
  for (const name of ['1', '2']) {
    rmSync(join(call.path, name))
  }
  yield* f.step()
  yield* f.verify()
  expect((yield* f.batch(id)).files).toMatchObject({ complete: 1, present: 2, missing: 0 })
})

plan('finishes a file check that a restart interrupted', function* () {
  const f = yield* fixture()
  yield* f.map('alice', ['one', 'two'])
  const { id } = yield* f.start(yield* f.preview())
  yield* f.step()
  f.finish(f.calls[0], ['1'])
  yield* f.step()
  yield* f.reopen()
  expect(yield* f.batch(id)).toMatchObject({ phase: 'paused', reason: 'interrupted', active: 1 })
  // The queue has not read its tasks yet.
  const { receipt } = f.port
  f.port.receipt = () => undefined
  f.api = makeDownloadBatches(f.port)
  yield* f.verify()
  expect((yield* f.batch(id)).files.waiting).toBe(1)
  f.port.receipt = receipt
  f.api = makeDownloadBatches(f.port)
  yield* f.verify()
  expect((yield* f.batch(id)).files).toMatchObject({ waiting: 0, complete: 1 })
})

plan('counts a shared download once and applies one folder to each pair of folders', function* () {
  const f = yield* fixture()
  Object.assign(f.folders, { alice: 'a', bob: 'b', carol: 'c' })
  yield* f.map('alice', ['ab1', 'ab2', 'ac', 'only'])
  yield* f.map('bob', ['ab1', 'ab2'])
  yield* f.map('carol', ['ac'])
  const existing = join(f.folderOf('alice'), 'existing')
  writeFileSync(existing, 'kept')
  const preview = yield* f.preview()
  expect(preview).toMatchObject({ posts: 4, eligible: 4, duplicates: 3, shared: 3, queued: 0 })
  const [a, b, c] = ['a', 'b', 'c'].map((name) => join(f.root, name))
  expect(preview.destinations).toMatchObject([
    { path: a, downloads: 1 },
    { path: b, downloads: 0 },
    { path: c, downloads: 0 }
  ])
  const pairs = preview.conflicts.map(({ downloads, folders }) => [
    downloads,
    folders.map(({ path, partyIds }) => [path, partyIds])
  ])
  expect(pairs).toEqual([
    [
      2,
      [
        [a, ['alice']],
        [b, ['bob']]
      ]
    ],
    [
      1,
      [
        [a, ['alice']],
        [c, ['carol']]
      ]
    ]
  ])
  expect(preview.parties).toMatchObject([
    { partyId: 'alice', posts: 4, downloads: 4, shared: 3 },
    { partyId: 'bob', posts: 2, downloads: 2, shared: 2 },
    { partyId: 'carol', posts: 1, downloads: 1, shared: 1 }
  ])
  const [first, second] = preview.conflicts
  const refused = (folders) =>
    Effect.map(Effect.flip(f.start(preview, { folders })), ({ code }) => code)
  const one = { conflictId: first.id, path: b }
  expect(yield* refused([])).toBe('folder')
  expect(yield* refused([one])).toBe('folder')
  expect(yield* refused([one, { conflictId: second.id, path: b }])).toBe('invalid')
  expect(yield* refused([one, one, { conflictId: second.id, path: c }])).toBe('invalid')
  expect(yield* refused([one, { conflictId: 'other', path: c }])).toBe('invalid')
  // A refused choice leaves the token usable.
  const batch = yield* f.start(preview, { folders: [one, { conflictId: second.id, path: a }] })
  expect(batch).toMatchObject({ posts: 4, total: 4, affected: 3, shared: true, partiesKnown: true })
  yield* f.step()
  expect(f.calls.map(({ post, path, party }) => [post, path, party]).sort()).toEqual([
    ['ab1', b, 'bob'],
    ['ab2', b, 'bob'],
    ['ac', a, 'alice'],
    ['only', a, 'alice']
  ])
  expect(f.calls.find(({ post }) => post === 'ab1').approval.fixed).toBe(true)
  expect(f.calls.find(({ post }) => post === 'only').approval.fixed).toBe(true)
  expect(statSync(existing).size).toBe(4)
})

plan('counts both posts of a file that two parties shared in posts of their own', function* () {
  const f = yield* fixture()
  yield* f.map('alice', ['a'])
  yield* f.map('bob', ['b'])
  Object.assign(f.members, { a: ['same', 'own'], b: ['same'] })
  const preview = yield* f.preview()
  expect(preview).toMatchObject({ posts: 2, eligible: 2, shared: 1, conflicts: [] })
  expect(preview.parties).toMatchObject([
    { partyId: 'alice', posts: 1, downloads: 2, shared: 1 },
    { partyId: 'bob', posts: 1, downloads: 1, shared: 1 }
  ])
  expect(yield* f.start(preview)).toMatchObject({ posts: 2, total: 2, affected: 2, shared: true })
})

plan('shows one party its own progress and lets it control only its own batches', function* () {
  const f = yield* fixture()
  Object.assign(f.folders, { alice: 'a', bob: 'b' })
  yield* f.map('alice', ['both', 'alone'])
  yield* f.map('bob', ['both', 'his'])
  const preview = yield* f.preview()
  const path = join(f.root, 'b')
  const folders = [{ conflictId: preview.conflicts[0].id, path }]
  const { id } = yield* f.start(preview, { folders })
  yield* f.step()
  const call = f.calls.find(({ post }) => post === 'both')
  f.finish(call, ['1'])
  yield* f.step()
  yield* f.verify()
  const batch = yield* f.batch(id, { partyId: 'alice' })
  expect(batch).toMatchObject({ total: 3, affected: 2, shared: true })
  expect(batch.parties).toMatchObject([
    {
      partyId: 'alice',
      posts: 2,
      total: 2,
      completed: 1,
      active: 1,
      shared: 1,
      files: { complete: 1, present: 1, expected: 1 },
      folders: [
        { path: join(f.root, 'a'), downloads: 1, shared: 0 },
        { path, downloads: 1, shared: 1 }
      ]
    }
  ])
  expect(batch.items.map(({ post }) => post).sort()).toEqual(['alone', 'both'])
  expect(batch.items.find(({ post }) => post === 'both').partyIds.sort()).toEqual(['alice', 'bob'])
  expect((yield* f.batch(id)).parties).toHaveLength(2)
  expect(yield* f.api.list(f.app, { partyId: 'alice' })).toHaveLength(1)
  expect(yield* f.api.list(f.app, { partyId: 'carol' })).toEqual([])
  const act = (input) => f.api.control(f.app, { action: 'pause', ...input })
  expect(yield* Effect.flip(act({ id, partyId: 'alice' }))).toMatchObject({ code: 'conflict' })
  expect(yield* Effect.flip(act({ id, partyId: 'carol' }))).toMatchObject({ code: 'missing' })
  expect((yield* f.batch(id)).phase).toBe('running')
  expect(yield* act({ id })).toMatchObject({ phase: 'paused', changed: true })

  yield* f.map('alice', ['later'])
  const own = yield* f.start(yield* f.preview({ ...all, partyIds: ['alice'] }))
  expect(own).toMatchObject({ shared: false, affected: 1 })
  expect(yield* act({ id: own.id, partyId: 'alice' })).toMatchObject({ phase: 'paused' })
})

plan('starts a repair of a whole gallery only when it was approved', function* () {
  const f = yield* fixture()
  const names = (letter, size) => Array.from({ length: size }, (_, index) => `${letter}${index}`)
  yield* f.map('alice', ['ten'], { expected: 10 })
  yield* f.map('alice', ['open'], { expected: 2 })
  yield* f.map('alice', ['gone'], { expected: 2 })
  yield* f.map('alice', ['new'])
  yield* f.save('alice', 'ten', 'task-ten', names('t', 10), ['t0'])
  yield* f.save('alice', 'open', 'task-open', names('o', 2), ['o0'])
  yield* f.save('alice', 'gone', 'task-gone', names('g', 2), ['g0', 'g1'])
  Object.assign(f.sizes, { 'task-ten': 10, 'task-gone': 2 })
  const preview = yield* f.preview()
  // Every file of the third gallery is gone, so its repair repeats nothing.
  expect(preview).toMatchObject({ eligible: 2, posts: 2 })
  expect(preview.repairs).toMatchObject({
    downloads: 2,
    posts: 2,
    missing: 2,
    files: 10,
    unknownFiles: 1
  })
  const galleryOf = (from, post) => from.galleries.find((gallery) => gallery.post === post)
  const ten = galleryOf(preview, 'ten')
  expect(ten).toMatchObject({ present: 9, missing: 1, files: 10, bytes: null, partyIds: ['alice'] })
  expect(galleryOf(preview, 'open')).toMatchObject({ present: 1, missing: 1, files: null })
  expect(yield* Effect.flip(f.start(preview, { galleries: [ten.id, 'other'] }))).toMatchObject({
    code: 'invalid'
  })
  const plain = yield* f.start(preview)
  expect(plain).toMatchObject({ total: 2 })
  yield* f.step()
  expect(f.calls.map(({ post }) => post).sort()).toEqual(['gone', 'new'])

  const second = yield* f.preview()
  expect(yield* f.start(second, { galleries: [galleryOf(second, 'ten').id] })).toMatchObject({
    total: 1
  })
  yield* f.step()
  expect(f.calls.at(-1)).toMatchObject({ post: 'ten', approval: { files: 10, gallery: true } })
  const third = yield* f.preview()
  expect(yield* f.start(third, { galleries: 'all' })).toMatchObject({ total: 1 })
  yield* f.step()
  expect(f.calls.at(-1)).toMatchObject({ post: 'open', approval: { files: null, gallery: true } })
})

plan('counts the union of posts when several receipts repair one gallery', function* () {
  const f = yield* fixture()
  yield* f.map('alice', ['album'], { expected: 5 })
  yield* f.save('alice', 'album', 'single', ['one'], ['one'])
  yield* f.save('alice', 'album', 'first', ['two', 'three'], ['two'])
  yield* f.save('alice', 'album', 'second', ['four', 'five'], ['four'])
  Object.assign(f.sizes, { single: 1, first: 2, second: 2 })
  const preview = yield* f.preview()
  expect(preview).toMatchObject({
    posts: 1,
    eligible: 1,
    repairs: { posts: 1, downloads: 2, additionalPosts: 0 }
  })
  expect(preview.galleries.map((row) => row.additionalPosts)).toEqual([[], []])
  expect(yield* f.start(preview, { galleries: 'all' })).toMatchObject({ total: 3, posts: 1 })
})

plan('asks for a folder only for the shared galleries that were approved', function* () {
  const f = yield* fixture()
  Object.assign(f.folders, { alice: 'a', bob: 'b' })
  yield* f.map('alice', ['both', 'new'], { expected: 2 })
  yield* f.map('bob', ['both'], { expected: 2 })
  yield* f.save('alice', 'both', 'saved', ['1', '2'], ['1'])
  yield* f.app.db.exec('UPDATE mapped_post SET expected=2')
  yield* f.save('bob', 'both', 'saved', ['3', '4'], ['3'])
  f.sizes.saved = 2
  const preview = yield* f.preview()
  expect(preview).toMatchObject({ eligible: 1, conflicts: [{ downloads: 0, galleries: 1 }] })
  const [conflict] = preview.conflicts
  const [gallery] = preview.galleries
  expect(gallery.conflictId).toBe(conflict.id)
  expect([...gallery.partyIds].sort()).toEqual(['alice', 'bob'])
  const galleries = [gallery.id]
  expect(yield* Effect.flip(f.start(preview, { galleries }))).toMatchObject({ code: 'folder' })
  const folders = [{ conflictId: conflict.id, path: join(f.root, 'b') }]
  expect(yield* f.start(preview, { folders })).toMatchObject({ total: 1, shared: false })
  yield* f.step()
  expect(f.calls.map(({ post }) => post)).toEqual(['new'])
})

plan('keeps restored, wider and unchanged downloads of one batch apart', function* () {
  const f = yield* fixture()
  for (const post of ['restored', 'wider', 'same']) {
    yield* f.map('alice', [post], { expected: 2 })
  }
  yield* f.save('alice', 'restored', 'task-r', ['r1', 'r2'], ['r1'])
  yield* f.save('alice', 'wider', 'task-w', ['w1', 'w2'], ['w1'])
  yield* f.save('alice', 'same', 'task-s', ['s1', 's2'], ['s1'])
  // One file at a time: these repairs repeat nothing.
  Object.assign(f.sizes, { 'task-r': 1, 'task-w': 1, 'task-s': 1 })
  const { id } = yield* f.start(yield* f.preview())
  const restored = join(f.folderOf('alice'), 'r1')
  renameSync(`${restored}.trash`, restored)
  f.sizes['task-w'] = 2
  yield* f.step()
  expect(f.calls.map(({ post }) => post)).toEqual(['same'])
  const batch = yield* f.batch(id)
  expect(batch).toMatchObject({ phase: 'running', present: 1, review: 1, active: 1, skipped: 0 })
  expect(batch.items.map(({ post, state, reason }) => [post, state, reason])).toEqual([
    ['wider', 'review', 'wider'],
    ['same', 'active', null],
    ['restored', 'present', null]
  ])

  // Exceptions and the batch survive a restart. Nothing that is held starts by itself.
  yield* f.reopen()
  yield* f.api.control(f.app, { id, action: 'resume' })
  yield* f.step()
  expect(f.calls).toHaveLength(1)
  expect(yield* f.batch(id)).toMatchObject({ review: 1, present: 1, active: 1 })

  yield* f.map('alice', ['unrelated'])
  const review = { batchId: id }
  const again = yield* f.preview({ ...batch.scope, review })
  expect(again).toMatchObject({ eligible: 0, repairs: { downloads: 1 }, queued: 0 })
  expect(again.galleries).toMatchObject([{ post: 'wider', present: 1, missing: 1, files: 2 }])
  expect((yield* f.batch(id)).review).toBe(1)
  const next = yield* f.start(again, { galleries: 'all' })
  expect(next).toMatchObject({ total: 1, pending: 1, scope: { review } })
  expect(yield* f.batch(id, { itemState: 'skipped' })).toMatchObject({
    review: 0,
    skipped: 1,
    items: [{ post: 'wider', reason: 'replaced' }]
  })
  yield* f.step()
  expect(f.calls.map(({ post }) => post)).toEqual(['same', 'wider'])
  expect(yield* f.preview({ ...batch.scope, review })).toMatchObject({ eligible: 0, galleries: [] })
})

plan('previews one exception of several and settles one that came back', function* () {
  const f = yield* fixture()
  yield* f.map('alice', ['one', 'two', 'three'])
  const { id, scope } = yield* f.start(yield* f.preview())
  yield* f.app.db.exec("UPDATE mapped_post SET url=url||'?moved=1'")
  yield* f.step()
  const batch = yield* f.batch(id)
  expect(batch).toMatchObject({ phase: 'complete', review: 3 })
  expect(batch.items.map(({ reason }) => reason)).toEqual(['source', 'source', 'source'])
  const taskOf = (post) => batch.items.find((item) => item.post === post).taskId
  const only = yield* f.preview({ ...scope, review: { batchId: id, taskIds: [taskOf('two')] } })
  expect(only).toMatchObject({ eligible: 1, posts: 1 })
  yield* f.save('alice', 'three', 'elsewhere', ['3'])
  const rest = yield* f.preview({ ...scope, review: { batchId: id } })
  expect(rest).toMatchObject({ eligible: 2, excluded: 1 })
  expect(yield* f.batch(id)).toMatchObject({ review: 2, present: 1 })
  yield* f.start(only)
  // The second token offers a post that the first one took.
  expect(yield* f.start(rest)).toMatchObject({ pending: 1, skipped: 1 })
  expect(yield* f.batch(id)).toMatchObject({ review: 0, present: 1, skipped: 2 })
})

plan(
  'holds changed accounts and files, but lets a drive or space problem stop the batch first',
  function* () {
    const f = yield* fixture()
    yield* f.map('alice', ['one'])
    yield* f.map('bob', ['two'])
    const { id } = yield* f.start(yield* f.preview())
    yield* f.app.db.exec("DELETE FROM claim WHERE party_id='bob'")
    yield* f.app.db.advance()
    f.problems.drive = 'storage'
    f.problems.one = 'space'
    yield* f.step()
    expect(yield* f.batch(id)).toMatchObject({
      phase: 'paused',
      reason: 'space',
      pending: 2,
      review: 0
    })
    f.problems.one = undefined
    yield* f.api.control(f.app, { id, action: 'resume' })
    yield* f.step()
    expect(yield* f.batch(id)).toMatchObject({
      phase: 'paused',
      reason: 'storage',
      pending: 1,
      active: 1
    })
    f.problems.drive = undefined
    yield* f.api.control(f.app, { id, action: 'resume' })
    yield* f.step()
    expect(yield* f.batch(id)).toMatchObject({ active: 1, review: 1 })
    expect((yield* f.batch(id)).items[0]).toMatchObject({ post: 'two', reason: 'account' })
    expect(f.calls.map(({ post }) => post)).toEqual(['one'])
  }
)

plan('says why a download was skipped and never queues one twice', function* () {
  const f = yield* fixture()
  yield* f.map('alice', ['one', 'two', 'three', 'four'])
  const first = yield* f.preview()
  const second = yield* f.preview()
  const { id } = yield* f.start(first)
  const again = yield* f.start(second)
  expect(again).toMatchObject({ phase: 'complete', skipped: 4 })
  f.problems.two = 'duplicate'
  yield* f.step()
  expect(f.calls.map(({ post }) => post).sort()).toEqual(['four', 'one', 'three'])
  f.statuses[f.calls.find(({ post }) => post === 'one').task] = 'skipped'
  yield* f.step()
  yield* f.map('alice', ['late'])
  const late = yield* f.start(yield* f.preview())
  yield* f.api.control(f.app, { id: late.id, action: 'cancel' })
  const reasons = (batch) =>
    Effect.map(f.batch(batch, { itemState: 'skipped' }), ({ items }) =>
      items.map(({ post, reason }) => [post, reason]).sort()
    )
  expect(yield* reasons(id)).toEqual([
    ['one', 'stopped'],
    ['two', 'duplicate']
  ])
  expect(yield* reasons(late.id)).toContainEqual(['late', 'cancelled'])
  expect(new Set((yield* reasons(again.id)).map(([, reason]) => reason))).toEqual(
    new Set(['duplicate'])
  )
  expect(f.calls).toHaveLength(3)
})

plan('holds a changed party folder until a fresh preview approves that destination', function* () {
  const f = yield* fixture()
  yield* f.map('alice', ['one'])
  const { id, scope } = yield* f.start(yield* f.preview())
  f.folders.alice = 'moved'
  yield* f.step()
  expect(f.calls).toHaveLength(0)
  expect(yield* f.batch(id)).toMatchObject({ review: 1, items: [{ reason: 'destination' }] })
  const fresh = yield* f.api.preview(f.app, { ...scope, review: { batchId: id } }, 1)
  expect(fresh.destinations).toMatchObject([{ path: join(f.root, 'moved') }])
  yield* f.api.start(f.app, { token: fresh.token }, 1)
  yield* f.step()
  expect(f.calls).toMatchObject([{ path: join(f.root, 'moved') }])
})

plan('preserves folder following for a legacy batch', function* () {
  const f = yield* fixture()
  yield* f.map('alice', ['one'])
  const { id } = yield* f.start(yield* f.preview())
  yield* f.app.db.exec('UPDATE download_batch SET tracked=0')
  const moved = { path: join(f.root, 'moved'), free: 5, volume: f.volume }
  const { admit } = f.port
  f.port.admit = (...input) => Effect.as(admit(...input), moved)
  f.api = makeDownloadBatches(f.port)
  yield* f.step()
  expect(yield* f.batch(id)).toMatchObject({ active: 1, items: [{ path: moved.path }] })
})

plan('opens batches of an older version without inventing owners or files', function* () {
  const f = yield* fixture()
  yield* f.map('alice', ['one', 'two'])
  yield* f.map('bob', ['one'])
  const { id } = yield* f.start(yield* f.preview())
  yield* f.step()
  f.finish(f.calls[0], ['1'])
  yield* f.step()
  // What the older version had saved.
  yield* f.app.db.exec('DELETE FROM download_part')
  yield* f.app.db.exec('UPDATE download_batch SET tracked=0')
  yield* f.app.db.exec('UPDATE download_item SET checked=NULL,owners=1,files=NULL')
  yield* f.reopen()
  yield* f.verify()
  const batch = yield* f.batch(id)
  expect(batch).toMatchObject({
    posts: null,
    partiesKnown: false,
    shared: true,
    completed: 1,
    files: { ...checked({ unknown: 1 }), expected: null },
    parties: [{ partyId: 'alice', posts: null, total: 2 }]
  })
  expect(batch.items.every(({ partyIds }) => partyIds.length === 1)).toBe(true)
  const act = { id, action: 'cancel' }
  expect(yield* Effect.flip(f.api.control(f.app, { ...act, partyId: 'alice' }))).toMatchObject({
    code: 'conflict'
  })
  yield* f.app.db.exec(
    "UPDATE download_batch SET scope=json_set(scope,'$.partyIds',json_array('alice'))"
  )
  expect(yield* f.batch(id)).toMatchObject({ partiesKnown: true, shared: false })
  expect(yield* f.api.control(f.app, { ...act, partyId: 'alice' })).toMatchObject({
    phase: 'cancelled'
  })
})

plan('pages through the downloads of a batch', function* () {
  const f = yield* fixture()
  yield* f.map(
    'alice',
    Array.from({ length: 450 }, (_, index) => `p${index}`)
  )
  const { id } = yield* f.start(yield* f.preview())
  yield* f.step()
  const seen = []
  let offset = 0
  while (offset !== null) {
    const batch = yield* f.batch(id, { itemsOffset: offset })
    seen.push(...batch.items.map(({ taskId }) => taskId))
    offset = batch.nextItemsOffset
  }
  expect(seen).toHaveLength(450)
  expect(new Set(seen).size).toBe(450)
  expect((yield* f.batch(id, { itemState: 'active' })).items).toHaveLength(4)
})

plan(
  'lists a batch of 50,000 downloads without reading it row by row',
  function* () {
    const f = yield* fixture()
    yield* f.map('alice', ['seed'])
    const { id } = yield* f.start(yield* f.preview())
    const { db } = f.app
    yield* db.exec('CREATE TEMP TABLE big(n INTEGER PRIMARY KEY)')
    yield* db.exec(
      'WITH RECURSIVE x(n) AS (SELECT 1 UNION ALL SELECT n+1 FROM x WHERE n<49999) INSERT INTO big SELECT n FROM x'
    )
    yield* db.write(
      Effect.gen(function* () {
        yield* db.exec(`INSERT INTO download_item(batch,identity,party,round,candidate,target,task,state,path,owners,files,
          reason,checked,looked,found,gone,expected)
        SELECT i.batch,'post '||n,i.party,n,json_set(i.candidate,'$.post','p'||n),i.target,'t'||n,
          CASE WHEN n%5=0 THEN 'completed' WHEN n%5=1 THEN 'skipped' ELSE 'pending' END,i.path,1,1,
          CASE WHEN n%5=1 THEN 'files' END,CASE WHEN n%5=0 THEN 'incomplete' END,CASE WHEN n%5=0 THEN 1 END,
          0,CASE WHEN n%5=0 THEN 1 ELSE 0 END,1
        FROM big CROSS JOIN download_item i WHERE i.task NOT LIKE 't%' OR i.round=1`)
        yield* db.exec(`INSERT INTO download_part(task,party,account,mapped,batch,post,listing,profile,site,url,path)
        SELECT 't'||n,p.party,p.account,p.mapped,p.batch,'p'||n,p.listing,p.profile,p.site,p.url,p.path
        FROM big CROSS JOIN (SELECT * FROM download_part LIMIT 1) p`)
      })
    )
    const before = performance.now()
    const batch = yield* f.batch(id)
    const party = yield* f.batch(id, { partyId: 'alice', itemsOffset: 40_000 })
    const spent = performance.now() - before
    expect(batch).toMatchObject({ total: 50_000, posts: 50_000, review: 10_000, completed: 9999 })
    expect(batch.items).toHaveLength(200)
    expect(party.parties).toMatchObject([{ partyId: 'alice', posts: 50_000 }])
    expect(spent).toBeLessThan(10_000)
  },
  60_000
)
