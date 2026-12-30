import { createHash } from 'node:crypto'
import {
  chmodSync,
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it } from '@effect/vitest'
import * as Clock from 'effect/Clock'
import * as Effect from 'effect/Effect'
import * as Fiber from 'effect/Fiber'
import * as HashSet from 'effect/HashSet'
import * as MutableHashMap from 'effect/MutableHashMap'
import * as Option from 'effect/Option'
import * as S from 'effect/Schema'
import * as TestClock from 'effect/testing/TestClock'
import { makePartyStorage } from '../../src/main/lib/legacy/PartyStorage.driver.js'
import { makeEvidence } from '../../src/main/lib/parties/PartyEvidence.js'
import { physicalStamp } from '../../src/main/lib/parties/PartyFilesNode.js'
import { makeLibrary } from '../../src/main/lib/parties/PartyLibrary.js'
import { scanLibrary } from '../../src/main/lib/parties/PartyScan.js'
import {
  eighteenthSchema,
  eighthSchema,
  eleventhSchema,
  fifteenthSchema,
  fifthSchema,
  fourteenthSchema,
  fourthSchema,
  initialSchema,
  nineteenthSchema,
  ninthSchema,
  schemaVersion,
  secondSchema,
  seventeenthSchema,
  seventhSchema,
  sixteenthSchema,
  sixthSchema,
  tenthSchema,
  thirdSchema,
  thirteenthSchema,
  twelfthSchema
} from '../../src/main/lib/parties/PartySchema.js'
import { makePartyServices } from '../../src/main/lib/parties/PartyServices.js'
import {
  partySourceInventory,
  recentPartySourceIndex
} from '../../src/main/lib/parties/PartySources.driver.js'
import * as M from '../../src/shared/Parties.model.js'

const instagram = (account) => ({
  site: 'instagram',
  account,
  url: `https://www.instagram.com/${account}/`
})
const x = (account) => ({ site: 'x', account, url: `https://x.com/${account}` })
const digest = (path) => createHash('sha256').update(readFileSync(path)).digest('hex')

const fixture = Effect.fnUntraced(function* () {
  const root = mkdtempSync(join(tmpdir(), 'vidbee-party-counts-'))
  const storage = makePartyStorage(root)
  yield* Effect.addFinalizer(() =>
    Effect.sync(() => {
      storage.close()
      rmSync(root, { recursive: true, force: true })
    })
  )
  const files = {
    inspect: (path) =>
      Effect.sync(() =>
        existsSync(path) ? physicalStamp(lstatSync(path, { bigint: true })) : null
      ),
    verify: (path) => Effect.sync(() => digest(path))
  }
  const db = yield* storage.open
  const app = makePartyServices({ db, storage, files, liveTask: () => false })
  const tasks = MutableHashMap.empty()
  const queue = {
    get: (id) => Option.getOrUndefined(MutableHashMap.get(tasks, id)),
    list: () => ({ tasks: [...MutableHashMap.values(tasks)], nextCursor: null }),
    subscription: () => null
  }
  const party = Effect.fnUntraced(function* (name, ...profiles) {
    const { id } = yield* app.directory.create({ name, kind: 'person', requestId: name })
    yield* app.db.write(
      Effect.gen(function* () {
        for (const profile of profiles) {
          const { account } = yield* app.evidence.ensure(profile)
          yield* app.db.exec('INSERT INTO claim VALUES(?,?)', account.id, id)
        }
        yield* app.db.advance()
      })
    )
    return id
  })
  const media = (name) => {
    const path = join(root, name)
    writeFileSync(path, name)
    return path
  }
  /** Save one file with one observation for each source. */
  const save = Effect.fnUntraced(function* (name, sources, verified = true) {
    const path = media(name)
    const stamp = yield* files.inspect(path)
    yield* app.evidence.ingest(
      sources.map(({ profile, uncertain = false, post = name }) => ({
        stamp,
        ...(verified && { digest: digest(path) }),
        source: {
          profile,
          listing: 'posts',
          post,
          path,
          reason: 'fixture',
          uncertain,
          taskId: `task-${name}`,
          savedAt: 10
        }
      }))
    )
    return yield* app.evidence.location(path)
  })
  const lose = Effect.fnUntraced(function* (file) {
    rmSync(file.path)
    yield* app.evidence.replace(yield* app.evidence.location(file.path), null)
  })
  const map = (profile, states, name = profile.account, items = []) => {
    mkdirSync(join(root, 'social-profiles'), { recursive: true })
    writeFileSync(
      join(root, 'social-profiles', `${name}.json`),
      JSON.stringify({
        platform: profile.site,
        owner: profile.account,
        profileUrl: profile.url,
        updatedAt: 1,
        categories: Object.fromEntries(
          Object.entries(states).map(([category, state]) => [
            category,
            { state, items, posts: items.length, images: 0, videos: 0, updatedAt: 1 }
          ])
        )
      })
    )
  }
  const task = (id, url, paths, options = {}) => {
    const value = {
      id,
      createdAt: 1,
      enteredStatusAt: 10,
      status: 'completed',
      input: { kind: 'video', url, ...(options.context && { options: options.context }) },
      output: { filePath: paths[0], ...options.output }
    }
    MutableHashMap.set(tasks, id, value)
    return app.evidence
      .stage(
        {
          taskId: id,
          attemptId: 'only',
          createdAt: 1,
          members: paths
            .filter(existsSync)
            .map((path) => ({ path, stamp: physicalStamp(lstatSync(path, { bigint: true })) }))
        },
        10
      )
      .pipe(Effect.as(value))
  }
  const scan = (input = {}) =>
    scanLibrary({ services: app, userData: root, queue, files, ...input })
  return { root, app, db, storage, files, tasks, queue, party, save, lose, map, media, task, scan }
})

/** Each count equals the total of the list that its control opens. */
const parts = Effect.fnUntraced(function* (app, partyId) {
  const party = yield* app.directory.get(partyId)
  yield* S.decodeEffect(M.Party)(party)
  const rows = (yield* app.directory.find(1, { limit: 48 })).rows
  const { items, waiting, unavailable } = rows.find(({ id }) => id === partyId)
  expect({ items, waiting, unavailable }).toEqual({
    items: party.items,
    waiting: party.waiting,
    unavailable: party.unavailable
  })
  const library = yield* app.library.gallery(1, { partyId }, 'library')
  const gone = yield* app.library.gallery(1, { partyId }, 'unavailable')
  const review = yield* app.library.sources(1, { partyId, waiting: true })
  const every = yield* app.library.sources(1, { partyId })
  expect(library.total).toBe(items)
  expect(gone.total).toBe(unavailable)
  expect(every.total).toBe(party.uncertain)
  expect(HashSet.size(HashSet.fromIterable(review.rows.map(({ path }) => path)))).toBe(waiting)
  const ids = [...library.rows, ...gone.rows].map(({ id }) => id)
  expect(HashSet.size(HashSet.fromIterable(ids))).toBe(ids.length)
  return { ...party, matches: review.total }
})

