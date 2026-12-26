import { createHash } from 'node:crypto'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it } from '@effect/vitest'
import * as Effect from 'effect/Effect'
import * as Stream from 'effect/Stream'
import * as TestClock from 'effect/testing/TestClock'
import { makeFaceDriver } from '../../src/main/lib/legacy/PartyFaces.driver.js'
import { makePartyStorage } from '../../src/main/lib/legacy/PartyStorage.driver.js'
import { curationSource } from '../../src/main/lib/parties/PartyCuration.js'
import { PartyCurationSource } from '../../src/main/lib/parties/PartyCuration.service.js'
import {
  faceCommand,
  faceMedia,
  processFaceJob,
  queueFaces
} from '../../src/main/lib/parties/PartyFaces.js'
import { scanLibrary } from '../../src/main/lib/parties/PartyScan.js'
import { makePartyServices } from '../../src/main/lib/parties/PartyServices.js'
import { beforeDiscovery } from './before-discovery.mjs'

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
  const command = Effect.fnUntraced(function* (action, input = {}) {
    const revision = yield* db.number('SELECT revision n FROM face_settings')
    return yield* faceCommand(db, { action, revision, ...input })
  })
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

it.effect(
  'keeps suggestions separate, confirms selected files and corrects the last support atomically',
  () =>
    Effect.gen(function* () {
      const { db, command, photo, visits } = yield* fixture()
      const ids = visits.map((row) => row.id)
      const linked = yield* command('assign', { ids: [photo.id], partyId: 'p' })
      expect(linked.total).toBe(1)
      expect((yield* command('list', { partyId: 'p', unnamedOnly: true })).total).toBe(3)
      const result = yield* command('approve', { ids: [photo.id], partyId: 'p' })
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
      yield* command('correct', { ids: [ids[1]], decision: 'review' })
      expect(yield* db.number('SELECT count(*) n FROM appearance')).toBe(0)
      expect(yield* db.number('SELECT count(*) n FROM gallery')).toBe(0)
    })
)

it.effect(
  'rejects stale requests, replays deep scans once, resolves media and clears only face data',
  () =>
    Effect.gen(function* () {
      const { db, command, photo, visits, scan } = yield* fixture()
      const ids = [visits[1].id]
      expect((yield* Effect.flip(command('assign', { ids, partyId: 'q' }))).code).toBe('missing')
      expect((yield* Effect.flip(command('delete', { revision: 0, confirmed: true }))).code).toBe(
        'changed'
      )
      yield* command('confirm', { ids, partyId: 'p' })
      yield* command('deep', { ids })
      yield* scan
      expect((yield* command('list')).total).toBe(4)
      expect((yield* faceMedia(db, ids[0], driver, inspect)).seconds).toBe(4500)
      expect(
        (yield* Effect.flip(faceMedia(db, ids[0], driver, () => Effect.succeed('edited')))).code
      ).toBe('changed')
      yield* command('correct', { ids, decision: 'keep' })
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
      yield* faceCommand(db, { action: 'enable', revision: 0 })
      yield* faceCommand(db, { action: 'scan', revision: 1 })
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
      yield* faceCommand(db, { action: 'enable', revision: 0 })
      yield* scan()
      expect(yield* db.number('SELECT count(*) n FROM face_job')).toBe(1)
      expect(yield* db.number('SELECT count(*) n FROM occurrence')).toBe(2)
      yield* faceCommand(db, { action: 'scan', revision: 1 })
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
      const command = Effect.fnUntraced(function* (action, input = {}) {
        const revision = yield* db.number('SELECT revision n FROM face_settings')
        return yield* faceCommand(db, { action, revision, ...input })
      })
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
      const revision = yield* reopened.number('SELECT revision n FROM face_settings')
      yield* faceCommand(reopened, { action: 'enable', revision })
      const restarted = makePartyServices({ db: reopened, files, storage, liveTask: () => false })
      yield* scanLibrary({ services: restarted, files, queue, userData: root })
      expect(yield* reopened.number('SELECT count(*) n FROM face_job')).toBe(2)
      expect(yield* reopened.number('SELECT count(*) n FROM face_sample')).toBe(2)
    })
)

const beforeAccountGaps = Effect.fnUntraced(function* (db) {
  for (const table of ['account_gap', 'forgotten_file', 'correction_name', 'correction_post']) {
    yield* db.exec(`DROP TABLE ${table}`)
  }
  yield* db.exec('DROP INDEX occurrence_gone')
  yield* db.exec('ALTER TABLE library DROP COLUMN unattributed')
  yield* db.exec('ALTER TABLE pending_gap DROP COLUMN unreadable')
  // The graph names this table, and SQLite checks the graph when a column goes.
  yield* db.exec('DROP TABLE party_website')
})

for (const version of [15, 16, 17]) {
  it.effect(
    `preserves reviewed faces from the v${version} preview during the account migration`,
    () =>
      Effect.gen(function* () {
        const { db, command, photo } = yield* fixture()
        yield* command('approve', { ids: [photo.id], partyId: 'p' })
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
        expect(yield* db.number('SELECT user_version n FROM pragma_user_version')).toBe(21)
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
    expect(yield* db.number('SELECT user_version n FROM pragma_user_version')).toBe(21)
    expect(yield* db.number('SELECT enabled n FROM face_settings')).toBe(0)
    expect(yield* db.number('SELECT count(*) n FROM face_sample')).toBe(0)
    yield* db.validate()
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
    yield* command('correct', { ids: [pair[0].id], decision: 'review' })
    expect(yield* db.number("SELECT count(*) n FROM appearance WHERE party_id='p'")).toBe(0)
    expect(
      yield* db.number(
        "SELECT count(*) n FROM appearance WHERE party_id='other' AND verdict='appears'"
      )
    ).toBe(1)
    expect(yield* db.number("SELECT count(*) n FROM face_support WHERE party_id='other'")).toBe(1)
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
        const command = Effect.fnUntraced(function* (action, input = {}) {
          const revision = yield* db.number('SELECT revision n FROM face_settings')
          return yield* faceCommand(db, { action, revision, ...input })
        })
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
        yield* command('correct', { decision: 'review', ids: selected.map((row) => row.id) })
        expect(yield* eligible).toEqual([])
        expect(yield* db.number('SELECT count(*) n FROM appearance')).toBe(0)
      }),
    120_000
  )
}
