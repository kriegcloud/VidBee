// @vitest-environment happy-dom
import { createHash } from 'node:crypto'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it } from '@effect/vitest'
import * as Effect from 'effect/Effect'
import * as MutableHashSet from 'effect/MutableHashSet'
import * as Stream from 'effect/Stream'
import { createInstance } from 'i18next'
import { createElement, Fragment } from 'react'
import { createRoot } from 'react-dom/client'
import { I18nextProvider } from 'react-i18next'
import { vi } from 'vitest'
import en from '../../../../packages/i18n/src/locales/en.json' with { type: 'json' }
import { makePartyStorage } from '../../src/main/lib/legacy/PartyStorage.driver.js'
import { makeDownloadBatches } from '../../src/main/lib/parties/PartyDownloadBatches.js'
import { makePartyMapQueue } from '../../src/main/lib/parties/PartyMapQueue.js'
import { MapProblem } from '../../src/main/lib/parties/PartyMapQueue.model.js'
import { makePartyServices } from '../../src/main/lib/parties/PartyServices.js'
import { recordPartyUpdate } from '../../src/main/lib/parties/PartyUpdateFiles.js'
import { updateReceipts } from '../../src/main/lib/parties/PartyUpdateStore.js'
import { makePartyUpdates } from '../../src/main/lib/parties/PartyUpdates.js'
import {
  PartyUpdateAction,
  PartyUpdateSummary,
  usePartyUpdate
} from '../../src/renderer/src/pages/parties/PartyUpdate.js'

const screen = vi.hoisted(() => ({ client: {}, checks: vi.fn() }))
vi.mock('../../src/renderer/src/runtime/PartyClient.entry.js', () => ({
  partyClient: async () => screen.client
}))
vi.mock('../../src/renderer/src/pages/parties/PartyGaps.js', () => ({
  openProfileChecks: screen.checks
}))

// D22–24. The installer, network, disk probes and sign-in window are simulated.
// The coordinator, batch reservations, local evidence, result links and counts use
// the desktop implementations and a fresh SQLite library.
const partyId = 'moth'
const x = { site: 'x', account: 'moth_studio', url: 'https://x.com/moth_studio' }
const tt = { site: 'tiktok', account: 'moth.clips', url: 'https://www.tiktok.com/@moth.clips' }
const vsco = { site: 'vsco', account: 'moth', url: 'https://vsco.co/moth/gallery' }
const red = 'Red canyon'
const sun = 'Sunlit trail'
const video = 'Video 001'
const lost = 'Trail bend.jpg'
const names = ['Red canyon 2.jpg', 'Red canyon 3.jpg']
const sha = (name) => createHash('sha256').update(name).digest('hex')

