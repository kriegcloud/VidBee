import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it } from '@effect/vitest'
import * as Effect from 'effect/Effect'
import * as S from 'effect/Schema'
import { makePartyStorage } from '../../src/main/lib/legacy/PartyStorage.driver.js'
import { candidates } from '../../src/main/lib/parties/PartyDownloadCandidates.js'
import { makePartyServices } from '../../src/main/lib/parties/PartyServices.js'
import { planUpdate, recordCoverage } from '../../src/main/lib/parties/PartyUpdateStore.js'
import { PostDetail, requests } from '../../src/shared/Parties.model.js'

const decodeDetail = S.decodeUnknownEffect(PostDetail)
const profile = (site) => ({ site, account: site, url: `https://${site}.example/` })
const fixture = Effect.fnUntraced(function* () {
  const root = mkdtempSync(join(tmpdir(), 'vidbee-posts-'))
  const storage = makePartyStorage(root)
  yield* Effect.addFinalizer(() =>
    Effect.sync(() => {
      storage.close()
      rmSync(root, { recursive: true, force: true })
    })
  )
  const db = yield* storage.open
  const open = () => makePartyServices({ db, storage, files: {}, liveTask: () => false })
  const app = open()
  yield* db.exec("INSERT INTO party VALUES('p','Moth','person','r'),('q','Other','person','s')")
  yield* db.exec(`INSERT INTO account(id,site,handle,url) VALUES
    ('x','x','x',''),('t','tiktok','tiktok',''),('o','vsco','vsco','')`)
  yield* db.exec("INSERT INTO claim VALUES('x','p'),('t','p'),('o','q')")
  const post = (id, expected, account = 'x') =>
    db.exec(
      "INSERT INTO mapped_post(id,observed_id,listing,post,url,expected) VALUES(?,?,'media',?,'',?)",
      id,
      account,
      id,
      expected
    )
  const file = Effect.fnUntraced(function* (id, mapped, options = {}) {
    const { available = 1, task = id, state = 'supported' } = options
    yield* db.exec("INSERT INTO content(id,sha,kind) VALUES(?,?,'image')", id, id.padEnd(64, '0'))
    yield* db.exec(
      "INSERT INTO occurrence(id,item_id,path,stamp,saved,available) VALUES(?,?,?,'s',10,?)",
      id,
      id,
      `/private/${id}.jpg`,
      available
    )
    yield* db.exec(
      `INSERT INTO observation(id,occurrence_id,observed_id,account_id,listing,post,member,task_id,reason,state)
      SELECT ?,?,observed_id,observed_id,listing,post,?,?,'download',? FROM mapped_post WHERE id=?`,
      id,
      id,
      id,
      task,
      state,
      mapped
    )
  })
  const finish = (gaps = [], { incomplete = false, unattributed = 0, services = app } = {}) =>
    services.evidence.refresh(1000, incomplete, {
      gaps: gaps.map((site) => ({
        account: profile(site),
        cause: 'files',
        reference: `${site}-1`
      })),
      checked: [],
      unattributed
    })
  const ids = (query = {}, services = app) =>
    Effect.gen(function* () {
      const page = yield* services.library.mapped(1, { partyId: 'p', ...query })
      expect(page.total).toBe(page.rows.length)
      return page.rows.map(({ id }) => id)
    })
  const detail = (mappedId, query = {}) =>
    app.library
      .post({ partyId: 'p', mappedId, ...query })
      .pipe(Effect.tap((answer) => decodeDetail(answer)))
  return { app, db, detail, file, finish, ids, open, post }
})

