import { createHash } from 'node:crypto'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it } from '@effect/vitest'
import * as Effect from 'effect/Effect'
import * as S from 'effect/Schema'
import * as Stream from 'effect/Stream'
import * as TestClock from 'effect/testing/TestClock'
import { makeFaceDriver } from '../../src/main/lib/legacy/PartyFaces.driver.js'
import { makePartyStorage } from '../../src/main/lib/legacy/PartyStorage.driver.js'
import { curationSource } from '../../src/main/lib/parties/PartyCuration.js'
import { PartyCurationSource } from '../../src/main/lib/parties/PartyCuration.service.js'
import {
  FaceProblem,
  faceCommand,
  faceMedia,
  processFaceJob,
  queueFaces
} from '../../src/main/lib/parties/PartyFaces.js'
import { scanLibrary } from '../../src/main/lib/parties/PartyScan.js'
import { makePartyServices } from '../../src/main/lib/parties/PartyServices.js'
import { FaceCommand, FaceMedia, FacePage } from '../../src/shared/PartyFaces.model.js'
import { beforeDiscovery, beforePartyUpdate } from './before-discovery.mjs'
import { beforeVisits } from './before-visits.mjs'

const detection = (index, seconds = 0) => ({
  score: 0.96,
  box: [0.2, 0.2, 0.5, 0.5],
  seconds,
  crop: 'ZmFjZQ==',
  embedding: Array.from({ length: 128 }, (_, n) => Number(n === index))
})
const driver = {
  url: (path) => `local:${path}`,
  detect: (job) =>
    job.kind === 'video'
      ? Stream.make(detection(0, 2), detection(0, 4500), detection(1, 18))
      : Stream.make(detection(0))
}
const inspect = () => Effect.succeed('stamp')
const fixture = Effect.fnUntraced(function* () {
  const root = mkdtempSync(join(tmpdir(), 'party-faces-'))
  const storage = makePartyStorage(root)
  yield* Effect.addFinalizer(() =>
    Effect.sync(() => {
      storage.close()
      rmSync(root, { recursive: true, force: true })
    })
  )
  const db = yield* storage.open
  yield* db.exec("INSERT INTO party VALUES('p','Guest','person','req')")
  yield* db.exec("INSERT INTO party VALUES('q','Channel','collective','req2')")
  for (const [id, kind] of [
    ['a', 'image'],
    ['b', 'video'],
    ['c', 'audio']
  ]) {
    yield* db.exec('INSERT INTO content(id,kind,sha) VALUES(?,?,?)', id, kind, id)
    yield* db.exec(
      "INSERT INTO occurrence(id,item_id,path,stamp,saved) VALUES(?,?,?,'stamp',0)",
      id,
      id,
      id
    )
  }
  yield* db.exec(
    "INSERT INTO occurrence(id,item_id,path,stamp,saved) VALUES('copy','b','copy','stamp',0)"
  )
  const command = (action, input) => faceCommand(db, { action, ...input })
  yield* TestClock.adjust(1000)
  yield* command('enable')
  yield* queueFaces(db)
  expect((yield* command('list')).pending).toBe(0)
  yield* command('scan')
  yield* queueFaces(db)
  expect((yield* command('list')).pending).toBe(2)
  const scan = processFaceJob(db, driver, inspect)
  yield* command('pause')
  expect(yield* scan).toBe(false)
  yield* command('resume')
  expect(yield* scan).toBe(true)
  expect(yield* scan).toBe(true)
  const page = yield* command('list')
  expect(page.completed).toBe(2)
  expect(page.total).toBe(4)
  const photo = page.rows.find((row) => row.itemId === 'a')
  const visits = page.rows.filter((row) => row.itemId === 'b' && row.groupId === photo.groupId)
  expect(visits.map((row) => row.seconds)).toEqual([2, 4500])
  return { db, command, photo, visits, scan, storage }
})

/** Correct a last supporting appearance the way the screen does: ask first, then choose for just those answers. */
const settle = Effect.fnUntraced(function* (command, input, decision) {
  const { code, answers } = yield* Effect.flip(command('correct', input))
  expect(code).toBe('conflict')
  yield* command('correct', { ...input, decision, answers })
})

it.effect(
  'keeps suggestions separate, confirms selected files and corrects the last support atomically',
  () =>
    Effect.gen(function* () {
      const { db, command, photo, visits } = yield* fixture()
      const ids = visits.map((row) => row.id)
      yield* command('assign', { ids: [photo.id], partyId: 'p' })
      expect((yield* command('list', { partyId: 'p' })).total).toBe(1)
      expect((yield* command('list', { partyId: 'p', unnamedOnly: true })).total).toBe(3)
      const answer = yield* command('approve', { ids: [photo.id], partyId: 'p' })
      expect(answer).toMatchObject({ completed: 2, pending: 0, rows: [] })
      const result = yield* command('list')
      expect(result.rows.filter((row) => row.suggested).map((row) => row.partyId)).toEqual([
        'p',
        'p'
      ])
      expect(yield* db.number('SELECT count(*) n FROM appearance')).toBe(0)
      yield* command('confirm', { ids, partyId: 'p' })
      expect(
        yield* db.number("SELECT count(*) n FROM gallery WHERE party_id='p' AND verdict='appears'")
      ).toBe(1)
      expect((yield* Effect.flip(command('correct', { ids }))).code).toBe('conflict')
      expect(yield* db.number('SELECT count(*) n FROM face_support')).toBe(2)
      yield* command('correct', { ids: [ids[0]] })
      yield* settle(command, { ids: [ids[1]] }, 'review')
      expect(yield* db.number('SELECT count(*) n FROM appearance')).toBe(0)
      expect(yield* db.number('SELECT count(*) n FROM gallery')).toBe(0)
    })
)

it.effect(
  'refuses groups as people, replays deep scans once, resolves media and clears only face data',
  () =>
    Effect.gen(function* () {
      const { db, command, photo, visits, scan } = yield* fixture()
      const ids = [visits[1].id]
      expect((yield* Effect.flip(command('assign', { ids, partyId: 'q' }))).code).toBe('missing')
      yield* command('confirm', { ids, partyId: 'p' })
      yield* command('deep', { ids })
      yield* scan
      expect((yield* command('list')).total).toBe(4)
      expect((yield* faceMedia(db, ids[0], driver, inspect)).seconds).toBe(4500)
      expect(
        (yield* Effect.flip(faceMedia(db, ids[0], driver, () => Effect.succeed('edited')))).code
      ).toBe('changed')
      yield* settle(command, { ids }, 'keep')
      yield* command('disable')
      expect((yield* command('list')).total).toBe(4)
      yield* db.exec('DELETE FROM content WHERE id=?', photo.itemId)
      expect((yield* command('list')).total).toBe(3)
      expect((yield* Effect.flip(command('delete'))).code).toBe('invalid')
      yield* command('delete', { confirmed: true })
      expect((yield* command('list')).total).toBe(0)
      expect(
        yield* db.number("SELECT count(*) n FROM appearance WHERE party_id='p' AND item_id='b'")
      ).toBe(1)
    })
)

it.effect(
  'discards partial inference, preserves prior deep-scan results and scrubs managed recovery copies',
  () =>
    Effect.gen(function* () {
      const { db, command, visits, storage } = yield* fixture()
      const ids = [visits[0].id]
      yield* command('approve', { ids, partyId: 'p' })
      yield* command('confirm', { ids, partyId: 'p' })
      yield* command('deep', { ids })
      const failed = {
        ...driver,
        detect: () =>
          Stream.concat(Stream.make(detection(0, 99)), Stream.fail({ code: 'unavailable' }))
      }
      yield* processFaceJob(db, failed, inspect)
      const after = yield* command('list')
      expect(after.failed).toBe(1)
      expect(after.total).toBe(4)
      expect(yield* db.number('SELECT count(*) n FROM face_sample')).toBe(4)
      yield* storage.backup
      yield* command('delete', { confirmed: true })
      yield* storage.restore()
      const reopened = yield* storage.open
      expect(yield* reopened.number('SELECT count(*) n FROM face_sample')).toBe(0)
      expect(yield* reopened.number('SELECT count(*) n FROM appearance')).toBe(1)
    })
)

const sample = process.env.VIDBEE_FACE_TEST_PHOTO
if (sample) {
  it.live('runs a permitted photo through the staged runtime and local review index', () =>
    Effect.gen(function* () {
      const root = mkdtempSync(join(tmpdir(), 'party-faces-real-'))
      const storage = makePartyStorage(root)
      yield* Effect.addFinalizer(() =>
        Effect.sync(() => {
          storage.close()
          rmSync(root, { recursive: true, force: true })
        })
      )
      const db = yield* storage.open
      const real = makeFaceDriver(
        join(import.meta.dirname, '../../../../scripts/face-recognition'),
        () => false
      )
      yield* db.exec("INSERT INTO content(id,kind,sha) VALUES('image','image','sample')")
      yield* db.exec(
        "INSERT INTO occurrence(id,item_id,path,stamp,saved) VALUES('path','image',?,'stamp',1)",
        sample
      )
      yield* faceCommand(db, { action: 'enable' })
      yield* faceCommand(db, { action: 'scan' })
      yield* queueFaces(db)
      yield* processFaceJob(db, real, inspect)
      const results = yield* faceCommand(db, { action: 'list' })
      expect(results.completed).toBe(1)
      expect(results.total).toBe(1)
      expect(results.rows[0].crop.length).toBeGreaterThan(100)
      expect(results.rows[0].partyId).toBeNull()
      expect(results.rows[0]).not.toHaveProperty('embedding')
    })
  )
}

