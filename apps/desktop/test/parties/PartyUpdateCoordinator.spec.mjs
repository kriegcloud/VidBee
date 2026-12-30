import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it } from '@effect/vitest'
import * as Effect from 'effect/Effect'
import { makePartyStorage } from '../../src/main/lib/legacy/PartyStorage.driver.js'
import { makeDownloadBatches } from '../../src/main/lib/parties/PartyDownloadBatches.js'
import { makePartyServices } from '../../src/main/lib/parties/PartyServices.js'
import {
  interruptUpdates,
  latestUpdate,
  planUpdate,
  recordCoverage,
  saveUpdate,
  updateAccountCurrent,
  updateLinks
} from '../../src/main/lib/parties/PartyUpdateStore.js'

import { makePartyUpdates } from '../../src/main/lib/parties/PartyUpdates.js'
import { beforePartyUpdate, beforePlans, beforePostCounts } from './before-discovery.mjs'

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

for (const version of [23, 24]) {
  it.effect(`upgrades a v${version} library and resumes nothing when reopening an update`, () =>
    Effect.gen(function* () {
      const { db, storage, link } = yield* fixture()
      yield* link('a', 'instagram', 'moth.notes')
      if (version === 23) {
        yield* beforePlans(db)
      } else {
        yield* beforePartyUpdate(db)
      }
      // Both released versions may already have a saved manual batch. v24 also records its source.
      yield* db.exec(`INSERT INTO download_batch(id,scope,created,phase)
        VALUES('old','{"partyIds":["moth"],"accountIds":[],"listings":[],"media":"all","policy":"all"}',1,'complete')`)
      yield* db.exec(`INSERT INTO download_item(batch,identity,party,round,candidate,target,task,state)
        VALUES('old','file','moth',1,'{"accountId":"a"}','{"path":"media"}','prior','completed')`)
      if (version === 24) {
        yield* db.exec('UPDATE download_batch SET tracked=1')
        yield* db.exec("UPDATE download_item SET path='media',found=1,checked='complete'")
        yield* db.exec(`INSERT INTO download_part(task,party,account,mapped,batch,post,listing,profile,site,url,path)
          VALUES('prior','moth','a','picture','old','post','posts','moth.notes','instagram','post-url','media')`)
      }
      yield* db.exec(`PRAGMA user_version=${version}`)
      storage.close()
      const migrated = yield* storage.open
      expect(yield* migrated.number('SELECT user_version n FROM pragma_user_version')).toBe(26)
      expect(
        yield* migrated.number(
          "SELECT count(*) n FROM download_item WHERE task='prior' AND path='media' AND state='completed'"
        )
      ).toBe(1)
      expect(
        yield* migrated.number(
          "SELECT count(*) n FROM download_part WHERE task='prior' AND account='a'"
        )
      ).toBe(version === 24 ? 1 : 0)
      if (version === 24) {
        expect(yield* migrated.number("SELECT found n FROM download_item WHERE task='prior'")).toBe(
          1
        )
      }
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
      expect(yield* again.number('SELECT count(*) n FROM download_batch')).toBe(1)
      expect(yield* again.number('SELECT count(*) n FROM social_run')).toBe(0)
      yield* again.validate()
    })
  )
}