it.effect(
  'counts the same post once across listings while keeping the original records addressable',
  () =>
    Effect.gen(function* () {
      const f = yield* fixture()
      const { app, db } = f
      const query = { partyId: 'p', accountId: 'x' }
      yield* f.post('a', 2)
      yield* f.post('z', 1)
      yield* db.exec(`INSERT INTO mapped_post(id,observed_id,listing,post,url,expected) VALUES
      ('b','x','tweets','a','',2),('c','x','highlights','a','',2),
      ('same-number','t','media','a','',2),('elsewhere','o','media','a','',2)`)
      yield* db.advance()
      yield* f.finish()
      expect(yield* f.ids({})).toEqual(['a', 'same-number', 'z'])
      expect(yield* f.ids({ accountId: 'x', status: 'missing' })).toEqual(['a', 'z'])
      const first = yield* app.library.mapped(1, { ...query, limit: 1 })
      expect(first).toMatchObject({ total: 2, rows: [{ id: 'a' }] })
      const next = yield* app.library.mapped(1, { ...query, limit: 1, cursor: first.next })
      expect(next).toMatchObject({ total: 2, rows: [{ id: 'z' }], next: null })
      expect(yield* f.ids({ ids: ['a', 'b', 'c', 'elsewhere'] })).toEqual(['a', 'b', 'c'])
      expect(yield* f.detail('b')).toMatchObject({
        post: { id: 'b', listing: 'tweets' },
        account: { id: 'x', posts: 2 }
      })
      const profiles = yield* app.directory.profiles(1, { partyId: 'p' })
      expect(profiles.rows.find((row) => row.accountId === 'x').posts).toBe(2)
      expect((yield* app.directory.get('p')).mapped).toBe(3)
      expect((yield* app.directory.preview(1, { ...query, action: 'unlink' })).posts).toBe(2)
      // A difference in evidence must remain visible even with the very same filename count.
      yield* f.file('one', 'a')
      yield* f.file('other', 'b')
      yield* db.advance()
      expect(yield* f.ids({ accountId: 'x', status: 'partial' })).toEqual(['a', 'b'])
      expect((yield* app.directory.get('p')).partialPosts).toBe(2)
      yield* db.exec(`INSERT INTO observation(id,occurrence_id,observed_id,account_id,listing,post,member,task_id,reason,state)
      SELECT 'hidden',occurrence_id,observed_id,account_id,'highlights',post,member,task_id,reason,state
      FROM observation WHERE id='one'`)
      yield* db.advance()
      expect(yield* f.ids({ accountId: 'x' })).toEqual(['a', 'b', 'z'])
      yield* db.exec("UPDATE observation SET state='uncertain' WHERE id='one'")
      yield* db.advance()
      expect(yield* f.ids({ accountId: 'x' })).toEqual(['a', 'b', 'c', 'z'])
      yield* db.validate()
    })
)

it.effect('separates distinct media, member lists and changed details of overlapping posts', () =>
  Effect.gen(function* () {
    const f = yield* fixture()
    const { db } = f
    yield* db.exec(`INSERT INTO mapped_post(id,observed_id,listing,post,url,expected,media) VALUES
      ('a','x','photos','1','post',1,'image'),('b','x','posts','1','post',1,'image'),
      ('c','x','videos','1','post',1,'video'),('d','x','timeline','1','post',1,'image')`)
    yield* db.advance()
    expect(yield* f.ids({})).toEqual(['a', 'c'])
    yield* db.exec("INSERT INTO mapped_member VALUES('b','one',1),('d','two',1)")
    yield* db.advance()
    expect(yield* f.ids({})).toEqual(['a', 'b', 'c', 'd'])
    yield* db.exec('DELETE FROM mapped_member')
    yield* db.exec("UPDATE mapped_post SET url='other' WHERE id='a'")
    yield* db.advance()
    expect(yield* f.ids({})).toEqual(['a', 'b', 'c'])
    yield* db.exec("UPDATE mapped_post SET observed_id='o' WHERE id='b'")
    yield* db.advance()
    expect(yield* f.ids({})).toEqual(['a', 'c', 'd'])
    yield* db.exec("UPDATE mapped_post SET url='post' WHERE id='a'")
    yield* db.advance()
    expect(yield* f.ids({})).toEqual(['a', 'c'])
    yield* db.exec("DELETE FROM mapped_post WHERE id='a'")
    yield* db.advance()
    expect(yield* f.ids({})).toEqual(['c', 'd'])
    yield* db.validate()
  })
)

