import assert from 'node:assert/strict'
import { test } from 'node:test'
import { InstagramProfileInspector } from '@vidbee/downloader-core/instagram-profile'
import { OutputProbe } from '@vidbee/task-queue/OutputProbe.service'
import { ProcessControl } from '@vidbee/task-queue/ProcessControl.service'
import { layer as admissionLayer } from '@vidbee/task-queue/SourceAdmission.layer'
import { TaskExecutor } from '@vidbee/task-queue/TaskExecutor.service'
import { layerMemory } from '@vidbee/task-queue/TaskPersistence.layer'
import { TaskQueueAPI } from '@vidbee/task-queue-legacy'
import { QueueAttachment } from '@vidbee/task-queue-legacy/QueueAttachment.service'
import * as Cause from 'effect/Cause'
import * as Effect from 'effect/Effect'
import * as Exit from 'effect/Exit'
import * as Layer from 'effect/Layer'
import { DesktopPowerSave } from '../src/main/lib/DesktopPowerSave.service.js'
import { layer as hostLayer } from '../src/main/lib/DesktopQueueHost.layer.js'
import {
  DesktopQueueBlocker,
  DesktopQueueCaps,
  DesktopQueueDatabase,
  DesktopQueueLifecycle,
  DesktopQueueLog,
  DesktopQueueMemory,
  DesktopQueuePaths,
  DesktopQueuePolicy,
  DesktopQueueProfiles,
  DesktopQueuePublication,
  DesktopQueueSettings,
  DesktopQueueView
} from '../src/main/lib/DesktopQueueHost.model.js'
import { DesktopQueueHost } from '../src/main/lib/DesktopQueueHost.service.js'
import { attachment, settle } from '../src/main/lib/desktop-queue-attachment.js'
import { MainFailure } from '../src/main/lib/MainFailure.errors.js'

const failure = (operation: string, original: unknown) =>
  MainFailure.make({
    operation,
    legacyMessage: original instanceof Error ? original.message : 'queue host failed',
    original
  })

test('settle rethrows the original queue log error', () => {
  const original = Object.assign(new Error('queue log'), { code: 'ENOENT' })
  let thrown: unknown
  try {
    settle(Exit.fail(original))
  } catch (error) {
    thrown = error
  }
  assert.equal(thrown, original)
})

test('compatibility attachment survives dispose like legacy queue singleton', async () => {
  const gated = layerMemory
  const noopCaps = Layer.succeed(DesktopQueueCaps, {
    construction: () => Effect.void,
    restore: () => Effect.void
  })
  const ports = Layer.mergeAll(
    Layer.succeed(DesktopQueueSettings, {
      get: (key: string) =>
        Effect.succeed(
          key === 'maxConcurrentDownloads' ? 3 : key === 'maxConcurrentTranscriptions' ? 2 : ''
        )
    }),
    Layer.succeed(DesktopQueuePaths, {
      downloads: Effect.succeed('/fixture/downloads'),
      userData: Effect.succeed('/fixture/userData')
    }),
    Layer.succeed(DesktopQueueDatabase, {
      open: Effect.sync(() => {
        throw failure('open', new Error('database sentinel'))
      }),
      countTasks: Effect.fail(failure('count', new Error('database sentinel')))
    }),
    Layer.succeed(DesktopQueueLog, {
      info: () => Effect.void,
      warn: () => Effect.void
    }),
    Layer.succeed(DesktopQueuePublication, {
      publish: () => Effect.void
    }),
    Layer.succeed(DesktopQueueLifecycle, { stopAutoTranscription: Effect.void }),
    Layer.succeed(DesktopQueueProfiles, {
      rawStops: { instagram: () => undefined, onlyFans: () => undefined, fansly: () => undefined },
      onlyFans: Effect.sync(() => ({ stop: Effect.void })),
      fansly: Effect.sync(() => ({ stop: Effect.void })),
      instagram: Effect.sync(() =>
        InstagramProfileInspector.of({
          get: Effect.die('unused'),
          list: Effect.die('unused'),
          inspect: Effect.die('unused'),
          request: Effect.die('unused'),
          cancel: () => false,
          stop: Effect.void
        })
      )
    }),
    Layer.succeed(DesktopQueuePolicy, { idleQueueKickMs: 0 }),
    Layer.succeed(DesktopQueueMemory, { persistence: gated }),
    Layer.succeed(DesktopPowerSave, {
      readActive: Effect.die('unused'),
      startGuard: () => Effect.succeed(() => {})
    }),
    Layer.succeed(DesktopQueueBlocker, {
      isStarted: () => Effect.succeed(false),
      start: () => Effect.succeed(1),
      stop: () => Effect.succeed(true)
    }),
    Layer.succeed(OutputProbe, { filePresent: () => Effect.succeed(true) }),
    Layer.succeed(ProcessControl, {
      kill: () => Effect.void,
      isAlive: () => Effect.succeed(false),
      startTime: () => Effect.succeed(null)
    }),
    Layer.succeed(TaskExecutor, {
      run: () => Effect.succeed({ cancel: () => Effect.void, pause: Effect.void })
    }),
    admissionLayer,
    noopCaps
  )
  const stack = Layer.mergeAll(attachment).pipe(
    Layer.provideMerge(hostLayer),
    Layer.provideMerge(ports)
  )
  await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const scope = yield* Effect.scope
        const context = yield* Layer.buildWithScope(stack, scope)
        return yield* Effect.gen(function* () {
          const host = yield* DesktopQueueHost
          const view = yield* DesktopQueueView
          const before = yield* QueueAttachment
          yield* host.start
          yield* host.dispose
          const hostAgain = yield* host.queue.pipe(Effect.exit)
          assert.equal(Exit.isFailure(hostAgain), true)
          const squashed = Exit.isFailure(hostAgain) ? Cause.squash(hostAgain.cause) : undefined
          assert.ok(squashed instanceof MainFailure)
          assert.equal(squashed.operation, 'dispose')
          assert.equal(squashed.legacyMessage, 'Desktop queue host is disposed')
          const viewAgain = yield* view.queue.pipe(Effect.exit)
          assert.equal(Exit.isFailure(viewAgain), true)
          const listed = before.api.list({ limit: 5, cursor: null })
          assert.ok(listed)
        }).pipe(Effect.provideContext(context))
      })
    )
  )
})

