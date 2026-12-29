import { createHash } from 'node:crypto'
import {
  copyFileSync,
  existsSync,
  mkdtempSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it } from '@effect/vitest'
import Database from 'better-sqlite3'
import * as Effect from 'effect/Effect'
import * as Logger from 'effect/Logger'
import * as S from 'effect/Schema'
import { makePartyStorage } from '../../src/main/lib/legacy/PartyStorage.driver.js'
import { candidates } from '../../src/main/lib/parties/PartyDownloadCandidates.js'
import { fifteenthSchema } from '../../src/main/lib/parties/PartySchema.js'
import { makePartyServices } from '../../src/main/lib/parties/PartyServices.js'
import { failUnexpected } from '../../src/main/lib/parties/PartyStore.js'
import * as M from '../../src/shared/Parties.model.js'
import { beforeDiscovery } from './before-discovery.mjs'

const instagram = {
  site: 'instagram',
  account: 'northline',
  url: 'https://www.instagram.com/northline/'
}
const x = { site: 'x', account: 'northline', url: 'https://x.com/northline' }
const hash = (bytes) => createHash('sha256').update(bytes).digest('hex')
const change = Effect.fnUntraced(function* (services, draft) {
  const preview = yield* services.directory.preview(1, draft)
  expect(preview.token).toBeTypeOf('string')
  const first = yield* services.directory.apply(1, preview.token)
  expect(yield* services.directory.apply(1, preview.token)).toEqual(first)
  return first
})
const identity = (partyId, tile) => ({ partyId, itemId: tile.id, version: tile.version })
const checkFailure = Effect.fnUntraced(function* (action, code) {
  const failure = yield* Effect.flip(action)
  expect(failure.code).toBe(code)
})
const fixture = Effect.fnUntraced(function* (probe) {
  const root = mkdtempSync(join(tmpdir(), 'vidbee-party-store-'))
  const storage = makePartyStorage(root)
  yield* Effect.addFinalizer(() =>
    Effect.sync(() => {
      storage.close()
      rmSync(root, { recursive: true, force: true })
    })
  )
  const stamp = (path) => (existsSync(path) ? hash(readFileSync(path)) : null)
  const files = {
    inspect: (path) => Effect.sync(() => stamp(path)),
    ...(probe === undefined ? {} : { probe }),
    verify: (path) => Effect.sync(() => stamp(path))
  }
  const taskPaths = {}
  const open = Effect.fnUntraced(function* () {
    const db = yield* storage.open
    return makePartyServices({ db, storage, files, liveTask: (id, path) => taskPaths[id] === path })
  })
  const app = yield* open()
  const { directory, evidence } = app
  const create = (name) =>
    directory.create({
      name,
      kind: name === 'Northline' ? 'collective' : 'person',
      requestId: name
    })
  const { id: band } = yield* create('Northline')
  const { id: rei } = yield* create('Rei')
  const { id: sol } = yield* create('Sol')
  const paths = {
    A: 'stage-1.jpg',
    B: 'stage-2.jpg',
    copy: 'recap.jpg',
    C: 'soundcheck.mp4',
    Z: 'unrelated.png'
  }
  const versions = {}
  for (const [id, file] of Object.entries(paths)) {
    paths[id] = join(root, file)
    writeFileSync(paths[id], id === 'copy' ? 'A' : id)
    versions[id] = stamp(paths[id])
  }
  const posts = [
    ['stage', instagram, 2],
    ['recap', x, 1],
    ['soundcheck', instagram, 1],
    ['after', x, 1]
  ].map(([post, profile, expected]) => ({
    profile,
    post,
    listing: 'posts',
    url: profile.url,
    expected
  }))
  const observations = [
    ['A', 0],
    ['B', 0],
    ['copy', 1],
    ['C', 2]
  ].map(([id, index]) => ({
    source: {
      ...posts[index],
      path: paths[id],
      reason: 'report',
      taskId: posts[index].post,
      member: id,
      savedAt: 1234,
      uncertain: false
    },
    stamp: versions[id]
  }))
  Object.assign(taskPaths, { stage: paths.A, recap: paths.copy, soundcheck: paths.C })
  yield* evidence.importInventory([instagram, x], posts)
  yield* change(app, { partyId: band, action: 'link', urls: [instagram.url, x.url] })
  yield* evidence.ingest(observations)
  yield* evidence.ingest([...observations].reverse())
  const provisional = yield* app.library.gallery(1, { partyId: band }, 'library')
  expect(provisional.total).toBe(4)
  for (const entry of observations) {
    const file = yield* evidence.location(entry.source.path)
    yield* app.media.verifyLocation(file, false)
  }
  const ids = {}
  for (const name of ['A', 'B', 'copy', 'C']) {
    const row = yield* evidence.location(paths[name])
    ids[name] = row.itemId
  }
  const profiles = yield* directory.profiles(1, { partyId: band })
  const igId = profiles.rows.find((row) => row.site === 'instagram').accountId
  const xId = profiles.rows.find((row) => row.site === 'x').accountId
  const answer = Effect.fnUntraced(function* (
    name,
    targetId,
    verdict = 'appears',
    expected = 'unjudged',
    expectedVersion = 0
  ) {
    const tile = yield* app.library.tile(band, ids[name])
    yield* app.media.judge({
      ...identity(band, tile),
      targetId,
      verdict,
      expected,
      expectedVersion
    })
  })
  const clearHistory = Effect.fnUntraced(function* () {
    for (const id of Object.keys(taskPaths)) {
      yield* evidence.removeTask(id)
      delete taskPaths[id]
    }
  })
  return {
    app,
    storage,
    open,
    paths,
    observations,
    posts,
    root,
    ids,
    igId,
    xId,
    band,
    rei,
    sol,
    answer,
    clearHistory,
    stamp
  }
})
const verifyGallery = Effect.fnUntraced(function* (app, partyId, ids, all, confirmed, hidden) {
  const check = Effect.fnUntraced(function* (filters, expected) {
    const request = { partyId, ...filters }
    const page = yield* app.library.gallery(1, request, 'library')
    expect(S.is(M.page(M.Tile))(page)).toBe(true)
    expect(page.rows.map((tile) => tile.id).sort()).toEqual(
      [...expected].map((id) => ids[id]).sort()
    )
    expect(page.total).toBe(expected.length)
  })
  for (const rebuild of [false, true]) {
    if (rebuild) {
      yield* app.db.write(
        Effect.gen(function* () {
          yield* app.db.exec('DELETE FROM gallery')
          yield* app.db.exec('INSERT OR IGNORE INTO dirty SELECT id FROM content')
          yield* app.db.reindex()
        })
      )
    }
    yield* check({}, all)
    yield* check({ confirmed: true }, confirmed)
    yield* check({ hideAbsent: true }, hidden)
    expect(yield* app.directory.get(partyId)).toMatchObject({
      items: all.length,
      confirmed: confirmed.length
    })
  }
})

// Independent fixtures and expectations transcribed from examples/membership.sql.
const membershipCases = [
  [1, 'Combined library', 'band', 'ABC', '', 'ABC'],
  [2, 'No inherited appearances', 'rei', '', '', ''],
  [3, 'Two people in one photo', 'rei', 'A', 'A', 'A'],
  [4, 'Same photo, other person', 'sol', 'A', 'A', 'A'],
  [5, 'Source plus appearance', 'band', 'ABC', 'A', 'ABC'],
  [6, 'Absent on own account', 'band', 'ABC', '', 'AC'],
  [7, 'Both accounts unlinked', 'band', 'A', 'A', 'A'],
  [8, 'New owner of Instagram', 'rei', 'ABC', '', 'ABC'],
  [9, 'Only one copy available', 'rei', 'A', 'A', 'A'],
  [10, 'Neither copy available', 'rei', '', '', ''],
  [11, 'Exclude from Northline', 'band', 'BC', '', 'BC'],
  [12, 'Rei still sees it', 'rei', 'A', 'A', 'A'],
  [13, 'Forget A everywhere', 'band', 'BC', '', 'BC'],
  [14, 'After forget, Rei', 'rei', '', '', ''],
  [15, 'X alone remains linked', 'band', 'A', '', 'A'],
  [16, 'Whole video confirmed', 'sol', 'C', 'C', 'C'],
  [17, 'History cleared', 'band', 'ABC', 'A', 'ABC'],
  [18, 'Rescan after forget', 'band', 'BC', '', 'BC'],
  [19, 'Ignore entry cleared', 'band', 'ABC', '', 'ABC'],
  [20, 'Different bytes at path', 'band', 'BCD', '', 'BCD']
]

for (const [number, scenario, party, all, confirmed, hidden] of membershipCases) {
  it.effect(`T1 ${number} ${scenario}`, () =>
    Effect.gen(function* () {
      const data = yield* fixture()
      const {
        app,
        open,
        storage,
        answer,
        band,
        rei,
        sol,
        paths,
        ids,
        igId,
        xId,
        observations,
        stamp
      } = data
      expect(ids.A).toBe(ids.copy)
      expect(yield* app.evidence.location(paths.Z)).toBeUndefined()

      if ([3, 4, 9, 10, 11, 12].includes(number)) {
        yield* answer('A', rei)
      }
      if ([3, 4].includes(number)) {
        yield* answer('A', sol)
      }
      if ([5, 7, 8, 11, 12, 17].includes(number)) {
        yield* answer('A', band)
      }
      if (number === 6) {
        yield* answer('B', band, 'absent')
      }
      if (number === 16) {
        yield* answer('C', sol)
      }
      if ([7, 15].includes(number)) {
        yield* change(app, { partyId: band, action: 'unlink', accountId: igId })
      }
      if (number === 7) {
        yield* change(app, { partyId: band, action: 'unlink', accountId: xId })
      }
      if (number === 8) {
        yield* change(app, { partyId: rei, action: 'transfer', accountId: igId })
      }
      if ([9, 10].includes(number)) {
        const removed = number === 9 ? [paths.A] : [paths.A, paths.copy]
        for (const path of removed) {
          rmSync(path)
          expect(yield* app.media.reconcile(yield* app.evidence.location(path))).toBe(false)
        }
        if (number === 9) {
          const tile = yield* app.library.tile(rei, ids.A)
          expect(tile).toMatchObject({ path: paths.copy, copies: 1, sourceCount: 2 })
          expect(tile.sources.map(({ site }) => site).sort()).toEqual(['instagram', 'x'])
        }
      }
      if ([11, 12].includes(number)) {
        const tile = yield* app.library.tile(band, ids.A)
        yield* app.media.exclude({ ...identity(band, tile), excluded: true })
      }
      if (number === 17) {
        yield* data.clearHistory()
        storage.close()
        yield* verifyGallery(yield* open(), band, ids, all, confirmed, hidden)
        return
      }
      if ([13, 14, 18, 19, 20].includes(number)) {
        const tile = yield* app.library.tile(band, ids.A)
        const preview = yield* app.library.previewForget(1, identity(band, tile))
        yield* app.recovery.forget(1, preview.token)
        expect(readFileSync(paths.copy, 'utf8')).toBe('A')
        if (number === 19) {
          const ignores = yield* app.recovery.list(1, {})
          expect(ignores.total).toBe(1)
          yield* app.recovery.clear(1, { id: ignores.rows[0].id, revision: ignores.revision })
        }
        if (number === 20) {
          writeFileSync(paths.A, 'D')
        }
        if (number >= 18) {
          const replay = observations.map(({ source }) => {
            const digest = stamp(source.path)
            return { source, stamp: digest, digest }
          })
          yield* app.evidence.ingest(replay)
          yield* app.evidence.ingest([...replay].reverse())
        }
        const currentA = yield* app.evidence.location(paths.A)
        if ([19, 20].includes(number)) {
          expect(currentA.sha).toBe(hash(number === 19 ? 'A' : 'D'))
          expect(currentA.itemId).not.toBe(ids.A)
          ids[number === 19 ? 'A' : 'D'] = currentA.itemId
        } else {
          expect(currentA).toBeUndefined()
        }
        if (number === 20) {
          expect(yield* app.evidence.location(paths.copy)).toBeUndefined()
        }
      }
      yield* verifyGallery(app, data[party], ids, all, confirmed, hidden)
    })
  )
}

