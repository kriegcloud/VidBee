import { spawn } from 'node:child_process'
import type { ChildProcess, SpawnOptions } from 'node:child_process'
import type * as Cause from 'effect/Cause'
import * as Deferred from 'effect/Deferred'
import * as Effect from 'effect/Effect'
import * as Layer from 'effect/Layer'
import type * as ManagedRuntime from 'effect/ManagedRuntime'
import { runLegacySync } from '@vidbee/task-queue-legacy/runtime'
import { killProcessTree } from '@vidbee/task-queue-legacy/process'
import { adapterLayer } from '../../downloader-core/src/ProcessCapabilities.layer.js'
import { DownloadProcess, RawProcessPrimitive } from '../../downloader-core/src/DownloadProcess.service.js'
import { HostFailure } from '../../downloader-core/src/Downloader.errors.js'
import type { ProcessEvent, ProcessOutcome, ProcessSignal, ProcessSpec } from '../../downloader-core/src/Process.model.js'

export type RawProcessSpawn = (command: string, argv: readonly string[], options: SpawnOptions) => ChildProcess

export interface RawProcessInvocation {
  readonly acquired?: (child: ChildProcess) => void
  readonly options?: (spec: ProcessSpec, options: SpawnOptions) => SpawnOptions
  readonly stdin?: (spec: ProcessSpec, bytes: Uint8Array) => string | Uint8Array
}

