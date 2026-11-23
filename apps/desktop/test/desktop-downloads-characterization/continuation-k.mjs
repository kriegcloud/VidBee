import assert from 'node:assert/strict'
import { ChildProcess, spawn } from 'node:child_process'
import { EventEmitter } from 'node:events'
import { PassThrough } from 'node:stream'
import * as Cause from 'effect/Cause'
import * as Layer from 'effect/Layer'
import * as ManagedRuntime from 'effect/ManagedRuntime'
import {
  deferred,
  Effect,
  finish,
  lib,
  loader,
  mutation,
  outcome,
  queueHarness,
  turns
} from './continuation-harness.mjs'
import { rememberOriginalError } from './fix1-errors.mjs'
export const kCases = {
  async 'K/controls-active-acquiring-prefix'(mutant) {
    const out = []
    for (const phase of ['active', 'prefix', 'acquiring']) {
      for (const control of ['cancel', 'pause']) {
        const gate = deferred()
        let prefix
        const h = queueHarness(mutant, {
          cancelGate: gate,
          onAcquire:
            phase === 'prefix'
              ? (_ctx, _events, queue) => {
                  prefix = queue[control]('a')
                  h.trace.push(['prefix-control-returned', queue.get('a')?.status])
                }
              : undefined
        })
        await h.queue.start()
        if (phase === 'acquiring') {
          const original = h.persist.insertAttempt.bind(h.persist)
          h.persist.insertAttempt = async (input) => {
            h.trace.push(['held-attempt'])
            await gate.promise
            return original(input)
          }
        }
        const adding = h.queue.add({
          id: 'a',
          input: { kind: 'video', url: 'https://fixture.invalid/a' }
        })
        await turns()
        let operation = prefix
        if (phase !== 'prefix') {
          operation = h.queue[control]('a')
          h.trace.push(['control-returned', h.queue.get('a')?.status])
          await turns()
        }
        h.trace.push(['held-state', h.queue.get('a')?.status])
        gate.resolve()
        await adding
        await operation
        await turns()
        if (h.runs[0]) {
          finish(h.runs[0], control === 'pause' ? 'success' : 'cancelled')
          await turns()
        }
        h.trace.push(['after-finish', h.queue.get('a')?.status])
        await h.queue.stop()
        out.push({ phase, control, trace: h.trace })
      }
    }
    return out
  },
  async 'K/late-finish-after-stop'(mutant) {
    const h = queueHarness(mutant)
    await h.queue.start()
    await h.queue.add({ id: 'a', input: { kind: 'video', url: 'https://fixture.invalid/a' } })
    await h.queue.stop()
    h.trace.push(['stopped', h.queue.get('a').status])
    finish(h.runs[0])
    await turns()
    h.trace.push(['late', h.queue.get('a').status])
    return h.trace
  },
  async 'K/real-process-EOF-reap'(mutant) {
    const trace = [],
      load = loader({}, mutant),
      { DownloadProcess } = load('packages/downloader-core/src/DownloadProcess.service.ts'),
      { makeProcessLayer } = load('packages/downloader-core-legacy/src/Process.layer.ts')
    let child, runtime, run
    runtime = ManagedRuntime.make(
      makeProcessLayer(
        () => runtime,
        Cause.squash,
        undefined,
        (...args) => {
          child = spawn(...args)
          return child
        }
      )
    )
    try {
      const api = runtime.runSync(DownloadProcess)
      const acquired = runtime.runSync(
        api.start(
          {
            command: process.execPath,
            argv: [
              '-e',
              "process.stdout.end('one');process.stdin.once('data',()=>{process.stderr.end('two');process.stdin.destroy()})"
            ],
            stdin: 'pipe',
            stdout: 'pipe',
            stderr: 'pipe',
            stdoutConsumption: 'deliver',
            stderrConsumption: 'deliver',
            rawErrorObservation: 'once',
            rawExitObservation: 'omit',
            rawCloseObservation: 'once',
            extendedLifecycle: true,
            detached: false,
            windowsHide: true
          },
          {
            emit: (event) =>
              Effect.sync(() => {
                trace.push([
                  event._tag,
                  event.chunk ? Buffer.from(event.chunk).toString() : event.outcome
                ])
                if (event._tag === 'stdoutEnd') {
                  runtime.runSync(run.writeStdin(new Uint8Array([1])))
                }
              })
          }
        )
      )
      assert.equal(acquired._tag, 'Acquired')
      run = acquired.run
      const completed = await runtime.runPromise(run.lifecycle.awaitReaped)
      return {
        trace,
        completed,
        running: runtime.runSync(run.isRunning),
        stdinEnded: child.stdin.writableEnded
      }
    } finally {
      if (child && child.exitCode === null && child.signalCode === null) {
        child.kill('SIGKILL')
        await new Promise((resolve) => child.once('close', resolve))
      }
      await runtime.dispose()
    }
  },
  async 'K/panic-fallback-transition'(mutant) {
    return kCases['K/panic-precedence'](mutant, ['fallback-transition'])
  },
  async 'K/panic-precedence'(mutant, modes = ['none', 'journal', 'fallback-persist']) {
    const out = []
    for (const failure of modes) {
      const h = queueHarness(mutant)
      await h.queue.start()
      if (failure === 'fallback-transition') {
        await h.queue.setMaxConcurrency(1)
        await h.queue.add({
          id: 'blocker',
          input: { kind: 'video', url: 'https://fixture.invalid/blocker' }
        })
      }
      await h.queue.add({ id: 'a', input: { kind: 'video', url: 'https://fixture.invalid/a' } })
      const journal = h.persist.appendJournal.bind(h.persist),
        upsert = h.persist.upsertTask.bind(h.persist)
      h.persist.appendJournal = async (row) => {
        h.trace.push(['journal', row.op])
        if (failure === 'journal') {
          throw rememberOriginalError(new Error('journal sentinel'))
        }
        return journal(row)
      }
      h.persist.upsertTask = async (row) => {
        h.trace.push(['persist', row.task.status])
        if (failure === 'fallback-persist') {
          throw rememberOriginalError(new Error('fallback persist sentinel'))
        }
        return upsert(row)
      }
      assert(h.queue.service.__transition, 'Private transition locator needs updating')
      const result = await outcome(
        h.queue.promise(
          h.queue.service.__transition(
            'a',
            failure === 'fallback-transition' ? 'completed' : 'queued',
            { trigger: 'invalid', reason: 'oracle' }
          )
        )
      )
      h.trace.push(['state', h.queue.get('a')?.status])
      await h.queue.stop()
      out.push({ failure, result, trace: h.trace })
    }
    return out
  },
  async 'K/retry-reinsertion-ties'(mutant) {
    const trace = []
    let now = 1000
    const scheduled = []
    const load = loader({}, mutant),
      timers = load('packages/task-queue/src/QueueTimers.service.ts').QueueTimers
    const api = load('packages/task-queue/src/scheduler/RetryScheduler.layer.ts')
    const runtime = ManagedRuntime.make(
      Layer.succeed(timers, {
        now: Effect.sync(() => now),
        after: (ms, effect) =>
          Effect.sync(() => {
            scheduled.push({ ms, effect })
            return Effect.void
          })
      })
    )
    let first = true
    try {
      const service = await runtime.runPromise(
        api.make((id, at) =>
          Effect.suspend(() => {
            trace.push(['due', id, at])
            if (id === 'a' && first) {
              first = false
              now = 9000
              return Effect.fail('callback sentinel')
            }
            return Effect.void
          })
        )
      )
      await runtime.runPromise(service.enqueue('a', 1000))
      await runtime.runPromise(service.enqueue('b', 1000))
      await runtime.runPromise(service.tick)
      trace.push(['timers', scheduled.map((t) => t.ms)])
      now = 2000
      await runtime.runPromise(service.tick)
      trace.push(['size', await runtime.runPromise(service.size)])
      await runtime.runPromise(service.stop)
      return trace
    } finally {
      await runtime.dispose()
    }
  },
  async 'K/metadata-process'(mutant) {
    const out = []
    for (const mode of [
      'preabort',
      'abort',
      'success',
      'empty',
      'stderr',
      'signal',
      'error',
      'stdout-error',
      'limit'
    ]) {
      const trace = [],
        child = new EventEmitter()
      Object.assign(child, {
        pid: 42,
        exitCode: null,
        signalCode: null,
        stdout: new EventEmitter(),
        stderr: new EventEmitter()
      })
      const controller = new AbortController(),
        original = Object.assign(rememberOriginalError(new Error('original process failure')), {
          code: 'EHOST'
        })
      if (mode === 'preabort') {
        controller.abort(original)
      }
      const load = loader(
        {
          'node:child_process': {
            spawn: (...args) => {
              trace.push(['spawn', ...args])
              return child
            }
          },
          '@vidbee/task-queue-legacy/process': {
            backgroundChildSpawnOptions: () => ({ detached: true }),
            lowerChildPriority: (pid) => trace.push(['priority', pid]),
            killProcessTree: (...a) => trace.push(['kill', ...a])
          }
        },
        mutant
      )
      const promise = outcome(
        load(`${lib}yt-dlp-metadata-command.ts`).runYtDlpMetadataCommand(
          '/fixture/tool',
          ['arg'],
          controller.signal
        )
      )
      trace.push(['returned'])
      if (mode === 'abort') {
        controller.abort()
      } else if (mode === 'error') {
        child.emit('error', original)
      } else if (mode === 'stdout-error') {
        child.stdout.emit('error', original)
      } else if (mode === 'limit') {
        child.stdout.emit('data', Buffer.alloc(64 * 1024 * 1024 + 1))
      } else if (mode !== 'preabort') {
        if (mode === 'success') {
          const bytes = Buffer.from('€')
          child.stdout.emit('data', bytes.subarray(0, 1))
          child.stdout.emit('data', bytes.subarray(1))
        }
        if (mode === 'stderr') {
          child.stderr.emit('data', Buffer.from('exact stderr'))
        }
        child.exitCode = mode === 'signal' ? null : mode === 'stderr' ? 7 : 0
        child.signalCode = mode === 'signal' ? 'SIGTERM' : null
        child.emit('close', child.exitCode)
      }
      const result = await promise
      child.stdout.emit('data', Buffer.from('late'))
      child.emit('close', 0)
      out.push({ mode, result, trace })
    }
    return out
  },
  async 'K/raw-acquisition-observation'(mutant) {
    const out = []
    for (const unread of [false, true]) {
      for (const activation of ['immediate', 'on-demand']) {
        const child = new ChildProcess(),
          stdout = new PassThrough(),
          stderr = new PassThrough(),
          stdin = new PassThrough(),
          trace = []
        Object.defineProperties(child, {
          pid: { value: 42 },
          stdout: { value: stdout },
          stderr: { value: stderr },
          stdin: { value: stdin }
        })
        child.kill = (signal) => {
          trace.push(['signal', signal])
          Object.defineProperty(child, 'killed', { value: true, configurable: true })
          return true
        }
        const load = loader({}, mutant),
          { DownloadProcess } = load('packages/downloader-core/src/DownloadProcess.service.ts'),
          { makeProcessLayer } = load('packages/downloader-core-legacy/src/Process.layer.ts')
        let runtime
        runtime = ManagedRuntime.make(
          makeProcessLayer(
            () => runtime,
            Cause.squash,
            undefined,
            () => child
          )
        )
        try {
          const api = runtime.runSync(DownloadProcess),
            spec = {
              command: 'fixture',
              argv: [],
              stdin: 'pipe',
              stdout: 'pipe',
              stderr: 'pipe',
              stdoutConsumption: unread ? 'unread' : 'deliver',
              stderrConsumption: 'deliver',
              rawObservationStart: activation,
              rawErrorObservation: 'omit',
              rawExitObservation: 'omit',
              rawCloseObservation: 'on-demand',
              extendedLifecycle: true,
              detached: false,
              windowsHide: true
            }
          const acquired = runtime.runSync(
            api.start(spec, {
              emit: (event) =>
                Effect.sync(() =>
                  trace.push(['event', event._tag, event.chunk ? [...event.chunk] : event.outcome])
                )
            })
          )
          assert.equal(acquired._tag, 'Acquired')
          const run = acquired.run
          trace.push([
            'initial-listeners',
            stdout.listenerCount('data'),
            child.listenerCount('close'),
            child.listenerCount('exit'),
            child.listenerCount('error')
          ])
          stdout.emit('data', Buffer.from('before'))
          runtime.runSync(run.activateObservations)
          runtime.runSync(run.activateObservations)
          runtime.runSync(run.writeStdin(new Uint8Array([1, 2])))
          trace.push(['stdin', [...stdin.read()]])
          stdout.emit('data', Buffer.from('after'))
          runtime.runSync(run.signalChild('SIGTERM'))
          trace.push([
            'running',
            runtime.runSync(run.isRunning),
            runtime.runSync(run.lifecycle.signallingState)
          ])
          let reaped = false
          const waiting = runtime.runPromise(run.lifecycle.awaitReaped).then((value) => {
            reaped = true
            return value
          })
          child.emit('exit', 0, null)
          await turns()
          trace.push(['after-exit', reaped])
          runtime.runSync(run.observeClose)
          child.emit('close', 0, null)
          trace.push(['reaped', await waiting])
          out.push({ unread, activation, trace })
        } finally {
          await runtime.dispose()
        }
      }
    }
    return out
  }
}
export const kMutations = [
  mutation(
    'K/panic-fallback-transition',
    'packages/task-queue/src/TaskQueue.layer.ts',
    'if (Result.isFailure(fallbackResult)) return yield* fallbackResult.failure;',
    'if (Result.isFailure(fallbackResult)) return yield* error;',
    'lose fallback transition precedence'
  ),
  mutation(
    'K/controls-active-acquiring-prefix',
    'packages/task-queue/src/TaskQueue.layer.ts',
    'if (run !== undefined || lookup(starting, id)?.suspended === true) MutableHashMap.set(pendingPause, id, reason);',
    'MutableHashMap.set(pendingPause, id, reason);',
    'retain synchronous-prefix pause'
  ),
  mutation(
    'K/late-finish-after-stop',
    'packages/task-queue/src/TaskQueue.layer.ts',
    'event: ExecutorFinishEvent\n  ): Effect.fn.Return<void> {',
    'event: ExecutorFinishEvent\n  ): Effect.fn.Return<void> { if (!started) return;',
    'ignore late finish after stop'
  ),
  mutation(
    'K/real-process-EOF-reap',
    'packages/downloader-core-legacy/src/Process.layer.ts',
    "emit({ _tag: 'stderrEnd' })",
    "emit({ _tag: 'stderrEnd', outcome: { mutant: true } })",
    'lose raw byte chunk'
  ),

  mutation(
    'K/controls-active-acquiring-prefix',
    'packages/task-queue/src/TaskQueue.layer.ts',
    'yield* applyTransition(id, "cancelled", { trigger: "cancel", reason });\n    const run = lookup(active, id);',
    'yield* timing.turn("mutation.delayed-cancel");\n    const run = lookup(active, id);'
  ),
  mutation(
    'K/panic-precedence',
    'packages/task-queue/src/TaskQueue.layer.ts',
    'if (Result.isFailure(result)) {',
    'if (Result.isFailure(result)) { return yield* result.failure;'
  ),
  mutation(
    'K/retry-reinsertion-ties',
    'packages/task-queue/src/scheduler/RetryScheduler.layer.ts',
    'nextRetryAt: now + 1000',
    'nextRetryAt: (yield* timers.now) + 1000'
  ),
  mutation(
    'K/metadata-process',
    `${lib}yt-dlp-metadata-command.ts`,
    "stdio: ['ignore', 'pipe', 'pipe']",
    "stdio: ['pipe', 'pipe', 'pipe']"
  ),
  mutation(
    'K/raw-acquisition-observation',
    'packages/downloader-core-legacy/src/Process.layer.ts',
    "if (spec.stdoutConsumption !== 'unread') {",
    'if (true) {'
  )
]
