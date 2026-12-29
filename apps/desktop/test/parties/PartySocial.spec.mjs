import { createHash } from 'node:crypto'
import { lstatSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it } from '@effect/vitest'
import Database from 'better-sqlite3'
import * as Effect from 'effect/Effect'
import * as Schema from 'effect/Schema'
import { makePartyStorage } from '../../src/main/lib/legacy/PartyStorage.driver.js'
import { SocialEvent } from '../../src/main/lib/parties/PartyCollection.model.js'
import { physicalStamp } from '../../src/main/lib/parties/PartyFilesNode.js'
import { scanLibrary } from '../../src/main/lib/parties/PartyScan.js'
import { makePartyServices } from '../../src/main/lib/parties/PartyServices.js'
import { beforeDiscovery, beforePostCounts } from './before-discovery.mjs'

const client = 1
const observedAt = 1_700_000_000_000
const actor = (handle, native) => ({ handle, native })
const quartz = actor('fixture_quartz', '101')
const basalt = actor('fixture_basalt', '102')
const mica = actor('fixture_mica', '103')
const visitor = actor('fixture_visitor', '104')
const profileUrl = ({ handle }) => `https://www.instagram.com/${handle}/`
const postUrl = (post) => `https://www.instagram.com/p/${post}/`
const sha256 = (bytes) => createHash('sha256').update(bytes).digest('hex')
const stamp = (path) => physicalStamp(lstatSync(path, { bigint: true }))
const decodeEvent = Schema.decodeUnknownSync(SocialEvent)

const readRows = (file, sql, ...params) => {
  const db = new Database(file, { readonly: true, fileMustExist: true })
  try {
    return db.prepare(sql).all(...params)
  } finally {
    db.close()
  }
}

const fixture = Effect.fnUntraced(function* () {
  const root = mkdtempSync(join(tmpdir(), 'vidbee-party-social-'))
  const file = join(root, 'parties.db')
  const snapshot = join(root, 'party-recovery', 'library.db')
  const storage = makePartyStorage(root)
  yield* Effect.addFinalizer(() =>
    Effect.sync(() => {
      storage.close()
      rmSync(root, { recursive: true, force: true })
    })
  )
  const files = {
    inspect: (path) => Effect.sync(() => stamp(path)),
    verify: (path) => Effect.sync(() => sha256(readFileSync(path)))
  }
  const open = Effect.fnUntraced(function* () {
    return makePartyServices({
      db: yield* storage.open,
      storage,
      files,
      liveTask: () => false
    })
  })
  const app = yield* open()
  const link = Effect.fnUntraced(function* (who) {
    const { id: partyId } = yield* app.directory.create({
      name: who.handle,
      kind: 'person',
      requestId: who.handle
    })
    const url = profileUrl(who)
    const preview = yield* app.directory.preview(client, {
      partyId,
      action: 'link',
      urls: [url]
    })
    expect(preview.token).toBeTypeOf('string')
    yield* app.directory.apply(client, preview.token)
    const [{ accountId, owner }] = yield* app.directory.resolve([url])
    expect(owner).toMatchObject({ id: partyId })
    return { partyId, accountId }
  })
  const publisher = yield* link(quartz)
  const partner = yield* link(basalt)
  const mentioned = yield* link(mica)
  const member = (post, index, author, overrides = {}) => {
    const metadata = {
      site: 'instagram',
      page: postUrl(post),
      post,
      nativePost: null,
      member: String(index),
      ordinal: index,
      expected: 2,
      publishedAt: observedAt - 1000,
      author,
      caption: '',
      commentCount: null,
      hashtags: [],
      coauthors: [],
      fileTags: [],
      postTags: [],
      embedding: 'sidecar',
      ...overrides
    }
    const path = join(root, `${post}-${index}.jpg`)
    const bytes = Buffer.from(`Synthetic saved member ${post}/${index}`)
    writeFileSync(path, bytes)
    return decodeEvent({
      type: 'member',
      metadata,
      path,
      stamp: stamp(path),
      sha256: sha256(bytes),
      bytes: bytes.length,
      savedAt: observedAt + index
    })
  }
  return {
    app,
    root,
    file,
    snapshot,
    storage,
    files,
    open,
    member,
    publisher,
    partner,
    mentioned
  }
})

const start = Effect.fnUntraced(function* ({ collections }, account, listing, requestId) {
  yield* collections.enqueue({ ...account, requestId, listings: [listing] })
  const queued = yield* collections.next
  expect(queued?.id).toBeTypeOf('string')
  const job = yield* collections.start(queued.id)
  expect(job).toMatchObject({ accountId: account.accountId, listing })
  return job
})

const end = (app, job) =>
  app.collections.receive(job, { type: 'end', status: 'observed', reason: null }, observedAt + 100)

const collect = Effect.fnUntraced(function* (app, account, listing, requestId, members) {
  const job = yield* start(app, account, listing, requestId)
  for (const member of members) {
    yield* app.collections.receive(job, member)
  }
  yield* end(app, job)
  return job
})

const gallery = (app, { partyId }, query = {}) =>
  app.library.gallery(client, { partyId, ...query }, 'library')
const browse = (app, { partyId }, section, query = {}) =>
  app.collections.browse(client, { partyId, section, ...query })
const ids = (page) => page.rows.map(({ id }) => id).sort()
const tileFor = (page, member) => {
  const tile = page.rows.find(({ path }) => path === member.path)
  expect(tile, member.path).toMatchObject({
    id: expect.any(String),
    verified: true,
    verdict: 'unjudged'
  })
  return tile
}
const association = (account, kind) => expect.objectContaining({ account, kind })
const provenance = (file, post) =>
  readRows(
    file,
    `SELECT m.member,p.page,a.handle publisher,a.account_id publisherAccount,
            r.account_id selectedAccount,r.listing,r.id runId
     FROM social_source s JOIN social_run r ON r.id=s.run_id JOIN social_member m ON m.id=s.member_id
     JOIN social_post p ON p.id=m.post_id JOIN social_actor a ON a.id=p.author_id
     WHERE p.post=? ORDER BY m.member,r.listing`,
    post
  )