it.live(
  'updates Moth from 34 to 37, finishes TikTok alone to reach 38 and adds zero on repeat',
  () =>
    Effect.gen(function* () {
      const root = mkdtempSync(join(tmpdir(), 'party-update-journey-'))
      const storage = makePartyStorage(root)
      yield* Effect.addFinalizer(() =>
        Effect.sync(() => {
          storage.close()
          rmSync(root, { recursive: true, force: true })
        })
      )
      const db = yield* storage.open
      const disk = MutableHashSet.empty()
      const app = makePartyServices({
        db,
        storage,
        liveTask: () => false,
        files: {
          probe: (path, stamp) =>
            Effect.succeed(
              MutableHashSet.has(disk, path) ? { state: 'present', stamp } : { state: 'missing' }
            )
        }
      })
      const post = (account, id, expected) =>
        db.exec(
          "INSERT INTO mapped_post(id,observed_id,listing,post,url,expected) VALUES(?,?,'posts',?,?,?)",
          id,
          account,
          id,
          `https://example.invalid/${encodeURIComponent(id)}`,
          expected
        )
      const member = Effect.fnUntraced(function* (id, name, task, here = true) {
        const digest = sha(name)
        const path = join(root, name)
        if (here) {
          MutableHashSet.add(disk, path)
        }
        yield* db.exec(
          'INSERT OR IGNORE INTO content(id,sha,kind) VALUES(?,?,?)',
          name,
          digest,
          name.endsWith('.webm') ? 'video' : 'image'
        )
        yield* db.exec(
          'INSERT OR IGNORE INTO occurrence(id,item_id,path,stamp,saved,available) VALUES(?,?,?,?,10,?)',
          name,
          name,
          path,
          '1:1:1:1:1:1',
          here ? 1 : 0
        )
        if (here) {
          yield* db.exec('UPDATE occurrence SET available=1 WHERE id=? AND available=0', name)
        }
        yield* db.exec(
          `INSERT INTO observation(id,occurrence_id,observed_id,account_id,listing,post,member,task_id,reason,state)
      SELECT ?,?,observed_id,observed_id,listing,post,?,?,'download','supported' FROM mapped_post WHERE id=?`,
          task + name,
          name,
          name,
          task,
          id
        )
      })
      yield* db.write(
        Effect.gen(function* () {
          yield* db.exec("INSERT INTO party VALUES('moth','Moth','person','first')")
          for (const { site, account, url } of [x, tt, vsco]) {
            yield* db.exec(
              'INSERT INTO account(id,site,handle,url) VALUES(?,?,?,?)',
              site,
              site,
              account,
              url
            )
            yield* db.exec("INSERT INTO claim VALUES(?,'moth')", site)
          }
          for (let i = 0; i < 32; i++) {
            yield* post('x', `saved-${i}`, 1)
            yield* member(`saved-${i}`, `Photo ${i}.jpg`, `old-${i}`)
          }
          yield* post('x', red, 3)
          yield* post('x', sun, 2)
          yield* post('x', '1115000', 3)
          yield* post('x', '1115001', 1)
          yield* member(red, 'Red canyon.jpg', 'red')
          yield* member(sun, 'Sunlit trail.jpg', 'sun')
          yield* member(sun, lost, 'sun', false)
          yield* post('tiktok', video, 1)
          for (let n = 2; n <= 117; n++) {
            yield* post('tiktok', `tt-${n}`, 1)
          }
          for (let n = 0; n < 3; n++) {
            yield* post('vsco', `vsco-${n}`, 1)
          }
          yield* db.advance()
        })
      )
      const refresh = app.evidence.refresh(1000, false, {
        gaps: [tt, vsco].map((account) => ({ account, cause: 'files', reference: account.site })),
        checked: [],
        unattributed: 0
      })
      yield* refresh
      const library = app.library.gallery(1, { partyId }, 'library')
      const posts = (input = {}) => app.library.mapped(1, { partyId, ...input })
      expect((yield* library).total).toBe(34)
      expect((yield* posts()).total).toBe(156)
      expect((yield* posts({ accountId: 'tiktok' })).total).toBe(117)
      expect(
        (yield* app.library.gallery(1, { partyId, accountId: 'tiktok' }, 'library')).total
      ).toBe(0)
      const transfers = []
      const accepted = MutableHashSet.empty()
      const batches = makeDownloadBatches({
        prepare: (_app, row) =>
          Effect.succeed({
            state: [red, sun, video].includes(row.post) ? 'eligible' : 'unavailable',
            target: { path: root, volume: 'test', free: 10_000_000 }
          }),
        status: (id) => (MutableHashSet.has(accepted, id) ? 'completed' : 'unavailable'),
        cause: () => {
          throw new Error('No failed queue tasks')
        },
        admit: (_app, row, _target, task) =>
          db.write(
            Effect.gen(function* () {
              transfers.push(row.post)
              const files =
                row.post === red ? names : row.post === sun ? [lost] : ['Video 001.webm']
              const outcome = row.post === red ? 'new' : 'restored'
              for (const name of files) {
                yield* member(row.post, name, task)
              }
              yield* recordPartyUpdate(app, task, {
                files: files.map((name) => ({ sha: sha(name), member: name, outcome })),
                unresolved: []
              })
              yield* db.advance()
              MutableHashSet.add(accepted, task)
              return 'queued'
            })
          )
      })
      let queue = null
      let proof = false
      let verified = false
      const mapped = []
      const selections = []
      const report = () => ({ queue, autoDownload: false, accepted: true })
      const updates = makePartyUpdates({
        read: (use) => use(app),
        launch: Effect.runFork,
        enabled: () => true,
        signIn: { source: () => 'dedicated', confirm: () => Effect.succeed(proof) },
        maps: {
          status: () => Effect.sync(report),
          startUpdate: (partyId, partyUpdateId, links) =>
            Effect.sync(() => {
              mapped.push(links.map((l) => l.accountId))
              const errors = verified
                ? []
                : [
                    {
                      id: 0,
                      stepId: 'posts',
                      code: 'authRequired',
                      label: { accountId: 'tiktok', category: 'posts' }
                    }
                  ]
              queue = {
                partyId,
                partyUpdateId,
                phase: 'finished',
                runId: partyUpdateId,
                checkpointId: 'before',
                processed: 3,
                total: 3,
                current: null,
                stopping: false,
                problem: null,
                errorCount: errors.length,
                errors
              }
              return report()
            }),
          control: (input) =>
            Effect.gen(function* () {
              expect(input).toEqual({
                action: 'retry',
                runId: queue.runId,
                checkpointId: 'before',
                stepIds: ['posts']
              })
              verified = true
              // The successful, scoped reader finds a prior receipt. Merely
              // opening the sign-in window cannot establish this missing file.
              yield* member(video, 'Video 001.webm', 'prior-video', false)
              yield* db.advance()
              queue = { ...queue, checkpointId: 'after', errors: [], errorCount: 0 }
              return report()
            })
        },
        sync: refresh,
        preview: (job, links) => {
          const accountIds = links.map((link) => link.accountId)
          selections.push(accountIds)
          return batches.preview(
            app,
            {
              partyUpdateId: job.result.updateId,
              partyIds: [partyId],
              accountIds,
              listings: [],
              policy: 'all',
              media: 'all'
            },
            1
          )
        },
        start: (input) => batches.start(app, input, 1),
        batch: (id) =>
          Effect.gen(function* () {
            yield* batches.step(app)
            return (yield* batches.list(app, { id }))[0]
          }),
        receipts: (_, job) =>
          Effect.flatMap(batches.updateFiles(app, job.result.updateId), (delivery) =>
            updateReceipts(app, job, delivery)
          ),
        control: (input) => batches.control(app, input),
        collect: () => Effect.die('unexpected social reader'),
        cancelCollection: () => Effect.die('no active social reader')
      })
      yield* Effect.addFinalizer(() => updates.stop)
      const start = (requestId) => updates.command({ action: 'start', partyId, requestId })
      const result = Effect.gen(function* () {
        for (let i = 0; i < 450; i++) {
          const phase = yield* updates.command({ action: 'status', partyId })
          if (phase.phase === 'finished' || phase.phase === 'paused') {
            return phase
          }
          yield* Effect.sleep(20)
        }
        throw new Error('Moth did not finish')
      })
      const finish = ({ updateId, noticeId }) =>
        updates.command({ action: 'signIn', partyId, updateId, noticeId, accountId: 'tiktok' })
      const { updateId } = yield* start('initial')
      const first = yield* result
      expect(first).toMatchObject({
        phase: 'finished',
        added: 2,
        restored: 1,
        partial: 0,
        missing: 2,
        unverified: 120
      })
      expect((yield* library).total).toBe(37)
      expect(
        (yield* posts({ update: { updateId, result: 'added' } })).rows.map((row) => row.post)
      ).toEqual([red])
      expect((yield* posts({ update: { updateId, result: 'restored' } })).rows).toMatchObject([
        { post: sun, saved: 2 }
      ])
      yield* finish(first)
      const cancelled = yield* result
      expect((yield* library).total).toBe(37)
      expect(cancelled.noticeId).not.toBe(first.noticeId)
      proof = true
      yield* finish(cancelled)
      const last = yield* result
      expect(last).toMatchObject({
        updateId,
        phase: 'finished',
        added: 2,
        restored: 2,
        partial: 0,
        missing: 2,
        unverified: 119,
        noticeId: null
      })
      expect((yield* library).total).toBe(38)
      expect(
        (yield* posts({ update: { updateId, result: 'restored' } })).rows
          .map((row) => row.post)
          .sort()
      ).toEqual([sun, video])
      expect(mapped).toEqual([['x', 'tiktok', 'vsco']])
      expect(selections).toEqual([['x', 'vsco'], ['tiktok']])
      yield* start('repeat')
      expect(yield* result).toMatchObject({
        phase: 'finished',
        added: 0,
        restored: 0,
        missing: 2,
        unverified: 119
      })
      expect((yield* library).total).toBe(38)
      expect(transfers.sort()).toEqual([red, sun, video])
    }).pipe(Effect.scoped),
  30_000
)