test('compatibility attachment shares one queue and stable api', async () => {
  const gated = layerMemory
  const noopCaps = Layer.succeed(DesktopQueueCaps, {
    construction: () => Effect.void,
    restore: () => Effect.void
  })
  const ports = Layer.mergeAll(
    Layer.succeed(DesktopQueueSettings, {
      get: (key: string) =>
        Effect.succeed(
          key === 'maxConcurrentDownloads' ? 3 : key === 'maxConcurrentTranscriptions' ? 2 : ''
        )
    }),
    Layer.succeed(DesktopQueuePaths, {
      downloads: Effect.succeed('/fixture/downloads'),
      userData: Effect.succeed('/fixture/userData')
    }),
    Layer.succeed(DesktopQueueDatabase, {
      open: Effect.sync(() => {
        throw failure('open', new Error('database sentinel'))
      }),
      countTasks: Effect.fail(failure('count', new Error('database sentinel')))
    }),
    Layer.succeed(DesktopQueueLog, {
      info: () => Effect.void,
      warn: () => Effect.void
    }),
    Layer.succeed(DesktopQueuePublication, {
      publish: () => Effect.void
    }),
    Layer.succeed(DesktopQueueLifecycle, { stopAutoTranscription: Effect.void }),
    Layer.succeed(DesktopQueueProfiles, {
      rawStops: { instagram: () => undefined, onlyFans: () => undefined, fansly: () => undefined },
      onlyFans: Effect.sync(() => ({ stop: Effect.void })),
      fansly: Effect.sync(() => ({ stop: Effect.void })),
      instagram: Effect.sync(() =>
        InstagramProfileInspector.of({
          get: Effect.die('unused'),
          list: Effect.die('unused'),
          inspect: Effect.die('unused'),
          request: Effect.die('unused'),
          cancel: () => false,
          stop: Effect.void
        })
      )
    }),
    Layer.succeed(DesktopQueuePolicy, { idleQueueKickMs: 0 }),
    Layer.succeed(DesktopQueueMemory, { persistence: gated }),
    Layer.succeed(DesktopPowerSave, {
      readActive: Effect.die('unused'),
      startGuard: () => Effect.succeed(() => {})
    }),
    Layer.succeed(DesktopQueueBlocker, {
      isStarted: () => Effect.succeed(false),
      start: () => Effect.succeed(1),
      stop: () => Effect.succeed(true)
    }),
    Layer.succeed(OutputProbe, { filePresent: () => Effect.succeed(true) }),
    Layer.succeed(ProcessControl, {
      kill: () => Effect.void,
      isAlive: () => Effect.succeed(false),
      startTime: () => Effect.succeed(null)
    }),
    Layer.succeed(TaskExecutor, {
      run: () => Effect.succeed({ cancel: () => Effect.void, pause: Effect.void })
    }),
    admissionLayer,
    noopCaps
  )
  const stack = Layer.mergeAll(attachment).pipe(
    Layer.provideMerge(hostLayer),
    Layer.provideMerge(ports)
  )
  await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const scope = yield* Effect.scope
        const context = yield* Layer.buildWithScope(stack, scope)
        return yield* Effect.gen(function* () {
          const host = yield* DesktopQueueHost
          const view = yield* DesktopQueueView
          const queue = yield* host.queue
          const viewed = yield* view.queue
          assert.equal(viewed, queue)
          const first = yield* Effect.map(QueueAttachment, ({ api }) => api)
          const second = yield* Effect.map(QueueAttachment, ({ api }) => api)
          assert.equal(first, second)
          const attached = yield* QueueAttachment
          assert.equal(attached.api, first)
          assert.equal(typeof TaskQueueAPI, 'function')
        }).pipe(Effect.provideContext(context))
      })
    )
  )
})