it.effect(
  'T2 links the good addresses of a mixed paste while collapsing normalized duplicates',
  () =>
    Effect.gen(function* () {
      const { app, band, rei, igId, ids } = yield* fixture()
      const venue = yield* app.directory.create({
        name: 'The Venue',
        kind: 'organization',
        requestId: 'venue'
      })
      const urls = [
        'https://instagram.com/northline_live/',
        'https://www.instagram.com/Northline_Live/?ref=fixture'
      ]
      const preview = (partyId, urls) => app.directory.preview(1, { partyId, action: 'link', urls })
      const invalid = yield* preview(band, [
        urls[0],
        'bad paste',
        'https://instagram.com/p/Demo123/',
        'https://x.com/i'
      ])
      expect(invalid.rows.map(({ state }) => state)).toEqual([
        'unclaimed',
        'invalid',
        'invalid',
        'invalid'
      ])
      expect(invalid.changes).toBe(1)
      expect(invalid.token).toBeTypeOf('string')
      expect(yield* preview(band, ['bad paste', 'https://x.com/i'])).toMatchObject({
        token: null,
        changes: 0
      })
      const conflict = yield* preview(rei, [urls[0], instagram.url])
      expect(conflict).toMatchObject({ changes: 1, files: 0, posts: 0 })
      expect(conflict.rows[1]).toMatchObject({
        accountId: igId,
        state: 'claimed',
        owner: { id: band }
      })
      expect((yield* app.directory.get(rei)).accounts).toBe(0)
      // Only the free address moves. The one another party owns stays there.
      const mixed = yield* preview(rei, ['bad paste', 'https://x.com/rei_demo', instagram.url])
      yield* app.directory.apply(1, mixed.token)
      const linked = yield* app.directory.profiles(1, { partyId: rei })
      expect(linked.rows.map(({ url }) => url)).toEqual(['https://x.com/rei_demo'])
      expect((yield* app.directory.get(band)).accounts).toBe(2)
      const duplicate = yield* preview(band, urls)
      expect(duplicate.rows.map(({ state }) => state)).toEqual(['unclaimed', 'duplicate'])
      expect(duplicate).toMatchObject({ changes: 1, files: 0, posts: 0 })
      yield* app.directory.apply(1, duplicate.token)
      const profiles = yield* app.directory.profiles(1, { partyId: band })
      expect(profiles.total).toBe(3)
      const sameSite = profiles.rows.filter(({ site }) => site === 'instagram')
      expect(sameSite.map(({ account }) => account)).toEqual(['northline', 'northline_live'])
      expect(sameSite[1].accountId).not.toBe(igId)
      expect(sameSite[1].files).toBe(0)
      yield* verifyGallery(app, band, ids, 'ABC', '', 'ABC')
      yield* verifyGallery(app, venue.id, ids, '', '', '')
    })
)

it.effect(
  'T2 keeps per-listing decisions across reversed scans and distinguishes an incomplete map',
  () =>
    Effect.gen(function* () {
      const { app, band, rei, ids, paths, posts, stamp } = yield* fixture()
      const listings = ['tagged', 'reels', 'stories'].map((listing) => ({
        ...posts[0],
        listing,
        expected: 2,
        author: 'rei'
      }))
      const weak = listings.map((post) => ({
        source: {
          ...post,
          path: paths.Z,
          taskId: 'ambiguous-stage',
          member: 'Z',
          savedAt: 1234,
          reason: 'author-url:task-output',
          uncertain: true
        },
        stamp: stamp(paths.Z),
        digest: stamp(paths.Z)
      }))
      yield* app.evidence.importInventory([instagram], listings)
      yield* app.evidence.ingest(weak)
      // Only a finished scan proves that a post has no file.
      yield* app.evidence.refresh(1000, false, { gaps: [], checked: [], unattributed: 0 })
      const review = (state = 'uncertain') => app.library.sources(1, { partyId: band, state })
      const candidates = yield* review()
      expect(candidates.total).toBe(3)
      expect(candidates.rows.map(({ listing }) => listing).sort()).toEqual([
        'reels',
        'stories',
        'tagged'
      ])
      for (const row of candidates.rows) {
        expect(row).toMatchObject({
          site: 'instagram',
          account: 'northline',
          post: 'stage',
          path: paths.Z,
          reason: 'author-url:task-output'
        })
      }
      const { itemId: zId } = yield* app.evidence.location(paths.Z)
      ids.Z = zId
      yield* verifyGallery(app, band, ids, 'ABC', '', 'ABC')
      const map = () => app.library.mapped(1, { partyId: band })
      const initialMap = yield* map()
      expect(initialMap.total).toBe(7)
      expect(initialMap.rows.find(({ post }) => post === 'after')).toMatchObject({
        saved: 0,
        coverage: 'missing'
      })
      yield* app.evidence.refresh(1234, true)
      expect((yield* map()).rows.find(({ post }) => post === 'after')).toMatchObject({
        saved: 0,
        coverage: 'unknown'
      })
      const tagged = candidates.rows.find(({ listing }) => listing === 'tagged')
      const reels = candidates.rows.find(({ listing }) => listing === 'reels')
      const stories = candidates.rows.find(({ listing }) => listing === 'stories')
      const selection = ({ id, version }) => ({ id, version })
      const resolve = (action, row, partyId = band) =>
        app.library.resolveSources({
          partyId,
          action,
          rows: [selection(row)]
        })
      expect(yield* resolve('attach', tagged, rei)).toMatchObject({
        changed: [],
        skipped: [tagged.id],
        conflicted: []
      })
      expect(yield* resolve('attach', tagged)).toMatchObject({
        changed: [tagged.id],
        skipped: [],
        conflicted: []
      })
      expect(yield* resolve('dismiss', reels)).toMatchObject({
        changed: [reels.id],
        skipped: [],
        conflicted: []
      })
      // Without a state only the open question is listed. The answered ones need their own state.
      const listed = Effect.fnUntraced(function* (input) {
        const { rows } = yield* app.library.sources(1, { partyId: band, ...input })
        return rows.map(({ id }) => id)
      })
      expect(yield* listed({})).toEqual([stories.id])
      expect(yield* listed({ state: 'attached' })).toEqual([tagged.id])
      expect(yield* listed({ state: 'dismissed' })).toEqual([reels.id])
      const beforeReplay = yield* app.db.metadata
      for (const order of [[...weak].reverse(), weak]) {
        yield* app.evidence.importInventory([instagram], [...listings].reverse())
        yield* app.evidence.ingest(order)
        expect((yield* review()).rows).toEqual([stories])
        expect((yield* review('attached')).rows).toEqual([
          { ...tagged, state: 'attached', version: tagged.version + 1 }
        ])
        expect((yield* review('dismissed')).rows).toEqual([
          { ...reels, state: 'dismissed', version: reels.version + 1 }
        ])
        expect(yield* app.db.metadata).toEqual(beforeReplay)
      }
      expect(yield* resolve('reopen', reels)).toMatchObject({
        changed: [],
        skipped: [],
        conflicted: [reels.id]
      })
      const mapped = (yield* map()).rows
      expect(mapped.find(({ listing }) => listing === 'tagged')).toMatchObject({
        expected: 2,
        saved: 1,
        coverage: 'partial',
        author: 'rei'
      })
      expect(mapped.find(({ listing }) => listing === 'reels')).toMatchObject({
        expected: 2,
        saved: 0,
        coverage: 'unknown'
      })
      expect(yield* app.library.tile(band, zId)).toMatchObject({
        copies: 1,
        sourceCount: 1,
        sources: [{ site: 'instagram', account: 'northline', listing: 'tagged' }]
      })
      expect(yield* resolve('attach', stories)).toMatchObject({ changed: [stories.id] })
      const tile = yield* app.library.tile(band, zId)
      expect(tile).toMatchObject({ copies: 1, sourceCount: 2 })
      expect(tile.sources.map(({ listing }) => listing).sort()).toEqual(['stories', 'tagged'])
      yield* verifyGallery(app, band, ids, 'ABCZ', '', 'ABCZ')
      yield* verifyGallery(app, rei, ids, '', '', '')
    })
)

it.effect('T9 two clients racing to claim one account leave one current owner', () =>
  Effect.gen(function* () {
    const { app, rei, sol, band } = yield* fixture()
    const url = 'https://x.com/northline_old'
    const preview = (client, partyId) =>
      app.directory.preview(client, { partyId, action: 'link', urls: [url] })
    const left = yield* preview(1, rei)
    const right = yield* preview(2, sol)
    expect(left.token).toBeTypeOf('string')
    expect(right.token).toBeTypeOf('string')
    yield* checkFailure(app.directory.apply(2, left.token), 'stalePreview')
    const results = yield* Effect.all(
      [
        Effect.result(app.directory.apply(1, left.token)),
        Effect.result(app.directory.apply(2, right.token))
      ],
      { concurrency: 2 }
    )
    expect(results.filter(({ _tag }) => _tag === 'Success')).toHaveLength(1)
    expect(results.filter(({ _tag }) => _tag === 'Failure')).toEqual([
      expect.objectContaining({ failure: expect.objectContaining({ code: 'stalePreview' }) })
    ])
    const winner = results[0]._tag === 'Success' ? rei : sol
    const loser = winner === rei ? sol : rei
    expect((yield* app.directory.get(winner)).accounts).toBe(1)
    expect((yield* app.directory.get(loser)).accounts).toBe(0)
    expect((yield* app.directory.get(band)).accounts).toBe(2)
    const retry = yield* preview(3, loser)
    expect(retry).toMatchObject({
      changes: 0,
      token: null,
      rows: [{ state: 'claimed', owner: { id: winner } }]
    })
    expect(
      yield* app.db.number(
        'SELECT count(*) n FROM claim JOIN account ON account_id=account.id WHERE handle=?',
        'northline_old'
      )
    ).toBe(1)
  })
)

const originalObservations = (app) =>
  app.db.rows(
    S.Struct({
      id: S.String,
      occurrence_id: S.String,
      observed_id: S.String,
      listing: S.String,
      post: S.String,
      member: S.String,
      task_id: S.String,
      reason: S.String
    }),
    `SELECT id,occurrence_id,observed_id,listing,post,member,task_id,reason
   FROM observation ORDER BY id`
  )
const checkAccountItems = Effect.fnUntraced(function* (app, partyId, accountId, itemIds) {
  const page = yield* app.library.gallery(1, { partyId, accountId }, 'library')
  expect(page.total).toBe(itemIds.length)
  expect(page.rows.map(({ id }) => id).sort()).toEqual([...itemIds].sort())
})

it.effect('T9 previews distinguish unique gains, retained files and hidden exclusions', () =>
  Effect.gen(function* () {
    const { app, band, rei, igId, ids, answer } = yield* fixture()
    yield* answer('B', band)
    yield* answer('A', rei)
    const draft = { partyId: rei, action: 'transfer', accountId: igId }
    const preview = yield* app.directory.preview(1, draft)
    expect(preview).toMatchObject({
      changes: 1,
      files: 3,
      gained: 2,
      existing: 1,
      lost: 1,
      retainedByAccount: 1,
      retainedByAppearance: 1
    })
    const tile = yield* app.library.tile(band, ids.C)
    yield* app.media.exclude({ ...identity(band, tile), excluded: true })
    yield* checkFailure(app.directory.apply(1, preview.token), 'stalePreview')
    const current = yield* app.directory.preview(1, draft)
    expect(current).toMatchObject({
      gained: 2,
      existing: 1,
      lost: 0,
      retainedByAccount: 1,
      retainedByAppearance: 1
    })
    yield* app.directory.apply(1, current.token)
    yield* verifyGallery(app, band, ids, 'AB', 'B', 'AB')
    yield* verifyGallery(app, rei, ids, 'ABC', 'A', 'ABC')
  })
)

it.effect(
  'T9 removing a temporary discovery expires a link preview without changing durable media',
  () =>
    Effect.gen(function* () {
      const { app, rei, observations, paths } = yield* fixture()
      const profile = { site: 'x', account: 'newmember', url: 'https://x.com/newmember' }
      const source = { ...observations[0].source, taskId: 'temporary', profile, path: paths.Z }
      yield* app.evidence.ingest([{ source, stamp: 'unlinked' }])
      const draft = { partyId: rei, action: 'link', urls: [profile.url] }
      const preview = yield* app.directory.preview(1, draft)
      expect(preview).toMatchObject({ files: 1, gained: 1, existing: 0 })
      yield* app.evidence.removeTask('temporary')
      yield* checkFailure(app.directory.apply(1, preview.token), 'stalePreview')
      const next = yield* app.directory.preview(1, draft)
      expect(next).toMatchObject({ files: 0, gained: 0 })
      yield* app.evidence.removeTask('temporary')
      yield* app.directory.apply(1, next.token)
      expect((yield* app.directory.get(rei)).items).toBe(0)
    })
)

it.effect(
  'T9 moving an account and unlinking the last source preserve the original answers and evidence',
  () =>
    Effect.gen(function* () {
      const { app, ids, answer, band, rei, sol, igId, xId } = yield* fixture()
      yield* answer('A', band)
      yield* answer('B', band, 'absent')
      yield* answer('B', sol)
      const before = yield* originalObservations(app)
      const transfer = { partyId: rei, action: 'transfer', accountId: igId }
      expect(yield* app.directory.preview(1, transfer)).toMatchObject({
        gained: 3,
        existing: 0,
        lost: 2,
        retainedByAccount: 0,
        retainedByAppearance: 1
      })
      yield* change(app, { partyId: rei, action: 'transfer', accountId: igId })
      const owner = yield* app.directory.resolve([instagram.url])
      expect(owner).toMatchObject([{ accountId: igId, owner: { id: rei }, state: 'claimed' }])
      yield* verifyGallery(app, rei, ids, 'ABC', '', 'ABC')
      yield* verifyGallery(app, band, ids, 'A', 'A', 'A')
      yield* change(app, { partyId: band, action: 'unlink', accountId: xId })
      expect((yield* app.directory.get(band)).accounts).toBe(0)
      expect(yield* app.directory.resolve([x.url])).toMatchObject([{ accountId: xId, owner: null }])
      yield* verifyGallery(app, band, ids, 'A', 'A', 'A')
      yield* verifyGallery(app, sol, ids, 'B', 'B', 'B')
      expect(
        (yield* app.library.gallery(1, { partyId: rei, verdict: 'unjudged' }, 'library')).total
      ).toBe(3)
      const absent = yield* app.library.details(1, {
        ...identity(rei, yield* app.library.tile(rei, ids.B)),
        section: 'parties'
      })
      expect(absent.rows).toEqual(
        expect.arrayContaining([
          expect.objectContaining({ id: band, verdict: 'absent', version: 1 }),
          expect.objectContaining({ id: sol, verdict: 'appears', version: 1 }),
          expect.objectContaining({ id: rei, verdict: 'unjudged', version: 0 })
        ])
      )
      expect(yield* originalObservations(app)).toEqual(before)
    })
)