const trails = {
  site: 'tiktok',
  account: 'moth.trails',
  url: 'https://www.tiktok.com/@moth.trails'
}
const notes = {
  site: 'instagram',
  account: 'moth.notes',
  url: 'https://www.instagram.com/moth.notes/'
}
const signedOut = Effect.fail(
  MapProblem.make({ code: 'authRequired', state: 'auth-required', message: null })
)

/**
 * The coordinator with the library, the claims and the shared map queue of the desktop. Only the
 * sites, the transfers and the sign-in window are made up. An account's ID is its username.
 */
const workspace = Effect.fnUntraced(function* (...accounts) {
  const root = mkdtempSync(join(tmpdir(), 'party-update-flow-'))
  const storage = makePartyStorage(root)
  yield* Effect.addFinalizer(() =>
    Effect.sync(() => {
      storage.close()
      rmSync(root, { recursive: true, force: true })
    })
  )
  const db = yield* storage.open
  yield* db.write(
    Effect.gen(function* () {
      yield* db.exec("INSERT INTO party VALUES('moth','Moth','person','first')")
      for (const { site, account, url } of accounts) {
        yield* db.exec(
          'INSERT INTO account(id,site,handle,url) VALUES(?,?,?,?)',
          account,
          site,
          account,
          url
        )
        yield* db.exec("INSERT INTO claim VALUES(?,'moth')", account)
      }
    })
  )
  const app = makePartyServices({ db, storage, files: {}, liveTask: () => false })
  const site = {
    visit: () => Effect.succeed('skipped'),
    confirm: () => Effect.succeed(true),
    beforeSave: Effect.void,
    failedDownloads: 0,
    failureReason: 'session',
    windowOpen: false
  }
  const visits = []
  const previews = []
  const logins = []
  const batches = {}
  const file = () => {
    let text = null
    return {
      read: Effect.sync(() => text),
      write: (next) =>
        Effect.sync(() => {
          text = next
        }),
      setAside: Effect.void
    }
  }
  const maps = makePartyMapQueue({
    accounts: () => Effect.succeed([]),
    attempts: file(),
    canMap: (owner, url, claim) =>
      app.directory.canMap(owner, url, claim).pipe(Effect.orElseSucceed(() => false)),
    closing: () => false,
    describe: (_url, category) => ({ category, labelKey: category }),
    download: () => Effect.die(new Error('A check must not download for an update')),
    sources: ({ accountId }) =>
      Stream.succeed({
        category: 'posts',
        key: 'posts',
        labelKey: 'posts',
        map: () =>
          Effect.suspend(() => {
            visits.push(accountId)
            return site.visit(accountId)
          })
      }),
    store: file()
  })
  yield* Effect.addFinalizer(() => maps.stop)
  const updates = makePartyUpdates({
    read: (use) => use(app),
    launch: Effect.runFork,
    enabled: () => true,
    maps,
    signIn: {
      source: () => 'dedicated',
      busy: () => site.windowOpen,
      confirm: (url) =>
        Effect.suspend(() => {
          logins.push(url)
          return site.confirm()
        })
    },
    sync: Effect.void,
    preview: (_job, links) =>
      Effect.gen(function* () {
        previews.push(links.map((link) => link.accountId))
        yield* site.beforeSave
        return {
          token: `batch-${previews.length}`,
          eligible: 1,
          repairs: { downloads: 0 },
          unavailable: 0
        }
      }),
    start: ({ token }) =>
      Effect.sync(() => {
        batches[token] = {
          id: token,
          phase: 'complete',
          failed: site.failedDownloads,
          failureReason: site.failureReason,
          review: 0,
          pending: 0,
          active: 0,
          reason: null
        }
        return batches[token]
      }),
    batch: (id) => Effect.sync(() => batches[id]),
    control: () => Effect.die(new Error('No download batch was left open')),
    receipts: (app, job) =>
      updateReceipts(app, job, {
        files: [],
        items: Object.values(batches)
          .filter((batch) => batch.failed > 0 && job.batches.includes(batch.id))
          .map(({ id, failureReason }) => ({
            partyId,
            batchId: id,
            state: 'failed',
            reason: failureReason,
            unresolved: failureReason === 'session' ? [] : [{ reason: failureReason }]
          }))
      }).pipe(Effect.map((receipt) => ({ ...receipt, added: job.batches.length }))),
    collect: (job, reader, link) =>
      app.collections.enqueue({ ...reader, partyId }, 'gallery-dl', 'bundled', {
        id: job.result.updateId,
        version: link.accountVersion
      }),
    cancelCollection: app.collections.cancel
  })
  yield* Effect.addFinalizer(() => updates.stop)
  const command = (action, input = {}) => updates.command({ action, partyId, ...input })
  const waitFor = (done, read = command('status')) =>
    Effect.gen(function* () {
      for (let turn = 0; turn < 1000; turn++) {
        const value = yield* read
        if (done(value)) {
          return value
        }
        yield* Effect.sleep(20)
      }
      throw new Error(`Still waiting at ${JSON.stringify(yield* read)}`)
    })
  return {
    app,
    db,
    site,
    maps,
    updates,
    visits,
    previews,
    logins,
    command,
    waitFor,
    start: (requestId = 'click') => command('start', { requestId }),
    settled: waitFor((result) => ['finished', 'paused', 'cancelled'].includes(result?.phase)),
    visited: (count) =>
      waitFor(
        (seen) => seen >= count,
        Effect.sync(() => visits.length)
      ),
    signIn: ({ updateId, noticeId }, accountId) =>
      command('signIn', { updateId, noticeId, accountId }),
    stopAccount: (accountId) =>
      app.directory.setAccountUpdates({ partyId, accountId, stopped: true })
  }
})
/** A site that is busy, and needs a moment to let go when its check is stopped. */
const slowSite = () => Effect.never.pipe(Effect.onInterrupt(() => Effect.sleep(400)))
const openSite = () => Effect.succeed('skipped')