it.effect('upgrades the v25 post counts without rewriting a prior update or its listing IDs', () =>
  Effect.gen(function* () {
    const { app, db, storage, link } = yield* fixture()
    yield* link('a', 'x', 'moth_studio')
    const { job } = yield* planUpdate(app, 'moth', 'start')
    const { updateId } = job.result
    yield* db.exec(`INSERT INTO mapped_post(id,observed_id,listing,post,url,expected) VALUES
      ('first','a','posts','1','url',3),('repeat','a','media','1','url',3)`)
    yield* db.advance()
    yield* db.exec("INSERT INTO party_update_post VALUES(?,'a','repeat','restored')", updateId)
    yield* beforePostCounts(db)
    const forgotten = 'f'.repeat(64)
    yield* db.exec('INSERT INTO ignored VALUES(?)', forgotten)
    yield* db.exec(
      "INSERT INTO forgotten_file(task_id,sha,files) VALUES('old-task',?,2)",
      forgotten
    )
    yield* db.exec('PRAGMA user_version=25')
    storage.close()
    const opened = yield* storage.open
    expect(
      yield* opened.number(
        "SELECT files n FROM forgotten_file WHERE task_id='old-task' AND copies IS NULL"
      )
    ).toBe(2)
    const fresh = makePartyServices({ db: opened, storage, files: {}, liveTask: () => false })
    const scope = { partyId: 'moth', update: { updateId, result: 'restored' } }
    expect((yield* fresh.directory.get('moth')).mapped).toBe(1)
    expect(yield* fresh.library.mapped(1, scope)).toMatchObject({
      total: 1,
      rows: [{ id: 'first' }]
    })
    expect(yield* fresh.library.mapped(1, { ...scope, ids: ['repeat'] })).toMatchObject({
      total: 1,
      rows: [{ id: 'repeat' }]
    })
    expect(yield* fresh.library.mapped(1, { ...scope, accountId: 'absent' })).toMatchObject({
      total: 0
    })
    expect(yield* opened.number('SELECT count(*) n FROM mapped_post')).toBe(2)
    expect(
      yield* opened.number("SELECT count(*) n FROM party_update_post WHERE mapped_id='repeat'")
    ).toBe(1)
    yield* opened.validate()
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
        yield* app.directory.canMap('moth', 'https://x.com/moth_studio', {
          id: 'a',
          version: 18,
          link: '18.0'
        })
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

it.effect('explains every unsupported account without starting any checks', () =>
  Effect.gen(function* () {
    const { app, db, link } = yield* fixture()
    yield* link('g', 'github', 'moth')
    yield* link('d', 'discord', 'moon')
    const { job } = yield* planUpdate(app, 'moth', 'skipped')
    expect(job).toMatchObject({
      links: [],
      readers: [],
      result: {
        phase: 'finished',
        reason: 'empty',
        checked: 0,
        total: 0,
        issues: [
          { accountId: 'g', account: 'moth', site: 'github', reason: 'unsupported' },
          { accountId: 'd', account: 'moon', site: 'discord', reason: 'unsupported' }
        ]
      }
    })
    expect((yield* latestUpdate(db, 'moth')).result).toEqual(job.result)
  }).pipe(Effect.scoped)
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
        ('x-post','a','posts','1','url',3),('x-repeat','a','media','1','url',3),('tt-post','b','posts','2','url2',1)`)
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
    expect(
      yield* app.library.mapped(1, {
        partyId: 'moth',
        update: { updateId: job.result.updateId, result: 'missing' }
      })
    ).toMatchObject({ total: 2, rows: [{ id: 'tt-post' }, { id: 'x-post' }] })
    expect(
      yield* db.number("SELECT count(*) n FROM party_update_post WHERE result='missing'")
    ).toBe(3)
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

it.effect('Downloads can resume and retry an approved batch independently of the update', () =>
  Effect.gen(function* () {
    const { app, db, link } = yield* fixture()
    yield* link('a', 'x', 'moth_studio')
    yield* link('b', 'tiktok', 'moth.clips')
    yield* db.exec(`INSERT INTO mapped_post(id,observed_id,listing,post,url,expected)
      VALUES('one','a','posts','1','https://x.com/moth_studio/status/1',1)`)
    yield* db.exec('UPDATE library SET partial=0,last_refresh=500')
    yield* db.advance()
    const { job } = yield* planUpdate(app, 'moth', 'click')
    const calls = []
    const batches = makeDownloadBatches({
      prepare: () =>
        Effect.succeed({
          state: 'eligible',
          files: 1,
          target: { path: '/test', volume: 'fixture', free: 1000 }
        }),
      status: () => 'unavailable',
      admit: (_, row, _target, task, retry) =>
        Effect.sync(() => {
          calls.push({ account: row.accountId, task, retry })
          return 'failed'
        })
    })
    const preview = yield* batches.preview(
      app,
      {
        partyIds: ['moth'],
        accountIds: ['a'],
        listings: [],
        policy: 'all',
        media: 'all',
        partyUpdateId: job.result.updateId
      },
      1
    )
    const id = preview.token
    const saving = yield* saveUpdate(db, {
      ...job,
      batch: id,
      batches: [id],
      stage: 'saving',
      result: { ...job.result, phase: 'saving' }
    })
    expect(yield* batches.start(app, preview, 1)).toMatchObject({ pending: 1 })
    yield* batches.interrupt(app)
    yield* interruptUpdates(db)
    yield* batches.step(app)
    expect(calls).toEqual([])
    yield* batches.control(app, { id, action: 'resume' })
    yield* batches.step(app)
    expect(calls).toEqual([{ account: 'a', task: expect.any(String), retry: false }])
    const retry = Effect.gen(function* () {
      yield* batches.control(app, { id, action: 'retry' })
      yield* batches.step(app)
    })
    // A later sign-in can limit the next preview, but cannot change this one.
    for (const phase of ['collecting', 'signingIn']) {
      yield* saveUpdate(db, {
        ...saving,
        batch: null,
        stage: phase === 'collecting' ? 'collecting' : 'finished',
        only: phase === 'signingIn' ? 'b' : null,
        result: { ...saving.result, phase }
      })
      yield* retry
      expect(yield* batches.list(app, { id })).toMatchObject([{ failed: 1, review: 0 }])
    }
    yield* interruptUpdates(db)
    yield* retry
    expect(calls.slice(1)).toEqual(new Array(3).fill({ ...calls[0], retry: true }))
    yield* saveUpdate(db, { ...saving, result: { ...saving.result, phase: 'cancelled' } })
    yield* retry
    expect(calls).toHaveLength(4)
    expect(yield* batches.list(app, { id })).toMatchObject([{ review: 1 }])
  }).pipe(Effect.scoped)
)

it.effect(
  'a stop and resume invalidates an earlier map, download and reader without changing ownership',
  () =>
    Effect.gen(function* () {
      const { db, app, link } = yield* fixture()
      yield* link('a', 'instagram', 'moth.notes')
      yield* link('b', 'x', 'moth_studio')
      const partyId = 'moth'
      const accountId = 'a'
      const change = (stopped) => app.directory.setAccountUpdates({ partyId, accountId, stopped })
      const { job } = yield* planUpdate(app, partyId, 'before')
      const profile = job.links.find((entry) => entry.accountId === accountId)
      const claim = { id: accountId, version: profile.accountVersion, link: profile.link }
      const map = app.directory.canMap(partyId, profile.url, claim)
      const scope = { updateId: job.result.updateId, partyId, accountId }
      const admit = updateAccountCurrent(db, scope, true)
      const phase = (phase) => saveUpdate(db, { ...job, result: { ...job.result, phase } })
      yield* phase('saving')
      expect(yield* map).toBe(true)
      expect(yield* admit).toBe(true)
      yield* phase('collecting')
      const enqueue = (requestId) =>
        app.collections.enqueue(
          { ...job.readers[0], partyId, requestId, listings: ['followers', 'following'] },
          'gallery-dl',
          'bundled',
          { id: job.result.updateId, version: profile.accountVersion }
        )
      yield* enqueue('social')
      const running = yield* app.collections.start((yield* app.collections.next).id)
      const pending = yield* app.collections.next
      yield* app.collections.enqueue({
        ...job.readers[0],
        partyId,
        requestId: 'manual',
        listings: ['comments']
      })
      yield* change(true)
      expect(
        yield* db.number(
          "SELECT count(*) n FROM social_run WHERE request_id='social' AND status='cancelled' AND finished IS NOT NULL"
        )
      ).toBe(2)
      expect(
        yield* db.number(
          "SELECT count(*) n FROM social_run WHERE request_id='manual' AND status='queued'"
        )
      ).toBe(1)
      expect(yield* map).toBe(false)
      expect((yield* updateLinks(app, job)).map((entry) => entry.accountId)).toEqual(['b'])
      expect((yield* Effect.flip(app.collections.start(pending.id))).code).toBe('cancelled')
      expect(
        (yield* Effect.flip(
          app.collections.receive(running, { type: 'end', status: 'observed', reason: null })
        )).code
      ).toBe('cancelled')
      yield* change(false)
      expect((yield* Effect.flip(enqueue('late'))).code).toBe('changed')
      expect((yield* Effect.flip(app.collections.start(pending.id))).code).toBe('cancelled')
      expect(yield* map).toBe(false)
      yield* phase('saving')
      expect(yield* admit).toBe(false)
      // Stopping updates leaves a transfer already in Downloads with its owner.
      expect(yield* updateAccountCurrent(db, scope)).toBe(true)
      yield* phase('finished')
      yield* change(true)
      const stopped = (yield* planUpdate(app, partyId, 'stopped')).job
      expect(stopped.links.map((entry) => entry.accountId)).toEqual(['b'])
      yield* saveUpdate(db, { ...stopped, result: { ...stopped.result, phase: 'finished' } })
      yield* change(false)
      const next = (yield* planUpdate(app, partyId, 'after')).job
      expect(next.links.map((entry) => entry.accountId)).toEqual(['a', 'b'])
      expect(next.links[0].link).not.toBe(profile.link)
    })
)

const commandFixture = Effect.fnUntraced(function* () {
  const { app, db, link } = yield* fixture()
  yield* link('a', 'x', 'moth_studio')
  yield* link('b', 'tiktok', 'moth.clips')
  yield* link('c', 'instagram', 'moth.notes')
  yield* link('other', 'instagram', 'cedar', 'cedar')
  const actions = []
  const state = {
    queue: null,
    proof: true,
    checkpoint: 1,
    enabled: true,
    mode: 'dedicated',
    confirm: () => Effect.succeed(state.proof),
    batch: false,
    pause: false
  }
  const report = () => ({ queue: state.queue, accepted: true, autoDownload: true })
  const maps = {
    status: () => Effect.sync(report),
    startUpdate: (partyId, partyUpdateId, links) =>
      Effect.sync(() => {
        actions.push(['map', ...links.map((entry) => entry.accountId)])
        state.queue = {
          partyId,
          partyUpdateId,
          phase: state.pause ? 'mapping' : 'finished',
          runId: 'run-1',
          checkpointId: 'step-1',
          processed: links.length,
          total: links.length,
          stopping: false,
          current: null,
          problem: null,
          errorCount: 2,
          errors: [
            {
              id: 0,
              code: 'authRequired',
              label: { accountId: 'b', category: null },
              stepId: 'tik-step'
            },
            {
              id: 1,
              code: 'incomplete',
              label: { accountId: 'a', category: 'posts' },
              stepId: 'x-step'
            }
          ]
        }
        return report()
      }),
    control: (input) =>
      Effect.sync(() => {
        actions.push(['control', input])
        if (input.action === 'retry') {
          state.queue = {
            ...state.queue,
            phase: state.waitForRetry ? 'mapping' : 'finished',
            checkpointId: 'step-2',
            errors: state.queue.errors.filter((row) => !input.stepIds.includes(row.stepId)),
            errorCount: 1
          }
        } else {
          state.queue.phase =
            input.action === 'pause'
              ? 'paused'
              : input.action === 'resume'
                ? 'finished'
                : 'cancelled'
        }
        return report()
      })
  }
  const completed = (id) => ({
    id,
    phase: 'complete',
    failed: 0,
    pending: 0,
    active: 0,
    skipped: 0,
    completed: 99,
    reason: null
  })
  const update = makePartyUpdates({
    read: (f) => f(app),
    launch: Effect.runFork,
    maps,
    enabled: () => state.enabled,
    signIn: {
      source: () => state.mode,
      confirm: (url) =>
        Effect.suspend(() => {
          actions.push(['login', url])
          return state.confirm()
        })
    },
    sync: Effect.sync(() => {
      actions.push(['index'])
    }),
    preview: (_job, links) =>
      Effect.sync(() => {
        actions.push(['preview', ...links.map((entry) => entry.accountId)])
        return {
          token: `batch-${actions.length}`,
          eligible: 0,
          repairs: { downloads: 1 },
          unavailable: 0,
          unknownFiles: 0
        }
      }),
    start: ({ token, galleries }) =>
      Effect.sync(() => {
        expect(galleries).toBe('all')
        actions.push(['save', token])
        return completed(token)
      }),
    batch: (id) => Effect.succeed(completed(id)),
    control: ({ id, action }) =>
      Effect.sync(() => {
        actions.push(['downloads', action])
        return completed(id)
      }),
    receipts: (_app, job) =>
      Effect.succeed({
        settled: true,
        incomplete: false,
        added: job.batches.length ? 2 : 0,
        restored: job.batches.length
      }),
    collect: (job, reader, link) =>
      Effect.gen(function* () {
        actions.push(['collect', link.accountId, ...reader.listings])
        yield* app.collections.enqueue(
          { ...reader, partyId: job.result.partyId },
          'gallery-dl',
          'bundled',
          {
            id: job.result.updateId,
            version: link.accountVersion
          }
        )
        yield* db.exec(
          "UPDATE social_run SET status='observed',count=1 WHERE request_id=?",
          reader.requestId
        )
      }),
    cancelCollection: (input) => app.collections.cancel(input)
  })
  yield* Effect.addFinalizer(() => update.stop)
  const command = (action, args = {}) => update.command({ action, partyId: 'moth', ...args })
  const start = command('start', { requestId: 'click-1' })
  const status = command('status')
  const until = (phase) =>
    Effect.gen(function* () {
      for (let n = 0; n < 250; n++) {
        const result = yield* status
        if (result?.phase === phase) {
          return result
        }
        yield* Effect.sleep(10)
      }
      throw new Error(`Update did not reach ${phase} from ${JSON.stringify(yield* status)}`)
    })
  const signIn = ({ updateId, noticeId }) =>
    command('signIn', { updateId, noticeId, accountId: 'b' })
  return {
    app,
    db,
    actions,
    state,
    command,
    start,
    status,
    until,
    signIn,
    replaceLibrary: update.replaceLibrary
  }
})

it.live(
  'starts only on a click, indexes before comments and continues only TikTok on a fresh positive result',
  () =>
    Effect.gen(function* () {
      const f = yield* commandFixture()
      expect(yield* f.status).toBeNull()
      expect(f.actions).toEqual([])
      const first = yield* f.start
      expect((yield* f.start).updateId).toBe(first.updateId)
      const result = yield* f.until('finished')
      expect(result).toMatchObject({ added: 2, restored: 1, total: 3, checked: 3 })
      expect(result.noticeId).toBeTruthy()
      expect(f.actions.map((a) => a[0])).toEqual([
        'map',
        'index',
        'preview',
        'save',
        'index',
        'collect'
      ])
      expect(f.actions[0]).toEqual(['map', 'a', 'b', 'c'])
      expect(f.actions[2]).toEqual(['preview', 'a', 'c'])
      expect(f.actions.at(-1)).toEqual(['collect', 'c', 'followers', 'following', 'comments'])
      expect((yield* Effect.flip(f.command('start', { requestId: 'not-a-retry' }))).code).toBe(
        'pending'
      )
      expect((yield* f.status).updateId).toBe(first.updateId)
      f.state.proof = false
      yield* f.signIn(result)
      const again = yield* f.until('finished')
      expect(again.noticeId).toBeTruthy()
      expect(again.noticeId).not.toBe(result.noticeId)
      expect(again).toMatchObject({ added: 2, restored: 1 })
      expect((yield* Effect.flip(f.signIn(result))).code).toBe('changed')
      f.state.proof = true
      yield* f.signIn(again)
      const done = yield* f.until('finished')
      expect(done).toMatchObject({ noticeId: null, added: 2, restored: 2 })
      expect(done.issues.map((i) => i.accountId)).toEqual(['a'])
      expect(f.actions.filter((a) => a[0] === 'control')).toEqual([
        [
          'control',
          { action: 'retry', runId: 'run-1', checkpointId: 'step-1', stepIds: ['tik-step'] }
        ]
      ])
      expect(f.actions.filter((a) => a[0] === 'preview')).toEqual([
        ['preview', 'a', 'c'],
        ['preview', 'b']
      ])
      expect(f.actions.filter((a) => a[0] === 'collect')).toHaveLength(1)
      expect((yield* Effect.flip(f.signIn(again))).code).toBe('changed')
    }).pipe(Effect.scoped)
)

for (const cause of ['checkpoint', 'claim', 'stop and resume', 'source', 'cancel', 'restart']) {
  it.live(`refuses a stale sign-in continuation after a change to ${cause}`, () =>
    Effect.gen(function* () {
      const f = yield* commandFixture()
      yield* f.start
      const result = yield* f.until('finished')
      if (cause === 'restart') {
        yield* interruptUpdates(f.db)
        expect((yield* f.status).phase).toBe('finished')
        expect((yield* Effect.flip(f.signIn(result))).code).toBe('changed')
      } else if (cause === 'cancel') {
        f.state.confirm = () => Effect.never
        yield* f.signIn(result)
        yield* f.command('cancel', { updateId: result.updateId })
      } else {
        f.state.confirm = () =>
          Effect.gen(function* () {
            if (cause === 'claim') {
              yield* f.db.exec("UPDATE account SET version=version+1 WHERE id='b'")
            }
            if (cause === 'stop and resume') {
              for (const stopped of [true, false]) {
                yield* f.app.directory.setAccountUpdates({
                  partyId: 'moth',
                  accountId: 'b',
                  stopped
                })
              }
            }
            if (cause === 'checkpoint') {
              f.state.queue.checkpointId = 'changed'
            }
            if (cause === 'source') {
              f.state.mode = 'settings'
            }
            return true
          })
        yield* f.signIn(result)
      }
      const end = yield* f.until('finished')
      expect(end).toMatchObject({ added: 2, restored: 1 })
      expect(f.actions.filter((a) => a[0] === 'control')).toEqual([])
      expect(f.actions.filter((a) => a[0] === 'preview')).toHaveLength(1)
    }).pipe(Effect.scoped)
  )
}
it.live(
  'coalesces different clicks, pauses and cancels only its own work and allows read-only rollback',
  () =>
    Effect.gen(function* () {
      const f = yield* commandFixture()
      f.state.pause = true
      const { updateId } = yield* f.start
      expect((yield* f.command('start', { requestId: 'click-2' })).updateId).toBe(updateId)
      while (!f.state.queue) {
        yield* Effect.sleep(5)
      }
      yield* f.command('pause', { updateId })
      expect((yield* f.status).phase).toBe('paused')
      f.state.enabled = false
      expect((yield* Effect.flip(f.command('resume', { updateId }))).code).toBe('unavailable')
      expect((yield* f.status).phase).toBe('paused')
      yield* f.command('cancel', { updateId })
      expect((yield* f.status).phase).toBe('cancelled')
      expect(f.actions.map((a) => a[0])).toEqual(['map', 'control', 'control'])
      expect((yield* Effect.flip(f.command('start', { requestId: 'disabled' }))).code).toBe(
        'unavailable'
      )
    }).pipe(Effect.scoped)
)

it.live(
  'cancelling the selected TikTok retry leaves the unselected X failure recoverable in Checks',
  () =>
    Effect.gen(function* () {
      const f = yield* commandFixture()
      yield* f.start
      const result = yield* f.until('finished')
      f.state.waitForRetry = true
      yield* f.signIn(result)
      yield* f.until('checking')
      yield* f.command('cancel', { updateId: result.updateId })
      expect((yield* f.status).phase).toBe('cancelled')
      expect(
        f.actions.filter(([kind]) => kind === 'control').map(([, command]) => command.action)
      ).toEqual(['retry', 'pause'])
      expect(f.state.queue.phase).toBe('paused')
      expect(f.state.queue.errors.map((error) => error.stepId)).toEqual(['x-step'])
      expect(f.actions.filter(([kind]) => kind === 'preview')).toHaveLength(1)
    }).pipe(Effect.scoped)
)

it.live(
  'hides a sign-in affordance after the checkpoint changes without dropping the update result',
  () =>
    Effect.gen(function* () {
      const f = yield* commandFixture()
      yield* f.start
      const result = yield* f.until('finished')
      expect(result.noticeId).toBeTruthy()
      f.state.queue.checkpointId = 'elsewhere'
      const later = yield* f.status
      expect(later).toMatchObject({ noticeId: null, added: 2, restored: 1 })
      expect(later.issues.some((issue) => issue.canSignIn)).toBe(false)
      expect((yield* Effect.flip(f.signIn(result))).code).toBe('changed')
      expect(f.actions.filter(([kind]) => kind === 'login')).toHaveLength(0)
    }).pipe(Effect.scoped)
)

it.live('stops the active coordinator before the host replaces the library', () =>
  Effect.gen(function* () {
    const f = yield* commandFixture()
    f.state.pause = true
    yield* f.start
    while (!f.state.queue) {
      yield* Effect.sleep(5)
    }
    const phase = yield* f.replaceLibrary(Effect.sync(() => f.state.queue.phase))
    expect(phase).toBe('paused')
    expect((yield* f.status).phase).toBe('paused')
    expect(f.actions.map(([kind]) => kind)).toEqual(['map', 'control'])
  }).pipe(Effect.scoped)
)