it.effect('T9 undo previews the transfer even after a later unrelated profile link', () =>
  Effect.gen(function* () {
    const { app, band, rei, igId } = yield* fixture()
    const later = 'https://www.instagram.com/northline_archive/'
    yield* change(app, { partyId: rei, action: 'transfer', accountId: igId })
    const { undoId } = yield* app.directory.get(rei)
    expect(undoId).toBeTypeOf('string')
    yield* change(app, { partyId: rei, action: 'link', urls: [later] })
    expect((yield* app.directory.get(rei)).undoId).toBe(undoId)
    const preview = yield* app.directory.preview(1, { partyId: rei, action: 'undo', undoId })
    expect(preview.rows).toMatchObject([
      { account: instagram.account, accountId: igId, owner: { id: rei } }
    ])
    yield* app.directory.apply(1, preview.token)
    expect(yield* app.directory.resolve([instagram.url, later])).toMatchObject([
      { accountId: igId, owner: { id: band } },
      { account: 'northline_archive', owner: { id: rei } }
    ])
  })
)

it.effect('T9 joining a renamed account retains its original locator and can be undone', () =>
  Effect.gen(function* () {
    const { app, answer, band, rei, igId, ids, paths, observations, stamp } = yield* fixture()
    const renamed = {
      ...instagram,
      account: 'northline_live',
      url: 'https://www.instagram.com/northline_live/'
    }
    yield* change(app, { partyId: band, action: 'link', urls: [renamed.url] })
    const [{ accountId: renamedId }] = yield* app.directory.resolve([renamed.url])
    const evidence = {
      source: { ...observations[1].source, profile: renamed, path: paths.Z, taskId: 'new-handle' },
      stamp: stamp(paths.Z),
      digest: stamp(paths.Z)
    }
    yield* app.evidence.ingest([evidence])
    ids.Z = (yield* app.evidence.location(paths.Z)).itemId
    yield* answer('Z', rei)
    const before = yield* originalObservations(app)
    yield* change(app, { partyId: band, action: 'join', accountId: igId, targetId: renamedId })
    const { accounts, undoId } = yield* app.directory.get(band)
    expect(accounts).toBe(2)
    expect(yield* app.directory.resolve([instagram.url, renamed.url])).toMatchObject([
      { account: instagram.account, accountId: renamedId, owner: { id: band } },
      { account: renamed.account, accountId: renamedId, owner: { id: band } }
    ])
    yield* checkAccountItems(app, band, renamedId, [ids.A, ids.B, ids.C, ids.Z])
    expect(yield* originalObservations(app)).toEqual(before)
    // Both rows name the one account that holds everything now, so its posts count once.
    const undo = yield* app.directory.preview(1, { partyId: band, action: 'undo', undoId })
    expect(undo.rows.map(({ accountId }) => accountId)).toEqual([renamedId, renamedId])
    expect(undo).toMatchObject({ files: 4, posts: undo.rows[0].posts })
    expect(undo.posts).toBeGreaterThan(0)
    yield* change(app, { partyId: band, action: 'undo', undoId })
    expect((yield* app.directory.get(band)).accounts).toBe(3)
    yield* checkAccountItems(app, band, igId, [ids.A, ids.B, ids.C])
    yield* checkAccountItems(app, band, renamedId, [ids.Z])
    yield* verifyGallery(app, band, ids, 'ABCZ', '', 'ABCZ')
    yield* verifyGallery(app, rei, ids, 'Z', 'Z', 'Z')
    expect(yield* originalObservations(app)).toEqual(before)
  })
)

it.effect('T10 distinguishes unavailable files, unknown counts and partial mapped posts', () =>
  Effect.gen(function* () {
    const { app, band, igId, paths, posts, observations } = yield* fixture()
    const mapped = (missing = false) =>
      app.library.mapped(1, { partyId: band, accountId: igId, missing })
    expect((yield* mapped(true)).rows).toEqual([])
    const video = yield* app.evidence.location(paths.C)
    yield* app.evidence.replace(video, null)
    expect((yield* mapped(true)).rows).toMatchObject([
      { post: 'soundcheck', saved: 0, coverage: 'unavailable' }
    ])
    yield* app.evidence.refresh(1000, true)
    expect((yield* mapped(true)).rows[0].coverage).toBe('unavailable')
    yield* app.evidence.replace(video, video.stamp)
    expect((yield* mapped(true)).total).toBe(0)
    yield* app.evidence.importInventory([], [{ ...posts[0], expected: 3 }])
    yield* app.evidence.ingest([
      { ...observations[1], source: { ...observations[1].source, taskId: 'second-report' } }
    ])
    expect((yield* mapped(true)).rows).toMatchObject([
      { post: 'stage', saved: 2, expected: 3, coverage: 'partial' }
    ])
    const unknown = { ...posts[0], post: 'unknown', expected: null }
    yield* app.evidence.importInventory([], [posts[0], unknown])
    yield* app.evidence.ingest([
      { ...observations[1], source: { ...observations[1].source, ...unknown } }
    ])
    expect((yield* mapped(true)).rows).toMatchObject([
      { post: 'unknown', saved: 1, expected: null, coverage: 'unknown' }
    ])
    const all = yield* mapped()
    const first = yield* app.library.mapped(1, { partyId: band, accountId: igId, limit: 2 })
    const last = yield* app.library.mapped(1, {
      partyId: band,
      accountId: igId,
      limit: 2,
      cursor: first.next
    })
    expect(first.total).toBe(3)
    expect([...first.rows, ...last.rows]).toEqual(all.rows)
    expect(last.next).toBeNull()
  })
)

it.effect('T9 mapped counts and saved members follow a split, transfer and undo', () =>
  Effect.gen(function* () {
    const { app, band, rei, igId, posts } = yield* fixture()
    yield* app.evidence.importInventory([], [{ ...posts[0], post: 'unassigned' }])
    const before = yield* originalObservations(app)
    const selected = before.filter(({ member }) => ['B', 'C'].includes(member)).map(({ id }) => id)
    const query = Effect.fnUntraced(function* (partyId, accountId) {
      const result = yield* app.library.mapped(1, { partyId, accountId })
      expect(result.total).toBe(result.rows.length)
      if (!accountId) {
        expect((yield* app.directory.get(partyId)).mapped).toBe(result.total)
      }
      return result.rows.map(({ post, saved }) => [post, saved]).sort()
    })
    expect(yield* query(band, igId)).toEqual([
      ['soundcheck', 1],
      ['stage', 2],
      ['unassigned', 0]
    ])
    const split = { partyId: band, action: 'split', accountId: igId, observationIds: selected }
    yield* change(app, split)
    const splitId = Effect.fnUntraced(function* () {
      const profiles = (yield* app.directory.profiles(1, { partyId: band })).rows
      const other = profiles.find((row) => row.site === 'instagram' && row.accountId !== igId)
      expect(other.posts).toBe(2)
      expect(profiles.find((row) => row.accountId === igId).posts).toBe(1)
      return other.accountId
    })
    const splitAccount = yield* splitId()
    expect(yield* query(band, igId)).toEqual([['stage', 1]])
    expect(yield* query(band, splitAccount)).toEqual([
      ['soundcheck', 1],
      ['stage', 1]
    ])
    expect(yield* query(band)).toEqual([
      ['after', 0],
      ['recap', 1],
      ['soundcheck', 1],
      ['stage', 2]
    ])
    yield* change(app, {
      partyId: band,
      action: 'undo',
      undoId: (yield* app.directory.get(band)).undoId
    })
    expect(yield* query(band, igId)).toEqual([
      ['soundcheck', 1],
      ['stage', 2],
      ['unassigned', 0]
    ])
    yield* change(app, split)
    const accountId = yield* splitId()
    yield* change(app, { partyId: rei, action: 'transfer', accountId })
    yield* app.evidence.importInventory([instagram], posts)
    expect(yield* query(band)).toEqual([
      ['after', 0],
      ['recap', 1],
      ['stage', 1]
    ])
    expect(yield* query(rei)).toEqual([
      ['soundcheck', 1],
      ['stage', 1]
    ])
    expect((yield* app.library.mapped(1, { partyId: rei, missing: true })).rows).toMatchObject([
      { post: 'stage', coverage: 'partial' }
    ])
    yield* change(app, {
      partyId: rei,
      action: 'undo',
      undoId: (yield* app.directory.get(rei)).undoId
    })
    expect(yield* query(rei)).toEqual([])
    expect(yield* query(band)).toEqual([
      ['after', 0],
      ['recap', 1],
      ['soundcheck', 1],
      ['stage', 2]
    ])
    expect(yield* originalObservations(app)).toEqual(before)
  })
)

it.effect('T9 splitting a recycled handle moves only selected evidence and supports undo', () =>
  Effect.gen(function* () {
    const { app, observations, band, rei, igId, ids, paths, stamp, answer } = yield* fixture()
    yield* answer('B', rei)
    const before = yield* originalObservations(app)
    const { id: selected } = before.find(({ member }) => member === 'B')
    yield* change(app, {
      partyId: band,
      action: 'split',
      accountId: igId,
      observationIds: [selected]
    })
    const { undoId } = yield* app.directory.get(band)
    const profiles = yield* app.directory.profiles(1, { partyId: band })
    const split = profiles.rows.find(
      ({ site, accountId }) => site === 'instagram' && accountId !== igId
    )
    expect(profiles.total).toBe(3)
    expect(split).toMatchObject({ account: instagram.account, owner: { id: band } })
    expect(yield* app.directory.resolve([instagram.url])).toMatchObject([
      { state: 'ambiguous', accountId: null, owner: null }
    ])
    yield* app.evidence.ingest(
      observations.map(({ source, stamp }) => ({ source, stamp, digest: stamp }))
    )
    yield* checkAccountItems(app, band, igId, [ids.A, ids.C])
    yield* checkAccountItems(app, band, split.accountId, [ids.B])
    expect(yield* originalObservations(app)).toEqual(before)
    const arrival = {
      source: { ...observations[1].source, path: paths.Z, taskId: 'recycled-handle', member: 'Z' },
      stamp: stamp(paths.Z),
      digest: stamp(paths.Z)
    }
    yield* app.evidence.ingest([arrival])
    const review = yield* app.library.sources(1, { partyId: band })
    expect(review.total).toBe(1)
    expect(review.rows).toMatchObject([{ path: paths.Z, state: 'uncertain' }])
    yield* verifyGallery(app, band, ids, 'ABC', '', 'ABC')
    const withArrival = yield* originalObservations(app)
    yield* change(app, { partyId: band, action: 'undo', undoId })
    expect(yield* app.directory.resolve([instagram.url])).toMatchObject([
      { state: 'claimed', accountId: igId, owner: { id: band } }
    ])
    yield* checkAccountItems(app, band, igId, [ids.A, ids.B, ids.C])
    expect(yield* originalObservations(app)).toEqual(withArrival)
    yield* verifyGallery(app, rei, ids, 'B', 'B', 'B')
  })
)

it.effect(
  'T9 a split locator can be reclaimed precisely without assigning future files by name',
  () =>
    Effect.gen(function* () {
      const { app, observations, band, rei, igId, ids, paths, stamp } = yield* fixture()
      const original = yield* originalObservations(app)
      const selected = original.find(({ member }) => member === 'B')
      const split = {
        partyId: band,
        action: 'split',
        accountId: igId,
        observationIds: [selected.id]
      }
      expect(yield* app.directory.preview(1, split)).toMatchObject({ files: 1 })
      yield* change(app, split)
      yield* change(app, { partyId: band, action: 'unlink', accountId: igId })
      const arrival = {
        source: { ...observations[1].source, path: paths.Z, taskId: 'new-account', member: 'Z' },
        stamp: stamp(paths.Z),
        digest: stamp(paths.Z)
      }
      yield* app.evidence.ingest([arrival])
      expect((yield* app.library.sources(1, { partyId: band })).rows).toMatchObject([
        { path: paths.Z, state: 'uncertain' }
      ])
      const link = { partyId: rei, action: 'link' }
      expect((yield* app.directory.preview(1, { ...link, urls: [instagram.url] })).token).toBeNull()
      yield* checkFailure(
        app.directory.preview(1, { ...link, urls: [instagram.url], accountId: igId }),
        'invalid'
      )
      yield* change(app, { ...link, accountId: igId })
      yield* app.evidence.ingest([arrival])
      yield* verifyGallery(app, rei, ids, 'AC', '', 'AC')
      yield* verifyGallery(app, band, ids, 'AB', '', 'AB')
      expect((yield* app.library.sources(1, { partyId: band })).total).toBe(1)
      expect((yield* app.library.sources(1, { partyId: rei })).total).toBe(0)
      expect((yield* app.directory.resolve([instagram.url]))[0].state).toBe('ambiguous')
    })
)

it.effect('T2 previews the union of verified copies and unlinked discoveries once per item', () =>
  Effect.gen(function* () {
    const { app, observations, band, rei, igId, xId } = yield* fixture()
    for (const accountId of [igId, xId]) {
      yield* change(app, { partyId: band, action: 'unlink', accountId })
    }
    yield* app.evidence.ingest(observations)
    const preview = yield* app.directory.preview(1, {
      partyId: rei,
      action: 'link',
      urls: [instagram.url, x.url]
    })
    expect(preview.files).toBe(3)
    expect(preview.rows.map((row) => row.files)).toEqual([3, 1])
  })
)