it.live('resumes a check although the site has not let go of the paused one yet', () =>
  Effect.gen(function* () {
    const f = yield* workspace(x)
    f.site.visit = slowSite
    const { updateId } = yield* f.start()
    yield* f.visited(1)
    expect(yield* f.command('pause', { updateId })).toMatchObject({ phase: 'paused' })
    expect((yield* f.maps.status({})).queue.stopping).toBe(true)
    f.site.visit = openSite
    yield* f.command('resume', { updateId })
    expect(yield* f.settled).toMatchObject({ phase: 'finished', checked: 1, reason: null })
    expect(f.visits).toEqual(['moth_studio', 'moth_studio'])
  }).pipe(Effect.scoped)
)

it.live('cancelling a check that is still stopping leaves nothing that blocks the next one', () =>
  Effect.gen(function* () {
    const f = yield* workspace(x)
    f.site.visit = slowSite
    const { updateId } = yield* f.start()
    yield* f.visited(1)
    yield* f.command('pause', { updateId })
    expect(yield* f.command('cancel', { updateId })).toMatchObject({ phase: 'cancelled' })
    f.site.visit = openSite
    expect((yield* f.start('again')).updateId).not.toBe(updateId)
    expect(yield* f.settled).toMatchObject({ phase: 'finished', checked: 1 })
  }).pipe(Effect.scoped)
)