it.effect('counts every file of a party once and opens exactly the counted files', () =>
  Effect.gen(function* () {
    const { app, party, save, lose, db } = yield* fixture()
    const [one, two] = [instagram('quartz_demo'), x('quartz_demo')]
    const id = yield* party('Quartz', one, two)
    expect(yield* parts(app, id)).toMatchObject({ items: 0, waiting: 0, unavailable: 0 })

    yield* save('two-matches.jpg', [
      { profile: one, uncertain: true },
      { profile: two, uncertain: true }
    ])
    yield* save('in-library.jpg', [{ profile: one }, { profile: two, uncertain: true }])
    const hidden = yield* save('hidden.jpg', [{ profile: one }])
    const lost = yield* save('lost.jpg', [{ profile: one }])
    yield* app.media.exclude({ partyId: id, itemId: hidden.itemId, excluded: true })
    yield* lose(hidden)
    yield* lose(lost)
    expect(yield* parts(app, id)).toMatchObject({
      items: 1,
      waiting: 1,
      matches: 2,
      uncertain: 3,
      unavailable: 1,
      withheld: 0,
      excluded: 0
    })

    // A hidden file with an uncertain match is hidden, not waiting.
    const seen = yield* save('seen.jpg', [{ profile: one }, { profile: two, uncertain: true }])
    yield* app.media.exclude({ partyId: id, itemId: seen.itemId, excluded: true })
    expect(yield* parts(app, id)).toMatchObject({ items: 1, waiting: 1, excluded: 1 })

    // While content is ignored, a file that was not verified yet stays out of sight.
    yield* save('unverified.jpg', [{ profile: one }], false)
    yield* save('unverified-match.jpg', [{ profile: two, uncertain: true }], false)
    expect(yield* parts(app, id)).toMatchObject({ items: 2, waiting: 2, withheld: 0 })
    yield* db.write(
      db.exec('INSERT INTO ignored VALUES(?)', 'a'.repeat(64)).pipe(Effect.andThen(db.advance()))
    )
    expect(yield* parts(app, id)).toMatchObject({
      items: 1,
      waiting: 1,
      unavailable: 1,
      withheld: 1
    })
  })
)

it.effect('keeps Connections media aligned with the gallery through Forget and verification', () =>
  Effect.gen(function* () {
    const { app, party, save } = yield* fixture()
    const profile = instagram('quartz_demo')
    const partyId = yield* party('Quartz', profile)
    const prior = yield* save('unrelated.jpg', [{ profile }])
    const file = yield* save('unverified.jpg', [{ profile }], false)
    const media = () => app.connections.list(-1, { partyId, kind: 'media' })
    const id = `media/${file.itemId}`
    const before = yield* media()
    expect(before.total).toBe(2)
    expect(before.rows.find((row) => row.id === id)).toMatchObject({ choice: 'verify' })
    const preview = yield* app.library.previewForget(1, {
      partyId,
      itemId: prior.itemId,
      version: prior.version
    })
    yield* app.recovery.forget(1, preview.token)
    const withheld = Effect.fnUntraced(function* () {
      expect(yield* parts(app, partyId)).toMatchObject({ items: 0, withheld: 1 })
      expect(yield* media()).toMatchObject({ total: 0, rows: [] })
      const selected = yield* app.connections.preview(1, { partyId, name: 'Friend', records: [id] })
      expect(selected).toMatchObject({ omitted: [id], view: { records: [] } })
    })
    yield* withheld()
    const ignores = yield* app.recovery.list(1, {})
    yield* app.recovery.clear(1, { id: ignores.rows[0].id, revision: ignores.revision })
    yield* withheld()
    yield* app.evidence.publish(file, digest(file.path))
    expect(yield* parts(app, partyId)).toMatchObject({ items: 1, withheld: 0 })
    expect(yield* media()).toMatchObject({ total: 1, rows: [{ id, choice: 'ready' }] })
    yield* app.db.validate()
  })
)

it.effect('moves a waiting file into the library when its source is attached', () =>
  Effect.gen(function* () {
    const { app, party, save } = yield* fixture()
    const one = instagram('quartz_demo')
    const id = yield* party('Quartz', one)
    yield* save('a.jpg', [{ profile: one, uncertain: true }])
    yield* save('b.jpg', [{ profile: one, uncertain: true }])
    const { rows } = yield* app.library.sources(1, { partyId: id, waiting: true })
    const resolve = (action, row) =>
      app.library.resolveSources({
        partyId: id,
        action,
        rows: [{ id: row.id, version: row.version }]
      })
    yield* resolve('attach', rows[0])
    expect(yield* parts(app, id)).toMatchObject({ items: 1, waiting: 1 })
    yield* resolve('dismiss', rows[1])
    expect(yield* parts(app, id)).toMatchObject({ items: 1, waiting: 0, uncertain: 0 })
  })
)

const gapsOf = (app, partyId) =>
  app.directory
    .get(partyId)
    .pipe(
      Effect.map(({ gaps }) =>
        gaps.map(({ account, cause, listings, count }) => ({ account, cause, listings, count }))
      )
    )
const unattributed = ({ app }) => app.evidence.unattributed

it.live('names an unfinished map only on its own party until the map is complete', () =>
  Effect.gen(function* () {
    const f = yield* fixture()
    const { app, party, map, scan, root } = f
    const [one, two] = [x('quartz_demo'), x('opal_demo')]
    const first = yield* party('Quartz', one)
    const second = yield* party('Opal', two)
    const partial = (partyId) =>
      app.library.gallery(1, { partyId }, 'library').pipe(Effect.map((page) => page.partial))
    expect(yield* partial(second)).toBe(true)
    map(one, { posts: 'partial', media: 'complete', reels: 'partial' })
    map(two, { posts: 'complete' })
    yield* scan()
    expect(yield* gapsOf(app, first)).toEqual([
      { account: 'quartz_demo', cause: 'map', listings: ['posts', 'reels'], count: 0 }
    ])
    expect(yield* gapsOf(app, second)).toEqual([])
    expect([yield* partial(first), yield* partial(second)]).toEqual([true, false])
    expect((yield* app.directory.find(1, {})).partial).toBe(false)
    expect((yield* app.db.metadata).partial).toBe(1)

    writeFileSync(join(root, 'social-profiles', 'broken.json'), '{')
    yield* scan()
    expect(yield* unattributed(f)).toBe(1)
    expect(yield* gapsOf(app, first)).toHaveLength(1)
    expect(yield* gapsOf(app, second)).toEqual([])

    map(one, { posts: 'complete', media: 'complete', reels: 'complete' })
    rmSync(join(root, 'social-profiles', 'broken.json'))
    yield* scan()
    expect(yield* gapsOf(app, first)).toEqual([])
    expect(yield* partial(first)).toBe(false)
    expect(yield* unattributed(f)).toBe(0)
    expect((yield* app.db.metadata).partial).toBe(0)
  })
)

it.live('drops the gap of a joined account once its present name is checked', () =>
  Effect.gen(function* () {
    const { app, party, map, scan, db } = yield* fixture()
    const [old, present] = [x('quartz_old'), x('quartz_demo')]
    const id = yield* party('Quartz', present)
    const target = (yield* app.evidence.ensure(present)).account.id
    const source = (yield* app.evidence.ensure(old)).account.id
    yield* db.write(db.exec('UPDATE account SET canonical=? WHERE id=?', target, source))
    map(old, { posts: 'partial' })
    yield* scan()
    expect(yield* gapsOf(app, id)).toMatchObject([{ account: 'quartz_demo', listings: ['posts'] }])
    map(present, { posts: 'complete' })
    yield* scan()
    expect(yield* gapsOf(app, id)).toEqual([])
  })
)

