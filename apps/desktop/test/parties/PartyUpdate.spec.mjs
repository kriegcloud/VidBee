import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it } from '@effect/vitest'
import * as Effect from 'effect/Effect'
import { makePartyStorage } from '../../src/main/lib/legacy/PartyStorage.driver.js'
import { makePartyServices } from '../../src/main/lib/parties/PartyServices.js'
import {
  interruptUpdates,
  latestUpdate,
  planUpdate,
  recordCoverage,
  saveUpdate,
  updateLinks
} from '../../src/main/lib/parties/PartyUpdateStore.js'

import { beforePartyUpdate } from './before-discovery.mjs'

const fixture = Effect.fnUntraced(function* () {
  const root = mkdtempSync(join(tmpdir(), 'vidbeep-update-'))
  const storage = makePartyStorage(root)
  yield* Effect.addFinalizer(() =>
    Effect.sync(() => {
      storage.close()
      rmSync(root, { recursive: true, force: true })
    })
  )
  const db = yield* storage.open
  yield* db.exec(
    "INSERT INTO party VALUES('moth','Moth','person','one'),('cedar','Cedar Trail','collective','two')"
  )
  const link = (id, site, account, owner = 'moth') =>
    db.write(
      Effect.gen(function* () {
        const url =
          site === 'x'
            ? `https://x.com/${account}`
            : site === 'instagram'
              ? `https://www.instagram.com/${account}/`
              : `https://www.${site}.com/@${account}`
        yield* db.exec(
          'INSERT INTO account(id,site,handle,url) VALUES(?,?,?,?)',
          id,
          site,
          account,
          url
        )
        yield* db.exec('INSERT INTO claim VALUES(?,?)', id, owner)
      })
    )
  const app = makePartyServices({ db, storage, files: {}, liveTask: () => false })
  return { app, db, storage, link, root }
})

it.effect('upgrades a v23 library and resumes nothing when reopening an update', () =>
  Effect.gen(function* () {
    const { db, storage, link } = yield* fixture()
    yield* link('a', 'instagram', 'moth.notes')
    yield* beforePartyUpdate(db)
    yield* db.exec('PRAGMA user_version=23')
    storage.close()
    const migrated = yield* storage.open
    const app = makePartyServices({ db: migrated, storage, files: {}, liveTask: () => false })
    expect(yield* latestUpdate(migrated, 'moth')).toBeUndefined()
    const { job } = yield* planUpdate(app, 'moth', 'one')
    expect(job.links).toHaveLength(1)
    expect(job.readers.map((r) => r.listings)).toEqual([['followers', 'following', 'comments']])
    storage.close()
    const again = yield* storage.open
    yield* interruptUpdates(again)
    expect((yield* latestUpdate(again, 'moth')).result).toMatchObject({
      phase: 'paused',
      reason: 'interrupted',
      updateId: job.result.updateId,
      noticeId: null
    })
    expect(yield* again.number('SELECT count(*) n FROM download_batch')).toBe(0)
    expect(yield* again.number('SELECT count(*) n FROM social_run')).toBe(0)
    yield* again.validate()
  })
)

it.effect(
  'scopes a snapshot beyond one hundred claims, coalesces starts and skips changed identities',
  () =>
    Effect.gen(function* () {
      const { app, db, link } = yield* fixture()
      yield* db.write(
        Effect.gen(function* () {
          yield* db.exec(`WITH RECURSIVE ids(n) AS (VALUES(1) UNION ALL SELECT n+1 FROM ids WHERE n<151)
        INSERT INTO account(id,site,handle,url) SELECT 'i'||n,'instagram','moth'||n,
        'https://www.instagram.com/moth'||n||'/' FROM ids`)
          yield* db.exec("INSERT INTO claim SELECT id,'moth' FROM account")
        })
      )
      yield* link('a', 'x', 'moth_studio')
      yield* link('b', 'tiktok', 'moth.clips')
      yield* link('old', 'x', 'former')
      yield* link('g', 'github', 'unsupported')
      yield* link('other', 'instagram', 'cedar', 'cedar')
      yield* db.exec("UPDATE account SET standing='historical' WHERE id='old'")
      const { job } = yield* planUpdate(app, 'moth', 'start')
      expect(job.links).toHaveLength(153)
      expect(job.readers).toHaveLength(151)
      expect(job.result.issues).toEqual([
        { accountId: 'g', account: 'unsupported', site: 'github', reason: 'unsupported' }
      ])
      expect((yield* planUpdate(app, 'moth', 'start')).created).toBe(false)
      expect((yield* planUpdate(app, 'moth', 'double')).job.result.updateId).toBe(
        job.result.updateId
      )
      expect((yield* Effect.flip(planUpdate(app, 'cedar', 'start'))).code).toBe('conflict')
      expect((yield* Effect.flip(planUpdate(app, 'cedar', 'other'))).code).toBe('collecting')
      yield* db.exec("UPDATE account SET version=version+1 WHERE id='i150'")
      yield* db.exec("UPDATE claim SET party_id='cedar' WHERE account_id='b'")
      yield* link('c', 'x', 'brandnew')
      const after = yield* updateLinks(app, job)
      expect(after).toHaveLength(151)
      expect(
        after.some((row) => ['old', 'other', 'c', 'g', 'b', 'i150'].includes(row.accountId))
      ).toBe(false)
      expect(yield* updateLinks(app, { ...job, only: 'b' })).toEqual([])
      expect(
        yield* app.directory.canMap('moth', 'https://x.com/moth_studio', { id: 'a', version: 18 })
      ).toBe(false)
      yield* saveUpdate(db, {
        ...job,
        stage: 'finished',
        result: { ...job.result, phase: 'finished' }
      })
      expect((yield* planUpdate(app, 'moth', 'start')).created).toBe(false)
      expect((yield* planUpdate(app, 'moth', 'next')).created).toBe(true)
    })
)

it.effect('never expands an empty set to the full library and snapshots exact post groups', () =>
  Effect.gen(function* () {
    const { app, db, link } = yield* fixture()
    const empty = yield* planUpdate(app, 'cedar', 'click')
    expect(empty.job.result).toMatchObject({ phase: 'finished', reason: 'empty', total: 0 })
    yield* link('a', 'x', 'moth_studio')
    yield* link('b', 'tiktok', 'moth.clips')
    const { job } = yield* planUpdate(app, 'moth', 'start')
    yield* db.write(
      Effect.gen(function* () {
        yield* db.exec(`INSERT INTO mapped_post(id,observed_id,listing,post,url,expected) VALUES
        ('x-post','a','posts','1','url',3),('tt-post','b','posts','2','url2',1)`)
        yield* db.exec('UPDATE library SET partial=0,last_refresh=500')
        yield* db.advance()
      })
    )
    expect(yield* recordCoverage(app, job, [])).toEqual({ missing: 0, partial: 0, unverified: 0 })
    expect(yield* recordCoverage(app, job, job.links)).toEqual({
      missing: 2,
      partial: 0,
      unverified: 0
    })
    yield* db.exec('UPDATE library SET partial=1')
    const tiktok = job.links.filter((row) => row.site === 'tiktok')
    expect(yield* recordCoverage(app, job, tiktok)).toEqual({
      missing: 1,
      partial: 0,
      unverified: 1
    })
    expect(
      yield* db.number(
        "SELECT count(*) n FROM party_update_post WHERE result='missing' AND mapped_id='x-post'"
      )
    ).toBe(1)
    expect(
      yield* db.number(
        "SELECT count(*) n FROM party_update_post WHERE result='unverified' AND mapped_id='tt-post'"
      )
    ).toBe(1)
  })
)