it.effect('T9 a stale undo after another correction preserves the new owner and split', () =>
  Effect.gen(function* () {
    const { app, answer, band, rei, ids, igId } = yield* fixture()
    yield* answer('B', band)
    const before = yield* originalObservations(app)
    const { id: selected } = before.find(({ member }) => member === 'B')
    yield* change(app, {
      partyId: band,
      action: 'split',
      accountId: igId,
      observationIds: [selected]
    })
    const { undoId } = yield* app.directory.get(band)
    const draft = { partyId: band, action: 'undo', undoId }
    const preview = yield* app.directory.preview(1, draft)
    expect(preview.token).toBeTypeOf('string')
    const profiles = yield* app.directory.profiles(1, { partyId: band })
    const { accountId } = profiles.rows.find(
      (row) => row.site === 'instagram' && row.accountId !== igId
    )
    yield* change(app, { partyId: rei, action: 'transfer', accountId })
    yield* checkFailure(app.directory.apply(1, preview.token), 'stalePreview')
    yield* checkFailure(app.directory.preview(1, draft), 'conflict')
    expect((yield* app.directory.profiles(1, { partyId: rei })).rows).toMatchObject([
      { accountId, owner: { id: rei } }
    ])
    yield* checkAccountItems(app, band, igId, [ids.A, ids.C])
    yield* checkAccountItems(app, rei, accountId, [ids.B])
    yield* verifyGallery(app, band, ids, 'ABC', 'B', 'ABC')
    yield* verifyGallery(app, rei, ids, 'B', '', 'B')
    expect(yield* originalObservations(app)).toEqual(before)
  })
)

it.effect(
  'combines two accounts, opens the right member and retains its metadata after clearing history and reopening',
  () =>
    Effect.gen(function* () {
      const { app, open, storage, band, ids, paths, clearHistory } = yield* fixture()
      expect(ids.A).toBe(ids.copy)
      yield* verifyGallery(app, band, ids, 'ABC', '', 'ABC')
      const info = yield* app.directory.get(band)
      expect(info).toMatchObject({ accounts: 2, items: 3, mapped: 4 })
      // Only a finished scan proves that a post has no file.
      yield* app.evidence.refresh(1000, false, { gaps: [], checked: [], unattributed: 0 })
      const map = yield* app.library.mapped(1, { partyId: band })
      expect(map.total).toBe(4)
      expect(map.rows.reduce((saved, post) => saved + post.saved, 0)).toBe(4)
      expect(map.rows.filter((row) => row.coverage === 'saved')).toHaveLength(3)
      expect(map.rows.find((row) => row.coverage === 'missing').post).toBe('after')
      const photo = yield* app.library.tile(band, ids.A)
      expect(photo).toMatchObject({ sourceCount: 2, copies: 2 })
      expect(photo.sources.map((s) => s.site).sort()).toEqual(['instagram', 'x'])
      const b = yield* app.library.tile(band, ids.B)
      expect(yield* app.media.open(identity(band, b))).toMatchObject({
        path: paths.B,
        taskId: null
      })
      const c = yield* app.library.tile(band, ids.C)
      expect(yield* app.media.open(identity(band, c))).toMatchObject({
        path: paths.C,
        taskId: 'soundcheck'
      })
      yield* clearHistory()
      storage.close()
      const restarted = yield* open()
      for (const id of ['B', 'C']) {
        const tile = yield* restarted.library.tile(band, ids[id])
        const media = yield* restarted.media.open(identity(band, tile))
        expect(media.path).toBe(paths[id])
        expect(media.taskId).toBeNull()
        expect(readFileSync(media.path, 'utf8')).toBe(id)
      }
    })
)
it.effect('a selected provisional tile follows verified bytes to the surviving item', () =>
  Effect.gen(function* () {
    const { app, observations, band, ids, paths, stamp } = yield* fixture()
    writeFileSync(paths.Z, 'A')
    const initial = { source: { ...observations[0].source, path: paths.Z }, stamp: stamp(paths.Z) }
    yield* app.evidence.ingest([initial])
    const file = yield* app.evidence.location(paths.Z)
    const selected = identity(band, yield* app.library.tile(band, file.itemId))
    expect(yield* app.media.verifyLocation(file, false)).toBe(ids.A)
    expect((yield* app.media.open(selected)).id).toBe(ids.A)
    expect((yield* app.media.verify(selected)).id).toBe(ids.A)
    const preview = yield* app.library.previewForget(
      1,
      identity(band, yield* app.library.tile(band, ids.A))
    )
    yield* app.recovery.forget(1, preview.token)
    yield* checkFailure(app.media.open(selected), 'missing')
  })
)
it.effect(
  'offline files are forgettable by verified identity with an authorized party and fresh preview',
  () =>
    Effect.gen(function* () {
      const { app, answer, rei, sol, band, ids, paths } = yield* fixture()
      yield* answer('B', rei)
      const selected = identity(band, yield* app.library.tile(band, ids.B))
      const first = yield* app.library.previewForget(1, selected)
      rmSync(paths.B)
      yield* checkFailure(app.recovery.forget(1, first.token), 'stalePreview')
      yield* verifyGallery(app, band, ids, 'AC', '', 'AC')
      expect((yield* app.directory.get(band)).unavailable).toBe(1)
      expect((yield* app.library.gallery(1, { partyId: rei }, 'unavailable')).rows).toMatchObject([
        { path: paths.B, verified: true, copies: 0, verdict: 'appears' }
      ])
      yield* checkFailure(app.media.open(selected), 'missing')
      yield* checkFailure(app.library.previewForget(1, { ...selected, partyId: sol }), 'missing')
      const preview = yield* app.library.previewForget(1, selected)
      expect(preview).toMatchObject({ copies: 1, sources: 1, judgments: 1, parties: 2 })
      const delta = yield* app.recovery.forget(1, preview.token)
      expect(yield* app.recovery.forget(1, preview.token)).toEqual(delta)
      yield* checkFailure(app.recovery.forget(2, preview.token), 'stalePreview')
      expect((yield* app.directory.get(rei)).unavailable).toBe(0)
      expect((yield* app.recovery.list(1, {})).total).toBe(1)
      expect(yield* app.evidence.location(paths.B)).toBeUndefined()
    })
)
it.effect(
  'T7 reconnecting identical bytes at the same path retains one location and the original evidence',
  () =>
    Effect.gen(function* () {
      const { app, paths, band, ids, answer } = yield* fixture()
      const original = yield* app.evidence.location(paths.B)
      yield* answer('B', band, 'absent')
      const observations = yield* originalObservations(app)
      yield* app.evidence.replace(original, null)
      yield* app.evidence.replace(original, 'changed-ctime')
      const provisional = yield* app.evidence.location(paths.B)
      expect(provisional.itemId).not.toBe(ids.B)
      expect(yield* app.evidence.publish(provisional, original.sha)).toBe(ids.B)
      const current = yield* app.evidence.location(paths.B)
      expect(current).toMatchObject({
        id: original.id,
        itemId: ids.B,
        stamp: 'changed-ctime',
        available: 1
      })
      expect(yield* originalObservations(app)).toEqual(observations)
      yield* app.evidence.replace(current, null)
      yield* app.evidence.replace(current, 'changed-again', original.sha)
      expect(yield* app.db.number('SELECT count(*) n FROM occurrence WHERE path=?', paths.B)).toBe(
        1
      )
      expect(yield* originalObservations(app)).toEqual(observations)
      expect(yield* app.library.tile(band, ids.B)).toMatchObject({
        sourceCount: 1,
        copies: 1,
        verdict: 'absent'
      })
      yield* app.db.validate()
    })
)

it.effect('separates appearance, ownership, source, reference, exclusion and audio decisions', () =>
  Effect.gen(function* () {
    const { app, answer, rei, sol, band, ids, observations, root, stamp } = yield* fixture()
    yield* verifyGallery(app, rei, ids, '', '', '')
    yield* answer('A', rei)
    yield* answer('A', sol)
    yield* answer('B', band, 'absent')
    yield* verifyGallery(app, band, ids, 'ABC', '', 'AC')
    yield* verifyGallery(app, rei, ids, 'A', 'A', 'A')
    yield* verifyGallery(app, sol, ids, 'A', 'A', 'A')
    yield* checkFailure(answer('A', rei, 'absent'), 'conflict')
    yield* answer('A', rei, 'unjudged', 'appears', 1)
    yield* verifyGallery(app, rei, ids, '', '', '')
    yield* verifyGallery(app, sol, ids, 'A', 'A', 'A')
    const tile = yield* app.library.tile(band, ids.A)
    const input = identity(band, tile)
    yield* app.media.reference({ ...input, action: 'cover' })
    expect((yield* app.directory.get(band)).cover).toBe(tile.path)
    yield* app.media.reference({ ...input, action: 'uncover' })
    expect((yield* app.directory.get(band)).cover).toBeNull()
    yield* app.media.exclude({ ...input, excluded: true })
    yield* verifyGallery(app, band, ids, 'BC', '', 'C')
    expect((yield* app.library.gallery(1, { partyId: band }, 'exclusions')).total).toBe(1)
    yield* verifyGallery(app, sol, ids, 'A', 'A', 'A')
    yield* app.media.exclude({ ...input, excluded: false })
    const path = join(root, 'radio.mp3')
    writeFileSync(path, 'sound')
    yield* app.evidence.ingest([
      { source: { ...observations[0].source, path }, stamp: stamp(path), digest: stamp(path) }
    ])
    const audio = (yield* app.library.gallery(1, { partyId: band, kind: 'audio' }, 'library'))
      .rows[0]
    yield* checkFailure(
      app.media.judge({
        ...identity(band, audio),
        targetId: sol,
        verdict: 'appears',
        expected: 'unjudged',
        expectedVersion: 0
      }),
      'invalid'
    )
    expect((yield* app.library.gallery(1, { partyId: band }, 'appearances')).total).toBe(3)
  })
)

it.effect('replaces an appearance answer in both directions and accepts the same one again', () =>
  Effect.gen(function* () {
    const { app, answer, rei, band, ids } = yield* fixture()
    for (const target of [band, rei]) {
      let previous = 'unjudged'
      for (const [version, verdict] of [
        'appears',
        'absent',
        'appears',
        'appears',
        'absent'
      ].entries()) {
        yield* answer('A', target, verdict, previous, version)
        const shown = verdict === 'appears' ? 'A' : ''
        yield* target === band
          ? verifyGallery(app, band, ids, 'ABC', shown, verdict === 'absent' ? 'BC' : 'ABC')
          : verifyGallery(app, rei, ids, shown, shown, shown)
        previous = verdict
      }
    }
  })
)

it.effect('tells a file of the party apart from one that only an appearance includes', () =>
  Effect.gen(function* () {
    const { app, answer, band, rei, igId, xId, ids } = yield* fixture()
    const direct = Effect.fnUntraced(function* (partyId) {
      const tile = yield* app.library.tile(partyId, ids.A)
      const { rows } = yield* app.library.gallery(1, { partyId }, 'library')
      expect(rows.find(({ id }) => id === ids.A)).toEqual(tile)
      return tile.direct
    })
    yield* answer('A', band)
    yield* answer('A', rei)
    expect(yield* direct(band)).toBe(true)
    expect(yield* direct(rei)).toBe(false)
    yield* app.db.write(
      Effect.gen(function* () {
        yield* app.db.exec("INSERT INTO party_item VALUES(?,?,'by-hand')", rei, ids.A)
        yield* app.db.advance()
      })
    )
    expect(yield* direct(rei)).toBe(true)
    // The recap copy keeps the file with the party after Instagram is unlinked.
    yield* change(app, { partyId: band, action: 'unlink', accountId: igId })
    expect(yield* direct(band)).toBe(true)
    yield* change(app, { partyId: band, action: 'unlink', accountId: xId })
    expect(yield* direct(band)).toBe(false)
  })
)
const waitingFiles = (app, partyId) =>
  app.directory.get(partyId).pipe(Effect.map(({ waiting }) => waiting))
const questionsOf = Effect.fnUntraced(function* (app, partyId) {
  const page = yield* app.library.sources(1, { partyId, questions: true })
  expect(S.is(M.SourcePage)(page)).toBe(true)
  // Every waiting file belongs to exactly one question.
  const waiting = yield* waitingFiles(app, partyId)
  expect(page.questions.reduce((sum, { files }) => sum + files, 0)).toBe(waiting)
  expect(page).toMatchObject({ rows: [], total: waiting, next: null })
  return page.questions
})
/** One subscription with 16 files, one file that matches two posts and one file of a reused handle. */
const doubts = Effect.fnUntraced(function* () {
  const base = yield* fixture()
  const { app, band, igId, root, stamp } = base
  const save = (name, sources) => {
    const path = join(root, name)
    writeFileSync(path, name)
    return app.evidence.ingest(
      sources.map((source) => ({
        source: {
          listing: 'media',
          post: name,
          path,
          taskId: `task-${name}`,
          uncertain: true,
          savedAt: 20,
          ...source
        },
        stamp: stamp(path),
        digest: stamp(path)
      }))
    )
  }
  for (let index = 10; index < 26; index += 1) {
    yield* save(`feed-${index}.jpg`, [
      { profile: x, listing: 'task', post: `task:${index}`, reason: 'subscription:task-output' }
    ])
  }
  yield* save(
    'two-posts.jpg',
    ['901', '902'].map((post) => ({ profile: x, post, reason: 'browser-media-id:task-output' }))
  )
  const [{ id: selected }] = (yield* app.library.sources(1, {
    partyId: band,
    accountId: igId,
    state: 'supported'
  })).rows
  yield* change(app, {
    partyId: band,
    action: 'split',
    accountId: igId,
    observationIds: [selected]
  })
  yield* save('reused.jpg', [
    { profile: instagram, uncertain: false, reason: 'listing-discovery:task-output' }
  ])
  const question = (cause) =>
    questionsOf(app, band).pipe(Effect.map((rows) => rows.find((row) => row.cause === cause)))
  const ask = ({ key, version }, answer) =>
    app.library.resolveSources({
      partyId: band,
      ...answer,
      question: { key, version, ...answer.question }
    })
  const rowsOf = ({ key }) =>
    app.library.sources(1, { partyId: band, question: key }).pipe(Effect.map(({ rows }) => rows))
  return { ...base, question, ask, rowsOf, save }
})