it.live('takes an uncertain match for a decision, never for a gap', () =>
  Effect.gen(function* () {
    const { app, party, media, task, scan } = yield* fixture()
    const one = x('quartz_demo')
    const id = yield* party('Quartz', one)
    yield* task('a', 'https://x.com/quartz_demo/status/1', [media('a.jpg')])
    yield* task('b', 'https://x.com/quartz_demo/status/2', [media('b.jpg')])
    const check = Effect.fnUntraced(function* (counts) {
      yield* scan()
      expect(yield* parts(app, id)).toMatchObject({ ...counts, gaps: [] })
      expect(yield* app.evidence.unattributed).toBe(0)
      expect((yield* app.db.metadata).partial).toBe(0)
    })
    yield* check({ items: 0, waiting: 2 })
    const { rows } = yield* app.library.sources(1, { partyId: id })
    for (const [index, action] of ['attach', 'dismiss'].entries()) {
      yield* app.library.resolveSources({
        partyId: id,
        action,
        rows: [{ id: rows[index].id, version: rows[index].version }]
      })
    }
    yield* check({ items: 1, waiting: 0 })
  })
)

const captured = (profile) => ({
  sourceContext: { version: 1, site: profile.site, account: profile.url, listing: 'posts' }
})

it.live('names a download that saved fewer files than it reported', () =>
  Effect.gen(function* () {
    const { app, party, media, task, scan, tasks, save } = yield* fixture()
    const [one, two] = [x('quartz_demo'), x('opal_demo')]
    const id = yield* party('Quartz', one)
    const other = yield* party('Opal', two)
    const options = { context: captured(one), output: { fileCount: 3 } }
    const url = 'https://x.com/quartz_demo/status/1'
    yield* task('short', url, [media('1.jpg'), media('2.jpg')], options)
    yield* scan()
    expect(yield* gapsOf(app, id)).toEqual([
      { account: 'quartz_demo', cause: 'files', listings: [], count: 1 }
    ])
    expect(yield* gapsOf(app, other)).toEqual([])
    expect(yield* app.evidence.unattributed).toBe(0)

    // The third file of the post arrives through another download.
    yield* save('3.jpg', [{ profile: one, post: '1' }])
    yield* scan()
    expect(yield* gapsOf(app, id)).toEqual([])

    const gone = yield* task('gone', 'https://x.com/quartz_demo/status/9', [media('9.jpg')], {
      context: captured(one)
    })
    rmSync(gone.output.filePath)
    yield* scan()
    expect(yield* gapsOf(app, id)).toMatchObject([{ cause: 'files', count: 1 }])
    MutableHashMap.remove(tasks, 'gone')
    yield* app.evidence.removeTask('gone')
    expect(yield* gapsOf(app, id)).toEqual([])
  })
)

it.live('names no gap for a former account and keeps its return possible', () =>
  Effect.gen(function* () {
    const { app, db, party, map, media, task, scan } = yield* fixture()
    const one = x('quartz_demo')
    const id = yield* party('Quartz', one)
    const url = 'https://x.com/quartz_demo/status/1'
    map(one, { posts: 'partial' }, 'quartz', [
      { id: '1', url, author: 'quartz_demo', images: 2, videos: 0 }
    ])
    const posts = app.library
      .mapped(1, { partyId: id })
      .pipe(
        Effect.map(({ rows }) =>
          rows.map(({ coverage, repair, standing }) => ({ coverage, repair, standing }))
        )
      )
    yield* task('short', url, [media('1.jpg')], {
      context: captured(one),
      output: { fileCount: 2 }
    })
    const change = Effect.fnUntraced(function* (action) {
      const [{ accountId }] = (yield* app.directory.profiles(1, { partyId: id })).rows
      const { token } = yield* app.directory.preview(1, { partyId: id, action, accountId })
      yield* app.directory.apply(1, token)
    })
    const both = [
      { cause: 'map', listings: ['posts'] },
      { cause: 'files', count: 1 }
    ]
    yield* scan()
    expect(yield* gapsOf(app, id)).toMatchObject(both)
    const partial = { coverage: 'partial', repair: 'partial', standing: 'live' }
    expect(yield* posts).toEqual([partial])
    yield* change('retire')
    expect(yield* gapsOf(app, id)).toEqual([])
    // No download of a former account can complete its post.
    expect(yield* posts).toEqual([{ ...partial, repair: undefined, standing: 'historical' }])
    yield* scan()
    expect(yield* gapsOf(app, id)).toEqual([])
    expect(yield* db.number('SELECT count(*) n FROM account')).toBe(1)
    expect((yield* app.db.metadata).partial).toBe(0)
    yield* change('restore')
    expect(yield* posts).toEqual([partial])
    yield* scan()
    expect(yield* gapsOf(app, id)).toMatchObject(both)
  })
)

const summaryOf = (posts, downloaded, existing) => ({
  posts,
  images: downloaded + existing,
  videos: 0,
  downloaded,
  existing,
  failed: 0,
  totalSize: 1,
  reason: 'exhausted',
  manifestPath: '/fixture/social-media.sqlite',
  startedAt: 1
})

it.live('reports an account page that was read again only when one of its files is missing', () =>
  Effect.gen(function* () {
    const f = yield* fixture()
    const { app, party, media, task, scan, tasks } = f
    const one = x('quartz_demo')
    const id = yield* party('Quartz', one)
    const other = yield* party('Opal', x('opal_demo'))
    const paths = []
    for (const post of [1, 2, 3]) {
      const path = media(`${post}.jpg`)
      paths.push(path)
      yield* task(`post-${post}`, `https://x.com/quartz_demo/status/${post}`, [path], {
        context: captured(one)
      })
    }
    const expectGaps = Effect.fnUntraced(function* (count) {
      yield* scan()
      expect(yield* gapsOf(app, id)).toEqual(
        count === 0 ? [] : [{ account: 'quartz_demo', cause: 'files', listings: [], count }]
      )
      expect(yield* gapsOf(app, other)).toEqual([])
      expect(yield* unattributed(f)).toBe(0)
      expect((yield* app.db.metadata).partial).toBe(count === 0 ? 0 : 1)
    })
    yield* expectGaps(0)
    const page = (name, members, downloaded, existing) =>
      task(name, one.url, members, {
        context: captured(one),
        output: { memberPaths: members, collectionSummary: summaryOf(3, downloaded, existing) }
      })
    yield* page('page', paths, 0, 3)
    yield* expectGaps(0)
    // An older download has no list of its files.
    const old = yield* page('old', [paths[0]], 0, 3)
    old.output.memberPaths = undefined
    yield* expectGaps(0)
    // Deleting a file that the library knows does not make either download incomplete.
    rmSync(paths[0])
    yield* expectGaps(0)
    // The library never held this one.
    const lost = media('lost.jpg')
    yield* page('page', [...paths, lost], 1, 3)
    rmSync(lost)
    yield* expectGaps(1)
    MutableHashMap.remove(tasks, 'page')
    yield* app.evidence.removeTask('page')
    yield* page('again', paths, 1, 2)
    yield* expectGaps(0)
    for (const path of paths.slice(1)) {
      rmSync(path)
    }
    yield* expectGaps(0)
  })
)

