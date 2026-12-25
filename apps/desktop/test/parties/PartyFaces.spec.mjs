import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it } from '@effect/vitest'
import * as Effect from 'effect/Effect'
import * as Stream from 'effect/Stream'
import * as TestClock from 'effect/testing/TestClock'
import { makeFaceDriver } from '../../src/main/lib/legacy/PartyFaces.driver.js'
import { makePartyStorage } from '../../src/main/lib/legacy/PartyStorage.driver.js'
import {
  faceCommand,
  faceMedia,
  processFaceJob,
  queueFaces
} from '../../src/main/lib/parties/PartyFaces.js'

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