for (const moment of ['a check runs', 'an update is paused', 'the sign-in window is open']) {
  it.live(`ends an update when the library forgets a file while ${moment}`, () =>
    Effect.gen(function* () {
      const f = yield* workspace(x, tt)
      // The action behind Library maintenance. It gives the library a new generation.
      const forget = Effect.gen(function* () {
        yield* f.db.exec('INSERT INTO ignored VALUES(?)', sha('Fictional.jpg'))
        const { rows, revision } = yield* f.app.recovery.list(1, { limit: 1 })
        yield* f.app.recovery.clear(1, { id: rows[0].id, revision })
      })
      const signingIn = moment === 'the sign-in window is open'
      if (signingIn) {
        f.site.visit = (id) => (id === tt.account ? signedOut : openSite())
        yield* f.start()
        const offer = yield* f.settled
        expect(offer.noticeId).toBeTruthy()
        f.site.confirm = () => Effect.as(forget, true)
        yield* f.signIn(offer, tt.account)
      } else {
        let hold = true
        f.site.visit = () =>
          Effect.gen(function* () {
            while (hold) {
              yield* Effect.sleep(20)
            }
            return 'skipped'
          })
        const { updateId } = yield* f.start()
        yield* f.visited(1)
        if (moment === 'an update is paused') {
          yield* f.command('pause', { updateId })
          yield* forget
          hold = false
          yield* f.command('resume', { updateId })
        } else {
          yield* forget
          hold = false
        }
      }
      const ended = yield* f.settled
      expect(ended).toMatchObject({
        phase: signingIn ? 'finished' : 'cancelled',
        reason: 'changed',
        noticeId: null
      })
      // Nothing of the old generation goes on, and it does not stand in the way of a new update.
      expect(f.previews).toEqual(signingIn ? [[x.account]] : [])
      if (signingIn) {
        const { queue } = yield* f.maps.status({})
        expect(queue.errorCount).toBe(1)
        yield* f.maps.control({ action: 'cancel', runId: queue.runId })
      }
      f.site.visit = openSite
      expect((yield* f.start('again')).updateId).not.toBe(ended.updateId)
      expect(yield* f.settled).toMatchObject({ phase: 'finished', checked: 2 })
    }).pipe(Effect.scoped)
  )
}