it.live('does not report a file that was forgotten and then deleted', () =>
  Effect.gen(function* () {
    const { app, db, party, media, task, scan } = yield* fixture()
    const one = x('quartz_demo')
    const id = yield* party('Quartz', one)
    const [kept, forgotten, late] = ['kept.jpg', 'forgotten.jpg', 'late.jpg'].map(media)
    const save = (paths) =>
      task('post', 'https://x.com/quartz_demo/status/1', paths, {
        context: captured(one),
        output: { fileCount: paths.length, memberPaths: paths }
      })
    const pair = yield* save([kept, forgotten])
    yield* scan()
    const { itemId } = yield* app.evidence.location(forgotten)
    const sha = digest(forgotten)
    yield* db.write(
      Effect.gen(function* () {
        yield* db.exec('INSERT INTO ignored VALUES(?)', sha)
        yield* app.evidence.forgetContent(itemId, sha)
        yield* db.advance()
      })
    )
    const expectGaps = Effect.fnUntraced(function* (count) {
      yield* scan()
      expect(yield* parts(app, id)).toMatchObject({ items: 1, unavailable: 0 })
      expect((yield* gapsOf(app, id)).map((gap) => gap.count)).toEqual(count === 0 ? [] : [count])
    })
    yield* expectGaps(0)
    rmSync(forgotten)
    yield* expectGaps(0)
    // A forgotten file does not hide another one that the library never held.
    pair.output.memberPaths.push(late)
    pair.output.fileCount = 3
    rmSync(late)
    yield* expectGaps(1)
    pair.output.memberPaths.pop()
    pair.output.fileCount = 2
    yield* expectGaps(0)
    // Without the entry in the ignore list the file is missing like any other.
    yield* db.write(db.exec('DELETE FROM ignored').pipe(Effect.andThen(db.advance())))
    yield* expectGaps(1)
  })
)

it.live('does not call a known file that left the disk incomplete', () =>
  Effect.gen(function* () {
    const { app, party, media, task, scan } = yield* fixture()
    const one = x('quartz_demo')
    const id = yield* party('Quartz', one)
    const [a, b] = [media('a.jpg'), media('b.jpg')]
    yield* task('pair', 'https://x.com/quartz_demo/status/1', [a, b], { context: captured(one) })
    yield* scan()
    expect(yield* parts(app, id)).toMatchObject({ items: 2, gaps: [] })
    rmSync(b)
    yield* scan()
    expect(yield* parts(app, id)).toMatchObject({ items: 1, unavailable: 1, gaps: [] })
    rmSync(a)
    yield* scan()
    expect(yield* parts(app, id)).toMatchObject({ items: 0, unavailable: 2, gaps: [] })
    expect(yield* app.evidence.unattributed).toBe(0)
  })
)

it.live('keeps the earlier gaps when a scan is cancelled or cannot reach the queue', () =>
  Effect.gen(function* () {
    const { app, party, map, scan, files, media, task } = yield* fixture()
    const one = x('quartz_demo')
    const id = yield* party('Quartz', one)
    map(one, { posts: 'partial' })
    yield* scan()
    const before = yield* app.directory.get(id)
    const { last_refresh: time } = yield* app.db.metadata
    expect(before.gaps).toHaveLength(1)
    map(one, { posts: 'complete' })
    yield* task('held', 'https://x.com/quartz_demo/status/1', [media('a.jpg')])
    const fiber = yield* Effect.forkChild(
      scan({ files: { ...files, inspect: () => Effect.never } })
    )
    yield* Effect.sleep(200)
    yield* Fiber.interrupt(fiber)
    expect((yield* app.directory.get(id)).gaps).toEqual(before.gaps)
    yield* scan({ queue: undefined })
    expect((yield* app.directory.get(id)).gaps).toEqual(before.gaps)
    expect(yield* app.db.metadata).toMatchObject({ partial: 1, last_refresh: time })
    yield* scan()
    expect(yield* gapsOf(app, id)).toEqual([])
  })
)

const older = [
  initialSchema,
  secondSchema,
  thirdSchema,
  fourthSchema,
  fifthSchema,
  sixthSchema,
  seventhSchema,
  eighthSchema,
  ninthSchema,
  tenthSchema,
  eleventhSchema,
  twelfthSchema,
  thirteenthSchema,
  fourteenthSchema
].flat()
const schemaOf = (db) =>
  db.rows(
    S.Struct({ type: S.String, name: S.String, sql: S.NullOr(S.String) }),
    'SELECT type,name,sql FROM sqlite_schema ORDER BY type,name'
  )

/** Put an earlier library with one linked file and the given rows in place of the open one, then open it again. */
const reopenOlder = Effect.fnUntraced(function* ({ root, storage }, statements, rows) {
  const file = join(root, 'parties.db')
  storage.close()
  for (const suffix of ['', '-wal', '-shm']) {
    rmSync(`${file}${suffix}`, { force: true })
  }
  const { default: Database } = yield* Effect.promise(() => import('better-sqlite3'))
  const raw = new Database(file)
  // One commit for all statements. One for each would wait for the disk every time.
  raw.exec('BEGIN')
  for (const statement of statements) {
    raw.exec(statement)
  }
  raw.exec(`INSERT INTO party VALUES('p','Quartz','person','r');
    INSERT INTO account(id,site,handle,url) VALUES('a','x','quartz_demo','https://x.com/quartz_demo');
    INSERT INTO claim VALUES('a','p');
    INSERT INTO content(id,kind) VALUES('i','image');
    INSERT INTO occurrence(id,item_id,path,stamp,saved) VALUES('o','i','/m/1.jpg','s',1);
    INSERT INTO observation VALUES('s','o','a','a','posts','1','','t','r','supported',1);
    ${rows}
    COMMIT`)
  raw.close()
  return yield* storage.open
})

it.effect('brings a filled version 14 library to the schema of a new one', () =>
  Effect.gen(function* () {
    const { root, db, storage } = yield* fixture()
    expect(schemaVersion).toBe(27)
    expect(seventeenthSchema.at(-1)).toBe('PRAGMA user_version=17')
    const fresh = yield* schemaOf(db)
    const upgraded = yield* reopenOlder(
      { root, storage },
      older,
      `INSERT INTO pending_gap VALUES('t',1,2);
      UPDATE library SET partial=1,last_refresh=5;`
    )
    expect(yield* schemaOf(upgraded)).toEqual(fresh)
    expect(yield* upgraded.number('SELECT user_version n FROM pragma_user_version')).toBe(27)
    expect(yield* upgraded.number('SELECT unattributed n FROM library')).toBe(0)
    expect(yield* upgraded.number('SELECT unreadable n FROM pending_gap')).toBe(1)
    const app = makePartyServices({ db: upgraded, storage, files: {}, liveTask: () => false })
    expect(yield* app.directory.get('p')).toMatchObject({ items: 1, waiting: 0, gaps: [] })
  })
)