/** Direct listeners preserve synchronous callback delivery and original host error identity. */
export const makeProcessLayer = <R, ER>(
  runtime: () => ManagedRuntime.ManagedRuntime<R, ER>,
  mapError: (cause: Cause.Cause<ER>) => unknown,
  invocation?: RawProcessInvocation,
  spawnFn?: RawProcessSpawn,
) => Layer.succeed(DownloadProcess, DownloadProcess.of({
  start: (spec, sink) => Effect.try({
    try: () => {
      const options: SpawnOptions = {
        ...(spec.env === undefined ? {} : { env: spec.extendEnv ? { ...process.env, ...spec.env } : spec.env }),
        ...(spec.cwd === undefined ? {} : { cwd: spec.cwd }),
        detached: spec.detached,
        windowsHide: spec.windowsHide,
        stdio: [spec.stdin, spec.stdout, spec.stderr],
        ...(spec.abortSignal === undefined ? {} : { signal: spec.abortSignal }),
      }
      const child = (spawnFn ?? spawn)(spec.command, [...spec.argv], invocation?.options?.(spec, options) ?? options)
      invocation?.acquired?.(child)
      const emit = (event: ProcessEvent) => runLegacySync(runtime(), sink.emit(event), mapError)
      const reaped = Deferred.makeUnsafe<ProcessOutcome>()
      const close = (code: number | null, signal: NodeJS.Signals | null) => {
        const outcome: ProcessOutcome = { _tag: 'Raw', code, signal, killed: child.killed }
        try { emit({ _tag: 'complete', outcome }) }
        finally { if (spec.extendedLifecycle) runLegacySync(runtime(), Deferred.succeed(reaped, outcome), mapError) }
      }
      let active = false
      const activate = () => {
        if (active) return
        active = true
      if (spec.stdoutConsumption !== 'unread') {
        child.stdout?.on('data', (chunk: Buffer) => emit({ _tag: 'stdout', chunk: spec.extendedLifecycle && typeof chunk === 'string' ? Buffer.from(chunk, 'utf8') : chunk }))
        if (spec.observeOutputEnd !== false) child.stdout?.on('end', () => emit({ _tag: 'stdoutEnd' }))
      }
      if (spec.stderrConsumption !== 'unread') {
        child.stderr?.on('data', (chunk: Buffer) => emit({ _tag: 'stderr', chunk: spec.extendedLifecycle && typeof chunk === 'string' ? Buffer.from(chunk, 'utf8') : chunk }))
        if (spec.observeOutputEnd !== false) child.stderr?.on('end', () => emit({ _tag: 'stderrEnd' }))
      }
      if (spec.rawErrorObservation !== 'omit' && spec.rawErrorObservation !== 'on-demand') {
        const observe = spec.rawErrorObservation === 'once' ? child.once.bind(child) : child.on.bind(child)
        observe('error', error => emit({ _tag: 'rawError', error }))
      }
      if (spec.rawSpawnObservation === 'once') child.once('spawn', () => emit({ _tag: 'rawSpawn' }))
      if (spec.rawExitObservation !== 'omit') child.on('exit', (code, signal) => emit({ _tag: 'rawExit', code, signal }))
      if (spec.rawCloseObservation === 'once') child.once('close', close)
      else if (spec.rawCloseObservation !== 'on-demand' && spec.rawCloseObservation !== 'omit') child.on('close', close)
      }
      if (spec.rawObservationStart !== 'on-demand') activate()
      const request = (action: () => void) => Effect.try({
        try: action,
        catch: original => new HostFailure({ operation: 'signal', legacyMessage: original instanceof Error ? original.message : String(original), cause: original }),
      })
      return {
        _tag: 'Acquired' as const,
        run: {
          ...(spec.extendedLifecycle ? { lifecycle: {
            signallingState: Effect.sync(() => ({ _tag: 'Raw' as const, killed: child.killed })),
            endInput: Effect.try({
              try: () => { child.stdin?.end() },
              catch: original => new HostFailure({ operation: 'endInput', legacyMessage: original instanceof Error ? original.message : String(original), cause: original }),
            }),
            awaitReaped: Deferred.await(reaped),
            terminate: (graceMs: number) => Effect.tryPromise({
              try: () => new Promise<void>((resolve) => {
                if (child.exitCode !== null || child.signalCode !== null || child.pid === undefined) { resolve(); return }
                const timer = setTimeout(() => {
                  if (child.exitCode === null && child.signalCode === null) child.kill('SIGKILL')
                }, graceMs)
                timer.unref()
                child.once('close', () => { clearTimeout(timer); resolve() })
                child.stdin?.end()
                child.kill('SIGTERM')
              }),
              catch: original => new HostFailure({ operation: 'terminate', legacyMessage: original instanceof Error ? original.message : String(original), cause: original }),
            }),
          } } : {}),
          pid: child.pid,
          backend:"Raw" as const,
          activateObservations: Effect.sync(activate),
          isRunning: Effect.sync(() => child.exitCode === null && child.signalCode === null),
          writeStdin: (bytes: Uint8Array) => Effect.try({
            try: () => { child.stdin?.write(invocation?.stdin?.(spec, bytes) ?? bytes) },
            catch: original => new HostFailure({ operation: 'stdin', legacyMessage: original instanceof Error ? original.message : String(original), cause: original }),
          }),
          observeClose: Effect.sync(() => { child.once('close', close) }),
          observeErrors: Effect.sync(() => { child.once('error', error => emit({ _tag: 'rawError', error })) }),
          signalChild: (signal: ProcessSignal) => request(() => { child.kill(signal) }),
          signalPid: (signal: ProcessSignal) => Effect.sync(() => {
            if (!child.pid) return
            try { process.kill(child.pid, signal) } catch { /* Existing PID-only policy ignores errors. */ }
          }),
          signalGroup: (signal: ProcessSignal) => request(() => { if (child.pid) process.kill(-child.pid, signal) }),
          signalTree: (signal: ProcessSignal) => request(() => {
            const pid = child.pid
            if (!pid) return
            if (signal !== 'SIGINT') return killProcessTree(pid, signal)
            try { process.kill(-pid, signal) } catch { try { process.kill(pid, signal) } catch { /* Already gone. */ } }
          }),
        },
      }
    },
    catch: original => new HostFailure({ operation: 'spawn', legacyMessage: original instanceof Error ? original.message : String(original), cause: original }),
  }),
}))

/** Compatibility composition over the same raw DownloadProcess implementation. */
export const makeProcessCapabilitiesLayer = <R, ER>(
  runtime: () => ManagedRuntime.ManagedRuntime<R, ER>,
  mapError: (cause: Cause.Cause<ER>) => unknown,
  spawnFn?: RawProcessSpawn,
) => adapterLayer.pipe(Layer.provide(makeProcessLayer(runtime, mapError, undefined, spawnFn)))

/** Supplies only the raw primitive to a strict Process driver; no replacement process owner or download orchestration is allocated. */
export const makeRawProcessPrimitiveLayer = <R, ER>(
  runtime: () => ManagedRuntime.ManagedRuntime<R, ER>,
  mapError: (cause: Cause.Cause<ER>) => unknown,
  invocation?: RawProcessInvocation,
  spawnFn?: RawProcessSpawn,
) => Layer.effect(RawProcessPrimitive, DownloadProcess).pipe(Layer.provide(makeProcessLayer(runtime, mapError, invocation, spawnFn)))
