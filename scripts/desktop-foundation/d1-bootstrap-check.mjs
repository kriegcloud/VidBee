import { strict as assert } from 'node:assert/strict'
import { test } from 'node:test'
import * as Deferred from 'effect/Deferred'
import * as Effect from 'effect/Effect'
import * as Stream from 'effect/Stream'
import * as Fiber from 'effect/Fiber'
import * as S from 'effect/Schema'
import { makeDeliveryGate } from '../../apps/desktop/src/renderer/src/transport/DocumentDelivery.service.ts'
import { Output } from '../../apps/desktop/src/renderer/src/transport/ElectronRpc.model.ts'
import { carry } from '../../apps/desktop/src/main/lib/MediaFiles.driver.ts'
import * as Exit from 'effect/Exit'
import * as Logger from 'effect/Logger'
import { runFoundationServer } from '../../apps/desktop/src/main/FoundationServer.entry.ts'
import { makeFoundationEvents } from '../../apps/desktop/src/main/FoundationEvents.service.ts'
import { makeAdmission } from '../../apps/desktop/src/main/ipc/ElectronRpcAdmission.service.ts'
import { createKeyedCoalescer } from '../../apps/desktop/src/main/lib/ipc-coalescer.ts'
import { Downloads } from '../../apps/desktop/src/main/lib/Downloads.service.ts'
import { DownloadsDeeplinkHost } from '../../apps/desktop/src/main/lib/DownloadsDeeplinkHost.service.ts'
import { DesktopApp } from '../../apps/desktop/src/main/App.service.ts'
import { DesktopSettings } from '../../apps/desktop/src/main/Settings.service.ts'
import { DesktopWindow } from '../../apps/desktop/src/main/Window.service.ts'
import { makeOperations } from '../../apps/desktop/src/main/runtime/ApplicationOperations.layer.ts'
import { ApplicationOperations } from '../../apps/desktop/src/main/runtime/ApplicationOperations.service.ts'
import { FoundationRpcs } from '../../apps/desktop/src/shared/Foundation.rpc.ts'
import { DownloadsRpcs } from '../../apps/desktop/src/shared/Downloads.rpc.ts'
import { DesktopRpcConnection, makeClientProtocol } from '../../apps/desktop/src/renderer/src/transport/ElectronRpcClient.layer.ts'
import { makeRetentionLedger } from '../../apps/desktop/src/renderer/src/transport/ElectronRpc.model.ts'