it.live('tells a second start of the same list from a full queue', () =>
  Effect.gen(function* () {
    const { app, publisher } = yield* fixture()
    const ask = (requestId, listing) =>
      app.collections.enqueue({ ...publisher, requestId, listings: [listing] })
    yield* start(app, publisher, 'posts', 'first')
    expect(yield* Effect.flip(ask('second', 'posts'))).toMatchObject({ code: 'collecting' })
    for (let row = 1; row < 64; row++) {
      yield* app.db.exec(
        `INSERT INTO social_run(id,request_id,account_id,site,handle,url,listing,tool,version,started,status)
        SELECT id||?,request_id||?,account_id,site,handle,url,'filler'||?,tool,version,started,'queued'
        FROM social_run WHERE request_id='first'`,
        row,
        row,
        row
      )
    }
    expect(yield* Effect.flip(ask('third', 'followers'))).toMatchObject({ code: 'queueFull' })
    expect(yield* app.db.number('SELECT count(*) n FROM social_run')).toBe(64)
  })
)

it.effect(
  'associates file and post tags in both directions without moving publisher ownership',
  () =>
    Effect.gen(function* () {
      const { app, member, publisher, partner, mentioned } = yield* fixture()
      const a1 = member('FixtureQuartz', 1, quartz)
      const a2 = member('FixtureQuartz', 2, quartz, { fileTags: [basalt] })
      const b1 = member('FixtureBasalt', 1, basalt, { postTags: [quartz] })
      const b2 = member('FixtureBasalt', 2, basalt)
      yield* collect(app, publisher, 'posts', 'quartz-posts', [a1, a2])
      yield* collect(app, partner, 'posts', 'basalt-posts', [b1, b2])

      const quartzGallery = yield* gallery(app, publisher)
      const basaltGallery = yield* gallery(app, partner)
      const tileA1 = tileFor(quartzGallery, a1)
      const tileA2 = tileFor(quartzGallery, a2)
      const tileB1 = tileFor(basaltGallery, b1)
      const tileB2 = tileFor(basaltGallery, b2)
      expect(new Set([tileA1.id, tileA2.id, tileB1.id, tileB2.id]).size).toBe(4)
      expect(ids(quartzGallery)).toEqual([tileA1.id, tileA2.id, tileB1.id, tileB2.id].sort())
      expect(ids(basaltGallery)).toEqual([tileA2.id, tileB1.id, tileB2.id].sort())
      expect((yield* browse(app, publisher, 'tags', { itemId: tileA1.id })).rows).toEqual([])
      expect((yield* browse(app, partner, 'tags', { itemId: tileA2.id })).rows).toEqual([
        association(basalt.handle, 'file')
      ])
      for (const { id } of [tileB1, tileB2]) {
        expect((yield* browse(app, publisher, 'tags', { itemId: id })).rows).toEqual([
          association(quartz.handle, 'post')
        ])
        expect((yield* browse(app, publisher, 'posts', { itemId: id })).rows).toEqual([
          expect.objectContaining({
            account: basalt.handle,
            url: b1.metadata.page
          })
        ])
      }
      for (const account of [publisher, partner, mentioned]) {
        expect((yield* gallery(app, account, { confirmed: true })).rows).toEqual([])
      }
      expect(yield* app.directory.resolve([profileUrl(quartz), profileUrl(basalt)])).toEqual([
        expect.objectContaining({
          accountId: publisher.accountId,
          owner: expect.objectContaining({ id: publisher.partyId })
        }),
        expect.objectContaining({
          accountId: partner.accountId,
          owner: expect.objectContaining({ id: partner.partyId })
        })
      ])
    })
)

it.effect(
  'fills a missing carousel position and source check without replacing the original member',
  () =>
    Effect.gen(function* () {
      const { app, member, publisher, file } = yield* fixture()
      const photo = member('FixtureRepeat', 2, quartz, { embedding: 'exif' })
      const partial = { ...photo.metadata, ordinal: null, embedding: 'failed' }
      const report = Effect.fnUntraced(function* (taskId, metadata) {
        yield* app.evidence.stage(
          {
            taskId,
            createdAt: 1,
            attemptId: `${taskId}-attempt`,
            members: [{ path: photo.path, stamp: photo.stamp, metadata: JSON.stringify(metadata) }]
          },
          photo.savedAt
        )
        yield* app.evidence.ingest([
          {
            stamp: photo.stamp,
            digest: photo.sha256,
            source: {
              profile: { site: 'instagram', account: quartz.handle, url: profileUrl(quartz) },
              listing: 'posts',
              member: photo.metadata.member,
              post: photo.metadata.post,
              path: photo.path,
              savedAt: photo.savedAt,
              taskId,
              reason: 'task-output',
              uncertain: false
            }
          }
        ])
      })
      yield* report('first', partial)
      const saved = () => readRows(file, 'SELECT id,ordinal,embedding FROM social_member')
      const [original] = saved()
      expect(original).toMatchObject({ ordinal: null, embedding: 'failed' })
      yield* collect(app, publisher, 'posts', 'verified', [photo])
      yield* report('later', partial)
      expect(saved()).toEqual([{ id: original.id, ordinal: 2, embedding: 'exif' }])
      expect(provenance(file, photo.metadata.post)).toHaveLength(3)
      expect((yield* gallery(app, publisher)).rows).toHaveLength(1)
      const nodes = readRows(
        file,
        "SELECT node FROM party_graph WHERE json_extract(node,'$.type[0]')='vb:PostMember'"
      )
      expect(nodes.map(({ node }) => JSON.parse(node))).toMatchObject([
        { ordinal: 2, embedding: 'exif' }
      ])
    })
)