it.effect('marks a face in its photo, and a confirmation changes the appearance only', () =>
  Effect.gen(function* () {
    const { db, command, photo, visits } = yield* fixture()
    yield* db.exec(
      "INSERT INTO account(id,site,handle,url) VALUES('maker','instagram','publisher','u')"
    )
    yield* db.exec(
      `INSERT INTO observation(id,occurrence_id,observed_id,account_id,listing,post,member,task_id,reason,state)
      VALUES('seen','a','maker','maker','posts','','','','','supported')`
    )
    const media = yield* faceMedia(db, photo.id, driver, inspect)
    expect(yield* S.decodeUnknownEffect(FaceMedia)(media)).toEqual({
      url: 'local:a',
      seconds: 0,
      kind: 'image',
      box: [0.2, 0.2, 0.5, 0.5],
      sources: [{ site: 'instagram', account: 'publisher', listing: 'posts' }]
    })
    // One frame of a video cannot stand for the whole player.
    expect(yield* faceMedia(db, visits[0].id, driver, inspect)).not.toHaveProperty('box')
    yield* command('confirm', { ids: [photo.id], partyId: 'p' })
    expect(yield* db.number("SELECT count(*) n FROM appearance WHERE verdict='appears'")).toBe(1)
    expect(yield* db.number('SELECT count(*) n FROM reference')).toBe(0)
    expect(yield* db.number('SELECT count(*) n FROM face_sample WHERE approved=1')).toBe(0)
  })
)

it.effect('rejects a single identity while keeping the face discoverable for another person', () =>
  Effect.gen(function* () {
    const { db, command, photo, visits } = yield* fixture()
    yield* db.exec("INSERT INTO party VALUES('other','Other person','person','other')")
    yield* command('approve', { ids: [photo.id], partyId: 'p' })
    yield* command('reject', { ids: [visits[0].id], partyId: 'p' })
    yield* command('approve', { ids: [photo.id], partyId: 'p' })
    const first = yield* command('list', { partyId: 'p' })
    expect(first.rows.some((row) => row.id === visits[0].id)).toBe(false)
    yield* command('approve', { ids: [visits[1].id], partyId: 'other' })
    const second = yield* command('list', { partyId: 'other' })
    expect(second.rows.some((row) => row.id === visits[0].id && row.suggested)).toBe(true)
    expect(yield* db.number('SELECT count(*) n FROM appearance')).toBe(0)
  })
)

it.effect('queues a verified video for deep scanning even when the first pass found no face', () =>
  Effect.gen(function* () {
    const { db, command, scan } = yield* fixture()
    yield* db.exec("DELETE FROM face_sample WHERE item_id='b'")
    yield* command('deep', { itemId: 'b' })
    expect(yield* db.number("SELECT deep n FROM face_job WHERE item_id='b'")).toBe(1)
    yield* scan
    expect((yield* command('list')).total).toBe(4)
    expect((yield* Effect.flip(command('deep', { itemId: 'a' }))).code).toBe('missing')
  })
)

it.live(
  'queues only newly ingested standalone media until backfill, deduplicates copies and honors forget',
  () =>
    Effect.gen(function* () {
      const root = mkdtempSync(join(tmpdir(), 'party-faces-scan-'))
      const storage = makePartyStorage(root)
      yield* Effect.addFinalizer(() =>
        Effect.sync(() => {
          storage.close()
          rmSync(root, { recursive: true, force: true })
        })
      )
      const db = yield* storage.open
      const files = {
        inspect,
        verify: (path) =>
          Effect.succeed(
            createHash('sha256')
              .update(path.endsWith('copy.jpg') ? 'recent.jpg' : path.slice(root.length + 1))
              .digest('hex')
          )
      }
      const services = makePartyServices({ db, files, storage, liveTask: () => false })
      const tasks = ['old.jpg', 'recent.jpg', 'copy.jpg', 'ignored.jpg', 'caption.srt'].map(
        (id, index) => ({
          id,
          createdAt: 1,
          enteredStatusAt: index === 0 ? 1 : Date.now() + 10_000,
          status: 'completed',
          kind: 'video',
          input: { kind: 'video', url: `https://example.invalid/${id}` },
          output: { filePath: join(root, id) }
        })
      )
      const queue = {
        list: () => ({ tasks, nextCursor: null }),
        get: (id) => tasks.find((row) => row.id === id),
        subscription: () => null
      }
      const scan = () => scanLibrary({ services, files, queue, userData: root })
      yield* db.exec(
        'INSERT INTO ignored VALUES(?)',
        createHash('sha256').update('ignored.jpg').digest('hex')
      )
      yield* scan()
      expect(yield* db.number('SELECT count(*) n FROM face_job')).toBe(0)
      yield* faceCommand(db, { action: 'enable' })
      yield* scan()
      expect(yield* db.number('SELECT count(*) n FROM face_job')).toBe(1)
      expect(yield* db.number('SELECT count(*) n FROM occurrence')).toBe(2)
      yield* faceCommand(db, { action: 'scan' })
      yield* scan()
      expect(yield* db.number('SELECT count(*) n FROM face_job')).toBe(2)
      expect(yield* db.number('SELECT count(*) n FROM party_item')).toBe(0)
      expect(yield* db.number('SELECT count(*) n FROM appearance')).toBe(0)
      tasks.push({ ...tasks[1], id: 'arrival', output: { filePath: join(root, 'arrival.jpg') } })
      yield* scan()
      expect(yield* db.number("SELECT count(*) n FROM face_job WHERE state='pending'")).toBe(3)
      for (let n = 0; n < 3; n++) {
        expect(yield* processFaceJob(db, driver, inspect)).toBe(true)
      }
      const command = (action, input) => faceCommand(db, { action, ...input })
      const first = (yield* command('list')).rows[0]
      yield* db.exec("INSERT INTO party VALUES('p','Guest','person','r')")
      const selected = { partyId: 'p', ids: [first.id] }
      yield* command('approve', selected)
      yield* command('confirm', selected)
      yield* command('disable')
      const version = yield* db.number('SELECT version n FROM content WHERE id=?', first.itemId)
      const { token } = yield* services.library.previewForget(1, {
        partyId: 'p',
        itemId: first.itemId,
        version
      })
      yield* services.recovery.forget(1, token)
      storage.close()
      const reopened = yield* storage.open
      expect(
        yield* reopened.number('SELECT count(*) n FROM face_sample WHERE item_id=?', first.itemId)
      ).toBe(0)
      expect(yield* reopened.number('SELECT count(*) n FROM face_suggestion')).toBe(0)
      yield* faceCommand(reopened, { action: 'enable' })
      const restarted = makePartyServices({ db: reopened, files, storage, liveTask: () => false })
      yield* scanLibrary({ services: restarted, files, queue, userData: root })
      expect(yield* reopened.number('SELECT count(*) n FROM face_job')).toBe(2)
      expect(yield* reopened.number('SELECT count(*) n FROM face_sample')).toBe(2)
    })
)

/** Before version 20. The graph names this table, and SQLite checks the graph when a column goes, so it goes last. */
const beforeWebsites = Effect.fnUntraced(function* (db) {
  yield* db.exec('DROP TABLE IF EXISTS face_ignore')
  yield* db.exec('DROP TABLE party_website')
})

const beforeAccountGaps = Effect.fnUntraced(function* (db) {
  for (const table of ['account_gap', 'forgotten_file', 'correction_name', 'correction_post']) {
    yield* db.exec(`DROP TABLE ${table}`)
  }
  yield* db.exec('DROP INDEX occurrence_gone')
  yield* db.exec('ALTER TABLE library DROP COLUMN unattributed')
  yield* db.exec('ALTER TABLE pending_gap DROP COLUMN unreadable')
  yield* beforeWebsites(db)
})

for (const version of [15, 16, 17]) {
  it.effect(
    `preserves reviewed faces from the v${version} preview during the account migration`,
    () =>
      Effect.gen(function* () {
        const { db, command, photo } = yield* fixture()
        yield* command('approve', { ids: [photo.id], partyId: 'p' })
        yield* beforeVisits(db)
        yield* beforeAccountGaps(db)
        if (version < 17) {
          yield* db.exec('DROP VIEW party_graph')
          yield* db.exec('ALTER TABLE account DROP COLUMN standing')
        }
        if (version === 15) {
          yield* db.exec('DROP TABLE face_rejection')
        }
        yield* beforeDiscovery(db)
        yield* db.exec(`PRAGMA user_version=${version}`)
        yield* db.initialize(false)
        expect(yield* db.number('SELECT user_version n FROM pragma_user_version')).toBe(24)
        expect(
          yield* db.number(
            "SELECT count(*) n FROM pragma_table_info('account') WHERE name='standing'"
          )
        ).toBe(1)
        expect(yield* db.number('SELECT count(*) n FROM face_rejection')).toBe(0)
        expect(
          yield* db.number("SELECT count(*) n FROM face_sample WHERE approved=1 AND party_id='p'")
        ).toBe(1)
        yield* db.validate()
      })
  )
}