it.live('keeps the offer of the other TikTok account and what an earlier account still needs', () =>
  Effect.gen(function* () {
    const f = yield* workspace(x, tt, trails)
    f.site.visit = (id) => (id === x.account ? openSite() : signedOut)
    f.site.failedDownloads = 1
    yield* f.start()
    const first = yield* f.settled
    expect(first).toMatchObject({ phase: 'finished', reason: 'downloads', added: 1 })
    const offered = (result) =>
      result.issues.filter((issue) => issue.canSignIn).map((issue) => issue.accountId)
    expect(offered(first)).toEqual([tt.account, trails.account])
    // D9: its updates stop while its sign-in window is open, so a real sign-in continues nothing.
    f.site.confirm = () => Effect.as(f.stopAccount(tt.account), true)
    yield* f.signIn(first, tt.account)
    const stopped = yield* f.settled
    expect(f.visits).toHaveLength(3)
    expect(offered(stopped)).toEqual([trails.account])
    expect(stopped).toMatchObject({ phase: 'finished', reason: 'downloads', added: 1 })
    expect(stopped.noticeId).not.toBe(first.noticeId)
    // A window that closes without a sign-in keeps the offer too.
    f.site.confirm = () => Effect.succeed(false)
    yield* f.signIn(stopped, trails.account)
    const unverified = yield* f.settled
    expect(unverified).toMatchObject({ reason: 'downloads', noticeId: expect.any(String) })
    f.site.confirm = () => Effect.succeed(true)
    f.site.visit = openSite
    f.site.failedDownloads = 0
    yield* f.signIn(unverified, trails.account)
    const done = yield* f.settled
    // The failed download of X is still open. Neither X nor the stopped account ran again.
    expect(done).toMatchObject({ phase: 'finished', reason: 'downloads', added: 2, noticeId: null })
    expect(f.visits).toEqual([x.account, tt.account, trails.account, trails.account])
    expect(f.previews).toEqual([[x.account], [trails.account]])
    for (const old of [first, stopped, unverified]) {
      expect((yield* Effect.flip(f.signIn(old, trails.account))).code).toBe('changed')
    }
    expect(f.visits).toHaveLength(4)
  }).pipe(Effect.scoped)
)

it.live('saves the files of the other accounts when one stops during the preview', () =>
  Effect.gen(function* () {
    const f = yield* workspace(x, vsco)
    f.site.beforeSave = Effect.suspend(() =>
      f.previews.length === 1 ? f.stopAccount(vsco.account) : Effect.void
    )
    yield* f.start()
    expect(yield* f.settled).toMatchObject({
      phase: 'finished',
      added: 1,
      issues: [{ accountId: vsco.account, reason: 'changed' }]
    })
    expect(f.previews).toEqual([[x.account, vsco.account], [x.account]])
  }).pipe(Effect.scoped)
)

it.live('only reports failed downloads that still need action', () =>
  Effect.gen(function* () {
    const f = yield* workspace(x)
    f.site.failedDownloads = 1
    for (const reason of [
      'excluded',
      'present',
      'forgotten',
      'dismissed',
      'withdrawn',
      'conflict'
    ]) {
      f.site.failureReason = reason
      yield* f.start(reason)
      expect(yield* f.settled, reason).toMatchObject({
        phase: 'finished',
        reason: reason === 'conflict' ? 'downloads' : null
      })
    }
  }).pipe(Effect.scoped)
)