for (const mountDownloads of [false, true]) {
  test(`real foundation bootstrap and shared wire (downloads=${mountDownloads})`, async () => {
    const logs = []
    const defects = []
    await Effect.runPromise(Effect.scoped(Effect.gen(function* () {
      let receiveMain = () => { throw new Error('main listener not installed') }
      let receiveRenderer = () => { throw new Error('renderer listener not installed') }
      let hold = false
      const held = []
      const listeners = {}
      let snapshotPrefixes = 0
      const gate = makeDeliveryGate()
      const registered = yield* Deferred.make()
      const observationHeld = yield* Deferred.make()
      const item = { id: 'task', url: 'https://example.test', title: 'title', type: 'video', status: 'pending', createdAt: 1 }
      const admission = makeAdmission()
      admission.connectNow('document', 'window')
      const operations = yield* makeOperations(admission.operationAccount)
      const ready = yield* Deferred.make()
      const worker = yield* Effect.forkScoped(runFoundationServer({
        mountDownloads,
        coalesce: createKeyedCoalescer,
        handlers: { events: makeFoundationEvents(), epoch: 'epoch', settingsNative: () => { throw new Error('unexpected settings call') } },
        admission,
        ready: () => Deferred.doneUnsafe(ready, Exit.void),
        wire: {
          authorize: () => Effect.succeed(true),
          account: () => Effect.succeed('window'),
          listen: (receive) => Effect.sync(() => { receiveMain = receive }),
          send: (_session, frame) => Effect.sync(() => {
            const parsed = S.decodeSync(S.fromJsonString(Output))(frame)
            if (hold && parsed.message._tag === 'Chunk') {
              held.push(frame)
              Deferred.doneUnsafe(observationHeld, Exit.void)
            } else receiveRenderer(frame)
          })
        }
      }).pipe(
        Effect.provideService(DesktopApp, { forCall: () => ({ getPlatform: Effect.succeed('test-platform') }) }),
        Effect.provideService(DesktopSettings, {}),
        Effect.provideService(DesktopWindow, {}),
        Effect.provideService(ApplicationOperations, operations),
        Effect.provideService(Downloads, {
          getQueueStatus: Effect.succeed({ active: 3, pending: 4 }),
          getActiveDownloads: Effect.sync(() => { snapshotPrefixes++; return [] }),
          registerRaw: (name, listener) => { listeners[name] = listener; return () => { delete listeners[name] } },
          startDownload: () => Effect.sync(() => { listeners['download-queued'](item); return false }),
          cancelDownload: () => Effect.sync(() => { listeners['download-cancelled']('task') }).pipe(Effect.andThen(Effect.fail(carry('cancel', new Error('original cancellation failure')))))
        }),
        Effect.provideService(DownloadsDeeplinkHost, { listen: () => () => {} }),
        Effect.onError((cause) => Effect.sync(() => defects.push(cause)))
      ))
      yield* Deferred.await(ready)
      const ledger = makeRetentionLedger()
      ledger.connect('document', 'window')
      const renderer = yield* makeClientProtocol().pipe(Effect.provideService(DesktopRpcConnection, {
        session: 'document',
        retention: ledger.document('document'),
        listen: (receive) => Effect.sync(() => { receiveRenderer = receive }),
        send: (frame) => Effect.sync(() => receiveMain(frame, 'document', 'window'))
      }))
      const client = yield* renderer.makeClient(FoundationRpcs.merge(DownloadsRpcs))
      const foundation = yield* client['App.GetPlatform']()
      assert.deepEqual(foundation.exit, { _tag: 'Success', value: 'test-platform' })
      if (mountDownloads) {
        const downloads = yield* client['Downloads.GetQueueStatus']()
        assert.deepEqual(downloads.exit, { _tag: 'Success', value: { active: 3, pending: 4 } })
        yield* Effect.forkScoped(client['Downloads.Watch']().pipe(Stream.runForEach((event) => Effect.sync(() => {
          if (event._tag === 'Registered') {
            gate.applied({ token: event.token, epoch: event.epoch, through: 0 })
            Deferred.doneUnsafe(registered, Exit.succeed(event))
          } else gate.applied({ token: event.token, epoch: event.epoch, through: event.sequence })
        }))))
        const registration = yield* Deferred.await(registered)
        for (const token of [
          { ...registration.token, client: 'foreign' },
          { ...registration.token, generation: 0 },
          { ...registration.token, family: 'transcript' },
          { ...registration.token, serial: registration.token.serial + 1 }
        ]) {
          const invalid = yield* Effect.exit(client['Downloads.GetActiveDownloads']({ token }))
          assert.equal(Exit.isFailure(invalid), true, 'invalid token fails at transport boundary')
        }
        assert.equal(snapshotPrefixes, 0, 'invalid snapshots execute zero application prefixes')
        const active = yield* client['Downloads.GetActiveDownloads']({ token: registration.token })
        assert.deepEqual(active.exit, { _tag: 'Success', value: [] })
        assert.equal(snapshotPrefixes, 1, 'active downloads token admits the snapshot')
        hold = true
        const start = yield* client['Downloads.StartDownload']({ id: 'task', options: { url: item.url, type: 'video', format: 'best' } })
        assert.deepEqual(start.exit, { _tag: 'Success', value: false }, 'false acknowledgement retained')
        yield* Deferred.await(observationHeld)
        assert.equal(start.cuts.length, 1, 'Start carries the active downloads cut')
        assert.equal(start.cuts[0].through, 1, 'queued publication prefix')
        const waiting = yield* Effect.forkScoped(gate.awaitCuts(start.cuts))
        yield* Effect.yieldNow
        assert.equal(waiting.pollUnsafe(), undefined, 'awaitCuts waits for held Queued')
        hold = false
        for (const frame of held.splice(0)) receiveRenderer(frame)
        yield* Fiber.join(waiting)
        const cancelled = yield* client['Downloads.CancelDownload']({ id: 'task' })
        assert.equal(cancelled.exit._tag, 'Failure')
        assert.deepEqual({ ...cancelled.exit.error, message: cancelled.exit.error.message }, {
          _tag: 'DownloadsFailure', operation: 'cancel', message: 'original cancellation failure', kind: 'process'
        })
        assert.equal(cancelled.cuts[0].through, 2, 'failure captures the published prefix')
        yield* gate.awaitCuts(cancelled.cuts)
      }
      assert.equal(worker.pollUnsafe(), undefined, 'server remains alive')
      assert.deepEqual(defects, [], 'no worker defects')
      assert.deepEqual(logs, [], 'no fatal or error worker logs')
    })).pipe(
      Effect.provide(Logger.layer([Logger.make((entry) => { if (entry.logLevel === 'Fatal' || entry.logLevel === 'Error') logs.push(entry.message) })])),
      Effect.timeout('10 seconds')
    ))
  })
}