it.effect('adds an empty face index to a v15 historical account database', () =>
  Effect.gen(function* () {
    const { db } = yield* fixture()
    for (const table of [
      'face_ignore',
      'face_crop',
      'face_vector',
      'face_rejection',
      'face_support',
      'face_suggestion',
      'face_sample',
      'face_job',
      'face_settings'
    ]) {
      yield* db.exec(`DROP TABLE ${table}`)
    }
    yield* beforeAccountGaps(db)
    yield* beforeDiscovery(db)
    yield* db.exec('PRAGMA user_version=15')
    yield* db.initialize(false)
    expect(yield* db.number('SELECT user_version n FROM pragma_user_version')).toBe(24)
    expect(yield* db.number('SELECT enabled n FROM face_settings')).toBe(0)
    expect(yield* db.number('SELECT count(*) n FROM face_sample')).toBe(0)
    yield* db.validate()
  })
)

it.effect('gives the frames of a v19 library one lead per visit and keeps every answer', () =>
  Effect.gen(function* () {
    const { db, command } = yield* fixture()
    yield* db.exec('DELETE FROM face_sample')
    yield* beforeVisits(db)
    for (const [id, item, seconds, score, party, approved, staging] of [
      ['s1', 'b', 0, 0.9, null, 0, null],
      ['s2', 'b', 3, 0.95, null, 0, null],
      ['s3', 'b', 6, 0.9, 'p', 0, null],
      ['s4', 'b', 9, 0.8, 'p', 1, null],
      ['s5', 'b', 60, 0.7, null, 0, null],
      ['s6', 'a', 0, 0.7, null, 0, null],
      ['s7', 'b', 90, 0.7, null, 0, 'interrupted']
    ]) {
      yield* db.exec(
        `INSERT INTO face_sample(id,item_id,seconds,box,score,cluster,party_id,approved,staging,crop,vector)
        VALUES(?,?,?,'[0,0,1,1]',?,'s1',?,?,?,?,'[1]')`,
        id,
        item,
        seconds,
        score,
        party,
        approved,
        staging,
        `picture ${id}`
      )
    }
    yield* db.exec("UPDATE face_job SET state='failed' WHERE item_id='a'")
    yield* beforeWebsites(db)
    yield* beforeDiscovery(db)
    yield* db.exec('PRAGMA user_version=19')
    yield* db.initialize(false)
    const page = yield* command('list')
    expect(page.rows.map(({ id, partyId, crop }) => [id, partyId, crop]).sort()).toEqual([
      ['s2', null, 'picture s2'],
      ['s4', 'p', 'picture s4'],
      ['s5', null, 'picture s5'],
      ['s6', null, 'picture s6']
    ])
    expect(page.failures).toEqual([{ id: 'a', file: 'a', reason: 'unknown' }])
    expect(yield* db.number('SELECT count(*) n FROM face_vector')).toBe(6)
    yield* command('confirm', { ids: ['s4'], partyId: 'p' })
    expect(yield* db.number("SELECT count(*) n FROM face_sample WHERE party_id='p'")).toBe(2)
    yield* db.validate()
  })
)

it.effect('adds an empty ignore list to a reviewed v20 index', () =>
  Effect.gen(function* () {
    const { db, command, photo, visits } = yield* fixture()
    yield* db.exec("INSERT INTO party VALUES('other','Other person','person','other')")
    yield* command('approve', { ids: [photo.id], partyId: 'p' })
    yield* command('confirm', { ids: [photo.id], partyId: 'p' })
    yield* command('reject', { ids: [visits[0].id], partyId: 'other' })
    const before = yield* command('list')
    yield* beforeVisits(db)
    yield* db.exec('DROP TABLE face_ignore')
    yield* beforeDiscovery(db)
    yield* db.exec('PRAGMA user_version=20')
    yield* db.initialize(false)
    expect(yield* db.number('SELECT user_version n FROM pragma_user_version')).toBe(24)
    expect(yield* command('list')).toEqual(before)
    expect((yield* command('list', { queue: 'ignored' })).total).toBe(0)
    expect(yield* db.number('SELECT count(*) n FROM face_rejection')).toBe(1)
    expect(yield* db.number('SELECT count(*) n FROM face_support')).toBe(1)
    yield* db.validate()
  })
)

it.effect(
  'reopens a reviewed v21 library with its face decisions intact and an empty account queue',
  () =>
    Effect.gen(function* () {
      const { db, command, photo, visits, storage } = yield* fixture()
      yield* command('approve', { ids: [photo.id], partyId: 'p' })
      yield* command('confirm', { ids: [photo.id], partyId: 'p' })
      yield* command('ignore', { ids: [visits[0].id] })
      const ignored = yield* command('list', { queue: 'ignored' })
      expect(ignored.total).toBe(1)
      yield* beforeVisits(db)
      yield* beforeDiscovery(db)
      yield* db.exec('PRAGMA user_version=21')
      storage.close()

      const reopened = yield* storage.open
      expect(yield* reopened.number('SELECT user_version n FROM pragma_user_version')).toBe(24)
      const revision = yield* reopened.number('SELECT revision n FROM face_settings')
      expect(yield* faceCommand(reopened, { action: 'list', queue: 'ignored', revision })).toEqual(
        ignored
      )
      expect(
        yield* reopened.number('SELECT count(*) n FROM face_ignore WHERE face_id=?', visits[0].id)
      ).toBe(1)
      expect(
        yield* reopened.number(
          "SELECT approved n FROM face_sample WHERE id=? AND party_id='p'",
          photo.id
        )
      ).toBe(1)
      expect(
        yield* reopened.number(
          "SELECT count(*) n FROM face_support WHERE face_id=? AND party_id='p'",
          photo.id
        )
      ).toBe(1)
      expect(
        yield* reopened.number(
          "SELECT count(*) n FROM appearance WHERE item_id='a' AND party_id='p' AND verdict='appears'"
        )
      ).toBe(1)
      expect(yield* reopened.number('SELECT count(*) n FROM review_candidate')).toBe(0)
      yield* reopened.validate()
    })
)

const listed = (page) => page.rows.map((row) => row.id).sort()

it.effect('neither hides nor shows a face when a v22 library learns about visits', () =>
  Effect.gen(function* () {
    const { db, command } = yield* fixture()
    yield* db.exec('DELETE FROM face_sample')
    yield* beforeVisits(db)
    for (const [id, item, seconds, score, aside] of [
      ['s1', 'b', 0, 0.9, false],
      ['s2', 'b', 3, 0.7, true],
      ['s3', 'b', 6, 0.95, true],
      ['s4', 'b', 6.5, 0.8, false],
      ['s5', 'b', 60, 0.8, true],
      ['s6', 'b', 63, 0.7, true],
      ['s7', 'a', 0, 0.8, false]
    ]) {
      yield* db.exec(
        `INSERT INTO face_sample(id,item_id,seconds,box,score,cluster,crop,vector)
        VALUES(?,?,?,'[0,0,1,1]',?,'s1','picture','[1]')`,
        id,
        item,
        seconds,
        score
      )
      if (aside) {
        yield* db.exec('INSERT INTO face_ignore VALUES(?)', id)
      }
    }
    yield* beforePartyUpdate(db)
    yield* db.exec('PRAGMA user_version=22')
    yield* db.initialize(false)
    const frames = Effect.fnUntraced(function* (ids) {
      const found = yield* db.rows(
        S.Struct({ id: S.String }),
        'SELECT id FROM face_sample WHERE moment IN (SELECT value FROM json_each(?)) ORDER BY id',
        JSON.stringify(ids)
      )
      return found.map((row) => row.id)
    })
    const shown = listed(yield* command('list'))
    expect(yield* frames(shown)).toEqual(['s1', 's4', 's7'])
    const hidden = listed(yield* command('list', { queue: 'ignored' }))
    expect(hidden).toEqual(['s3', 's5'])
    expect(yield* frames(hidden)).toEqual(['s2', 's3', 's5', 's6'])
    yield* command('restore', { ids: ['s3'] })
    expect(listed(yield* command('list', { queue: 'ignored' }))).toEqual(['s5'])
    yield* db.validate()
  })
)

