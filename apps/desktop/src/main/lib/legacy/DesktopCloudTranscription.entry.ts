import { join } from 'node:path'
import type { CloudTranscriptionCatalog } from '@vidbee/transcription/cloud'
import { HostFailure } from '@vidbee/transcription/Transcription.errors'
import type { TranscriptionExecutorOptions } from '@vidbee/transcription-legacy'
import { cloudRunnerLayer } from '@vidbee/transcription-legacy/attachments'
import * as Effect from 'effect/Effect'
import * as Layer from 'effect/Layer'
import * as ManagedRuntime from 'effect/ManagedRuntime'
import * as Scheduler from 'effect/Scheduler'
import { app } from 'electron'
import type { CloudCatalog } from '../../../shared/Transcript.model'
import { legacyPromise } from '../../runtime/LegacyEffect.entry'
import { installDesktopCloudOperations, refreshCloudCredits } from '../cloud-transcription'
import {
  type DesktopCloudHost,
  desktopCloudTranscriptionLayer
} from '../DesktopCloudTranscription.layer'
import { type CloudExecutionResult, DesktopCloudTranscription } from '../DesktopTranscript.service'
import { ffmpegManager } from '../ffmpeg-manager'
import { originalFailure } from '../OriginalFailure.errors'

const carry = (original: unknown) =>
  originalFailure({
    operation: 'CloudTranscribe',
    original,
    legacyMessage: original instanceof Error ? original.message : String(original)
  })
const sync = <A>(run: () => A) => Effect.try({ try: run, catch: carry })
const promise = <A>(run: () => Promise<A>) => Effect.tryPromise({ try: run, catch: carry })

const cloudHost = {
  catalogSession: promise(async () => {
    const { authClient, getDesktopAuthApiUrl } = await import('../auth-client')
    return { baseUrl: getDesktopAuthApiUrl(), cookie: authClient.getCookie() }
  }),
  session: promise(async () => {
    const { authClient, getDesktopAuthApiUrl } = await import('../auth-client')
    const session = await authClient.getSession()
    if (!session.data?.user) {
      return null
    }
    const cookie = authClient.getCookie()
    return { accountId: session.data.user.id, cookie, baseUrl: getDesktopAuthApiUrl() }
  }),
  catalogResponse: ({ baseUrl, cookie }) =>
    promise(() =>
      fetch(`${baseUrl}/api/ai/transcription/capabilities`, {
        headers: { Cookie: cookie },
        signal: AbortSignal.timeout(10_000)
      })
    ),
  upload: ({ session: { baseUrl, cookie }, audio, modelId, requestId, signal }) =>
    promise(() => {
      const parameters = new URLSearchParams({ requestId, modelId })
      const body =
        audio.buffer instanceof ArrayBuffer
          ? new Uint8Array(audio.buffer, audio.byteOffset, audio.byteLength)
          : Uint8Array.from(audio)
      return fetch(`${baseUrl}/api/ai/transcription?${parameters}`, {
        method: 'POST',
        headers: { Cookie: cookie, 'Content-Type': 'audio/wav' },
        body,
        signal: AbortSignal.any([signal, AbortSignal.timeout(105_000)])
      })
    }),
  json: (response) => promise((): Promise<unknown> => response.json()),
  attachCancellation: ({ session: { baseUrl, cookie }, requestId, signal }) =>
    sync(() => {
      const cancel = (): void => {
        void fetch(`${baseUrl}/api/ai/prompt/cancel`, {
          method: 'POST',
          headers: { Cookie: cookie, 'Content-Type': 'application/json' },
          body: JSON.stringify({ requestId }),
          signal: AbortSignal.timeout(10_000)
        }).catch(() => {
          /* Lease recovery releases the hold if cancellation cannot reach Cloud. */
        })
      }
      signal.throwIfAborted()
      signal.addEventListener('abort', cancel, { once: true })
      return Effect.sync(() => signal.removeEventListener('abort', cancel))
    }),
  ffmpegPath: promise(() => ffmpegManager.ensureInitialized()),
  workRoot: sync(() => join(app.getPath('userData'), 'transcript-work')),
  refreshCredits: sync(refreshCloudCredits)
} satisfies DesktopCloudHost

const nativeCloud = desktopCloudTranscriptionLayer(cloudHost).pipe(Layer.provide(cloudRunnerLayer))

type LegacyRun = NonNullable<TranscriptionExecutorOptions['runCloud']>
type LegacyResult = Awaited<ReturnType<LegacyRun>>
type ObservedResult = Pick<CloudExecutionResult, 'result' | 'durationMs'> & {
  cleanup: () => Promise<void>
}

// Retain the declared desktop API. Runtime observations historically omit unchecked fields.
function legacyCatalog(value: CloudCatalog): CloudTranscriptionCatalog
function legacyCatalog(value: CloudCatalog): CloudCatalog | CloudTranscriptionCatalog {
  return value
}

// The retained declaration narrows language, but the package can observe and save other values.
function legacyResult(value: ObservedResult): LegacyResult
function legacyResult(value: ObservedResult): ObservedResult | LegacyResult {
  return value
}

const callbackFailure = (cause: unknown) =>
  HostFailure.make({
    operation: 'cloud-host',
    cause,
    legacyMessage: cause instanceof Error ? cause.message : String(cause)
  })

let acquired: DesktopCloudTranscription['Service'] | undefined

/** The executor borrows the boot-acquired desktop service, including its original host ports. */
export const acquiredDesktopCloud = sync(() => {
  if (acquired === undefined) {
    throw new Error('Desktop cloud transcription is not initialized')
  }
  return acquired
})

const retainedCloud = Layer.effectDiscard(
  Effect.gen(function* () {
    const owner = yield* DesktopCloudTranscription
    const runtime = ManagedRuntime.make(Layer.succeed(Scheduler.PreventSchedulerYield, true))
    const run = <A, Failure>(effect: Effect.Effect<A, Failure>) =>
      legacyPromise({ runtime, effect })
    const observeCallback = (callback: () => void) =>
      Effect.try({ try: callback, catch: callbackFailure })
    yield* Effect.acquireRelease(
      Effect.sync(() => {
        const remove = installDesktopCloudOperations({
          catalog: () => run(owner.loadCloudTranscriptionModels.pipe(Effect.map(legacyCatalog))),
          run: (input) =>
            run(
              owner
                .runDesktopCloudTranscription(input, {
                  progress: (stage, percent) =>
                    observeCallback(() => input.onProgress(stage, percent)),
                  partial: (segment) => observeCallback(() => input.onPartial(segment))
                })
                .pipe(
                  Effect.map(({ result, durationMs, cleanup }) =>
                    legacyResult({
                      result,
                      durationMs,
                      cleanup: () => run(cleanup ?? Effect.void)
                    })
                  )
                )
            )
        })
        acquired = owner
        return remove
      }),
      (remove) =>
        Effect.sync(() => {
          remove()
          if (acquired === owner) {
            acquired = undefined
          }
        }).pipe(Effect.andThen(runtime.disposeEffect))
    )
  })
)

/** Borrow the package checkpoint runner for the scoped native and retained desktop callers. */
export const desktopCloudLive = retainedCloud.pipe(Layer.provideMerge(nativeCloud))