for (const order of ['author first', 'author last']) {
  it.effect(`shares a post's publisher with a partial Tagged member, ${order}`, () =>
    Effect.gen(function* () {
      const { app, member, publisher, partner, storage, open, file } = yield* fixture()
      const missing = member('FixturePartial', 1, { handle: null, native: null })
      const exact = member('FixturePartial', 2, quartz, { fileTags: [basalt] })
      const entries = order === 'author first' ? [exact, missing] : [missing, exact]
      yield* collect(app, partner, 'tagged', 'partial', entries)
      const page = yield* gallery(app, publisher)
      const first = tileFor(page, missing)
      const second = tileFor(page, exact)
      expect(ids(page)).toEqual([first.id, second.id].sort())
      expect(ids(yield* gallery(app, partner))).toEqual([second.id])

      // Reproduce the v5 omission and retain an existing operator correction
      // while upgrading the same on-disk library.
      yield* app.db.write(
        Effect.gen(function* () {
          yield* app.db.exec(
            "DELETE FROM observation WHERE reason='collection-publisher' AND member='1'"
          )
          yield* app.db.exec(
            "UPDATE observation SET state='dismissed',version=2 WHERE reason='collection-publisher' AND member='2'"
          )
          yield* app.db.exec('DROP VIEW party_graph')
          yield* app.db.exec('ALTER TABLE account DROP COLUMN standing')
          yield* app.db.exec('DROP TABLE download_item')
          yield* app.db.exec('DROP TABLE download_batch')
          yield* beforePostCounts(app.db)
          yield* app.db.exec('ALTER TABLE mapped_post DROP COLUMN media')
          yield* app.db.exec('DROP TRIGGER health_forget')
          yield* app.db.exec('DROP TABLE health_scan')
          yield* app.db.exec('DROP TABLE health_probe')
          yield* app.db.exec('DROP TABLE party_portrait')
          yield* app.db.exec('DROP TABLE mapped_member')
          yield* app.db.exec('DROP TABLE account_picture')
          yield* app.db.exec('DROP TABLE party_portrait_removed')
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
            yield* app.db.exec(`DROP TABLE ${table}`)
          }
          yield* app.db.exec('DROP TABLE party_website')
          yield* app.db.exec('DROP TABLE account_gap')
          yield* app.db.exec('DROP TABLE forgotten_file')
          yield* app.db.exec('DROP INDEX occurrence_gone')
          yield* app.db.exec('DROP TABLE correction_name')
          yield* app.db.exec('DROP TABLE correction_post')
          yield* app.db.exec('ALTER TABLE library DROP COLUMN unattributed')
          yield* app.db.exec('ALTER TABLE pending_gap DROP COLUMN unreadable')
          yield* beforeDiscovery(app.db)
          yield* app.db.exec('PRAGMA user_version=5')
          yield* app.db.advance()
        })
      )
      // Check the old gallery directly. The current tile query needs post data that v5 lacked.
      expect(
        readRows(
          file,
          'SELECT item_id FROM gallery WHERE party_id=? AND excluded=0',
          publisher.partyId
        )
      ).toEqual([])
      yield* app.db.exec('DROP TABLE party_item')
      yield* app.db.exec('DROP TABLE party_link')
      storage.close()
      const restored = yield* open()
      expect(ids(yield* gallery(restored, publisher))).toEqual([first.id])
      expect(ids(yield* gallery(restored, partner))).toEqual([second.id])
      expect(
        readRows(
          file,
          "SELECT member,state FROM observation WHERE reason='collection-publisher' ORDER BY member"
        )
      ).toEqual([
        { member: '1', state: 'supported' },
        { member: '2', state: 'dismissed' }
      ])
      expect(readRows(file, 'SELECT count(*) n FROM appearance')).toEqual([{ n: 0 }])
    })
  )
}

it.effect(
  'refines tagged discovery and whole-post evidence to the exact member while retaining both sources',
  () =>
    Effect.gen(function* () {
      const { app, file, member, publisher, partner } = yield* fixture()
      const first = member('FixtureRefine', 1, quartz, { postTags: [basalt] })
      const second = member('FixtureRefine', 2, quartz)
      const discovered = yield* collect(app, partner, 'tagged', 'discovered', [first, second])
      const before = yield* gallery(app, publisher)
      const one = tileFor(before, first).id
      const two = tileFor(before, second).id
      expect(ids(yield* gallery(app, partner))).toEqual([one, two].sort())
      expect((yield* browse(app, partner, 'tags', { itemId: one })).rows).toEqual([
        association(basalt.handle, 'post')
      ])

      const refined = yield* collect(app, publisher, 'posts', 'refined', [
        first,
        { ...second, metadata: { ...second.metadata, fileTags: [basalt] } }
      ])
      expect(ids(yield* gallery(app, publisher))).toEqual([one, two].sort())
      expect(ids(yield* gallery(app, partner))).toEqual([two])
      expect((yield* browse(app, publisher, 'tags', { itemId: one })).rows).toEqual([])
      expect((yield* browse(app, partner, 'tags', { itemId: two })).rows).toEqual([
        association(basalt.handle, 'file')
      ])

      for (const index of ['1', '2']) {
        expect(provenance(file, first.metadata.post).filter((row) => row.member === index)).toEqual(
          [
            {
              member: index,
              page: first.metadata.page,
              publisher: quartz.handle,
              publisherAccount: publisher.accountId,
              selectedAccount: publisher.accountId,
              listing: 'posts',
              runId: refined.id
            },
            {
              member: index,
              page: first.metadata.page,
              publisher: quartz.handle,
              publisherAccount: publisher.accountId,
              selectedAccount: partner.accountId,
              listing: 'tagged',
              runId: discovered.id
            }
          ]
        )
      }
      expect(
        readRows(file, 'SELECT scope,superseded FROM social_tag ORDER BY scope,superseded')
      ).toEqual([
        { scope: 'file', superseded: 0 },
        { scope: 'listing', superseded: 1 },
        { scope: 'post', superseded: 1 },
        { scope: 'post', superseded: 1 }
      ])
    })
)