it.effect('keeps every answer about single frames when a v22 library learns about visits', () =>
  Effect.gen(function* () {
    const { db, command } = yield* fixture()
    yield* db.exec('DELETE FROM face_sample')
    yield* beforeVisits(db)
    const add = (id, item, seconds, { score = 0.8, party = null, approved = 0, not = [] } = {}) =>
      Effect.andThen(
        db.exec(
          `INSERT INTO face_sample(id,item_id,seconds,box,score,cluster,crop,vector,party_id,approved)
          VALUES(?,?,?,'[0,0,1,1]',?,?,'picture',?,?,?)`,
          id,
          item,
          seconds,
          score,
          id.slice(0, 1),
          JSON.stringify(detection(0).embedding),
          party,
          approved
        ),
        Effect.forEach(not, (wrong) =>
          db.exec('INSERT INTO face_rejection(face_id,party_id) VALUES(?,?)', id, wrong)
        )
      )
    yield* db.exec("INSERT INTO party VALUES('other','Other person','person','other')")
    // Someone said that the second frame isn't the guest, and that the last two are neither of both.
    yield* add('u1', 'b', 0)
    yield* add('u2', 'b', 1, { not: ['p'] })
    yield* add('u3', 'b', 3, { score: 0.9 })
    yield* add('u4', 'b', 4, { not: ['p', 'other'] })
    yield* add('u5', 'b', 5, { score: 0.9, not: ['other', 'p'] })
    // Two examples were taken from one appearance. The sharper frame isn't one of them.
    yield* add('v1', 'a', 0, { party: 'other', approved: 1 })
    yield* add('v2', 'a', 3, { party: 'other', approved: 1, score: 0.7 })
    yield* add('v3', 'a', 6, { party: 'other', score: 0.95 })
    yield* beforePartyUpdate(db)
    yield* db.exec('PRAGMA user_version=22')
    yield* db.initialize(false)
    yield* db.validate()
    const visits = yield* db.rows(
      S.Struct({ lead: S.String, frames: S.String }),
      `SELECT moment lead,group_concat(id) frames FROM (SELECT * FROM face_sample ORDER BY id)
      GROUP BY moment ORDER BY moment`
    )
    expect(visits.map((visit) => [visit.lead, visit.frames])).toEqual([
      ['u2', 'u2'],
      ['u3', 'u1,u3'],
      ['u5', 'u4,u5'],
      ['v1', 'v1,v2,v3']
    ])
    // The visit is one example. Taking its name away leaves none of its frames as an example.
    const references = command('list', { queue: 'references', partyId: 'other' })
    expect(listed(yield* references)).toEqual(['v1'])
    yield* command('correct', { ids: ['v1'], from: 'other' })
    expect(listed(yield* references)).toEqual([])
    expect(yield* db.number('SELECT count(*) n FROM face_sample WHERE approved=1')).toBe(0)
    expect(yield* db.number("SELECT count(*) n FROM face_suggestion WHERE party_id='other'")).toBe(
      0
    )
  })
)

/** Add published faces straight to the index: `count` faces spread evenly over `files` new photos. */
const addFaces = Effect.fnUntraced(function* (db, { name, count, files, cluster }) {
  const seq = 'WITH RECURSIVE seq(n) AS (SELECT 0 UNION ALL SELECT n+1 FROM seq WHERE n+1<?)'
  yield* db.exec(
    `${seq} INSERT INTO content(id,kind,sha) SELECT ?||'-'||n,'image',?||'-'||n FROM seq`,
    files,
    name,
    name
  )
  yield* db.exec(
    `${seq} INSERT INTO occurrence(id,item_id,path,stamp,saved)
    SELECT ?||'-'||n,?||'-'||n,?||'-'||n,'stamp',0 FROM seq`,
    files,
    name,
    name,
    name
  )
  yield* db.exec(
    `${seq} INSERT INTO face_job(item_id,state,ticket) SELECT ?||'-'||n,'complete','done' FROM seq`,
    files,
    name
  )
  yield* db.exec(
    `${seq} INSERT INTO face_sample(id,item_id,seconds,box,score,cluster,moment)
    SELECT ?||'-face-'||n,?||'-'||(n%CAST(? AS INTEGER)),0,'['||n||']',0.9,
      coalesce(?,?||'-face-'||n),?||'-face-'||n FROM seq`,
    count,
    name,
    name,
    files,
    cluster ?? null,
    name,
    name
  )
  for (const [table, value] of [
    ['face_crop', 'ZmFjZQ=='],
    ['face_vector', '[]']
  ]) {
    yield* db.exec(
      `INSERT INTO ${table} SELECT id,? FROM face_sample WHERE id LIKE ?||'-face-%'`,
      value,
      name
    )
  }
})

it.effect('separates the review queues and counts faces and distinct files in each', () =>
  Effect.gen(function* () {
    const { command, photo, visits } = yield* fixture()
    const ids = visits.map((row) => row.id)
    const all = yield* command('list')
    const single = all.rows.find((row) => row.id !== photo.id && !ids.includes(row.id))
    const queue = (name, input) => command('list', { queue: name, ...input })
    expect(all).toMatchObject({ total: 4, totalFiles: 2 })
    expect(yield* queue('unassigned')).toMatchObject({ total: 4, totalFiles: 2 })
    const group = yield* queue('groups')
    expect(group).toMatchObject({ total: 3, totalFiles: 2 })
    expect(listed(group)).toEqual([photo.id, ...ids].sort())
    for (const name of ['suggestions', 'ignored', 'confirmed', 'references']) {
      expect(yield* queue(name)).toMatchObject({ total: 0, totalFiles: 0, rows: [] })
    }
    yield* command('approve', { ids: [photo.id], partyId: 'p' })
    expect(listed(yield* queue('suggestions'))).toEqual([...ids].sort())
    expect(yield* queue('suggestions', { partyId: 'p' })).toMatchObject({ total: 2, totalFiles: 1 })
    expect((yield* queue('suggestions', { partyId: 'q' })).total).toBe(0)
    expect(listed(yield* queue('unassigned'))).toEqual([...ids, single.id].sort())
    // A suggested face is no longer unnamed, so nothing recurs without a name.
    expect((yield* queue('groups')).total).toBe(0)
    expect(listed(yield* queue('references', { partyId: 'p' }))).toEqual([photo.id])
    // An approved example is not a confirmed appearance.
    expect((yield* queue('confirmed')).total).toBe(0)
    yield* command('confirm', { ids: [ids[0]], partyId: 'p' })
    expect(listed(yield* queue('confirmed', { partyId: 'p' }))).toEqual([ids[0]])
    expect((yield* queue('confirmed', { partyId: 'q' })).total).toBe(0)
    expect((yield* command('list')).total).toBe(4)
  })
)

it.effect('assigns 11 of a 12 face group and leaves the excluded face in review', () =>
  Effect.gen(function* () {
    const { db, command } = yield* fixture()
    yield* addFaces(db, { name: 'mixed', count: 12, files: 2, cluster: 'mixed-face-0' })
    const mixed = (page) => page.rows.filter((row) => row.groupId === 'mixed-face-0')
    const group = mixed(yield* command('list', { queue: 'groups' }))
    expect(group).toHaveLength(12)
    expect(new Set(group.map((row) => row.itemId)).size).toBe(2)
    const [excluded, ...kept] = group.map((row) => row.id)
    yield* command('assign', { ids: kept, partyId: 'p' })
    expect(yield* command('list', { partyId: 'p' })).toMatchObject({ total: 11, totalFiles: 2 })
    expect(mixed(yield* command('list', { queue: 'unassigned' })).map((row) => row.id)).toEqual([
      excluded
    ])
    expect(mixed(yield* command('list', { queue: 'groups' }))).toEqual([])
    expect(yield* db.number('SELECT count(*) n FROM appearance')).toBe(0)
    expect(yield* db.number('SELECT count(*) n FROM face_sample WHERE approved=1')).toBe(0)
  })
)

it.effect('counts 1,308 faces while a page and a command stay at the 48 loaded ones', () =>
  Effect.gen(function* () {
    const { db, command } = yield* fixture()
    yield* addFaces(db, { name: 'bulk', count: 1304, files: 100 })
    const list = (input) => command('list', { queue: 'unassigned', ...input })
    const first = yield* list()
    expect(first).toMatchObject({ total: 1308, totalFiles: 102 })
    expect(first.rows).toHaveLength(48)
    const second = yield* list({ offset: 48 })
    expect(second).toMatchObject({ total: 1308, totalFiles: 102 })
    expect(new Set([...first.rows, ...second.rows].map((row) => row.id)).size).toBe(96)
    expect((yield* list({ offset: 1296 })).rows).toHaveLength(12)
    yield* command('ignore', { ids: listed(first) })
    expect((yield* list()).total).toBe(1260)
    const ignored = yield* command('list', { queue: 'ignored', limit: 500 })
    expect(listed(ignored)).toEqual(listed(first))
    // The two totals follow the filter, not the page.
    const files = new Set(first.rows.map((row) => row.itemId)).size
    expect(yield* command('list', { queue: 'ignored', limit: 1 })).toMatchObject({
      total: 48,
      totalFiles: files
    })
  })
)