it.effect('asks one question for each reason, and their files add up to the waiting files', () =>
  Effect.gen(function* () {
    const { app, band, question, rowsOf } = yield* doubts()
    const questions = yield* questionsOf(app, band)
    expect(questions).toHaveLength(3)
    const account = yield* question('account')
    expect(account).toMatchObject({
      site: 'x',
      account: 'northline',
      owner: 'northline',
      listing: 'task',
      evidence: 'subscription',
      files: 16,
      matches: 16
    })
    expect(account.samples).toHaveLength(4)
    expect(account.samples[0]).toMatchObject({ kind: 'image' })
    expect(yield* question('post')).toMatchObject({
      evidence: 'browser-media-id',
      files: 1,
      matches: 2
    })
    expect(yield* question('reused-handle')).toMatchObject({
      site: 'instagram',
      account: 'northline',
      files: 1,
      matches: 1
    })
    const rows = yield* rowsOf(yield* question('post'))
    expect(rows.map(({ post }) => post).sort()).toEqual(['901', '902'])
    expect(rows[0]).toMatchObject({ kind: 'image', itemId: rows[1].itemId })
  })
)

it.effect('asks about a file with several doubts once, the next only while it still waits', () =>
  Effect.gen(function* () {
    const { question, ask, rowsOf, save } = yield* doubts()
    yield* save('both.jpg', [
      { profile: instagram, uncertain: false, reason: 'listing-discovery:task-output' },
      { profile: x, listing: 'task', post: 'task:99', reason: 'subscription:task-output' }
    ])
    const reused = yield* question('reused-handle')
    expect(reused).toMatchObject({ files: 2, matches: 2 })
    expect(yield* question('account')).toMatchObject({ files: 16, matches: 16 })
    const row = (yield* rowsOf(reused)).find(({ path }) => path.endsWith('both.jpg'))
    yield* ask(reused, { action: 'choose', question: { none: [row.id] } })
    expect(yield* question('reused-handle')).toMatchObject({ files: 1, matches: 1 })
    expect(yield* question('account')).toMatchObject({ files: 17, matches: 17 })
  })
)

it.effect('answers a whole question except the files left out, and takes it back', () =>
  Effect.gen(function* () {
    const { app, band, question, ask, rowsOf } = yield* doubts()
    const asked = yield* question('account')
    const [first, second] = yield* rowsOf(asked)
    const items = (yield* app.directory.get(band)).items
    yield* checkFailure(
      ask(asked, { action: 'attach', question: { except: [first.id, 'unknown'] } }),
      'invalid'
    )
    const result = yield* ask(asked, {
      action: 'attach',
      question: { except: [first.id, second.id] }
    })
    expect(S.is(M.CorrectionResult)(result)).toBe(true)
    expect(result).toMatchObject({ skipped: [], conflicted: [] })
    expect(result.changed).toHaveLength(14)
    expect((yield* app.directory.get(band)).items).toBe(items + 14)
    const rest = yield* question('account')
    expect(rest).toMatchObject({ key: asked.key, files: 2 })

    // The question changed since it was read, so the old answer applies to nothing.
    yield* checkFailure(ask(asked, { action: 'dismiss', question: {} }), 'conflict')
    expect(yield* question('account')).toEqual(rest)

    yield* app.library.resolveSources({ partyId: band, action: 'reopen', rows: result.undo })
    expect(yield* question('account')).toMatchObject({ files: 16 })
    expect((yield* app.directory.get(band)).items).toBe(items)
    const dismissed = yield* ask(yield* question('account'), { action: 'dismiss', question: {} })
    expect(dismissed.changed).toHaveLength(16)
    expect(yield* question('account')).toBeUndefined()
  })
)

it.effect('takes one post for each file, or none of them', () =>
  Effect.gen(function* () {
    const { app, band, question, ask, rowsOf } = yield* doubts()
    const asked = yield* question('post')
    const rows = yield* rowsOf(asked)
    // One answer for all files cannot say which post is right.
    yield* checkFailure(ask(asked, { action: 'attach', question: {} }), 'invalid')
    yield* checkFailure(
      ask(asked, { action: 'choose', question: { chosen: rows.map(({ id }) => id) } }),
      'invalid'
    )
    yield* checkFailure(
      ask(asked, { action: 'choose', question: { chosen: [rows[0].id], none: [rows[1].id] } }),
      'invalid'
    )
    const chosen = yield* ask(asked, { action: 'choose', question: { chosen: [rows[0].id] } })
    expect(chosen.changed).toHaveLength(2)
    const state = (value) =>
      app.library
        .sources(1, { partyId: band, state: value })
        .pipe(Effect.map((page) => page.rows.map(({ id }) => id)))
    expect(yield* state('attached')).toEqual([rows[0].id])
    expect(yield* state('dismissed')).toEqual([rows[1].id])
    yield* app.library.resolveSources({ partyId: band, action: 'reopen', rows: chosen.undo })

    const again = yield* question('post')
    expect(again).toMatchObject({ files: 1, matches: 2 })
    yield* ask(again, { action: 'choose', question: { none: [rows[0].id] } })
    expect((yield* state('dismissed')).sort()).toEqual(rows.map(({ id }) => id).sort())

    const reused = yield* question('reused-handle')
    yield* checkFailure(ask(reused, { action: 'attach', question: {} }), 'invalid')
    const [row] = yield* rowsOf(reused)
    yield* ask(reused, { action: 'choose', question: { chosen: [row.id] } })
    expect(yield* state('attached')).toEqual([row.id])
    expect(yield* question('reused-handle')).toBeUndefined()
  })
)

it.effect(
  'retires an older backup, protects a global forget on restore, allows rediscovery only after clearing the ignore',
  () =>
    Effect.gen(function* () {
      const { app, open, storage, answer, rei, band, ids, paths, root, observations } =
        yield* fixture()
      yield* answer('A', rei)
      const tile = yield* app.library.tile(band, ids.A)
      const input = identity(band, tile)
      yield* app.media.reference({ ...input, action: 'cover' })
      yield* storage.backup
      const backup = join(root, 'party-recovery', 'library.db')
      const obsolete = join(root, 'external-copy')
      copyFileSync(backup, obsolete)
      const preview = yield* app.library.previewForget(1, input)
      expect(preview).toMatchObject({
        sources: 2,
        copies: 2,
        parties: 2,
        judgments: 1,
        references: 1
      })
      yield* checkFailure(app.recovery.forget(2, preview.token), 'stalePreview')
      yield* app.recovery.forget(1, preview.token)
      yield* verifyGallery(app, band, ids, 'BC', '', 'BC')
      yield* verifyGallery(app, rei, ids, '', '', '')
      expect(readFileSync(paths.A, 'utf8')).toBe('A')
      const snapshot = new Database(backup, { readonly: true })
      try {
        expect(
          snapshot
            .prepare('SELECT count(*) n FROM occurrence WHERE path IN (?,?)')
            .get(paths.A, paths.copy).n
        ).toBe(0)
        expect(snapshot.prepare('SELECT * FROM ignored').all()).toEqual([{ sha: hash('A') }])
      } finally {
        snapshot.close()
      }
      yield* storage.restore()
      const restored = yield* open()
      const replay = observations.map((row) => ({ ...row, digest: row.stamp }))
      yield* restored.evidence.ingest(replay)
      yield* verifyGallery(restored, band, ids, 'BC', '', 'BC')
      renameSync(obsolete, backup)
      yield* checkFailure(storage.restore(), 'backup')
      const ignore = yield* restored.recovery.list(1, {})
      yield* restored.recovery.clear(1, { id: ignore.rows[0].id, revision: ignore.revision })
      yield* restored.evidence.ingest(replay)
      const revived = yield* restored.evidence.location(paths.A)
      expect(revived.itemId).not.toBe(ids.A)
      yield* verifyGallery(restored, band, { ...ids, A: revived.itemId }, 'ABC', '', 'ABC')
      yield* verifyGallery(restored, rei, ids, '', '', '')
    })
)

it.effect(
  'T11 forgetting an old version preserves a live report for replacement bytes at that path',
  () =>
    Effect.gen(function* () {
      const { app, paths, ids, band, observations, stamp } = yield* fixture()
      const selected = identity(band, yield* app.library.tile(band, ids.B))
      yield* app.evidence.replace(yield* app.evidence.location(paths.B), null)
      writeFileSync(paths.B, 'new content')
      const nextStamp = stamp(paths.B)
      const time = 5678
      yield* app.evidence.stage(
        {
          taskId: 'later',
          attemptId: 'new',
          createdAt: 4321,
          members: [{ path: paths.B, stamp: nextStamp }]
        },
        time
      )
      const preview = yield* app.library.previewForget(1, selected)
      yield* app.recovery.forget(1, preview.token)
      expect(yield* app.evidence.pending('later', 4321, time)).toEqual([
        { path: paths.B, stamp: nextStamp }
      ])
      expect(yield* app.evidence.reconciliationPaths('later', 4321, time)).toEqual([
        { path: paths.B, stamp: nextStamp }
      ])
      expect(yield* app.evidence.reconciliationPaths('later', 4321, time + 1)).toEqual([])
      yield* app.evidence.ingest([
        {
          source: { ...observations[1].source, taskId: 'later', savedAt: time },
          stamp: nextStamp,
          digest: nextStamp
        }
      ])
      const current = yield* app.evidence.location(paths.B)
      expect(current.itemId).not.toBe(ids.B)
      expect(current.sha).toBe(nextStamp)
      expect(yield* app.evidence.pending('later', 4321, time)).toEqual([])
      expect(
        yield* app.db.number('SELECT count(*) n FROM promoted_member WHERE task_id=?', 'later')
      ).toBe(1)
      yield* app.evidence.replace(current, null)
      expect(yield* app.evidence.reconciliationPaths('later', 4321, time)).toEqual([
        { path: paths.B, stamp: nextStamp }
      ])
      expect(readFileSync(paths.B, 'utf8')).toBe('new content')
    })
)

it.effect(
  'T11 clearing the last ignore cannot unhide a pre-forget provisional file before verification',
  () =>
    Effect.gen(function* () {
      const { app, paths, ids, band, observations, stamp, storage, open, answer } = yield* fixture()
      yield* answer('B', band)
      writeFileSync(paths.Z, 'B')
      yield* app.evidence.ingest([
        {
          source: { ...observations[1].source, path: paths.Z, taskId: 'unverified', member: 'Z' },
          stamp: stamp(paths.Z)
        }
      ])
      const pending = yield* app.evidence.location(paths.Z)
      expect(pending.sha).toBeNull()
      const selected = identity(band, yield* app.library.tile(band, ids.B))
      const preview = yield* app.library.previewForget(1, selected)
      yield* app.recovery.forget(1, preview.token)
      const ignore = yield* app.recovery.list(1, {})
      yield* app.recovery.clear(1, { id: ignore.rows[0].id, revision: ignore.revision })
      const hidden = Effect.fnUntraced(function* (library) {
        yield* verifyGallery(library, band, ids, 'AC', '', 'AC')
        const mapped = yield* library.library.mapped(1, { partyId: band })
        expect(mapped.rows.find((row) => row.post === 'stage')).toMatchObject({
          saved: 1,
          coverage: 'partial'
        })
        const sources = yield* library.library.sources(1, { partyId: band, state: 'supported' })
        expect(sources.rows.map(({ path }) => path).sort()).toEqual(
          [paths.A, paths.C, paths.copy].sort()
        )
        yield* checkFailure(
          library.media.open({ partyId: band, itemId: pending.itemId, version: pending.version }),
          'missing'
        )
      })
      yield* hidden(app)
      storage.close()
      const restarted = yield* open()
      yield* hidden(restarted)
      yield* storage.restore()
      const restored = yield* open()
      yield* hidden(restored)
      const current = yield* restored.media.verifyLocation(pending, false)
      const mapped = yield* restored.library.mapped(1, { partyId: band })
      expect(mapped.rows.find((row) => row.post === 'stage')).toMatchObject({
        saved: 2,
        coverage: 'saved'
      })
      expect(yield* restored.library.tile(band, current)).toMatchObject({
        path: paths.Z,
        verdict: 'unjudged',
        verified: true
      })
      expect(yield* restored.db.number('SELECT count(*) n FROM quarantine')).toBe(0)
    })
)