for (const [failureReason, reason] of [
  ['session', 'downloads'],
  ['excluded', null]
]) {
  it.live(`rechecks the ${failureReason} outcome after a pause while reading comments`, () =>
    Effect.gen(function* () {
      const f = yield* workspace(notes)
      f.site.failedDownloads = 1
      f.site.failureReason = failureReason
      const { updateId } = yield* f.start()
      const queued = (status) =>
        f.db.number('SELECT count(*) n FROM social_run WHERE status=?', status)
      yield* f.waitFor((count) => count === 3, queued('queued'))
      yield* f.command('pause', { updateId })
      expect(yield* queued('cancelled')).toBe(3)
      yield* f.command('resume', { updateId })
      yield* f.waitFor((count) => count === 3, queued('queued'))
      yield* f.db.exec("UPDATE social_run SET status='observed',count=1 WHERE status='queued'")
      expect(yield* f.settled).toMatchObject({ phase: 'finished', reason, issues: [] })
      expect(f.previews).toHaveLength(1)
    }).pipe(Effect.scoped)
  )
}

it.live(
  'returns to an open sign-in from another page and explains a window that is still open',
  () =>
    Effect.gen(function* () {
      const f = yield* workspace(x, tt)
      const { partyUpdate: words, parties, partyAccounts, socialMedia } = en
      const offer = 'Sign in to finish TikTok · @moth.clips'
      const calls = []
      screen.client = {
        'Parties.UpdateParty': (input) => {
          calls.push(input.action)
          return Effect.runPromise(f.updates.command(input))
        }
      }
      const i18n = createInstance()
      yield* Effect.promise(() => i18n.init({ lng: 'en', resources: { en: { translation: en } } }))
      const onRevision = () => undefined
      const Notice = () => {
        const update = usePartyUpdate(partyId, 1, onRevision)
        return createElement(
          Fragment,
          null,
          createElement(PartyUpdateAction, { update }),
          createElement(PartyUpdateSummary, { update, openPosts: vi.fn(), onAccounts: vi.fn() })
        )
      }
      const visit = () => {
        const host = document.createElement('div')
        document.body.append(host)
        const root = createRoot(host)
        root.render(createElement(I18nextProvider, { i18n }, createElement(Notice)))
        return Effect.sync(() => {
          root.unmount()
          host.remove()
        })
      }
      const text = () => document.body.textContent
      const button = (label) =>
        [...document.querySelectorAll('button')].find(
          (node) => node.textContent.trim() === label && !node.disabled
        )
      const shows = (check) =>
        Effect.promise(() => vi.waitFor(check, { interval: 10, timeout: 20_000 }))
      const click = Effect.fnUntraced(function* (label) {
        yield* shows(() => expect(button(label)).toBeTruthy())
        button(label).click()
      })

      f.site.visit = (id) => (id === tt.account ? signedOut : openSite())
      f.site.confirm = () => Effect.never
      let leave = visit()
      yield* click(words.start)
      yield* click(offer)
      yield* shows(() => expect(text()).toContain(words.signingIn))
      // The update waits until the window closes, so the page has to say so.
      expect(text()).toContain(socialMedia.profileSessionHint)
      yield* leave
      expect(text()).not.toContain(words.signingIn)
      leave = visit()
      yield* shows(() => expect(text()).toContain(words.signingIn))
      expect(f.logins).toEqual([tt.url])
      yield* click(parties.cancel)
      yield* shows(() => expect(button(offer)).toBeTruthy())

      // Cancelling leaves the window to the user. It cannot confirm the next attempt.
      f.site.windowOpen = true
      yield* click(offer)
      yield* shows(() =>
        expect(document.querySelector('[role=alert]')?.textContent).toBe(
          socialMedia.profileSessionHint
        )
      )
      expect(text()).not.toContain(words.blocked)
      expect(button(partyAccounts.openChecks)).toBeUndefined()
      expect(f.logins).toHaveLength(1)
      yield* click(parties.close)

      f.site.windowOpen = false
      f.site.confirm = () => Effect.succeed(true)
      f.site.visit = openSite
      yield* click(offer)
      yield* shows(() => {
        expect(button('New files · 2')).toBeTruthy()
        expect(button(offer)).toBeUndefined()
      })
      expect(f.visits).toEqual([x.account, tt.account, tt.account])
      expect(f.logins).toHaveLength(2)
      expect(calls.filter((action) => action !== 'status')).toEqual([
        'start',
        'signIn',
        'cancel',
        'signIn',
        'signIn'
      ])
      yield* leave
    }).pipe(Effect.scoped)
)