it.effect('keeps tagged receipts when a recycled name still identifies the former actor', () =>
  Effect.gen(function* () {
    const { app, file, member, publisher, partner, mentioned } = yield* fixture()
    const original = member('Original', 1, quartz)
    yield* collect(app, partner, 'tagged', 'original', [original])
    const change = Effect.fnUntraced(function* (draft) {
      const preview = yield* app.directory.preview(client, draft)
      yield* app.directory.apply(client, preview.token)
    })
    yield* change({ ...partner, action: 'retire' })
    const url = profileUrl(basalt)
    yield* change({ partyId: mentioned.partyId, action: 'link', urls: [url] })
    const [{ accountId }] = yield* app.directory.resolve([url])
    const fresh = { partyId: mentioned.partyId, accountId }
    const first = member('NewListing', 1, quartz)
    yield* collect(app, fresh, 'tagged', 'recycled', [first])
    const second = member('NewReceipt', 1, quartz)
    yield* collect(app, publisher, 'posts', 'published', [second])
    const receipt = {
      stamp: second.stamp,
      digest: second.sha256,
      source: {
        profile: { site: 'instagram', account: basalt.handle, url },
        listing: 'tagged',
        member: '1',
        post: second.metadata.post,
        path: second.path,
        savedAt: second.savedAt,
        taskId: 'new-tagged',
        reason: 'listing-discovery:task-output',
        uncertain: false
      }
    }
    yield* app.evidence.ingest([receipt, receipt])
    const saved = yield* gallery(app, publisher)
    expect(ids(yield* gallery(app, fresh))).toEqual(
      [tileFor(saved, first).id, tileFor(saved, second).id].sort()
    )
    expect(ids(yield* gallery(app, partner))).toEqual([tileFor(saved, original).id])
    expect(
      readRows(
        file,
        'SELECT account_id FROM social_actor WHERE locator=?',
        `handle:${basalt.handle}`
      )
    ).toEqual([{ account_id: partner.accountId }])
  })
)

it.effect('keeps a refined Tagged listing narrow through legacy replay, forget and restore', () =>
  Effect.gen(function* () {
    const { app, file, storage, open, member, publisher, partner } = yield* fixture()
    const one = member('TaggedRefinement', 1, quartz, { postTags: [basalt] })
    const two = member('TaggedRefinement', 2, quartz, { fileTags: [basalt] })
    const legacy = {
      stamp: one.stamp,
      digest: one.sha256,
      source: {
        profile: { site: 'instagram', account: basalt.handle, url: profileUrl(basalt) },
        listing: 'tagged',
        member: '1',
        post: one.metadata.post,
        path: one.path,
        savedAt: one.savedAt,
        taskId: 'old-tagged',
        reason: 'listing-discovery:task-output',
        uncertain: false
      }
    }
    yield* app.evidence.ingest([legacy])
    expect((yield* gallery(app, partner)).rows).toHaveLength(1)
    yield* collect(app, publisher, 'posts', 'new-posts', [one, two])
    yield* app.evidence.ingest([legacy, legacy])
    const saved = yield* gallery(app, publisher)
    const precise = tileFor(saved, two)
    expect(ids(yield* gallery(app, partner))).toEqual([precise.id])
    expect(
      provenance(file, one.metadata.post).filter((row) => row.listing === 'tagged')
    ).toHaveLength(1)
    const forget = yield* app.library.previewForget(client, {
      partyId: publisher.partyId,
      itemId: precise.id,
      version: precise.version
    })
    yield* app.recovery.forget(client, forget.token)
    yield* storage.restore()
    const reopened = yield* open()
    yield* reopened.evidence.ingest([legacy])
    yield* collect(reopened, partner, 'tagged', 'repeated-broad', [one])
    expect((yield* gallery(reopened, partner)).rows).toEqual([])
    expect(ids(yield* gallery(reopened, publisher))).toEqual([tileFor(saved, one).id])
    const tags = readRows(
      file,
      "SELECT node FROM party_graph WHERE json_extract(node,'$.type[0]')='vb:TagObservation'"
    ).map(({ node }) => JSON.parse(node))
    expect(tags.length).toBeGreaterThanOrEqual(2)
    expect(tags.every((row) => row.superseded === true && row.scope !== 'file')).toBe(true)
    expect(
      readRows(file, 'SELECT count(*) n FROM party_graph WHERE instr(node,?)>0', two.sha256)
    ).toEqual([{ n: 0 }])
  })
)

it.live('tracks truncated reports only for their original completion and never in a backup', () =>
  Effect.gen(function* () {
    const { app, root, files, file, storage, snapshot, open, member } = yield* fixture()
    const image = member('Limited', 1, quartz, { expected: 1 })
    const task = {
      id: 'limited',
      createdAt: 10,
      enteredStatusAt: 50,
      status: 'completed',
      input: { kind: 'video', url: image.metadata.page },
      output: { filePath: image.path }
    }
    const queue = {
      get: () => task,
      list: () => ({ tasks: [task], nextCursor: null }),
      subscription: () => null
    }
    const report = {
      taskId: task.id,
      attemptId: 'limit',
      createdAt: task.createdAt,
      partial: true,
      members: [{ path: image.path, stamp: image.stamp, metadata: JSON.stringify(image.metadata) }]
    }
    yield* app.evidence.stage(report, task.enteredStatusAt)
    yield* storage.backup
    expect(readRows(snapshot, 'SELECT * FROM pending_gap')).toEqual([])
    yield* storage.restore(
      (id, created, completed) => id === task.id && created === 10 && completed === 50
    )
    const reopened = yield* open()
    const scan = () => scanLibrary({ services: reopened, userData: root, queue, files })
    yield* scan()
    expect(readRows(file, 'SELECT partial FROM library')).toEqual([{ partial: 1 }])
    expect(readRows(file, 'SELECT count(*) n FROM pending_member')).toEqual([{ n: 0 }])
    expect(readRows(file, 'SELECT task_id FROM pending_gap')).toEqual([{ task_id: task.id }])
    task.enteredStatusAt++
    yield* scan()
    expect(readRows(file, 'SELECT * FROM pending_gap')).toEqual([])
    expect(readRows(file, 'SELECT partial FROM library')).toEqual([{ partial: 0 }])
    expect(readRows(file, 'SELECT count(*) n FROM content')).toEqual([{ n: 1 }])
  })
)