it.effect(
  'retains coverage and judgments through an inaccessible disk and marks confirmed deletion',
  () =>
    Effect.gen(function* () {
      let state = 'present'
      const { app, answer, band, ids, igId, paths, rei, stamp } = yield* fixture((path) =>
        Effect.sync(() => (state === 'present' ? { state, stamp: stamp(path) } : { state }))
      )
      yield* answer('C', rei)
      const original = yield* app.evidence.location(paths.C)
      const selected = identity(band, yield* app.library.tile(band, ids.C))
      const mapped = app.library.mapped(1, { partyId: band, accountId: igId })
      const preview = yield* app.library.previewForget(1, selected)
      state = 'unavailable'
      yield* checkFailure(app.media.reconcile(original), 'unavailable')
      yield* checkFailure(app.media.open(selected), 'unavailable')
      yield* checkFailure(app.recovery.forget(1, preview.token), 'unavailable')
      expect((yield* mapped).rows.find((row) => row.post === 'soundcheck')?.coverage).toBe('saved')
      state = 'missing'
      expect(yield* app.media.reconcile(original)).toBe(false)
      expect((yield* mapped).rows.find((row) => row.post === 'soundcheck')?.coverage).toBe(
        'unavailable'
      )
      expect((yield* app.library.gallery(1, { partyId: rei }, 'unavailable')).rows).toMatchObject([
        { id: ids.C, verdict: 'appears' }
      ])
      state = 'present'
      expect(yield* app.media.reconcile(yield* app.evidence.location(paths.C))).toBe(true)
      expect((yield* mapped).rows.find((row) => row.post === 'soundcheck')?.coverage).toBe('saved')
    })
)

it.effect('T11 a withdrawn member stops counting once the listing names its members', () =>
  Effect.gen(function* () {
    const { app, band, igId, paths, posts, observations } = yield* fixture()
    const stage = Effect.fnUntraced(function* () {
      const all = yield* app.library.mapped(1, { partyId: band, accountId: igId })
      const missing = yield* app.library.mapped(1, {
        partyId: band,
        accountId: igId,
        missing: true
      })
      const { saved, expected, coverage } = all.rows.find((row) => row.post === 'stage')
      return {
        saved,
        expected,
        coverage,
        missing: missing.rows.some((row) => row.post === 'stage')
      }
    })
    const list = (members, expected = members.length) =>
      app.evidence.importInventory([], [{ ...posts[0], expected, members }])
    // A count-only listing keeps the earlier behavior.
    expect(yield* stage()).toEqual({ saved: 2, expected: 2, coverage: 'saved', missing: false })
    yield* list(['A', 'B'])
    expect(yield* stage()).toEqual({ saved: 2, expected: 2, coverage: 'saved', missing: false })
    // B is replaced by D and the count is unchanged.
    yield* list(['A', 'D'])
    expect(yield* stage()).toEqual({ saved: 1, expected: 2, coverage: 'partial', missing: true })
    // An identical listing changes nothing, and a count-only listing keeps the named members.
    const revision = (yield* app.db.metadata).revision
    yield* list(['D', 'A'])
    yield* app.evidence.importInventory([], [posts[0]])
    expect((yield* app.db.metadata).revision).toBe(revision)
    expect((yield* stage()).coverage).toBe('partial')
    const d = join(paths.A, '..', 'stage-3.jpg')
    writeFileSync(d, 'D')
    const source = { ...observations[1].source, path: d, member: 'D', taskId: 'swap' }
    yield* app.evidence.ingest([{ source, stamp: hash(readFileSync(d)) }])
    yield* app.media.verifyLocation(yield* app.evidence.location(d), false)
    expect(yield* stage()).toEqual({ saved: 2, expected: 2, coverage: 'saved', missing: false })
    // The withdrawn file no longer hides a later addition.
    yield* list(['A', 'D', 'E'])
    expect(yield* stage()).toEqual({ saved: 2, expected: 3, coverage: 'partial', missing: true })
    // A file with no member key may be any member and still counts.
    const e = join(paths.A, '..', 'stage-4.jpg')
    writeFileSync(e, 'E')
    const { member: _member, ...unkeyed } = { ...source, path: e, taskId: 'unkeyed' }
    yield* app.evidence.ingest([{ source: unkeyed, stamp: hash(readFileSync(e)) }])
    yield* app.media.verifyLocation(yield* app.evidence.location(e), false)
    expect(yield* stage()).toEqual({ saved: 3, expected: 3, coverage: 'saved', missing: false })
    // A member the listing names again counts again, but a post never has more files than its listing names.
    yield* list(['A', 'B', 'D'])
    expect(yield* stage()).toEqual({ saved: 3, expected: 3, coverage: 'saved', missing: false })
    // A second download of a saved file does not stand for a missing one.
    yield* list(['A', 'B', 'D', 'F', 'G'])
    expect(yield* stage()).toEqual({ saved: 4, expected: 5, coverage: 'partial', missing: true })
    const again = join(paths.A, '..', 'stage-5.jpg')
    writeFileSync(again, 'D')
    yield* app.evidence.ingest([
      { source: { ...unkeyed, path: again, taskId: 'again' }, stamp: hash(readFileSync(again)) }
    ])
    yield* app.media.verifyLocation(yield* app.evidence.location(again), false)
    expect(yield* stage()).toEqual({ saved: 4, expected: 5, coverage: 'partial', missing: true })
  })
)

/** What the application log receives, with the message first and its details after it. */
const capture = () => {
  const entries = []
  const logger = Logger.make(({ logLevel, message }) => entries.push([logLevel, ...message]))
  return { entries, layer: Logger.layer([logger]) }
}

it.effect('logs a failed statement once without its arguments', () =>
  Effect.gen(function* () {
    const { app } = yield* fixture()
    const { entries, layer } = capture()
    const insert = app.db.exec(
      "INSERT INTO party VALUES (?,'Rei Secret','robot',?)",
      'private',
      'r'
    )
    yield* checkFailure(app.db.write(insert).pipe(Effect.provide(layer)), 'unavailable')
    expect(entries).toEqual([
      [
        'Warn',
        'A library statement failed',
        { code: 'SQLITE_CONSTRAINT_CHECK', message: expect.stringContaining('CHECK constraint') }
      ]
    ])
    expect(JSON.stringify(entries)).not.toMatch(/private|Secret/)
  })
)

it.effect(
  'says that the drive is full when a statement or a file operation runs out of space',
  () =>
    Effect.gen(function* () {
      const { app } = yield* fixture()
      const { entries, layer } = capture()
      const { n: pages } = yield* app.db.one(
        S.Struct({ n: S.Int }),
        'SELECT page_count n FROM pragma_page_count'
      )
      yield* app.db.exec(`PRAGMA max_page_count=${pages}`)
      const insert = app.db.exec('CREATE TABLE filler AS SELECT zeroblob(4000000) content')
      yield* checkFailure(app.db.write(insert).pipe(Effect.provide(layer)), 'space')
      const enospc = Object.assign(new Error("ENOSPC: no space left, write '/private'"), {
        code: 'ENOSPC'
      })
      yield* checkFailure(
        failUnexpected(enospc, 'A step failed').pipe(Effect.provide(layer)),
        'space'
      )
      expect(entries.map(([level, , detail]) => [level, detail.code])).toEqual([
        ['Warn', 'SQLITE_FULL'],
        ['Warn', 'ENOSPC']
      ])
      expect(JSON.stringify(entries)).not.toContain('private')
      // The library works again once there is room.
      yield* app.db.exec('PRAGMA max_page_count=1073741823')
      yield* app.db.write(insert)
    })
)

it.effect('logs an unreadable row without its values, and no expected answer', () =>
  Effect.gen(function* () {
    const { app } = yield* fixture()
    const { entries, layer } = capture()
    const Row = S.Struct({ id: S.Int })
    const query = 'SELECT id FROM party WHERE id=?'
    yield* checkFailure(app.db.one(Row, query, 'gone').pipe(Effect.provide(layer)), 'missing')
    expect(entries).toEqual([])
    const { id } = yield* app.directory.create({ name: 'Ada', kind: 'person', requestId: 'Ada' })
    yield* checkFailure(app.db.one(Row, query, id).pipe(Effect.provide(layer)), 'unavailable')
    expect(entries).toEqual([['Warn', 'A library statement failed', { code: 'SchemaError' }]])
  })
)

it.effect('logs why the library file could not be opened, without its path', () =>
  Effect.gen(function* () {
    const root = mkdtempSync(join(tmpdir(), 'vidbee-party-closed-'))
    yield* Effect.addFinalizer(() =>
      Effect.sync(() => rmSync(root, { recursive: true, force: true }))
    )
    const { entries, layer } = capture()
    writeFileSync(join(root, 'file'), '')
    const storage = makePartyStorage(join(root, 'file'))
    yield* checkFailure(storage.open.pipe(Effect.provide(layer)), 'unavailable')
    expect(entries).toEqual([['Warn', 'A library storage step failed', { code: 'ENOTDIR' }]])
  })
)

it.effect('lists only parties of one kind when asked, on every page', () =>
  Effect.gen(function* () {
    const { directory } = (yield* fixture()).app
    const add = (name, kind) => directory.create({ name, kind, requestId: name })
    // More organizations than fit on a page come before the persons.
    yield* Effect.forEach([1, 2, 3], (n) => add(`Aalto ${n}`, 'organization'))
    yield* add('Zadie', 'person')
    yield* add('Zora', 'person')
    const first = yield* directory.find(1, { kind: 'person', search: 'z', limit: 1 })
    expect(first).toMatchObject({ total: 2, rows: [{ name: 'Zadie', kind: 'person' }] })
    const input = { kind: 'person', search: 'z', limit: 1, cursor: first.next }
    expect((yield* directory.find(1, input)).rows).toMatchObject([{ name: 'Zora' }])
    const groups = yield* directory.find(1, { kind: 'organization', search: 'aalto' })
    expect(groups.rows.map((row) => row.name)).toEqual(['Aalto 1', 'Aalto 2', 'Aalto 3'])
    expect((yield* directory.find(1, { kind: 'person', search: 'aalto' })).total).toBe(0)
  })
)

it.effect('renames a party without touching anything else', () =>
  Effect.gen(function* () {
    const { app, storage, open, band, rei, igId, posts, observations } = yield* fixture()
    const { directory, db } = app
    const revision = Effect.map(db.metadata, (meta) => meta.revision)
    const everything = Effect.gen(function* () {
      const { portrait: _portrait, ...party } = yield* directory.get(band)
      return {
        party,
        accounts: (yield* directory.profiles(1, { partyId: band })).rows.map((row) => row.url),
        items: (yield* app.library.gallery(1, { partyId: band }, 'library')).rows.map(
          (row) => row.id
        )
      }
    })
    const found = (search) =>
      Effect.map(directory.find(1, { search }), (page) => page.rows.map((row) => row.id))
    const node = Effect.map(
      db.rows(S.Struct({ node: S.String }), 'SELECT node FROM party_graph'),
      (rows) => rows.map((row) => JSON.parse(row.node)).find((row) => row.accounts?.length === 2)
    )

    const before = yield* everything
    const graph = yield* node
    expect(graph.name).toBe('Northline')
    const start = yield* revision
    const stale = yield* directory.preview(1, {
      partyId: band,
      action: 'unlink',
      accountId: igId
    })
    const request = { partyId: band, name: '  Quartz Band ', expectedName: 'Northline' }
    expect(yield* directory.rename(request)).toMatchObject({ id: band, name: 'Quartz Band' })
    expect(yield* revision).toBe(start + 1)
    expect(yield* everything).toEqual({
      ...before,
      party: { ...before.party, name: 'Quartz Band' }
    })
    expect(yield* node).toEqual({ ...graph, name: 'Quartz Band' })
    yield* checkFailure(directory.apply(1, stale.token), 'stalePreview')

    // The search knows the new name only. The handle of a linked account still leads to the party.
    expect(yield* found('quartz')).toEqual([band])
    expect(yield* found('northline')).toEqual([band])

    // A repeated call finds its own result, and one based on an older name is refused with the present one.
    expect(yield* directory.rename(request)).toMatchObject({ name: 'Quartz Band' })
    const refused = yield* Effect.flip(directory.rename({ ...request, name: 'Third' }))
    expect(refused).toMatchObject({ code: 'conflict', holder: { id: band, name: 'Quartz Band' } })
    yield* checkFailure(directory.rename({ ...request, partyId: 'none' }), 'missing')
    yield* checkFailure(directory.rename({ ...request, name: '  ' }), 'invalid')
    expect(yield* revision).toBe(start + 1)

    // A repeated create or a new scan does not bring the former name back.
    const again = { name: 'Northline', kind: 'collective', requestId: 'Northline' }
    expect(yield* Effect.flip(directory.create(again))).toMatchObject({
      code: 'conflict',
      holder: { id: band, name: 'Quartz Band' }
    })
    yield* app.evidence.importInventory([instagram, x], posts)
    yield* app.evidence.ingest(observations)
    expect((yield* directory.get(band)).name).toBe('Quartz Band')

    // Two parties may share a name, capitals count, and the exchanged names undo a rename.
    yield* directory.rename({ partyId: rei, name: 'Quartz Band', expectedName: 'Rei' })
    expect((yield* found('quartz band')).sort()).toEqual([band, rei].sort())
    expect(yield* found('rei')).toEqual([])
    yield* directory.rename({ partyId: rei, name: 'quartz band', expectedName: 'Quartz Band' })
    expect((yield* directory.get(rei)).name).toBe('quartz band')
    yield* directory.rename({ partyId: rei, name: 'Rei', expectedName: 'quartz band' })
    expect(yield* found('rei')).toEqual([rei])

    // Only a restored backup, which is the whole former library, holds the name it was saved with.
    yield* storage.backup
    yield* directory.rename({ partyId: band, name: 'Later', expectedName: 'Quartz Band' })
    yield* storage.restore()
    expect((yield* (yield* open()).directory.get(band)).name).toBe('Quartz Band')
  })
)

