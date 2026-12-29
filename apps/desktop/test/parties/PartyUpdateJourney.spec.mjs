import { createHash } from 'node:crypto'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it } from '@effect/vitest'
import * as Effect from 'effect/Effect'
import * as MutableHashSet from 'effect/MutableHashSet'
import { makePartyStorage } from '../../src/main/lib/legacy/PartyStorage.driver.js'
import { makeDownloadBatches } from '../../src/main/lib/parties/PartyDownloadBatches.js'
import { makePartyServices } from '../../src/main/lib/parties/PartyServices.js'
import { recordPartyUpdate } from '../../src/main/lib/parties/PartyUpdateFiles.js'
import { updateReceipts } from '../../src/main/lib/parties/PartyUpdateStore.js'
import { makePartyUpdates } from '../../src/main/lib/parties/PartyUpdates.js'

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
        start: (token) => batches.start(app, { token }, 1),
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