it.effect('keeps a checked zero apart from an unfinished check of another account', () =>
  Effect.gen(function* () {
    const f = yield* fixture()
    yield* f.post('x-none', 3)
    yield* f.post('x-some', 3)
    yield* f.post('t-none', 1, 't')
    yield* f.post('t-open', null, 't')
    yield* f.file('one', 'x-some')
    yield* f.file('two', 't-open')
    yield* f.app.db.advance()
    const zero = { status: 'missing' }
    const downloads = () =>
      candidates(f.app, {
        partyIds: ['p'],
        accountIds: [],
        listings: [],
        policy: 'all',
        media: 'all'
      }).pipe(
        Effect.map((rows) =>
          rows
            .filter((row) => row.kind === 'new')
            .map((row) => row.mappedId)
            .sort()
        )
      )
    expect(yield* downloads()).toEqual([])
    // No scan has finished, so every zero is open.
    expect(yield* f.ids(zero)).toEqual([])
    expect(yield* f.ids({ status: 'unverified' })).toEqual(['t-none', 'x-none'])
    yield* f.finish()
    expect(yield* f.ids(zero)).toEqual(['t-none', 'x-none'])
    expect(yield* downloads()).toEqual(['t-none', 'x-none'])
    // A gap of one account leaves the other one certain. Files that were found stay counted.
    const { revision } = yield* f.db.metadata
    yield* f.finish(['tiktok'])
    expect((yield* f.db.metadata).revision).toBeGreaterThan(revision)
    expect(yield* f.ids(zero)).toEqual(['x-none'])
    expect(yield* f.ids({ status: 'unverified' })).toEqual(['t-none'])
    expect(yield* downloads()).toEqual(['x-none'])
    expect(yield* f.ids({ status: 'uncounted' })).toEqual(['t-open'])
    expect(yield* f.ids({ status: 'partial' })).toEqual(['x-some'])
    expect((yield* f.app.directory.get('p')).partialPosts).toBe(1)
    expect((yield* f.app.library.tile('p', 'one')).partialPost).toEqual({
      id: 'x-some',
      saved: 1,
      expected: 3
    })
    expect((yield* f.detail('x-none')).checked).toBe(true)
    expect(yield* f.detail('t-none')).toMatchObject({
      checked: false,
      post: { coverage: 'unknown', saved: 0 }
    })
    // An equal scan changes nothing.
    const settled = (yield* f.db.metadata).revision
    yield* f.finish(['tiktok'])
    expect((yield* f.db.metadata).revision).toBe(settled)
    // The library does not record why it is partial, so a new session waits for its own scan.
    const next = f.open()
    expect(yield* f.ids(zero, next)).toEqual([])
    yield* f.finish(['tiktok'], { services: next })
    expect(yield* f.ids(zero, next)).toEqual(['x-none'])
    // A record without an account, or an interrupted scan, can concern any post.
    for (const open of [{ unattributed: 1 }, { incomplete: true }]) {
      yield* f.finish(['tiktok'], open)
      expect(yield* downloads()).toEqual([])
      expect(yield* f.ids(zero)).toEqual([])
      yield* f.finish(['tiktok'])
      expect(yield* f.ids(zero)).toEqual(['x-none'])
    }
    yield* f.app.evidence.refresh(1000, true)
    expect(yield* f.ids(zero)).toEqual([])
  })
)