it.effect(
  'upgrades v14 accounts as live and publishes standing in the graph',
  Effect.fnUntraced(function* () {
    const {
      app: { db }
    } = yield* fixture()
    expect(fifteenthSchema.at(-1)).toBe('PRAGMA user_version=15')
    yield* db.exec('DROP VIEW party_graph')
    yield* db.exec('ALTER TABLE account DROP COLUMN standing')
    for (const table of [
      'face_crop',
      'face_vector',
      'face_ignore',
      'face_rejection',
      'face_support',
      'face_suggestion',
      'face_sample',
      'face_job',
      'face_settings'
    ]) {
      yield* db.exec(`DROP TABLE ${table}`)
    }
    // The later migrations add these again.
    yield* db.exec('DROP TABLE party_website')
    yield* db.exec('DROP TABLE account_gap')
    yield* db.exec('DROP TABLE forgotten_file')
    yield* db.exec('DROP INDEX occurrence_gone')
    yield* db.exec('DROP TABLE correction_name')
    yield* db.exec('DROP TABLE correction_post')
    yield* db.exec('ALTER TABLE library DROP COLUMN unattributed')
    yield* db.exec('ALTER TABLE pending_gap DROP COLUMN unreadable')
    yield* beforeDiscovery(db)
    yield* db.exec('PRAGMA user_version=14')
    yield* db.initialize(false)
    expect(yield* db.number("SELECT count(*) n FROM account WHERE standing='live'")).toBe(2)
    expect(
      yield* db.number(
        "SELECT count(*) n FROM party_graph WHERE json_extract(node,'$.standing')='live'"
      )
    ).toBe(2)
  })
)

it.effect(
  'links former names as a batch, deduplicates and undoes only the added claims',
  Effect.fnUntraced(function* () {
    const { app, rei, sol } = yield* fixture()
    const { directory } = app
    const former = { site: 'instagram', handle: 'Old_Rei' }
    const url = 'https://www.instagram.com/old_rei/'
    const snap = { site: 'snapchat', handle: 'reiold' }
    const draft = { partyId: rei, action: 'link', footprints: [former] }
    yield* change(app, draft)
    for (const search of ['old_rei', 'instagram', url]) {
      const page = yield* directory.profiles(1, { partyId: rei, search })
      expect(page.rows).toMatchObject([
        { standing: 'historical', state: 'claimed', account: 'old_rei', url, owner: { id: rei } }
      ])
    }
    expect(
      yield* directory.resolve([url, 'https://snapchat.com/reiold', 'https://twitch.tv/rei'])
    ).toMatchObject([
      { standing: 'live', state: 'unclaimed', accountId: null },
      { state: 'invalid' },
      { state: 'invalid' }
    ])
    expect(yield* directory.preview(1, draft)).toMatchObject({
      token: null,
      rows: [{ state: 'duplicate' }]
    })
    const mixed = { ...draft, footprints: [former, snap, snap, { site: 'x', handle: 'old_rei' }] }
    expect(yield* directory.preview(1, mixed)).toMatchObject({
      changes: 2,
      rows: [
        { state: 'duplicate' },
        { url: 'https://www.snapchat.com/@reiold' },
        { state: 'duplicate' },
        { state: 'unclaimed' }
      ]
    })
    yield* change(app, mixed)
    const { undoId } = yield* directory.get(rei)
    yield* change(app, { partyId: rei, action: 'undo', undoId })
    expect((yield* directory.profiles(1, { partyId: rei })).rows).toMatchObject([{ url }])
    expect((yield* directory.profiles(1, { search: 'snapchat' })).rows).toMatchObject([
      { state: 'unclaimed', standing: 'historical' }
    ])
    const before = yield* app.db.metadata
    for (const blocked of [
      former,
      { site: 'twitch.tv', handle: 'rei' },
      { site: 'instagram', handle: '@no' }
    ]) {
      expect(
        yield* directory.preview(1, { ...draft, partyId: sol, footprints: [snap, blocked] })
      ).toMatchObject({ token: null, changes: 0 })
    }
    expect(yield* app.db.metadata).toEqual(before)
    yield* checkFailure(directory.preview(1, { ...draft, urls: [url] }), 'invalid')
    yield* change(app, { partyId: sol, action: 'link', urls: [url] })
    expect(yield* directory.resolve([url])).toMatchObject([
      { standing: 'live', owner: { id: sol } }
    ])
  })
)

it.effect(
  'keeps the current owner and its files isolated from a former Instagram name',
  Effect.fnUntraced(function* () {
    const { app, rei, band, igId } = yield* fixture()
    const { directory } = app
    const draft = {
      partyId: rei,
      action: 'link',
      footprints: [{ site: 'instagram', handle: instagram.account }]
    }
    const before = yield* directory.get(band)
    expect((yield* directory.preview(1, draft)).rows).toMatchObject([
      { accountId: null, state: 'unclaimed', files: 0 }
    ])
    yield* change(app, draft)
    expect(yield* directory.resolve([instagram.url])).toMatchObject([
      { accountId: igId, owner: { id: band }, standing: 'live' }
    ])
    expect(yield* directory.get(rei)).toMatchObject({ items: 0 })
    expect(yield* directory.get(band)).toEqual(before)
    expect(yield* directory.canMap(rei, instagram.url)).toBe(false)
    expect(yield* directory.canMap(band, instagram.url)).toBe(true)
    const [row] = (yield* directory.profiles(1, { partyId: rei })).rows
    yield* checkFailure(
      directory.preview(1, { partyId: rei, action: 'restore', accountId: row.accountId }),
      'nameInUse'
    )
  })
)

it.effect('replaying a retired alias cannot recreate a live profile or block restore', () =>
  Effect.gen(function* () {
    const { app, band, igId, posts, observations } = yield* fixture()
    const url = 'https://www.instagram.com/northline_live/'
    yield* change(app, { partyId: band, action: 'link', urls: [url] })
    const [{ accountId }] = yield* app.directory.resolve([url])
    yield* change(app, { partyId: band, action: 'join', accountId: igId, targetId: accountId })
    yield* change(app, { partyId: band, action: 'retire', accountId })
    yield* app.evidence.importInventory([instagram], posts)
    yield* app.evidence.ingest(observations)
    expect(yield* app.directory.resolve([instagram.url])).toMatchObject([{ accountId: null }])
    yield* change(app, { partyId: band, action: 'restore', accountId })
    expect(yield* app.directory.resolve([instagram.url, url])).toMatchObject([
      { accountId, owner: { id: band } },
      { accountId, owner: { id: band } }
    ])
  })
)

/** The Instagram account is retired, and its name is linked again as a new profile. */
const reusedName = Effect.fnUntraced(function* () {
  const base = yield* fixture()
  const { app, band, igId, posts, observations } = base
  const { directory, evidence } = app
  yield* change(app, { partyId: band, action: 'retire', accountId: igId })
  const { undoId } = yield* directory.get(band)
  const link = { partyId: band, action: 'link', urls: [instagram.url] }
  expect(yield* directory.preview(1, link)).toMatchObject({ files: 0, posts: 0, changes: 1 })
  yield* change(app, link)
  const replay = Effect.gen(function* () {
    yield* evidence.importInventory([instagram], posts)
    yield* evidence.ingest(observations)
  })
  const profiles = Effect.gen(function* () {
    const { rows } = yield* directory.profiles(1, { partyId: band, search: 'instagram' })
    return {
      former: rows.find(({ standing }) => standing === 'historical'),
      live: rows.find(({ standing }) => standing === 'live')
    }
  })
  return { ...base, undoId, replay, profiles }
})

it.effect(
  'leaves old files and posts with the former account when its name is linked again',
  Effect.fnUntraced(function* () {
    const { app, band, igId, posts, observations, root, stamp, replay, profiles } =
      yield* reusedName()
    const { directory, evidence } = app
    const { items } = yield* directory.get(band)
    yield* replay
    yield* replay
    const { former, live } = yield* profiles
    // The new link cannot be undone here, so the party says that Undo means the change before it.
    expect((yield* directory.get(band)).undoes).toMatchObject({
      action: 'retire',
      site: 'instagram'
    })
    expect(former).toMatchObject({ accountId: igId, files: 3, posts: 2 })
    expect(live).toMatchObject({ files: 0, posts: 0 })
    expect((yield* directory.get(band)).items).toBe(items)
    // A saved picture can still show the person before. A fresh check shows the new one.
    yield* evidence.fillPicture(instagram, 'data:image/jpeg;base64,T0xE')
    expect(yield* evidence.hasPicture(instagram)).toBe(0)
    yield* evidence.savePicture(instagram, 'data:image/jpeg;base64,TkVX')
    expect(yield* evidence.hasPicture(instagram)).toBe(1)

    const path = join(root, 'fresh.jpg')
    writeFileSync(path, 'fresh')
    yield* evidence.importInventory([], [{ ...posts[0], post: 'fresh', expected: 1 }])
    const [{ source }] = observations
    yield* evidence.ingest([
      { source: { ...source, post: 'fresh', taskId: 'fresh', path }, stamp: stamp(path) }
    ])
    // A download of the former account can end later. Its post is with that account, so the file goes there too.
    const added = join(root, 'added.jpg')
    writeFileSync(added, 'added')
    const late = [{ source: { ...source, path: added }, stamp: stamp(added) }]
    yield* evidence.ingest(late)
    yield* evidence.ingest(late)
    const next = yield* profiles
    expect(next.former).toEqual({ ...former, files: former.files + 1 })
    expect(next.live).toMatchObject({ files: 1, posts: 1 })
    expect((yield* directory.get(band)).items).toBe(items + 2)
  })
)

it.effect(
  'gives an old post to the new account too once that one lists it in any listing',
  Effect.fnUntraced(function* () {
    const { app, band, posts, observations, root, stamp, replay, profiles } = yield* reusedName()
    const { db, directory, evidence } = app
    const { items } = yield* directory.get(band)
    yield* replay
    const { former } = yield* profiles
    // The same person can use the name again. Their new check finds an old post in another listing.
    const [{ source }] = observations
    const [old] = posts.filter(({ post }) => post === source.post)
    yield* evidence.importInventory([], [{ ...old, listing: 'reels' }])
    yield* replay
    const pages = db.rows(
      S.Struct({ listing: S.String, coverage: S.String }),
      `SELECT m.listing,p.coverage FROM mapped_page p JOIN mapped_post m ON m.id=p.mapped_id
      JOIN account a ON a.id=m.observed_id AND a.standing='live'
      WHERE m.post=? AND p.party_id=? AND p.account_id='' ORDER BY m.listing`,
      source.post,
      band
    )
    const [first] = yield* pages
    expect(first).toEqual({ listing: old.listing, coverage: 'saved' })
    // The files are in the library already, and a new one belongs to the new account only.
    expect((yield* directory.get(band)).items).toBe(items)
    const path = join(root, 'again.jpg')
    writeFileSync(path, 'again')
    yield* evidence.ingest([{ source: { ...source, taskId: 'again', path }, stamp: stamp(path) }])
    const next = yield* profiles
    expect(next.former).toEqual(former)
    expect((yield* directory.get(band)).items).toBe(items + 1)
  })
)

it.effect(
  'takes a former account back once the new account of that name is unlinked',
  Effect.fnUntraced(function* () {
    const { app, band, igId, posts, undoId, replay, profiles } = yield* reusedName()
    const { directory, evidence } = app
    yield* evidence.importInventory([], [{ ...posts[0], post: 'later', expected: 1 }])
    const { live } = yield* profiles
    expect(live).toMatchObject({ files: 0, posts: 1 })
    const restore = { partyId: band, action: 'restore', accountId: igId }
    yield* checkFailure(
      directory.preview(1, { partyId: band, action: 'undo', undoId }),
      'nameInUse'
    )
    yield* checkFailure(directory.preview(1, restore), 'nameInUse')
    yield* change(app, { partyId: band, action: 'unlink', accountId: live.accountId })
    yield* change(app, restore)
    yield* replay
    const restored = yield* profiles
    // The post that was found under the name in between belongs to the account that has the name.
    expect(restored).toMatchObject({ live: { accountId: igId, files: 3, posts: 3 } })
    expect(restored.former).toBeUndefined()
    expect(yield* directory.resolve([instagram.url])).toMatchObject([
      { accountId: igId, state: 'claimed', standing: 'live' }
    ])
    expect((yield* directory.get(band)).uncertain).toBe(0)
    yield* change(app, { partyId: band, action: 'retire', accountId: igId })
    expect((yield* profiles).former).toMatchObject({ accountId: igId, files: 3 })
  })
)