const namesake = `INSERT INTO account(id,site,handle,url)
  SELECT 'b',site,handle,url FROM account WHERE id='a';`

it.effect(
  'keeps a version 14 split ambiguous and preserves the saved account behind each claim',
  Effect.fnUntraced(function* () {
    const { root, storage } = yield* fixture()
    const db = yield* reopenOlder(
      { root, storage },
      older,
      `${namesake}
       INSERT INTO party VALUES('q','North','person','s');
       INSERT INTO claim VALUES('b','q');`
    )
    const { directory } = makePartyServices({ db, storage, files: {}, liveTask: () => false })
    const run = yield* directory.discovery.discover(1, {
      partyId: 'p',
      requestId: 'split',
      accountIds: [],
      urls: [x('quartz_demo').url]
    })
    const batch = yield* directory.discovery.review(1, {
      partyId: 'p',
      view: 'run',
      runId: run.id
    })
    expect(batch.rows).toMatchObject([{ problem: 'ambiguous', accountId: null, owner: null }])
    for (const [partyId, accountId, files] of [
      ['p', 'a', 1],
      ['q', 'b', 0]
    ]) {
      expect((yield* directory.profiles(1, { partyId })).rows).toMatchObject([
        { accountId, files, standing: 'live' }
      ])
    }
    yield* db.validate()
  })
)

it.effect(
  'keeps a version 15 former handle and its files apart from the new live account',
  Effect.fnUntraced(function* () {
    const { root, storage } = yield* fixture()
    const db = yield* reopenOlder(
      { root, storage },
      [...older, ...fifteenthSchema],
      `${namesake} UPDATE account SET standing='historical' WHERE id='a';`
    )
    const { directory } = makePartyServices({ db, storage, files: {}, liveTask: () => false })
    expect((yield* directory.profiles(1, { partyId: 'p' })).rows).toMatchObject([
      { accountId: 'a', files: 1, standing: 'historical' }
    ])
    expect(yield* directory.resolve([x('quartz_demo').url])).toMatchObject([
      { accountId: 'b', files: 0, standing: 'live', state: 'unclaimed' }
    ])
    yield* db.validate()
  })
)

it.effect(
  'undoes a version 17 Restore after upgrade, returning the name and only the transferred post',
  Effect.fnUntraced(function* () {
    const { root, storage } = yield* fixture()
    const db = yield* reopenOlder(
      { root, storage },
      [...older, ...fifteenthSchema, ...sixteenthSchema, ...seventeenthSchema],
      `${namesake}
       UPDATE account SET version=2, standing='historical' WHERE id='b';
       UPDATE account SET version=3 WHERE id='a';
       INSERT INTO mapped_post(id,observed_id,listing,post,url) VALUES
         ('original','a','posts','1',''),('later','a','posts','2','');
       INSERT INTO correction VALUES('restore','p','restore','a',NULL,'p','p',3,NULL,1);
       INSERT INTO correction_name VALUES('restore','b',2);
       INSERT INTO correction_post VALUES('restore','later','b');`
    )
    const { directory } = makePartyServices({ db, storage, files: {}, liveTask: () => false })
    const { undoId } = yield* directory.get('p')
    expect(undoId).toBe('restore')
    const { token } = yield* directory.preview(1, { partyId: 'p', action: 'undo', undoId })
    yield* directory.apply(1, token)
    expect(yield* directory.resolve([x('quartz_demo').url])).toMatchObject([
      { accountId: 'b', standing: 'live', state: 'unclaimed' }
    ])
    expect((yield* directory.profiles(1, { partyId: 'p' })).rows).toMatchObject([
      { accountId: 'a', files: 1, standing: 'historical' }
    ])
    expect(
      yield* db.rows(
        S.Struct({ post: S.String, observed_id: S.String }),
        'SELECT post,observed_id FROM mapped_post ORDER BY post'
      )
    ).toEqual([
      { post: '1', observed_id: 'a' },
      { post: '2', observed_id: 'b' }
    ])
    yield* db.validate()
  })
)

it.effect('adds websites to a filled version 19 library and keeps its content', () =>
  Effect.gen(function* () {
    const { root, db, storage } = yield* fixture()
    const fresh = yield* schemaOf(db)
    const upgraded = yield* reopenOlder(
      { root, storage },
      [
        ...older,
        ...fifteenthSchema,
        ...sixteenthSchema,
        ...seventeenthSchema,
        ...eighteenthSchema,
        ...nineteenthSchema
      ],
      "INSERT INTO appearance VALUES('p','i','appears');"
    )
    expect(yield* schemaOf(upgraded)).toEqual(fresh)
    expect(yield* upgraded.number('SELECT user_version n FROM pragma_user_version')).toBe(27)
    expect(yield* upgraded.number('SELECT count(*) n FROM appearance')).toBe(1)
    const app = makePartyServices({ db: upgraded, storage, files: {}, liveTask: () => false })
    expect(yield* app.directory.get('p')).toMatchObject({ name: 'Quartz', accounts: 1 })
    yield* app.websites.add({ partyId: 'p', urls: ['quartz-demo.example.org'] })
    storage.close()
    const again = yield* storage.open
    expect(yield* again.number("SELECT count(*) n FROM party_website WHERE party_id='p'")).toBe(1)
  })
)

it.effect('counts the saved files of a post again when an earlier library is opened', () =>
  Effect.gen(function* () {
    const { root, storage } = yield* fixture()
    // Two files of one member were counted twice, so a post with a missing file looked complete.
    const upgraded = yield* reopenOlder(
      { root, storage },
      [...older, ...fifteenthSchema, ...sixteenthSchema],
      `INSERT INTO occurrence(id,item_id,path,stamp,saved) VALUES('again','i','/m/2.jpg','s',1);
      INSERT INTO observation VALUES('s2','again','a','a','posts','1','','t2','r','supported',1);
      INSERT INTO mapped_post(id,observed_id,listing,post,url,expected) VALUES('m','a','posts','1','',2);
      INSERT INTO mapped_page(party_id,account_id,mapped_id,saved,coverage) VALUES('p','a','m',2,'saved');
      DELETE FROM dirty_map;`
    )
    expect(
      yield* upgraded.rows(
        S.Struct({ account_id: S.String, saved: S.Int, coverage: S.String }),
        'SELECT account_id,saved,coverage FROM mapped_page ORDER BY account_id'
      )
    ).toEqual([
      { account_id: '', saved: 1, coverage: 'partial' },
      { account_id: 'a', saved: 1, coverage: 'partial' }
    ])
    expect(yield* upgraded.number('SELECT count(*) n FROM dirty_map')).toBe(0)
  })
)