it.effect('refuses 501 faces, an unknown queue and a page without its file count', () =>
  Effect.gen(function* () {
    const decode = S.decodeUnknownEffect(FaceCommand)
    const request = (length) => ({
      action: 'ignore',
      ids: Array.from({ length }, (_, n) => `face-${n}`)
    })
    expect((yield* decode(request(500))).ids).toHaveLength(500)
    yield* Effect.flip(decode(request(501)))
    yield* Effect.flip(decode({ action: 'list', limit: 501 }))
    yield* Effect.flip(decode({ action: 'list', queue: 'everything' }))
    const { command } = yield* fixture()
    const page = yield* command('list')
    expect(S.is(FacePage)(page)).toBe(true)
    const { totalFiles: _, ...older } = page
    expect(S.is(FacePage)(older)).toBe(false)
  })
)

it.effect('ignores and restores selected faces without touching identity decisions', () =>
  Effect.gen(function* () {
    const { db, command, photo, visits, storage } = yield* fixture()
    const [first, second] = visits.map((row) => row.id)
    yield* db.exec("INSERT INTO party VALUES('other','Other person','person','other')")
    yield* command('approve', { ids: [photo.id], partyId: 'p' })
    yield* command('confirm', { ids: [photo.id], partyId: 'p' })
    yield* command('reject', { ids: [first], partyId: 'other' })
    const single = (yield* command('list', { unnamedOnly: true })).rows[0].id
    const before = yield* command('list')
    const evidence = Effect.fnUntraced(function* (store) {
      const tables = ['face_sample', 'face_suggestion', 'face_rejection', 'face_support']
      const found = []
      for (const table of [...tables, 'appearance', 'answer_version', 'gallery']) {
        const columns = yield* store.rows(
          S.Struct({ name: S.String }),
          'SELECT name FROM pragma_table_info(?)',
          table
        )
        const row = columns.map(({ name }) => `quote("${name}")`).join('||')
        found.push(
          yield* store.rows(S.Struct({ v: S.String }), `SELECT ${row} v FROM ${table} ORDER BY v`)
        )
      }
      return found
    })
    const untouched = yield* evidence(db)
    yield* command('ignore', { ids: [first, single] })
    expect(yield* evidence(db)).toEqual(untouched)
    const ignored = yield* command('list', { queue: 'ignored' })
    expect(listed(ignored)).toEqual([first, single].sort())
    // An ignored suggestion still names its person.
    expect(ignored.rows.find((row) => row.id === first)).toMatchObject({
      partyId: 'p',
      suggested: true
    })
    expect(listed(yield* command('list', { queue: 'ignored', partyId: 'p' }))).toEqual([first])
    expect(listed(yield* command('list'))).toEqual([photo.id, second].sort())
    expect(listed(yield* command('list', { partyId: 'p' }))).toEqual([photo.id, second].sort())
    expect(listed(yield* command('list', { queue: 'suggestions' }))).toEqual([second])
    expect((yield* command('list', { unnamedOnly: true })).total).toBe(0)

    storage.close()
    const reopened = yield* storage.open
    const again = (action, input) => faceCommand(reopened, { action, ...input })
    expect(listed(yield* again('list', { queue: 'ignored' }))).toEqual([first, single].sort())
    yield* again('restore', { ids: [single] })
    expect(listed(yield* again('list', { queue: 'ignored' }))).toEqual([first])
    yield* again('ignore', { ids: [single, second] })
    yield* again('restore', { ids: [first, single, second] })
    expect((yield* again('list', { queue: 'ignored' })).total).toBe(0)
    expect((yield* again('list')).rows).toEqual(before.rows)
    expect(yield* evidence(reopened)).toEqual(untouched)
  })
)

it.effect('writes nothing when any selected face cannot be ignored, restored or reviewed', () =>
  Effect.gen(function* () {
    const { db, command, photo, visits } = yield* fixture()
    const [first, second] = visits.map((row) => row.id)
    yield* command('assign', { ids: [photo.id], partyId: 'p' })
    const refused = Effect.fnUntraced(function* (code, action, input) {
      const revision = yield* db.number('SELECT revision n FROM face_settings')
      const count = yield* db.number('SELECT count(*) n FROM face_ignore')
      expect((yield* Effect.flip(command(action, input))).code).toBe(code)
      expect(yield* db.number('SELECT revision n FROM face_settings')).toBe(revision)
      expect(yield* db.number('SELECT count(*) n FROM face_ignore')).toBe(count)
    })
    // The valid face comes first, so a partial write would show.
    yield* refused('changed', 'ignore', { ids: [first, photo.id] })
    yield* refused('missing', 'ignore', { ids: [first, 'gone'] })
    yield* refused('invalid', 'ignore', {})
    yield* refused('invalid', 'ignore', { itemId: 'b' })
    yield* command('ignore', { ids: [first, first] })
    // Each of these comes from a list that someone else has changed in the meantime.
    yield* refused('changed', 'restore', { ids: [first, second] })
    yield* refused('changed', 'restore', { ids: [second] })
    yield* refused('changed', 'ignore', { ids: [second, first] })
    yield* refused('changed', 'ignore', { ids: [first] })
    // An ignored face must be restored before any identity decision.
    for (const action of ['assign', 'approve', 'confirm', 'reject', 'correct']) {
      yield* refused('changed', action, { ids: [first], partyId: 'p' })
    }
    yield* command('disable')
    yield* refused('invalid', 'restore', { ids: [first] })
    expect(listed(yield* command('list', { queue: 'ignored' }))).toEqual([first])
    yield* command('enable')
    yield* command('restore', { ids: [first] })
    expect((yield* command('list', { queue: 'ignored' })).total).toBe(0)
  })
)

it.effect('confirms only selected files and corrects several last supports at once', () =>
  Effect.gen(function* () {
    const { db, command, photo, visits } = yield* fixture()
    const [first, second] = visits.map((row) => row.id)
    const both = [photo.id, first]
    const verdicts = () => db.number("SELECT count(*) n FROM appearance WHERE verdict='appears'")
    yield* command('assign', { ids: [...both, second], partyId: 'p' })
    yield* command('confirm', { ids: [photo.id], partyId: 'p' })
    const confirmed = yield* command('list', { queue: 'confirmed', partyId: 'p' })
    expect(listed(confirmed)).toEqual([photo.id])
    yield* command('confirm', { ids: [first], partyId: 'p' })
    expect(yield* verdicts()).toBe(2)
    // Without an answer to the last-support question nothing changes, not even for the first face.
    expect((yield* Effect.flip(command('correct', { ids: both }))).code).toBe('conflict')
    expect((yield* command('list', { partyId: 'p' })).total).toBe(3)
    yield* settle(command, { ids: both }, 'keep')
    expect(yield* verdicts()).toBe(2)
    expect(listed(yield* command('list', { partyId: 'p' }))).toEqual([second])
    yield* db.exec('DELETE FROM appearance')
    yield* db.exec('DELETE FROM answer_version')
    yield* command('confirm', { ids: both, partyId: 'p' })
    yield* settle(command, { ids: both }, 'review')
    expect(yield* verdicts()).toBe(0)
    expect(yield* db.number('SELECT count(*) n FROM gallery')).toBe(0)
  })
)

it.effect('takes a choice about the last appearance only for the answers it was asked about', () =>
  Effect.gen(function* () {
    const { db, command, photo, visits } = yield* fixture()
    const input = { ids: [photo.id], from: 'p' }
    const sure = { ids: [photo.id], partyId: 'p' }
    const refused = Effect.fnUntraced(function* (choice) {
      for (const decision of ['keep', 'review']) {
        const attempt = command('correct', { ...input, ...choice, decision })
        expect((yield* Effect.flip(attempt)).code).toBe('changed')
      }
      expect(listed(yield* command('list', { partyId: 'p' }))).toEqual([photo.id])
      expect(yield* db.number("SELECT count(*) n FROM appearance WHERE verdict='appears'")).toBe(1)
    })
    const ask = Effect.flip(command('correct', input))
    yield* command('confirm', sure)
    const first = yield* ask
    expect(first).toMatchObject({ code: 'conflict', answers: expect.any(String) })
    // The same question again is about the same answer, and a choice has to say which one it means.
    expect((yield* ask).answers).toBe(first.answers)
    yield* refused({})
    yield* refused({ answers: 'another' })
    // The file went back to review and was confirmed again, so this is a newer answer.
    yield* settle(command, input, 'review')
    yield* command('confirm', sure)
    yield* refused({ answers: first.answers })
    const second = yield* ask
    expect(second.answers).not.toBe(first.answers)
    // A person answers for the file itself. No face carries that answer, so there is nothing to choose.
    yield* db.exec('UPDATE answer_version SET version=version+1')
    yield* refused({ answers: second.answers })
    yield* command('correct', input)
    expect((yield* command('list', { partyId: 'p' })).total).toBe(0)
    expect(yield* db.number("SELECT count(*) n FROM appearance WHERE verdict='appears'")).toBe(1)
    // Another visit in the same file that carries the answer too also leaves nothing to choose.
    const ids = visits.map((row) => row.id)
    yield* command('confirm', { ids: [ids[0]], partyId: 'p' })
    const { answers } = yield* Effect.flip(command('correct', { ids: [ids[0]] }))
    yield* command('confirm', { ids: [ids[1]], partyId: 'p' })
    const late = command('correct', { ids: [ids[0]], decision: 'review', answers })
    expect((yield* Effect.flip(late)).code).toBe('changed')
    yield* command('correct', { ids: [ids[0]] })
    expect(yield* db.number("SELECT count(*) n FROM appearance WHERE verdict='appears'")).toBe(2)
  })
)