it.effect(
  'gives a name and its posts back when taking the former account back is undone',
  Effect.fnUntraced(function* () {
    const { app, band, igId, posts, profiles } = yield* reusedName()
    const { db, directory, evidence } = app
    yield* evidence.importInventory([], [{ ...posts[0], post: 'later', expected: 1 }])
    const { former, live } = yield* profiles
    const undoLast = Effect.gen(function* () {
      const { undoId } = yield* directory.get(band)
      yield* change(app, { partyId: band, action: 'undo', undoId })
    })
    const others = db.rows(
      S.Struct({ id: S.String, standing: S.String, version: S.Int, posts: S.String }),
      `SELECT a.id,a.standing,a.version,(SELECT json_group_array(post) FROM mapped_post WHERE observed_id=a.id) posts
      FROM account a WHERE a.id<>? ORDER BY a.id`,
      igId
    )
    yield* change(app, { partyId: band, action: 'unlink', accountId: live.accountId })
    const before = yield* others
    const restore = { partyId: band, action: 'restore', accountId: igId }
    yield* change(app, restore)
    expect(yield* others).not.toEqual(before)
    yield* undoLast
    expect(yield* others).toEqual(before)
    // The name is as free as before, so the unlinked account can also come back.
    yield* undoLast
    expect(yield* profiles).toMatchObject({
      former: { accountId: igId, files: former.files, posts: former.posts },
      live: { accountId: live.accountId, files: 0, posts: 1 }
    })
    // A later change of the other account must not be undone by accident.
    yield* change(app, { partyId: band, action: 'unlink', accountId: live.accountId })
    yield* change(app, restore)
    yield* db.exec('UPDATE account SET version=version+1 WHERE id=?', live.accountId)
    const { undoId } = yield* directory.get(band)
    yield* checkFailure(directory.preview(1, { partyId: band, action: 'undo', undoId }), 'conflict')
  })
)

it.effect(
  'leaves a post with the account that has its files when the name goes back',
  Effect.fnUntraced(function* () {
    const { app, band, igId, posts, observations, root, stamp, profiles } = yield* reusedName()
    const { db, directory, evidence } = app
    const undoLast = Effect.gen(function* () {
      const { undoId } = yield* directory.get(band)
      yield* change(app, { partyId: band, action: 'undo', undoId })
    })
    const found = ['later', 'other'].map((post) => ({ ...posts[0], post, expected: 1 }))
    yield* evidence.importInventory([], found)
    const { live } = yield* profiles
    yield* change(app, { partyId: band, action: 'unlink', accountId: live.accountId })
    yield* change(app, { partyId: band, action: 'restore', accountId: igId })
    const path = join(root, 'later.jpg')
    writeFileSync(path, 'later')
    const [{ source }] = observations
    const saved = [
      { source: { ...source, post: 'later', taskId: 'later', path }, stamp: stamp(path) }
    ]
    yield* evidence.ingest(saved)
    const pages = db.rows(
      S.Struct({ post: S.String, holder: S.String, coverage: S.String }),
      `SELECT m.post,m.observed_id holder,p.coverage FROM mapped_page p JOIN mapped_post m ON m.id=p.mapped_id
      WHERE m.post IN ('later','other') AND p.party_id=? AND p.account_id='' ORDER BY m.post`,
      band
    )
    const kept = { post: 'later', holder: igId, coverage: 'saved' }
    expect(yield* pages).toEqual([kept, { post: 'other', holder: igId, coverage: 'missing' }])
    yield* undoLast
    yield* undoLast
    const back = [kept, { post: 'other', holder: live.accountId, coverage: 'missing' }]
    expect(yield* pages).toEqual(back)
    // Another check of the new account does not bring the saved post back as a missing one.
    yield* evidence.importInventory([], found)
    yield* evidence.ingest(saved)
    expect(yield* pages).toEqual(back)
  })
)

it.effect(
  'keeps a name with the new account when that one has files of its own',
  Effect.fnUntraced(function* () {
    const { app, band, igId, observations, root, stamp, undoId, profiles } = yield* reusedName()
    const { directory, evidence } = app
    const path = join(root, 'own.jpg')
    writeFileSync(path, 'own')
    const [{ source }] = observations
    yield* evidence.ingest([
      { source: { ...source, post: 'own', taskId: 'own', path }, stamp: stamp(path) }
    ])
    const { live } = yield* profiles
    yield* change(app, { partyId: band, action: 'unlink', accountId: live.accountId })
    for (const draft of [
      { action: 'restore', accountId: igId },
      { action: 'undo', undoId }
    ]) {
      yield* checkFailure(directory.preview(1, { partyId: band, ...draft }), 'nameInUse')
    }
    yield* change(app, { partyId: band, action: 'link', urls: [instagram.url] })
    expect((yield* profiles).live).toMatchObject({ accountId: live.accountId, files: 1 })
  })
)

it.effect(
  'retire and restore keep files and toggle eligibility, including undo',
  Effect.fnUntraced(function* () {
    const { app, band, igId, posts, observations } = yield* fixture()
    const { directory } = app
    const draft = { partyId: band, accountId: igId }
    const scope = {
      partyIds: [band],
      accountIds: [igId],
      listings: [],
      media: 'all',
      policy: 'all'
    }
    const initial = yield* candidates(app, scope)
    expect(initial.length).toBeGreaterThan(0)
    const before = yield* directory.get(band)
    for (const action of ['retire', 'undo', 'retire', 'restore', 'undo']) {
      const { undoId } = yield* directory.get(band)
      if (action === 'undo') {
        yield* change(app, { partyId: band, action, undoId })
      } else {
        yield* change(app, { ...draft, action })
      }
      yield* app.evidence.importInventory([instagram], posts)
      yield* app.evidence.ingest(observations)
      const current = (yield* directory.profiles(1, { partyId: band, search: 'instagram' })).rows[0]
      const live = current.standing === 'live'
      expect(current.accountId).toBe(igId)
      expect((yield* directory.get(band)).items).toBe(before.items)
      expect(yield* directory.canMap(band, instagram.url)).toBe(live)
      expect(yield* directory.canMap(null, instagram.url)).toBe(live)
      expect(yield* candidates(app, scope)).toEqual(live ? initial : [])
      if (action !== 'undo') {
        expect(live).toBe(action === 'restore')
      }
    }
    expect(yield* directory.canMap(band, instagram.url)).toBe(false)
  })
)

const updates = Effect.fnUntraced(function* (app, partyId, accountId) {
  const page = yield* app.directory.profiles(1, { partyId, accountId })
  const links = yield* app.directory.updateLinks(partyId)
  return {
    stopped: page.rows[0]?.updatesStopped,
    link: links.find((row) => row.accountId === accountId)
  }
})
const undo = Effect.fnUntraced(function* (app, partyId) {
  const { undoId } = yield* app.directory.get(partyId)
  yield* change(app, { partyId, action: 'undo', undoId })
})

it.effect('stops the updates of one link and keeps everything else, also after a restart', () =>
  Effect.gen(function* () {
    const { app, band, rei, igId, xId, ids, paths, storage, open } = yield* fixture()
    const { directory } = app
    const stop = { partyId: band, accountId: igId, stopped: true }
    const first = yield* updates(app, band, igId)
    expect(first).toMatchObject({ stopped: undefined, link: { partyId: band, url: instagram.url } })
    expect(yield* directory.canUpdate(first.link)).toBe(true)
    const before = yield* directory.get(band)
    const { revision } = yield* directory.setAccountUpdates(stop)
    // Repeating it changes nothing, so an open preview stays valid.
    expect(yield* directory.setAccountUpdates(stop)).toEqual({ revision })
    expect(yield* updates(app, band, igId)).toEqual({ stopped: true, link: undefined })
    expect((yield* directory.updateLinks(band)).map(({ accountId }) => accountId)).toEqual([xId])
    expect(yield* directory.canUpdate(first.link)).toBe(false)
    expect(yield* directory.get(band)).toEqual(before)
    yield* verifyGallery(app, band, ids, 'ABC', '', 'ABC')
    // The person can still check the account.
    expect(yield* directory.canMap(band, instagram.url)).toBe(true)
    yield* checkFailure(directory.setAccountUpdates({ ...stop, partyId: rei }), 'changed')

    storage.close()
    const restarted = yield* open()
    expect(yield* updates(restarted, band, igId)).toEqual({ stopped: true, link: undefined })
    yield* restarted.directory.setAccountUpdates({ ...stop, stopped: false })
    const resumed = yield* updates(restarted, band, igId)
    expect(resumed.stopped).toBeUndefined()
    expect(yield* restarted.directory.canUpdate(resumed.link)).toBe(true)
    // What was planned before the stop does not go on by itself.
    expect(yield* restarted.directory.canUpdate(first.link)).toBe(false)
    expect(readFileSync(paths.A, 'utf8')).toBe('A')
    yield* restarted.db.validate()
  })
)

it.effect('ends a stop with its link and brings it back with the undo', () =>
  Effect.gen(function* () {
    const { app, band, rei, igId } = yield* fixture()
    const { directory } = app
    const stop = { partyId: band, accountId: igId, stopped: true }
    yield* directory.setAccountUpdates(stop)
    yield* change(app, { partyId: rei, action: 'transfer', accountId: igId })
    const moved = yield* updates(app, rei, igId)
    expect(moved).toMatchObject({ stopped: undefined, link: { partyId: rei } })
    yield* checkFailure(directory.setAccountUpdates(stop), 'changed')
    yield* undo(app, rei)
    expect(yield* directory.canUpdate(moved.link)).toBe(false)
    expect(yield* updates(app, band, igId)).toEqual({ stopped: true, link: undefined })

    yield* change(app, { partyId: band, action: 'unlink', accountId: igId })
    yield* undo(app, band)
    expect((yield* updates(app, band, igId)).stopped).toBe(true)
    // A new link starts without the choice of the former one.
    yield* change(app, { partyId: band, action: 'unlink', accountId: igId })
    yield* change(app, { partyId: band, action: 'link', accountId: igId })
    expect((yield* updates(app, band, igId)).link).toBeDefined()
    yield* app.db.validate()
  })
)

it.effect('keeps a stop apart from retirement and out of the updates while retired', () =>
  Effect.gen(function* () {
    const { app, band, igId } = yield* fixture()
    const { directory } = app
    const account = { partyId: band, accountId: igId }
    const { link } = yield* updates(app, band, igId)
    yield* change(app, { ...account, action: 'retire' })
    expect(yield* updates(app, band, igId)).toEqual({ stopped: undefined, link: undefined })
    yield* checkFailure(directory.setAccountUpdates({ ...account, stopped: true }), 'conflict')
    yield* change(app, { ...account, action: 'restore' })
    const restored = yield* updates(app, band, igId)
    expect(yield* directory.canUpdate(link)).toBe(false)
    expect(yield* directory.canUpdate(restored.link)).toBe(true)
    yield* directory.setAccountUpdates({ ...account, stopped: true })
    yield* change(app, { ...account, action: 'retire' })
    yield* change(app, { ...account, action: 'restore' })
    expect(yield* updates(app, band, igId)).toEqual({ stopped: true, link: undefined })
  })
)

it.effect('carries a stop through a split and a join, and finds rename targets on any page', () =>
  Effect.gen(function* () {
    const { app, band, rei, igId, xId } = yield* fixture()
    const { directory } = app
    const targets = Effect.fnUntraced(function* (renamedFrom) {
      const page = yield* directory.profiles(1, { partyId: band, renamedFrom, limit: 1 })
      return page.rows.map(({ accountId }) => accountId)
    })
    // One account per site leaves nothing to join.
    expect(yield* targets(igId)).toEqual([])
    const former = { site: 'instagram', handle: 'northline_former' }
    yield* change(app, { partyId: band, action: 'link', footprints: [former] })
    const other = 'https://www.instagram.com/rei_only/'
    yield* change(app, { partyId: rei, action: 'link', urls: [other] })
    expect(yield* targets(igId)).toEqual([])
    const urls = ['https://www.instagram.com/zz_current/']
    yield* change(app, { partyId: band, action: 'link', urls })
    const [{ accountId: current }] = yield* directory.resolve(urls)
    const page = yield* directory.profiles(1, { partyId: band, limit: 3 })
    expect(page.next).not.toBeNull()
    expect(page.rows.some(({ accountId }) => accountId === current)).toBe(false)
    expect(yield* targets(igId)).toEqual([current])
    expect(yield* targets(current)).toEqual([igId])
    expect(yield* targets(xId)).toEqual([])

    yield* directory.setAccountUpdates({ partyId: band, accountId: igId, stopped: true })
    const join = { partyId: band, action: 'join', accountId: igId, targetId: current }
    yield* change(app, join)
    // The current name decides for itself. It holds a former name now, so it cannot be joined onwards.
    expect((yield* updates(app, band, current)).link).toBeDefined()
    expect((yield* directory.updateLinks(band)).map(({ accountId }) => accountId)).toEqual([
      xId,
      current
    ])
    expect(yield* targets(current)).toEqual([])
    yield* undo(app, band)
    expect((yield* updates(app, band, igId)).stopped).toBe(true)

    const [{ id }] = yield* app.db.rows(
      S.Struct({ id: S.String }),
      'SELECT id FROM observation WHERE account_id=? LIMIT 1',
      igId
    )
    yield* change(app, {
      partyId: band,
      action: 'split',
      accountId: igId,
      observationIds: [id]
    })
    const matches = (yield* directory.profiles(1, { partyId: band, search: instagram.account }))
      .rows
    const halves = matches.filter((row) => row.url === instagram.url)
    expect(halves.map(({ updatesStopped }) => updatesStopped)).toEqual([true, true])
    // Search also returns the similarly named former handle and the X account.
    expect(
      matches.filter((row) => row.url !== instagram.url).map((row) => row.updatesStopped)
    ).toEqual([undefined, undefined])
    yield* directory.setAccountUpdates({ partyId: band, accountId: igId, stopped: false })
    yield* undo(app, band)
    // The link never ended, so its later choice stands.
    expect((yield* updates(app, band, igId)).link).toBeDefined()
    yield* app.db.validate()
  })
)