it.effect(
  'searches caption text, hashtags and mentions without adding gallery membership or appearances',
  () =>
    Effect.gen(function* () {
      const { app, file, member, publisher, partner, mentioned } = yield* fixture()
      const caption = 'Synthetic prism reference for @fixture_mica and @fixture_visitor.'
      const searchable = member('FixtureSearch', 1, quartz, {
        caption,
        hashtags: ['#fixtureSpectrum']
      })
      const control = member('FixtureSearchControl', 1, quartz, {
        caption: 'Plain swatch.'
      })
      yield* collect(app, publisher, 'posts', 'searchable', [searchable, control])
      const tile = tileFor(yield* gallery(app, publisher), searchable)
      for (const search of ['  PRISM  ', '#fixturespectrum', '@fixture_mica', '@fixture_visitor']) {
        expect(ids(yield* gallery(app, publisher, { search }))).toEqual([tile.id])
        expect((yield* browse(app, publisher, 'posts', { itemId: tile.id, search })).rows).toEqual([
          expect.objectContaining({
            kind: 'caption',
            text: caption,
            url: searchable.metadata.page
          })
        ])
        expect((yield* gallery(app, mentioned, { search })).rows).toEqual([])
      }
      expect((yield* gallery(app, mentioned)).rows).toEqual([])
      expect((yield* gallery(app, partner)).rows).toEqual([])
      expect((yield* gallery(app, publisher, { confirmed: true })).rows).toEqual([])
      expect(readRows(file, 'SELECT count(*) AS n FROM appearance')).toEqual([{ n: 0 }])
      expect(readRows(file, 'SELECT count(*) AS n FROM party')).toEqual([{ n: 3 }])
      expect(readRows(file, 'SELECT count(*) AS n FROM account')).toEqual([{ n: 3 }])
    })
)

it.effect('retains explicit comments, reply parents, and dated directional list runs', () =>
  Effect.gen(function* () {
    const { app, file, member, publisher, partner, mentioned } = yield* fixture()
    const saved = member('FixtureThread', 1, quartz, { commentCount: 24 })
    yield* collect(app, publisher, 'posts', 'thread-media', [saved])
    const { id: itemId } = tileFor(yield* gallery(app, publisher), saved)
    expect((yield* browse(app, publisher, 'comments', { itemId })).rows).toEqual([])

    const comments = yield* start(app, publisher, 'comments', 'thread-comments')
    expect(comments.posts).toEqual([saved.metadata.post])
    const post = saved.metadata.post
    const parent = {
      type: 'comment',
      post,
      id: '501',
      parent: null,
      author: visitor,
      text: 'Synthetic note for @fixture_mica #fixtureThread.',
      publishedAt: observedAt - 100
    }
    const reply = {
      type: 'comment',
      post,
      id: '502',
      parent: '501',
      author: quartz,
      text: 'Acknowledged synthetic note.',
      publishedAt: observedAt - 50
    }
    yield* app.collections.receive(comments, decodeEvent(parent), observedAt + 10)
    yield* app.collections.receive(comments, decodeEvent(reply), observedAt + 20)
    yield* app.collections.receive(
      comments,
      decodeEvent({
        type: 'comments',
        post,
        count: 2,
        status: 'partial',
        reason: 'reply_depth'
      })
    )
    yield* end(app, comments)
    expect((yield* browse(app, publisher, 'comments', { itemId })).rows).toEqual([
      expect.objectContaining({
        text: reply.text,
        parent: '501',
        account: quartz.handle,
        observedAt: observedAt + 20
      }),
      expect.objectContaining({
        text: parent.text,
        parent: null,
        account: visitor.handle,
        observedAt: observedAt + 10
      })
    ])
    expect(ids(yield* gallery(app, publisher, { search: '#fixturethread' }))).toEqual([itemId])
    expect(ids(yield* gallery(app, publisher, { search: '@fixture_mica' }))).toEqual([itemId])
    expect(
      readRows(
        file,
        `SELECT p.comment_count advertised,c.count retrieved,c.status,c.reason
      FROM social_comment_state c JOIN social_post p ON p.id=c.post_id`
      )
    ).toEqual([
      {
        advertised: 24,
        retrieved: 2,
        status: 'partial',
        reason: 'reply_depth'
      }
    ])
    expect(
      readRows(
        file,
        `SELECT n.native,n.parent,a.native actor FROM social_comment n
      JOIN social_actor a ON a.id=n.author_id ORDER BY n.native`
      )
    ).toEqual([
      { native: '501', parent: null, actor: visitor.native },
      { native: '502', parent: '501', actor: quartz.native }
    ])

    const incoming = yield* start(app, publisher, 'followers', 'incoming')
    yield* app.collections.receive(incoming, { type: 'follow', account: visitor }, observedAt + 30)
    yield* end(app, incoming)
    const outgoing = yield* start(app, publisher, 'following', 'outgoing')
    yield* app.collections.receive(outgoing, { type: 'follow', account: basalt }, observedAt + 40)
    yield* end(app, outgoing)
    const later = yield* start(app, publisher, 'followers', 'later-incoming')
    yield* app.collections.receive(later, { type: 'follow', account: visitor }, observedAt + 50)
    yield* end(app, later)
    const empty = yield* start(app, partner, 'following', 'empty-outgoing')
    yield* end(app, empty)
    expect((yield* browse(app, publisher, 'followers')).rows).toEqual([
      expect.objectContaining({
        account: visitor.handle,
        text: quartz.handle,
        kind: 'followers',
        observedAt: observedAt + 50
      }),
      expect.objectContaining({
        account: visitor.handle,
        text: quartz.handle,
        kind: 'followers',
        observedAt: observedAt + 30
      })
    ])
    expect((yield* browse(app, publisher, 'following')).rows).toEqual([
      expect.objectContaining({
        account: basalt.handle,
        text: quartz.handle,
        kind: 'following',
        observedAt: observedAt + 40
      })
    ])
    expect((yield* browse(app, partner, 'followers')).rows).toEqual([])
    expect((yield* browse(app, partner, 'following')).rows).toEqual([])
    const history = yield* app.collections.history(client, {
      partyId: publisher.partyId
    })
    expect(
      history.rows.map(({ id, status, count, reason }) => ({
        id,
        status,
        count,
        reason
      }))
    ).toEqual(
      expect.arrayContaining([
        {
          id: comments.id,
          status: 'partial',
          count: 2,
          reason: 'reply_depth'
        },
        ...[incoming, outgoing, later].map(({ id }) => ({
          id,
          status: 'observed',
          count: 1,
          reason: null
        }))
      ])
    )
    expect((yield* app.collections.history(client, { partyId: partner.partyId })).rows).toEqual([
      expect.objectContaining({
        id: empty.id,
        status: 'unavailable',
        count: 0,
        reason: 'no_results'
      })
    ])
    expect((yield* gallery(app, mentioned)).rows).toEqual([])
    expect((yield* gallery(app, partner)).rows).toEqual([])
    expect((yield* gallery(app, publisher, { confirmed: true })).rows).toEqual([])
    expect(readRows(file, 'SELECT count(*) AS n FROM party')).toEqual([{ n: 3 }])
    expect(readRows(file, 'SELECT count(*) AS n FROM account')).toEqual([{ n: 3 }])
  })
)