it.effect(
  'shows the same post count on every tile and in updates after a split within a party',
  () =>
    Effect.gen(function* () {
      const f = yield* fixture()
      const { job } = yield* planUpdate(f.app, 'p', 'split')
      const coverage = recordCoverage(f.app, job, job.links)
      yield* f.post('three', 3)
      yield* f.file('one', 'three')
      yield* f.file('two', 'three')
      yield* f.db.exec("UPDATE observation SET account_id='t',state='attached' WHERE id='two'")
      // A manually linked file from another party is not evidence for this post.
      yield* f.file('theirs', 'three')
      yield* f.db.exec("UPDATE observation SET account_id='o',state='attached' WHERE id='theirs'")
      yield* f.db.exec("INSERT INTO party_item VALUES('p','theirs','by-hand')")
      yield* f.db.advance()
      yield* f.finish()
      expect((yield* f.app.library.tile('p', 'theirs')).partialPost).toBeUndefined()
      expect((yield* f.detail('three')).post).toMatchObject({ coverage: 'partial', saved: 2 })
      expect(yield* coverage).toEqual({ missing: 0, partial: 1, unverified: 0 })
      for (const id of ['one', 'two']) {
        expect((yield* f.app.library.tile('p', id)).partialPost).toEqual({
          id: 'three',
          saved: 2,
          expected: 3
        })
      }
      yield* f.file('last', 'three')
      yield* f.db.advance()
      yield* f.finish()
      expect((yield* f.app.directory.get('p')).partialPosts).toBeUndefined()
      expect((yield* f.detail('three')).post).toMatchObject({ coverage: 'saved', saved: 3 })
      expect(yield* coverage).toEqual({ missing: 0, partial: 0, unverified: 0 })
      for (const id of ['one', 'two', 'last']) {
        expect((yield* f.app.library.tile('p', id)).partialPost).toBeUndefined()
      }
      yield* f.db.exec("INSERT INTO health_probe VALUES('two','changed')")
      expect(yield* coverage).toEqual({ missing: 0, partial: 0, unverified: 1 })
      yield* f.db.exec('DELETE FROM health_probe')
      yield* f.db.exec("UPDATE occurrence SET available=0 WHERE id='one'")
      yield* f.db.advance()
      expect(yield* coverage).toEqual({ missing: 0, partial: 1, unverified: 0 })
    })
)

it.effect('extends the doubt to accounts that were joined or share the handle', () =>
  Effect.gen(function* () {
    const f = yield* fixture()
    yield* f.db.exec(
      `INSERT INTO account(id,site,handle,url,canonical) VALUES('old','x','former','','x')`
    )
    yield* f.post('now', 1)
    yield* f.post('before', 1, 'old')
    yield* f.post('other', 1, 't')
    yield* f.app.db.advance()
    yield* f.app.evidence.refresh(1000, false, {
      gaps: [{ account: { site: 'x', account: 'former', url: '' }, cause: 'map', reference: 'm' }],
      checked: [],
      unattributed: 0
    })
    expect(yield* f.ids({ status: 'missing' })).toEqual(['other'])
  })
)

it.effect('filters before it pages and limits a result to exact posts', () =>
  Effect.gen(function* () {
    const f = yield* fixture()
    for (const id of ['a', 'b', 'c', 'd', 'e']) {
      yield* f.post(id, 2)
    }
    yield* f.post('foreign', 1, 'o')
    yield* f.file('b1', 'b')
    yield* f.file('d1', 'd')
    yield* f.file('d2', 'd')
    yield* f.app.db.advance()
    yield* f.finish()
    const query = { partyId: 'p', status: 'missing', limit: 2 }
    const first = yield* f.app.library.mapped(1, query)
    expect(first).toMatchObject({ total: 3, rows: [{ id: 'a' }, { id: 'c' }] })
    const last = yield* f.app.library.mapped(1, { ...query, cursor: first.next })
    expect(last).toMatchObject({ total: 3, next: null, rows: [{ id: 'e' }] })
    const other = f.app.library.mapped(1, { ...query, status: 'saved', cursor: first.next })
    expect((yield* Effect.flip(other)).code).toBe('staleCursor')
    expect(yield* f.ids({ missing: true })).toEqual(['a', 'b', 'c', 'e'])
    expect(yield* f.ids({ ids: ['d', 'a', 'foreign', 'gone'] })).toEqual(['a', 'd'])
    expect(yield* f.ids({ ids: ['d', 'a'], status: 'saved' })).toEqual(['d'])
    expect(yield* f.ids({ ids: [] })).toEqual([])
    const long = { partyId: 'p', ids: Array.from({ length: 1001 }, (_, index) => `${index}`) }
    expect(S.is(requests.Mapped)(long)).toBe(false)
  })
)