it.effect('surfaces a new sighting of an ignored guest and keeps the old ones hidden', () =>
  Effect.gen(function* () {
    const { db, command, photo, visits, scan } = yield* fixture()
    const ids = [photo.id, ...visits.map((row) => row.id)]
    yield* command('ignore', { ids })
    const sight = Effect.fnUntraced(function* (id) {
      yield* db.exec("INSERT INTO content(id,kind,sha) VALUES(?,'image',?)", id, id)
      yield* db.exec(
        "INSERT INTO occurrence(id,item_id,path,stamp,saved) VALUES(?,?,?,'stamp',1)",
        id,
        id,
        id
      )
      yield* queueFaces(db)
      expect(yield* scan).toBe(true)
    })
    const files = (page) => page.rows.map((row) => row.itemId).sort()
    yield* sight('new-1')
    expect(files(yield* command('list', { queue: 'unassigned' }))).toEqual(['b', 'new-1'])
    // Ignored members do not make a group recur, but a second visible sighting does.
    expect((yield* command('list', { queue: 'groups' })).total).toBe(0)
    yield* sight('new-2')
    expect(files(yield* command('list', { queue: 'groups' }))).toEqual(['new-1', 'new-2'])
    yield* command('deep', { itemId: 'b' })
    expect(yield* scan).toBe(true)
    expect(listed(yield* command('list', { queue: 'ignored' }))).toEqual([...ids].sort())
  })
)

it.effect('drops ignored state with its file or the index and keeps parties and verdicts', () =>
  Effect.gen(function* () {
    const { db, command, photo, visits, storage } = yield* fixture()
    const [first, second] = visits.map((row) => row.id)
    yield* command('confirm', { ids: [first], partyId: 'p' })
    yield* command('ignore', { ids: [photo.id, second] })
    const eligible = Effect.gen(function* () {
      const source = yield* PartyCurationSource
      return (yield* source.snapshot('p')).sources.map((item) => item.itemId)
    }).pipe(Effect.provide(curationSource({ db, files: { inspect } })))
    const curated = yield* eligible
    expect(curated).not.toContain(photo.itemId)
    yield* command('restore', { ids: [photo.id] })
    expect(yield* eligible).toEqual(curated)
    yield* command('ignore', { ids: [photo.id] })
    yield* db.exec('DELETE FROM content WHERE id=?', photo.itemId)
    expect(listed(yield* command('list', { queue: 'ignored' }))).toEqual([second])
    yield* storage.backup
    yield* command('delete', { confirmed: true })
    expect(yield* db.number('SELECT count(*) n FROM face_ignore')).toBe(0)
    yield* storage.restore()
    const reopened = yield* storage.open
    expect(yield* reopened.number('SELECT count(*) n FROM face_ignore')).toBe(0)
    expect(yield* reopened.number('SELECT count(*) n FROM party')).toBe(2)
    expect(
      yield* reopened.number("SELECT count(*) n FROM appearance WHERE verdict='appears'")
    ).toBe(1)
  })
)

it.effect('keeps uncertain and competing identities manual-only, including person pages', () =>
  Effect.gen(function* () {
    const { db, command, photo, visits } = yield* fixture()
    yield* command('approve', { ids: [photo.id], partyId: 'p' })
    yield* db.exec('UPDATE face_suggestion SET similarity=0.59 WHERE face_id=?', visits[0].id)
    expect((yield* command('list', { partyId: 'p' })).total).toBe(2)
    const manual = yield* command('list', { unnamedOnly: true })
    expect(manual.rows.find((row) => row.id === visits[0].id)).toMatchObject({
      partyId: null,
      suggested: false
    })
    yield* db.exec("INSERT INTO party VALUES('other','Other guest','person','r3')")
    yield* command('approve', { ids: [visits[0].id], partyId: 'other' })
    expect((yield* command('list', { partyId: 'p' })).total).toBe(1)
    expect((yield* command('list', { partyId: 'other' })).total).toBe(1)
    expect(
      (yield* command('list', { unnamedOnly: true })).rows.some((row) => row.id === visits[1].id)
    ).toBe(true)
  })
)

it.effect('never groups or proposes two lookalikes in one frame as the same person', () =>
  Effect.gen(function* () {
    const { db, command, photo } = yield* fixture()
    yield* command('approve', { ids: [photo.id], partyId: 'p' })
    yield* command('deep', { itemId: 'b' })
    const twin = { ...detection(0, 2), box: [0.65, 0.2, 0.25, 0.5] }
    yield* processFaceJob(db, { ...driver, detect: () => Stream.make(twin) }, inspect)
    const pair = (yield* command('list')).rows.filter((row) => row.seconds === 2)
    expect(pair).toHaveLength(2)
    expect(pair[0].groupId).not.toBe(pair[1].groupId)
    expect(pair.every((row) => row.partyId === null && !row.suggested)).toBe(true)
    expect((yield* command('list', { partyId: 'p' })).rows.some((row) => row.seconds === 2)).toBe(
      false
    )
    yield* db.exec("INSERT INTO party VALUES('other','Other person','person','other')")
    yield* command('confirm', { ids: [pair[0].id], partyId: 'p' })
    yield* command('confirm', { ids: [pair[1].id], partyId: 'other' })
    expect(
      yield* db.number("SELECT count(*) n FROM face_sample WHERE item_id='b' AND approved=1")
    ).toBe(0)
    yield* settle(command, { ids: [pair[0].id] }, 'review')
    expect(yield* db.number("SELECT count(*) n FROM appearance WHERE party_id='p'")).toBe(0)
    expect(
      yield* db.number(
        "SELECT count(*) n FROM appearance WHERE party_id='other' AND verdict='appears'"
      )
    ).toBe(1)
    expect(yield* db.number("SELECT count(*) n FROM face_support WHERE party_id='other'")).toBe(1)
  })
)

/** Several files at once. Each entry names the kind of a file and the faces a scan finds in it. */
const gallery = Effect.fnUntraced(function* (media) {
  const context = yield* fixture()
  const { db, command } = context
  yield* command('delete', { confirmed: true })
  yield* db.exec('DELETE FROM content')
  yield* db.exec("INSERT INTO party VALUES('other','Other person','person','other')")
  const add = (id, kind) =>
    db
      .exec('INSERT INTO content(id,kind,sha) VALUES(?,?,?)', id, kind, id)
      .pipe(
        Effect.andThen(
          db.exec(
            "INSERT INTO occurrence(id,item_id,path,stamp,saved) VALUES(?,?,?,'stamp',1)",
            id,
            id,
            `/library/${id}.${kind}`
          )
        )
      )
  for (const [id, [kind]] of Object.entries(media)) {
    yield* add(id, kind)
  }
  const search = Effect.fnUntraced(function* (found) {
    yield* queueFaces(db)
    const source = { ...driver, detect: (job) => found(job.id) }
    while (yield* processFaceJob(db, source, inspect)) {
      // Every waiting file, one after the other.
    }
  })
  yield* command('enable')
  yield* command('scan')
  yield* search((id) => Stream.fromIterable(media[id][1]))
  const list = (input) => Effect.map(command('list', input), (page) => page.rows)
  return { ...context, add, list, search }
})
const frames = (index, from, count, gap = 3) =>
  Array.from({ length: count }, (_, n) => detection(index, from + n * gap))

it.effect('names, moves, rejects and confirms a whole visit in a video at once', () =>
  Effect.gen(function* () {
    const { db, command, list } = yield* gallery({
      clip: ['video', [...frames(0, 0, 24), ...frames(0, 300, 5), ...frames(1, 7, 1)]]
    })
    const [first, second, stranger] = yield* list()
    expect([first, second, stranger].map((row) => row.seconds)).toEqual([0, 300, 7])
    expect([first, second, stranger].map((row) => row.groupTotal)).toEqual([2, 2, 1])
    expect(first.file).toBe('clip.video')
    const named = (party) => db.number('SELECT count(*) n FROM face_sample WHERE party_id=?', party)
    yield* command('approve', { ids: [first.id], partyId: 'p' })
    expect(yield* named('p')).toBe(24)
    expect(yield* db.number('SELECT count(*) n FROM face_sample WHERE approved=1')).toBe(1)
    // The second visit is one question, however many frames it has.
    expect((yield* list()).map((row) => [row.id, row.suggested, row.partyId])).toEqual([
      [second.id, true, 'p'],
      [stranger.id, false, null],
      [first.id, false, 'p']
    ])
    for (const ids of [
      [first.id, second.id],
      [second.id, first.id]
    ]) {
      expect((yield* Effect.flip(command('confirm', { ids }))).code).toBe('invalid')
    }
    yield* command('confirm', { ids: [first.id, second.id], partyId: 'p' })
    expect(yield* named('p')).toBe(29)
    expect(yield* db.number('SELECT count(*) n FROM face_support')).toBe(2)
    yield* command('correct', { ids: [second.id], from: 'p', partyId: 'other' })
    expect(yield* named('p')).toBe(24)
    expect(yield* named('other')).toBe(5)
    const stale = command('correct', { ids: [second.id], from: 'p' })
    expect((yield* Effect.flip(stale)).code).toBe('changed')
    yield* command('correct', { ids: [second.id], from: 'other' })
    yield* command('reject', { ids: [second.id], partyId: 'p' })
    expect(yield* db.number("SELECT count(*) n FROM face_rejection WHERE party_id='p'")).toBe(5)
    expect((yield* list({ unnamedOnly: true })).map((row) => row.id).sort()).toEqual(
      [second.id, stranger.id].sort()
    )
  })
)