it.live('promotes ordinary carousel metadata only from the exact staged completion', () =>
  Effect.gen(function* () {
    const { app, root, file, files, member, publisher, partner } = yield* fixture()
    const primary = member('FixtureOrdinary', 1, quartz)
    const extra = member('FixtureOrdinary', 2, quartz, {
      caption: 'Synthetic staged caption.',
      fileTags: [basalt]
    })
    const task = {
      id: 'ordinary-gallery',
      createdAt: 10,
      enteredStatusAt: 30,
      status: 'completed',
      input: {
        kind: 'instagram-profile-category',
        url: primary.metadata.page,
        options: {
          sourceContext: {
            version: 1,
            site: 'instagram',
            account: profileUrl(quartz),
            listing: 'posts',
            post: primary.metadata.page
          }
        }
      },
      output: { filePath: primary.path, fileCount: 2 }
    }
    const queue = {
      get: (id) => (id === task.id ? task : undefined),
      list: () => ({ tasks: [task], nextCursor: null }),
      subscription: () => null
    }
    const scan = () => scanLibrary({ services: app, files, userData: root, queue })
    const report = {
      taskId: task.id,
      createdAt: task.createdAt,
      attemptId: 'stale-attempt',
      members: [
        {
          path: extra.path,
          stamp: extra.stamp,
          metadata: JSON.stringify({
            ...extra.metadata,
            downloadUrl: 'https://media.invalid/post?expires=123',
            author: { ...extra.metadata.author, extra: 'transient' }
          })
        }
      ]
    }
    yield* app.evidence.stage(report, 20)
    const staged = readRows(file, 'SELECT metadata FROM pending_social')
    expect(staged).toHaveLength(1)
    expect(JSON.parse(staged[0].metadata)).toEqual(extra.metadata)
    expect((yield* gallery(app, publisher)).rows).toEqual([])
    yield* scan()
    expect((yield* gallery(app, publisher)).rows.map(({ path }) => path)).toEqual([primary.path])
    expect((yield* gallery(app, partner)).rows).toEqual([])
    expect(readRows(file, 'SELECT count(*) AS n FROM pending_social')).toEqual([{ n: 0 }])
    expect(readRows(file, 'SELECT count(*) AS n FROM social_post')).toEqual([{ n: 0 }])

    yield* app.evidence.stage({ ...report, attemptId: 'exact-attempt' }, task.enteredStatusAt)
    expect((yield* gallery(app, partner)).rows).toEqual([])
    yield* scan()
    const saved = yield* gallery(app, publisher)
    const tile = tileFor(saved, extra)
    expect(saved.rows).toHaveLength(2)
    expect(ids(yield* gallery(app, partner))).toEqual([tile.id])
    expect((yield* browse(app, partner, 'posts', { itemId: tile.id })).rows).toEqual([
      expect.objectContaining({
        text: extra.metadata.caption,
        account: quartz.handle,
        url: extra.metadata.page
      })
    ])
    expect((yield* browse(app, partner, 'tags', { itemId: tile.id })).rows).toEqual([
      association(basalt.handle, 'file')
    ])
    expect(readRows(file, 'SELECT count(*) AS n FROM pending_social')).toEqual([{ n: 0 }])
    const promoted = yield* app.evidence.promoted(task.id, task.createdAt, task.enteredStatusAt)
    expect(promoted.map(({ itemId, path }) => ({ itemId, path }))).toEqual([
      { itemId: tile.id, path: extra.path }
    ])
    yield* scan()
    expect(ids(yield* gallery(app, partner))).toEqual([tile.id])
    expect(provenance(file, extra.metadata.post)).toHaveLength(1)
  })
)

it.effect(
  'forgets unreferenced tag and comment authors while preserving independent follow and account evidence',
  () =>
    Effect.gen(function* () {
      const { app, file, snapshot, storage, open, member, publisher, partner } = yield* fixture()
      const onlyTag = actor('fixture_only_tag', '800')
      const onlyComment = actor('fixture_only_comment', '801')
      const item = member('OnlySource', 1, quartz, {
        expected: 1,
        commentCount: 1,
        fileTags: [onlyTag, visitor, basalt]
      })
      yield* collect(app, publisher, 'posts', 'one-source', [item])
      const comments = yield* start(app, publisher, 'comments', 'one-comment')
      yield* app.collections.receive(
        comments,
        decodeEvent({
          type: 'comment',
          post: item.metadata.post,
          id: '810',
          parent: null,
          author: onlyComment,
          text: 'Synthetic one-time text.',
          publishedAt: null
        })
      )
      yield* end(app, comments)
      const follows = yield* start(app, publisher, 'followers', 'independent-follow')
      yield* app.collections.receive(follows, { type: 'follow', account: visitor }, observedAt + 10)
      yield* end(app, follows)
      expect(
        readRows(file, "SELECT handle FROM social_actor WHERE native IN ('800','801')")
      ).toHaveLength(2)
      const accounts = readRows(file, 'SELECT id FROM account WHERE handle=?', onlyTag.handle)
      expect(accounts).toHaveLength(1)
      const request = {
        partyId: partner.partyId,
        requestId: 'saved-before-forget',
        accountIds: [accounts[0].id],
        urls: []
      }
      const run = yield* app.directory.discovery.discover(client, request)
      const saved = tileFor(yield* gallery(app, partner), item)
      const draft = yield* app.library.previewForget(client, {
        partyId: partner.partyId,
        itemId: saved.id,
        version: saved.version
      })
      yield* app.recovery.forget(client, draft.token)
      yield* storage.restore()
      const restored = yield* open()
      const metadata = yield* restored.db.metadata
      const discovery = restored.directory.discovery
      expect(yield* discovery.discover(client, request)).toEqual(run)
      expect(
        yield* Effect.flip(discovery.discover(client, { ...request, urls: ['https://x.com/new'] }))
      ).toMatchObject({ code: 'conflict' })
      expect(yield* restored.db.metadata).toEqual(metadata)
      expect(yield* restored.db.number('SELECT count(*) n FROM discovery_evidence')).toBe(1)
      const batch = yield* discovery.review(client, {
        partyId: partner.partyId,
        view: 'run',
        runId: run.id
      })
      expect(batch.rows).toMatchObject([{ problem: 'changed', savedId: accounts[0].id }])
      expect(
        yield* Effect.flip(
          discovery.preview(client, {
            partyId: partner.partyId,
            action: 'accept',
            selection: [batch.rows[0].candidate]
          })
        )
      ).toMatchObject({ code: 'conflict' })
      for (const library of [file, snapshot]) {
        expect(
          readRows(library, "SELECT handle FROM social_actor WHERE native IN ('800','801')")
        ).toEqual([])
        expect(readRows(library, 'SELECT id FROM account WHERE handle=?', onlyTag.handle)).toEqual(
          []
        )
        expect(
          readRows(library, 'SELECT handle FROM social_actor WHERE native=?', visitor.native)
        ).toEqual([{ handle: visitor.handle }])
        expect(readRows(library, 'SELECT count(*) n FROM social_comment')).toEqual([{ n: 0 }])
        expect(readRows(library, 'SELECT count(*) n FROM claim')).toEqual([{ n: 3 }])
        expect(readRows(library, 'PRAGMA foreign_key_check')).toEqual([])
      }
      expect((yield* browse(restored, publisher, 'followers')).rows).toHaveLength(1)
      expect((yield* gallery(restored, partner)).rows).toEqual([])
    })
)