it.effect('checks direct attribution from the files on the gallery page', () =>
  Effect.gen(function* () {
    const { app, db, party, save } = yield* fixture()
    const profile = x('quartz_demo')
    const partyId = yield* party('Quartz', profile)
    const file = yield* save('one.jpg', [{ profile }])
    const issued = []
    const library = makeLibrary({
      ...app,
      db: {
        ...db,
        rows: (row, sql, ...args) => {
          issued.push([sql, args])
          return db.rows(row, sql, ...args)
        }
      }
    })
    const page = yield* library.gallery(1, { partyId }, 'library')
    expect(page.rows).toMatchObject([{ id: file.itemId, direct: true }])
    const [sql, args] = issued.find(([text]) => text.includes('FROM gallery g'))
    const plan = yield* db.rows(
      S.Struct({ parent: S.Number, detail: S.String }),
      `EXPLAIN QUERY PLAN ${sql}`,
      ...args
    )
    // A claim-first lookup can visit every source of the account for every tile.
    const claim = plan.find(({ detail }) => detail.startsWith('SEARCH c '))
    const lookup = plan.filter(({ parent }) => parent === claim.parent)
    expect(lookup[0].detail).toContain('occurrence_item (item_id=?)')
    expect(lookup[1].detail).toContain('observed_file (occurrence_id=?')
    expect(claim.detail).toContain('account_id=?')
  })
)