it.effect('adds only new faces in a closer scan and gives them the answers of their visit', () =>
  Effect.gen(function* () {
    const { db, command, list, search } = yield* gallery({
      photo: ['image', [detection(0)]],
      clip: ['video', [...frames(0, 0, 4), ...frames(1, 60, 4)]]
    })
    const visits = (yield* list()).filter((row) => row.itemId === 'clip')
    expect(visits).toHaveLength(2)
    const [ours, theirs] = visits
    const photo = (yield* list()).find((row) => row.itemId === 'photo')
    yield* command('approve', { ids: [photo.id], partyId: 'p' })
    yield* command('assign', { ids: [ours.id], partyId: 'p' })
    yield* command('reject', { ids: [theirs.id], partyId: 'other' })
    yield* command('deep', { itemId: 'clip' })
    const again = [...frames(0, 0.02, 14, 0.75), ...frames(1, 60, 14, 0.75)]
    yield* search(() =>
      Stream.fromIterable(again.map((face) => ({ ...face, box: [0.21, 0.19, 0.5, 0.5] })))
    )
    // Four of the fourteen frames of each visit were there already.
    expect(yield* db.number("SELECT count(*) n FROM face_sample WHERE item_id='clip'")).toBe(28)
    expect((yield* list()).map((row) => row.id).sort()).toEqual(
      [photo.id, ours.id, theirs.id].sort()
    )
    expect(yield* db.number("SELECT count(*) n FROM face_sample WHERE party_id='p'")).toBe(15)
    expect(yield* db.number("SELECT count(*) n FROM face_rejection WHERE party_id='other'")).toBe(
      14
    )
  })
)

/** A face at an angle to the first one. The cosine of the difference says how alike two of them are. */
const turned = (degrees, seconds, box = [0.2, 0.2, 0.5, 0.5]) => {
  const angle = (degrees * Math.PI) / 180
  const embedding = Array.from({ length: 128 }, () => 0)
  embedding[0] = Math.cos(angle)
  embedding[1] = Math.sin(angle)
  return { ...detection(0, seconds), box, embedding }
}
const turns = (degrees, from, count) =>
  Array.from({ length: count }, (_, n) => turned(degrees, from + n * 0.75))

it.effect('never asks again about a rejected visit when new frames resemble the example more', () =>
  Effect.gen(function* () {
    const { db, command, list, search } = yield* gallery({
      photo: ['image', [turned(45, 0)]],
      clip: ['video', [0, 3, 6, 9].map((seconds) => turned(0, seconds))]
    })
    const photo = (yield* list()).find((row) => row.itemId === 'photo')
    yield* command('approve', { ids: [photo.id], partyId: 'p' })
    const [asked, ...others] = yield* list({ queue: 'suggestions' })
    expect([asked.itemId, others]).toEqual(['clip', []])
    yield* command('reject', { ids: [asked.id], partyId: 'p' })
    yield* command('deep', { itemId: 'clip' })
    // Someone else stands beside the rejected face, and a lookalike returns much later.
    const beside = turned(45, 3, [0.75, 0.2, 0.2, 0.4])
    yield* search(() => Stream.fromIterable([beside, ...turns(40, 0.75, 14), ...turns(40, 60, 4)]))
    expect((yield* list({ queue: 'suggestions' })).map((row) => row.seconds)).toEqual([3, 60])
    const visit = (id) => db.number('SELECT count(*) n FROM face_sample WHERE moment=?', id)
    expect(yield* visit(asked.id)).toBe(15)
    expect(yield* db.number('SELECT count(*) n FROM face_rejection')).toBe(15)
    expect((yield* list({ unnamedOnly: true })).map((row) => row.id)).toEqual([asked.id])
  })
)

it.effect('gives a decision during a closer scan to the frames that it found already', () =>
  Effect.gen(function* () {
    const { db, command, list, search } = yield* gallery({
      photo: ['image', [turned(45, 0)]],
      clip: ['video', [0, 3, 6, 9].map((seconds) => turned(0, seconds))]
    })
    const [photo, clip] = ['photo', 'clip'].map((id) => (rows) => rows.find((r) => r.itemId === id))
    yield* command('approve', { ids: [photo(yield* list()).id], partyId: 'p' })
    const asked = clip(yield* list())
    yield* command('deep', { itemId: 'clip' })
    const [early, late] = [turns(40, 0.75, 7), turns(40, 6.75, 6)]
    yield* search(() =>
      Stream.fromIterable(early).pipe(
        Stream.concat(
          Stream.drain(Stream.fromEffect(command('reject', { ids: [asked.id], partyId: 'p' })))
        ),
        Stream.concat(Stream.fromIterable(late))
      )
    )
    expect(yield* list({ queue: 'suggestions' })).toEqual([])
    expect((yield* list({ unnamedOnly: true })).map((row) => row.id)).toEqual([asked.id])
    // Two of the new frames are at a time that the first scan had seen.
    expect(yield* db.number('SELECT count(*) n FROM face_rejection')).toBe(15)
  })
)

it.effect('keeps a visit out of review when a closer scan adds frames to it', () =>
  Effect.gen(function* () {
    const { db, command, list, search } = yield* gallery({
      clip: ['video', [...frames(0, 0, 4), ...frames(1, 60, 4)]]
    })
    const [guest, other] = yield* list()
    yield* command('ignore', { ids: [guest.id] })
    // A closer scan can start from a face that was set aside.
    yield* command('deep', { ids: [guest.id] })
    yield* search(() =>
      Stream.fromIterable([...frames(0, 0, 14, 0.75), ...frames(1, 60, 14, 0.75)])
    )
    expect(yield* db.number('SELECT count(*) n FROM face_sample')).toBe(28)
    expect((yield* list()).map((row) => row.id)).toEqual([other.id])
    expect((yield* list({ queue: 'ignored' })).map((row) => row.id)).toEqual([guest.id])
    yield* command('restore', { ids: [guest.id] })
    expect((yield* list()).map((row) => row.id).sort()).toEqual([guest.id, other.id].sort())
    expect(yield* db.number('SELECT count(*) n FROM face_ignore')).toBe(0)
  })
)

it.effect('never offers a hidden file for the person it is hidden for', () =>
  Effect.gen(function* () {
    const { db, command, list } = yield* gallery({
      reference: ['image', [detection(0)]],
      hidden: ['image', [detection(0)]]
    })
    const rows = yield* list()
    const [reference, hidden] = ['reference', 'hidden'].map((id) =>
      rows.find((row) => row.itemId === id)
    )
    yield* db.exec("INSERT INTO exclusion(party_id,item_id) VALUES('p','hidden')")
    yield* command('approve', { ids: [reference.id], partyId: 'p' })
    expect((yield* list({ partyId: 'p' })).map((row) => row.id)).toEqual([reference.id])
    expect((yield* list({ unnamedOnly: true })).map((row) => row.id)).toEqual([hidden.id])
    const both = command('confirm', { ids: [reference.id, hidden.id], partyId: 'p' })
    expect((yield* Effect.flip(both)).code).toBe('conflict')
    expect(yield* db.number('SELECT count(*) n FROM appearance')).toBe(0)
    expect(yield* db.number('SELECT count(*) n FROM face_sample WHERE party_id IS NOT NULL')).toBe(
      1
    )
  })
)

it.effect('names the files it could not check and stops for a broken engine', () =>
  Effect.gen(function* () {
    const { db, command, list, search, add } = yield* gallery({ good: ['image', [detection(0)]] })
    for (const id of ['broken', 'huge', 'gone']) {
      yield* add(id, 'image')
    }
    yield* queueFaces(db)
    yield* db.exec("UPDATE occurrence SET available=0 WHERE id='gone'")
    const reasons = { broken: 'unreadable', huge: 'large' }
    yield* search((id) => Stream.fail(FaceProblem.make({ reason: reasons[id] })))
    const status = yield* command('status')
    // A missing file is not work in progress.
    expect(status).toMatchObject({ completed: 1, failed: 2, pending: 0, waiting: 1, rows: [] })
    expect(status.failures).toEqual(
      expect.arrayContaining([
        { id: 'broken', file: 'broken.image', reason: 'unreadable' },
        { id: 'huge', file: 'huge.image', reason: 'large' }
      ])
    )
    yield* command('scan')
    yield* search(() => Stream.fail(FaceProblem.make({ reason: 'engine' })))
    expect(yield* command('status')).toMatchObject({
      failed: 0,
      failures: [],
      paused: true,
      pending: 2,
      stopped: true
    })
    expect(yield* command('resume')).toMatchObject({ paused: false, stopped: false })
    yield* search(() => Stream.make(detection(1)))
    expect(yield* command('status')).toMatchObject({ completed: 3, failed: 0, pending: 0 })
    expect(yield* list()).toHaveLength(3)
  })
)