it.effect('names the surviving and the lost files of a post and the size of a repeat', () =>
  Effect.gen(function* () {
    const f = yield* fixture()
    yield* f.post('trail', 2)
    yield* f.post('alone', 2)
    yield* f.post('never', 2)
    yield* f.post('asked', 1)
    yield* f.file('Sunlit trail', 'trail', { task: 'gallery' })
    yield* f.file('Trail bend', 'trail', { task: 'gallery', available: 0 })
    yield* f.file('kept', 'alone')
    yield* f.file('lost', 'alone', { available: 0 })
    yield* f.file('maybe', 'asked', { state: 'uncertain' })
    yield* f.db.exec("INSERT INTO exclusion VALUES('p','kept')")
    yield* f.app.db.advance()
    yield* f.finish()
    const { revision } = yield* f.db.metadata
    expect(yield* f.detail('trail')).toMatchObject({
      checked: true,
      recorded: true,
      post: { saved: 1, expected: 2, coverage: 'partial', repair: 'repeat' },
      files: [
        { itemId: 'Sunlit trail', name: 'Sunlit trail.jpg', state: 'present', excluded: false },
        { itemId: 'Trail bend', name: 'Trail bend.jpg', state: 'missing' }
      ],
      total: 2,
      transfer: 2,
      account: { id: 'x', files: 1, posts: 4 }
    })
    // The account counts are the totals of the lists that they lead to.
    const scope = { partyId: 'p', accountId: 'x' }
    expect((yield* f.app.library.gallery(1, scope, 'library')).total).toBe(1)
    expect((yield* f.app.library.mapped(1, scope)).total).toBe(4)
    // One known file says nothing about the size of the download. A hidden file stays on record.
    expect(yield* f.detail('alone', { accountId: 'x' })).toMatchObject({
      transfer: null,
      files: [{ name: 'kept.jpg', excluded: true }, { name: 'lost.jpg' }]
    })
    const gone = yield* Effect.flip(f.detail('gone'))
    expect(gone.code).toBe('missing')
    expect(yield* f.detail('never')).toMatchObject({
      checked: true,
      recorded: false,
      waiting: 0,
      files: [],
      total: 0,
      transfer: null
    })
    // A file that may belong to the post keeps its zero open.
    expect(yield* f.detail('asked')).toMatchObject({
      checked: false,
      waiting: 1,
      files: [],
      post: { coverage: 'unknown' }
    })
    for (const [state, name] of [
      ['unavailable', 'offline'],
      ['changed', 'edited']
    ]) {
      yield* f.db.exec('DELETE FROM health_probe')
      yield* f.db.exec('INSERT INTO health_probe VALUES(?,?)', 'Sunlit trail', state)
      expect((yield* f.detail('trail')).files, name).toContainEqual(
        expect.objectContaining({ itemId: 'Sunlit trail', state })
      )
    }
    yield* f.db.exec("INSERT INTO occurrence VALUES('copy','Trail bend','/else','s',15,1,1)")
    yield* f.app.db.advance()
    expect((yield* f.detail('trail')).files).toContainEqual(
      expect.objectContaining({ itemId: 'Trail bend', state: 'copied' })
    )
    expect((yield* f.db.metadata).revision).toBe(revision + 1)
    const foreign = f.app.library.post({ partyId: 'q', mappedId: 'trail' })
    expect((yield* Effect.flip(foreign)).code).toBe('missing')
  })
)