it.effect(
  'forgets one member, retains shared evidence, and restores the ignore guard from backup',
  () =>
    Effect.gen(function* () {
      const { app, root, file, snapshot, storage, open, member, publisher, partner, mentioned } =
        yield* fixture()
      const first = member('FixtureShared', 1, quartz, {
        fileTags: [mica],
        postTags: [basalt]
      })
      const second = member('FixtureShared', 2, quartz, {
        caption: 'Synthetic shared caption.',
        commentCount: 1
      })
      yield* collect(app, publisher, 'posts', 'shared', [first, second])
      const comments = yield* start(app, publisher, 'comments', 'shared-comments')
      yield* app.collections.receive(
        comments,
        decodeEvent({
          type: 'comment',
          post: second.metadata.post,
          id: '601',
          parent: null,
          author: visitor,
          text: 'Synthetic shared comment.',
          publishedAt: null
        })
      )
      yield* end(app, comments)

      const before = yield* gallery(app, publisher)
      const gone = tileFor(before, first)
      const survivor = tileFor(before, second)
      expect(ids(yield* gallery(app, partner))).toEqual([gone.id, survivor.id].sort())
      expect(ids(yield* gallery(app, mentioned))).toEqual([gone.id])
      yield* storage.backup
      expect(provenance(snapshot, first.metadata.post).map(({ member }) => member)).toEqual([
        '1',
        '2'
      ])
      const preview = yield* app.library.previewForget(client, {
        partyId: publisher.partyId,
        itemId: gone.id,
        version: gone.version
      })
      expect(preview.token).toBeTypeOf('string')
      yield* app.recovery.forget(client, preview.token)
      expect(sha256(readFileSync(first.path))).toBe(first.sha256)
      expect(readRows(snapshot, 'SELECT sha FROM ignored')).toEqual([{ sha: first.sha256 }])
      expect(provenance(snapshot, first.metadata.post).map(({ member }) => member)).toEqual(['2'])

      storage.close()
      renameSync(file, join(root, 'before-restore.db'))
      yield* storage.restore()
      const restored = yield* open()
      expect(ids(yield* gallery(restored, publisher))).toEqual([survivor.id])
      expect(ids(yield* gallery(restored, partner))).toEqual([survivor.id])
      expect((yield* gallery(restored, mentioned)).rows).toEqual([])
      expect((yield* browse(restored, partner, 'posts', { itemId: gone.id })).rows).toEqual([])
      expect((yield* browse(restored, partner, 'posts', { itemId: survivor.id })).rows).toEqual([
        expect.objectContaining({
          text: second.metadata.caption,
          account: quartz.handle,
          url: second.metadata.page
        })
      ])
      expect((yield* browse(restored, partner, 'comments', { itemId: survivor.id })).rows).toEqual([
        expect.objectContaining({ text: 'Synthetic shared comment.' })
      ])
      expect((yield* browse(restored, partner, 'tags', { itemId: survivor.id })).rows).toEqual([
        association(basalt.handle, 'post')
      ])
      expect((yield* restored.recovery.list(client, {})).rows).toEqual([
        expect.objectContaining({ prefix: first.sha256.slice(0, 12) })
      ])

      const retry = yield* collect(restored, publisher, 'posts', 'ignored-retry', [first])
      expect(
        (yield* restored.collections.history(client, {
          partyId: publisher.partyId
        })).rows
      ).toContainEqual(
        expect.objectContaining({
          id: retry.id,
          status: 'unavailable',
          count: 0
        })
      )
      expect(yield* restored.evidence.location(first.path)).toBeUndefined()
      expect(ids(yield* gallery(restored, partner))).toEqual([survivor.id])
      expect(provenance(file, first.metadata.post).map(({ member }) => member)).toEqual(['2'])
      expect(readRows(file, 'SELECT scope FROM social_tag')).toEqual([{ scope: 'post' }])
    })
)

const follow = (n) =>
  decodeEvent({ type: 'follow', account: actor(`fixture_fan_${n}`, String(1000 + n)) })
const runOf = (file, { id }) =>
  readRows(file, 'SELECT count,status,reason FROM social_run WHERE id=?', id)[0]
const listed = (file, { id }) =>
  readRows(
    file,
    `SELECT a.handle FROM social_follow f JOIN social_actor a ON a.id=f.actor_id
     WHERE f.run_id=? ORDER BY f.observed`,
    id
  ).map(({ handle }) => handle)
const fans = (from, to) =>
  Array.from({ length: to - from }, (_, index) => `fixture_fan_${from + index}`)