it.effect('keeps scanning when the engine failed only for an attempt that was replaced', () =>
  Effect.gen(function* () {
    const { db, command } = yield* gallery({ clip: ['video', [detection(0)]] })
    const attempt = (before) => {
      const engine = Stream.fail(FaceProblem.make({ reason: 'engine' }))
      const detect = () => Stream.concat(Stream.drain(Stream.fromEffect(before)), engine)
      return processFaceJob(db, { ...driver, detect }, inspect)
    }
    yield* command('deep', { itemId: 'clip' })
    expect(yield* attempt(command('deep', { itemId: 'clip' }))).toBe(true)
    const waiting = { paused: false, stopped: false, pending: 1, failed: 0 }
    expect(yield* command('status')).toMatchObject(waiting)
    expect(yield* attempt(Effect.void)).toBe(true)
    expect(yield* command('status')).toMatchObject({ ...waiting, paused: true, stopped: true })
  })
)

it.effect('ends a page with a complete group and keeps a group together without its example', () =>
  Effect.gen(function* () {
    const media = {}
    for (let n = 0; n < 30; n += 1) {
      media[`f${String(n).padStart(2, '0')}`] = ['image', [detection(n < 25 ? 0 : 1)]]
    }
    const { command, list, add, search } = yield* gallery(media)
    const first = yield* command('list', { limit: 10 })
    expect(first.rows).toHaveLength(25)
    expect(first.total).toBe(30)
    expect(new Set(first.rows.map((row) => row.groupId)).size).toBe(1)
    const rest = yield* command('list', { limit: 10, offset: 25 })
    expect(rest.rows.map((row) => row.groupTotal)).toEqual([5, 5, 5, 5, 5])
    expect(yield* command('list', { limit: 10, offset: 30 })).toMatchObject({ rows: [], total: 30 })
    // The first face represents the group. Without it the others still belong together.
    const lead = first.rows.find((row) => row.id === row.groupId)
    yield* command('reject', { ids: [lead.id], partyId: 'p' })
    yield* add('late', 'image')
    yield* search(() => Stream.make(detection(0)))
    const sizes = (yield* list({ limit: 500 })).map((row) => [row.itemId, row.groupTotal])
    expect(sizes.filter(([, size]) => size === 25)).toHaveLength(25)
    expect(sizes.filter(([, size]) => size === 1)).toEqual([[lead.itemId, 1]])
  })
)

it.live('explains why the face engine could not check a file', () =>
  Effect.gen(function* () {
    const root = mkdtempSync(join(tmpdir(), 'party-faces-engine-'))
    const python = process.env.VIDBEE_FACE_PYTHON
    yield* Effect.addFinalizer(() =>
      Effect.sync(() => {
        rmSync(root, { recursive: true, force: true })
        if (python === undefined) {
          delete process.env.VIDBEE_FACE_PYTHON
        } else {
          process.env.VIDBEE_FACE_PYTHON = python
        }
      })
    )
    const real = makeFaceDriver(root, () => false)
    const reason = (script) => {
      process.env.VIDBEE_FACE_PYTHON = join(root, 'engine')
      if (script !== undefined) {
        writeFileSync(process.env.VIDBEE_FACE_PYTHON, `#!/bin/sh\n${script}\n`, { mode: 0o700 })
      }
      return real
        .detect({ id: 'a', path: 'a', kind: 'image', deep: false })
        .pipe(Stream.runDrain, Effect.flip)
    }
    const says = (text) => `echo 'decoder: noise' >&2; echo 'face worker: ${text}' >&2; exit 1`
    expect(yield* reason()).toMatchObject({ _tag: 'FaceProblem', reason: 'engine' })
    for (const [script, expected] of [
      ['exit 127', 'engine'],
      [says('Model file is missing: x.onnx'), 'engine'],
      [says('Model could not be loaded: x.onnx: broken'), 'engine'],
      [says('OpenCV for Python is not available: x'), 'engine'],
      [says('The recognition model failed: x'), 'unknown'],
      [says('The photo file is too large'), 'large'],
      [says('The video frames are too large'), 'large'],
      [says('The input is not a local file'), 'changed'],
      [says('Could not decode the photo'), 'unreadable'],
      ['exit 3', 'unknown'],
      ['echo nonsense', 'unknown']
    ]) {
      expect((yield* reason(script)).reason, script).toBe(expected)
    }
  })
)

// Optional private evaluation set. The first file per person is the only reference.
const evaluation = process.env.VIDBEE_FACE_EVALUATION
if (evaluation) {
  it.live(
    'evaluates held-out photos and lookalike frames through the desktop index',
    () =>
      Effect.gen(function* () {
        const { people, pairs, expectedCorrect } = JSON.parse(readFileSync(evaluation, 'utf8'))
        const root = mkdtempSync(join(tmpdir(), 'face-evaluation-'))
        const storage = makePartyStorage(root)
        yield* Effect.addFinalizer(() =>
          Effect.sync(() => {
            storage.close()
            rmSync(root, { recursive: true, force: true })
          })
        )
        const db = yield* storage.open
        const real = makeFaceDriver(
          join(import.meta.dirname, '../../../../scripts/face-recognition'),
          () => false
        )
        const command = (action, input) => faceCommand(db, { action, ...input })
        const files = [...people.flat(), ...pairs]
        for (const [index, file] of files.entries()) {
          const sha = createHash('sha256').update(readFileSync(file)).digest('hex')
          yield* db.exec("INSERT INTO content(id,kind,sha) VALUES(?,'image',?)", String(index), sha)
          yield* db.exec(
            "INSERT INTO occurrence(id,item_id,path,stamp,saved) VALUES(?,?,?,'stamp',1)",
            String(index),
            String(index),
            file
          )
        }
        yield* command('enable')
        yield* command('scan')
        yield* queueFaces(db)
        for (const _ of files) {
          expect(yield* processFaceJob(db, real, inspect)).toBe(true)
        }
        const page = yield* command('list', { limit: 500 })
        expect(page.completed).toBe(files.length)
        const byFile = (file) =>
          page.rows.filter((row) => row.itemId === String(files.indexOf(file)))
        for (const [i, group] of people.entries()) {
          for (const file of group) {
            expect(byFile(file).length).toBe(1)
          }
          const partyId = String(i)
          yield* db.exec("INSERT INTO party VALUES(?,?,'person',?)", partyId, `Guest ${i}`, `r${i}`)
          yield* command('approve', { partyId, ids: [byFile(group[0])[0].id] })
        }
        let correct = 0
        let falseMatches = 0
        const rated = (yield* command('list', { limit: 500 })).rows
        for (const [i, group] of people.entries()) {
          for (const file of group.slice(1)) {
            const row = rated.find((r) => r.id === byFile(file)[0].id)
            if (row.partyId === String(i)) {
              correct++
            } else if (row.suggested) {
              falseMatches++
            }
          }
        }
        for (const file of pairs) {
          const rows = rated.filter((row) => row.itemId === String(files.indexOf(file)))
          expect(rows.length).toBe(2)
          expect(rows.every((row) => !row.suggested)).toBe(true)
          expect(rows[0].groupId).not.toBe(rows[1].groupId)
        }
        console.info('Held-out evaluation', {
          people: people.length,
          probes: people.flat().length - people.length,
          correct,
          falseMatches,
          pairs: pairs.length
        })
        expect(correct).toBe(expectedCorrect)
        expect(falseMatches).toBe(0)
        const eligible = Effect.gen(function* () {
          const source = yield* PartyCurationSource
          return (yield* source.snapshot('0')).sources.map((item) => item.itemId).sort()
        }).pipe(Effect.provide(curationSource({ db, files: { inspect } })))
        expect(yield* eligible).toEqual([])
        const approved = rated.filter((row) => row.suggested && row.partyId === '0')
        expect(approved.length).toBeGreaterThanOrEqual(3)
        yield* command('reject', { partyId: '0', ids: [approved[0].id] })
        expect(yield* eligible).toEqual([])
        expect(yield* db.number('SELECT count(*) n FROM gallery')).toBe(0)
        const selected = approved.slice(1, 3)
        yield* command('confirm', { partyId: '0', ids: selected.map((row) => row.id) })
        expect(yield* eligible).toEqual(selected.map((row) => row.itemId).sort())
        expect(yield* db.number("SELECT count(*) n FROM gallery WHERE party_id='0'")).toBe(2)
        yield* settle(command, { ids: selected.map((row) => row.id) }, 'review')
        expect(yield* eligible).toEqual([])
        expect(yield* db.number('SELECT count(*) n FROM appearance')).toBe(0)
      }),
    120_000
  )
}