it.effect('answers for a short download through indexes that lead to its own files', () =>
  Effect.gen(function* () {
    const { app, party, save } = yield* fixture()
    const profile = x('quartz_demo')
    yield* party('Quartz', profile, x('other_demo'))
    yield* save('1.jpg', [{ profile, post: 'p' }])
    yield* save('2.jpg', [{ profile, post: 'p' }])
    yield* save('3.jpg', [{ profile: x('other_demo'), post: 'p' }])
    // The account has the same post in a second listing.
    yield* app.db.exec(
      `UPDATE observation SET listing='tagged' WHERE occurrence_id IN
        (SELECT id FROM occurrence WHERE path LIKE '%/2.jpg')`
    )
    const issued = []
    const evidence = makeEvidence({
      ...app.db,
      number: (text, ...args) => {
        issued.push([text, args])
        return app.db.number(text, ...args)
      }
    })
    const holds = (expected, post, account) =>
      evidence.accounted(
        { expected, forgotten: 0, found: 0, lost: [], post },
        'fixture-task',
        account
      )
    expect(yield* holds(2, 'p', profile)).toBe(true)
    expect(yield* holds(3, 'p', profile)).toBe(false)
    yield* holds(9)
    const counted = issued.filter(([text]) => text.includes('observation'))
    const plans = []
    for (const [text, args] of counted) {
      const steps = yield* app.db.rows(
        S.Struct({ detail: S.String }),
        `EXPLAIN QUERY PLAN ${text}`,
        ...args
      )
      plans.push(steps.map(({ detail }) => detail).join('\n'))
    }
    expect(plans).toHaveLength(3)
    for (const plan of plans) {
      // A scan of a whole table or the index on current files would read the whole library.
      expect(plan).not.toMatch(/SCAN (observation|occurrence|s|o)\b|occurrence_live/)
    }
    expect(plans[0]).toMatch(/observed_locator \(observed_id=\? AND listing=\? AND post=\?/)
    expect(plans[2]).toContain('observed_task (task_id=?)')
  })
)

it.effect('reads the matches of each tile from its file, not from the linked accounts', () =>
  Effect.gen(function* () {
    const { app, storage, party, save } = yield* fixture()
    const profile = x('quartz_demo')
    const partyId = yield* party('Quartz', profile)
    const file = yield* save('1.jpg', [{ profile }])
    const issued = []
    const record =
      (read) =>
      (schema, text, ...args) => {
        issued.push([text, args])
        return read(schema, text, ...args)
      }
    const { library } = makePartyServices({
      db: { ...app.db, rows: record(app.db.rows), one: record(app.db.one) },
      storage,
      files: {},
      liveTask: () => false
    })
    const { account_id: accountId } = yield* app.db.one(
      S.Struct({ account_id: S.String }),
      'SELECT account_id FROM claim WHERE party_id=?',
      partyId
    )
    expect(yield* library.tile(partyId, file.itemId)).toMatchObject({ direct: true })
    for (const view of ['library', 'appearances', 'exclusions', 'unavailable']) {
      yield* library.gallery(1, { partyId }, view)
    }
    yield* library.gallery(1, { partyId, accountId }, 'library')
    const tiles = issued.filter(([text]) => text.includes(' direct,'))
    expect(tiles).toHaveLength(6)
    for (const [text, args] of tiles) {
      const steps = yield* app.db.rows(
        S.Struct({ detail: S.String }),
        `EXPLAIN QUERY PLAN ${text}`,
        ...args
      )
      const plan = steps.map(({ detail }) => detail).join('\n')
      // An account can have hundreds of thousands of matches, and a page has 48 tiles.
      expect(plan).toContain('observed_file (occurrence_id=? AND state=?)')
      expect(plan).not.toContain('resolved_account')
    }
  })
)

it.effect('lets an answer change in a version 16 library that is opened again', () =>
  Effect.gen(function* () {
    const { root, db, storage } = yield* fixture()
    const fresh = yield* schemaOf(db)
    const upgraded = yield* reopenOlder(
      { root, storage },
      [...older, ...fifteenthSchema, ...sixteenthSchema],
      "INSERT INTO appearance VALUES('p','i','appears');"
    )
    expect(yield* schemaOf(upgraded)).toEqual(fresh)
    const app = makePartyServices({ db: upgraded, storage, files: {}, liveTask: () => false })
    for (const verdict of ['absent', 'absent', 'appears']) {
      yield* upgraded.write(
        Effect.gen(function* () {
          yield* upgraded.exec(
            `INSERT INTO appearance VALUES('p','i',?)
            ON CONFLICT(party_id,item_id) DO UPDATE SET verdict=excluded.verdict`,
            verdict
          )
          yield* upgraded.advance()
        })
      )
      expect(yield* app.library.tile('p', 'i')).toMatchObject({ verdict })
    }
  })
)

it.effect('starts from the receipts of one download, not from every current file', () =>
  Effect.gen(function* () {
    const { app, party, save } = yield* fixture()
    yield* party('Quartz', x('quartz_demo'))
    const { id } = yield* save('1.jpg', [{ profile: x('quartz_demo') }])
    yield* app.db.exec('INSERT INTO promoted_member VALUES(?,?,?,?)', 'task', 1, 10, id)
    const issued = []
    const evidence = makeEvidence({
      ...app.db,
      rows: (schema, text, ...args) => {
        issued.push([text, args])
        return app.db.rows(schema, text, ...args)
      }
    })
    expect(yield* evidence.promoted('task', 1, 10)).toEqual([
      yield* app.evidence.location(`${(yield* app.evidence.current(id)).path}`)
    ])
    const [text, args] = issued.at(-1)
    const steps = yield* app.db.rows(
      S.Struct({ detail: S.String }),
      `EXPLAIN QUERY PLAN ${text}`,
      ...args
    )
    expect(steps[0].detail).toMatch(/SEARCH m USING .*\(task_id=\?/)
    expect(steps[1].detail).toMatch(/SEARCH o USING .*[( ]id=\?/)
    expect(steps.map(({ detail }) => detail).join('\n')).not.toContain('SCAN')
  })
)

it.effect(
  'finds a handle with or without @ and names only the matching profiles on each site',
  () =>
    Effect.gen(function* () {
      const { app, party } = yield* fixture()
      yield* party('Iris Wynn', instagram('silverpine'), x('unrelated'))
      yield* party('Alder Field', {
        site: 'tiktok',
        account: 'silverpine',
        url: 'https://www.tiktok.com/@silverpine'
      })
      yield* party('Cedar Trail')
      for (const search of ['  @SiLvErPiNe ', 'silverpine', '@silverp']) {
        const first = yield* app.directory.find(1, { search, limit: 1 })
        expect(first.total).toBe(2)
        expect(first.rows[0].matchedAccounts).toEqual([{ site: 'tiktok', account: 'silverpine' }])
        const second = yield* app.directory.find(1, { search, limit: 1, cursor: first.next })
        expect(second.rows[0].matchedAccounts).toEqual([
          { site: 'instagram', account: 'silverpine' }
        ])
      }
      expect((yield* app.directory.find(1, { search: '@' })).total).toBe(0)
      expect((yield* app.directory.find(1, { search: 'Cedar' })).rows[0]).toMatchObject({
        accounts: 0,
        matchedAccounts: [],
        name: 'Cedar Trail'
      })
      expect(
        (yield* app.directory.find(1, {})).rows.every((row) => !row.matchedAccounts.length)
      ).toBe(true)
    })
)

it.effect(
  'finds the typed name after creation and matches upper and lower case outside ASCII',
  Effect.fnUntraced(function* () {
    const { app, party } = yield* fixture()
    for (const name of ['Иван', 'Élan', 'Ångström', 'Σίσυφος']) {
      const id = yield* party(name)
      for (const search of [name, name.toLowerCase(), name.toUpperCase()]) {
        const result = yield* app.directory.find(1, { search: ` ${search} ` })
        expect(result.total).toBe(1)
        expect(result.rows).toMatchObject([{ id, name, matchedAccounts: [] }])
      }
    }
    expect((yield* app.directory.find(1, { search: 'ВАН' })).rows[0].name).toBe('Иван')
    const id = yield* party('Οδυσσέας')
    for (const search of ['ΟΔΥΣ', 'οδυσ', 'οδυς', 'έασ']) {
      const matches = yield* app.directory.find(1, { search })
      expect(matches.rows, search).toMatchObject([{ id, name: 'Οδυσσέας' }])
    }
  })
)

it.effect(
  'marks a former handle only for the party without the current one',
  Effect.fnUntraced(function* () {
    const { app, db, party } = yield* fixture()
    const profile = instagram('silverpine')
    const former = yield* party('Alder', profile)
    yield* db.write(db.exec("UPDATE account SET standing='historical' WHERE handle='silverpine'"))
    const current = yield* party('Birch', profile)
    const hits = () =>
      app.directory
        .find(1, { search: '@SILVERPINE' })
        .pipe(Effect.map(({ rows }) => rows.map((row) => [row.id, row.matchedAccounts])))
    const match = { site: 'instagram', account: 'silverpine' }
    expect(yield* hits()).toEqual([
      [former, [{ ...match, standing: 'historical' }]],
      [current, [match]]
    ])
    yield* db.write(db.exec('UPDATE claim SET party_id=? WHERE party_id=?', current, former))
    expect(yield* hits()).toEqual([[current, [match]]])
  })
)

it.effect(
  'shows at most four matching handles with the exact match first',
  Effect.fnUntraced(function* () {
    const { app, party } = yield* fixture()
    yield* party('Silver', x('pine'), ...['4', '1', '3', '2'].map((n) => instagram(`pine${n}`)))
    const result = yield* app.directory.find(1, { search: '@Pine' })
    expect(result.rows[0].matchedAccounts).toEqual([
      { site: 'x', account: 'pine' },
      { site: 'instagram', account: 'pine1' },
      { site: 'instagram', account: 'pine2' },
      { site: 'instagram', account: 'pine3' }
    ])
  })
)

it.effect('finds a party and its portrait through an account that was joined to it', () =>
  Effect.gen(function* () {
    const { app, db, party } = yield* fixture()
    const [present, former] = [x('quartz_demo'), x('older_name')]
    const id = yield* party('Quartz', present)
    yield* party('Opal', x('opal_demo'))
    const target = (yield* app.evidence.ensure(present)).account.id
    const source = (yield* app.evidence.ensure(former)).account.id
    yield* db.write(db.exec('UPDATE account SET canonical=? WHERE id=?', target, source))
    const find = (search) =>
      app.directory
        .find(1, { search })
        .pipe(Effect.map(({ rows }) => rows.map((row) => [row.name, row.portrait])))
    expect(yield* find('older_name')).toEqual([['Quartz', null]])
    expect(
      (yield* app.directory.find(1, { search: '@older_name' })).rows[0].matchedAccounts
    ).toEqual([{ site: 'x', account: 'older_name', standing: 'historical' }])
    const picture = (name) => `data:image/jpeg;base64,${Buffer.from(name).toString('base64')}`
    yield* app.evidence.savePicture(former, picture('former'))
    expect(yield* find('older_name')).toEqual([['Quartz', picture('former')]])
    expect((yield* app.directory.get(id)).portrait).toBe(picture('former'))
    // The claimed account comes first.
    yield* app.evidence.savePicture(present, picture('present'))
    expect(yield* find('quartz_demo')).toEqual([['Quartz', picture('present')]])
    expect(yield* find('opal')).toEqual([['Opal', null]])
  })
)

it.live('writes the answer of a file check only when it is a new one', () =>
  Effect.gen(function* () {
    const { app, db, storage, files, party, save } = yield* fixture()
    yield* party('Quartz', x('quartz_demo'))
    for (const name of ['1.jpg', '2.jpg']) {
      yield* save(name, [{ profile: x('quartz_demo') }])
    }
    let away = false
    const stamped = (path) => physicalStamp(lstatSync(path, { bigint: true }))
    const { media } = makePartyServices({
      db,
      storage,
      liveTask: () => false,
      files: {
        ...files,
        probe: (path) =>
          Effect.sync(() =>
            away ? { state: 'unavailable' } : { state: 'present', stamp: stamped(path) }
          )
      }
    })
    const total = db.number('SELECT total_changes() n')
    const check = Effect.fnUntraced(function* () {
      const before = yield* total
      for (const row of yield* app.evidence.liveBatch('')) {
        yield* Effect.exit(media.reconcile(row))
      }
      const states = yield* db.rows(S.Struct({ state: S.String }), 'SELECT state FROM health_probe')
      return { changes: (yield* total) - before, states: states.map(({ state }) => state) }
    })
    expect(yield* check()).toEqual({ changes: 0, states: [] })
    away = true
    expect(yield* check()).toEqual({ changes: 2, states: ['unavailable', 'unavailable'] })
    let saved = 0
    const counted = makePartyServices({
      db: {
        ...db,
        exec: (...args) =>
          Effect.suspend(() => {
            saved += 1
            return db.exec(...args)
          })
      },
      storage,
      liveTask: () => false,
      files: { ...files, probe: () => Effect.succeed({ state: 'unavailable' }) }
    })
    for (const row of yield* app.evidence.liveBatch('')) {
      expect((yield* Effect.exit(counted.media.reconcile(row)))._tag).toBe('Failure')
    }
    expect(saved).toBe(0)
    away = false
    expect(yield* check()).toEqual({ changes: 2, states: [] })
  })
)

it.live('a second scan of the same maps writes no post, member or account', () =>
  Effect.gen(function* () {
    const { app, db, storage, files, party, map, scan } = yield* fixture()
    yield* party('Quartz', x('quartz_demo'))
    const posts = ['1', '2'].map((id) => ({
      id,
      url: `https://x.com/quartz_demo/status/${id}`,
      author: 'quartz_demo',
      images: 1,
      videos: 0
    }))
    map(x('quartz_demo'), { media: 'complete' }, 'quartz_demo', posts)
    map(instagram('opal.demo'), { posts: 'complete' }, 'opal')
    yield* scan()
    const { revision } = yield* db.metadata
    expect(yield* db.number('SELECT count(*) n FROM mapped_post')).toBe(2)
    const writes = []
    const watched = makePartyServices({
      db: {
        ...db,
        exec: (text, ...args) =>
          Effect.suspend(() => {
            writes.push(text)
            return db.exec(text, ...args)
          })
      },
      storage,
      files,
      liveTask: () => false
    })
    yield* scan({ services: watched })
    expect(writes.filter((text) => /mapped_|INTO account\b/.test(text))).toEqual([])
    expect((yield* app.db.metadata).revision).toBe(revision)
    map(x('quartz_demo'), { media: 'complete' }, 'quartz_demo', [
      { ...posts[0], images: 3 },
      posts[1]
    ])
    yield* scan({ services: watched })
    expect(writes.filter((text) => text.includes('INTO mapped_post'))).toHaveLength(1)
    expect(yield* db.number("SELECT expected n FROM mapped_post WHERE post='1'")).toBe(3)
  })
)

it.live('a scan looks again only at files whose record differs from what it saw', () =>
  Effect.gen(function* () {
    const { app, db, files, party, save, scan, storage } = yield* fixture()
    const one = x('quartz_demo')
    yield* party('Quartz', one)
    const [kept, marked, away, gone, back] = [
      yield* save('kept.jpg', [{ profile: one }]),
      yield* save('marked.jpg', [{ profile: one }]),
      yield* save('away.jpg', [{ profile: one }]),
      yield* save('gone.jpg', [{ profile: one }]),
      yield* save('back.jpg', [{ profile: one }])
    ]
    yield* scan()
    yield* app.evidence.probeState(marked, 'unavailable')
    yield* app.evidence.replace(back, null)
    rmSync(gone.path)
    let looks = []
    const probe = (path) =>
      Effect.gen(function* () {
        looks.push(path)
        if (path === away.path) {
          return { state: 'unavailable' }
        }
        const stamp = yield* files.inspect(path)
        return stamp === null ? { state: 'missing' } : { state: 'present', stamp }
      })
    const services = makePartyServices({
      db,
      storage,
      files: { ...files, probe },
      liveTask: () => false
    })
    yield* scan({ services, files: { ...files, probe } })
    const count = ({ path }) => looks.filter((look) => look === path).length
    const all = [kept, marked, away, gone, back]
    expect(all.map(count)).toEqual([1, 2, 2, 2, 2])
    looks = []
    yield* scan({ services, files: { ...files, probe } })
    expect(all.map(count)).toEqual([1, 1, 1, 1, 1])
    const Held = S.Struct({ path: S.String, available: S.Int })
    const held = yield* db.rows(Held, 'SELECT path,available FROM occurrence WHERE current=1')
    expect(held.filter(({ available }) => available === 0)).toEqual([
      { path: gone.path, available: 0 }
    ])
    const states = S.Struct({ path: S.String, state: S.String })
    expect(
      yield* db.rows(
        states,
        'SELECT o.path,h.state FROM health_probe h JOIN occurrence o ON o.id=h.occurrence_id'
      )
    ).toEqual([{ path: away.path, state: 'unavailable' }])
    // A drive that is away leaves the scan incomplete.
    expect((yield* db.metadata).partial).toBe(1)
  })
)

it.live('a scan that took long looks again at every file before it ends', () =>
  Effect.gen(function* () {
    const { db, files, queue, party, save, scan } = yield* fixture()
    const one = x('quartz_demo')
    yield* party('Quartz', one)
    yield* save('kept.jpg', [{ profile: one }])
    const gone = yield* save('gone.jpg', [{ profile: one }])
    yield* scan()
    const clock = yield* Clock.Clock
    let late = 0
    const slow = {
      currentTimeMillisUnsafe: () => clock.currentTimeMillisUnsafe() + late,
      currentTimeMillis: Effect.sync(() => clock.currentTimeMillisUnsafe() + late),
      currentTimeNanosUnsafe: () => clock.currentTimeNanosUnsafe(),
      currentTimeNanos: clock.currentTimeNanos,
      monotonicTimeNanosUnsafe: () => clock.monotonicTimeNanosUnsafe(),
      monotonicTimeNanos: clock.monotonicTimeNanos,
      sleep: (duration) => clock.sleep(duration)
    }
    // The file goes away while completed downloads are compared, which takes six seconds here.
    const list = (cursor) => {
      late = 6000
      rmSync(gone.path, { force: true })
      return queue.list(cursor)
    }
    yield* scan({ files, queue: { ...queue, list } }).pipe(Effect.provideService(Clock.Clock, slow))
    expect(late).toBe(6000)
    expect(yield* db.number('SELECT count(*) n FROM occurrence WHERE available=0')).toBe(1)
  })
)

it.effect('reads unchanged maps only once a minute and notices a file of the same size', () =>
  Effect.gen(function* () {
    const { root, files, map } = yield* fixture()
    const load = recentPartySourceIndex({ userData: root, inspect: files.inspect })
    const posts = (index) => partySourceInventory({ index }).posts.map(({ post }) => post)
    const save = (id) =>
      map(x('quartz_demo'), { media: 'complete' }, 'quartz_demo', [
        {
          id,
          url: `https://x.com/quartz_demo/status/${id}`,
          author: 'quartz_demo',
          images: 1,
          videos: 0
        }
      ])
    save('123')
    const first = yield* load
    expect(posts(first)).toEqual(['123'])
    expect(yield* load).toBe(first)
    save('456')
    const second = yield* load
    expect(posts(second)).toEqual(['456'])
    // Each use starts the minute again.
    yield* TestClock.adjust('40 seconds')
    expect(yield* load).toBe(second)
    yield* TestClock.adjust('40 seconds')
    expect(yield* load).toBe(second)
    yield* TestClock.adjust('61 seconds')
    expect(yield* load).not.toBe(second)
    // Every scan reports a file that it cannot read, and tries it again.
    const issues = [{ kind: 'inventory', reference: 'social-profiles/quartz_demo.json' }]
    const path = join(root, issues[0].reference)
    chmodSync(path, 0o000)
    const blocked = yield* load
    expect(blocked.issues).toEqual(issues)
    const again = yield* load
    expect(again).not.toBe(blocked)
    expect(again.issues).toEqual(issues)
    chmodSync(path, 0o600)
    expect(posts(yield* load)).toEqual(['456'])
    // A broken file stays reported while its content is the same.
    writeFileSync(path, '{')
    const broken = yield* load
    expect(yield* load).toBe(broken)
    expect(broken.issues).toEqual(issues)
  })
)