it.live('saves a list in groups with one revision each and keeps its order', () =>
  Effect.gen(function* () {
    const { app, file, publisher } = yield* fixture()
    const job = yield* start(app, publisher, 'followers', 'grouped')
    const { revision } = yield* app.db.metadata
    for (let n = 0; n < 250; n++) {
      yield* app.collections.add(job, follow(n))
    }
    expect((yield* app.db.metadata).revision).toBe(revision + 2)
    // A crash now loses only the open group.
    expect(runOf(file, job)).toEqual({ count: 200, status: 'running', reason: null })
    yield* app.collections.flush
    expect(runOf(file, job)).toEqual({ count: 250, status: 'running', reason: null })
    yield* app.collections.flush
    expect((yield* app.db.metadata).revision).toBe(revision + 3)
    yield* app.collections.add(job, follow(250))
    yield* app.collections.add(job, { type: 'end', status: 'observed', reason: null })
    expect((yield* app.db.metadata).revision).toBe(revision + 5)
    expect(runOf(file, job)).toEqual({ count: 251, status: 'observed', reason: null })
    expect(listed(file, job)).toEqual(fans(0, 251))
  })
)

it.live('saves the open group before a cancel and before a failure', () =>
  Effect.gen(function* () {
    const { app, file, publisher } = yield* fixture()
    const cancelled = yield* start(app, publisher, 'followers', 'cancelled')
    for (let n = 0; n < 3; n++) {
      yield* app.collections.add(cancelled, follow(n))
    }
    yield* app.collections.cancel({ partyId: publisher.partyId, id: cancelled.id })
    expect(runOf(file, cancelled)).toEqual({ count: 3, status: 'cancelled', reason: null })
    // The reader can still deliver an entry before it stops. The next list must not get it.
    yield* app.collections.add(cancelled, follow(3))
    expect(yield* Effect.flip(app.collections.flush)).toMatchObject({ code: 'cancelled' })

    const failed = yield* start(app, publisher, 'followers', 'failed')
    yield* app.collections.add(failed, follow(4))
    yield* app.collections.failed(failed.id, 'reader')
    expect(runOf(file, failed)).toEqual({ count: 1, status: 'partial', reason: 'reader' })
    expect(listed(file, cancelled)).toEqual(fans(0, 3))
    expect(listed(file, failed)).toEqual(fans(4, 5))
  })
)

it.live('keeps a group that a locked database refused until the next listing starts', () =>
  Effect.gen(function* () {
    const { app, file, publisher } = yield* fixture()
    const job = yield* start(app, publisher, 'followers', 'locked')
    for (let n = 0; n < 3; n++) {
      yield* app.collections.add(job, follow(n))
    }
    const other = new Database(file)
    yield* Effect.gen(function* () {
      other.exec('BEGIN IMMEDIATE')
      yield* Effect.flip(app.collections.flush)
      yield* Effect.flip(app.collections.failed(job.id, 'reader'))
    }).pipe(Effect.ensuring(Effect.sync(() => other.close())))
    expect(listed(file, job)).toEqual([])
    yield* start(app, publisher, 'following', 'after')
    expect(listed(file, job)).toEqual(fans(0, 3))
  })
)

it.live('writes nothing of a group once its account is unlinked', () =>
  Effect.gen(function* () {
    const { app, file, publisher } = yield* fixture()
    const job = yield* start(app, publisher, 'followers', 'unlinked')
    yield* app.collections.add(job, follow(0))
    yield* app.db.exec('DELETE FROM claim WHERE account_id=?', publisher.accountId)
    expect(yield* Effect.flip(app.collections.flush)).toMatchObject({ code: 'cancelled' })
    expect(runOf(file, job).count).toBe(0)
    expect(listed(file, job)).toEqual([])
  })
)

// One test for each place of the bad entry. Together they write more than the time limit of one
// test allows on a busy drive.
for (const [seed, bad] of [undefined, 0, 57, 130].entries()) {
  it.live(`saves varied entries exactly as single writes did, bad entry: ${bad ?? 'none'}`, () =>
    Effect.gen(function* () {
      let state = seed + 5
      const next = (limit) => {
        state = (state * 48_271) % 2_147_483_647
        return state % limit
      }
      const post = 'FixtureMixed'
      const events = Array.from({ length: 160 }, (_, n) => {
        const kind = next(8)
        return decodeEvent(
          kind === 0
            ? {
                type: 'comments',
                post,
                count: n,
                status: next(2) ? 'observed' : 'partial',
                reason: next(2) ? 'reply_depth' : null
              }
            : {
                type: 'comment',
                post: n === bad ? 'NotSelected' : post,
                // Some comments arrive again with another text.
                id: String(500 + next(120)),
                parent: next(3) ? null : '501',
                author: actor(next(5) ? `fixture_fan_${next(30)}` : null, null),
                text: `Synthetic note ${n}`,
                publishedAt: next(2) ? observedAt + n : null
              }
        )
      })
      if (bad !== undefined) {
        events[bad] = decodeEvent({
          type: 'comment',
          post: 'NotSelected',
          id: '1',
          parent: null,
          author: visitor,
          text: '',
          publishedAt: null
        })
      }
      const run = Effect.fnUntraced(function* (write) {
        const { app, file, member, publisher } = yield* fixture()
        yield* collect(app, publisher, 'posts', 'media', [member(post, 1, quartz)])
        const job = yield* start(app, publisher, 'comments', 'mixed')
        const error = yield* Effect.gen(function* () {
          for (const event of events) {
            yield* app.collections[write](job, event)
          }
          yield* app.collections[write](job, { type: 'end', status: 'observed', reason: null })
        }).pipe(
          Effect.as(null),
          Effect.catch((failure) =>
            Effect.as(app.collections.failed(job.id, 'reader'), failure.code)
          )
        )
        return {
          error,
          run: runOf(file, job),
          comments: readRows(
            file,
            `SELECT c.native,c.parent,c.text,c.published,a.locator FROM social_comment c
             LEFT JOIN social_actor a ON a.id=c.author_id ORDER BY c.native`
          ),
          states: readRows(file, 'SELECT status,reason,count FROM social_comment_state'),
          actors: readRows(
            file,
            'SELECT site,locator,handle,native,account_id IS NULL free FROM social_actor ORDER BY rowid'
          )
        }
      }, Effect.scoped)
      const single = yield* run('receive')
      expect(yield* run('add')).toEqual(single)
      expect(single.error).toBe(bad === undefined ? null : 'invalid')
      expect(single.run.count).toBe(
        events.slice(0, bad).filter(({ type }) => type === 'comment').length
      )
    })
  )
}
