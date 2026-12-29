import { createHash } from 'node:crypto'
import { readFile, rm } from 'node:fs/promises'
import { SPEECH_DENOISE_MODEL } from '@vidbee/transcription/SpeechDenoise.model'
import { ModelManager, sherpaWorkerEnv } from '@vidbee/transcription-legacy'
import * as Deferred from 'effect/Deferred'
import * as Effect from 'effect/Effect'
import * as Fiber from 'effect/Fiber'
import { ipcMain, MessageChannelMain, type MessagePortMain, utilityProcess } from 'electron'
import { clearVoiceChannel } from '../../../shared/ClearVoice.model'
import { electronLog as log } from '../../logging/ElectronLog.driver'
import { type ClearVoiceHost, serveClearVoice } from '../ClearVoice.program'
import { resolveWorkerBundle } from '../transcription-worker-path'

/** A download that stands still for this long is given up, so the next try starts a new one. */
const STALLED_MS = 20_000
/** The model loads in less than a second. */
const START_MS = 20_000

const asError = (cause: unknown): Error =>
  cause instanceof Error ? cause : new Error(String(cause))

/** The same as `fetch`, but it does not wait forever for a server that went silent. */
const fetchSteadily: typeof fetch = async (url, init) => {
  const stalled = new AbortController()
  const timer = setTimeout(
    () => stalled.abort(new Error('The download of the model stands still.')),
    STALLED_MS
  )
  const signals = init?.signal ? [stalled.signal, init.signal] : [stalled.signal]
  const response = await fetch(url, { ...init, signal: AbortSignal.any(signals) })
  const body = response.body?.pipeThrough(
    new TransformStream<Uint8Array, Uint8Array>({
      flush: () => clearTimeout(timer),
      transform(chunk, controller) {
        timer.refresh()
        controller.enqueue(chunk)
      }
    })
  )
  return new Response(body, response)
}

const isDamaged = async (model: string): Promise<boolean> =>
  createHash('sha256')
    .update(await readFile(model))
    .digest('hex') !== SPEECH_DENOISE_MODEL.sha256

/** Serve every window that asks for Clear voice, each with a process of its own. */
export const startClearVoice = (): void => {
  let manager: ModelManager | undefined
  /** One manager for all windows, so two of them share one download. */
  const models = async (): Promise<ModelManager> => {
    const { speechModelsDirectory } = await import('../local-speech-catalog')
    manager ??= new ModelManager({
      catalog: [SPEECH_DENOISE_MODEL],
      fetchImpl: fetchSteadily,
      modelsDir: speechModelsDirectory()
    })
    return manager
  }

  const fetchModel: ClearVoiceHost<MessagePortMain>['model'] = (onProgress) =>
    Effect.tryPromise({
      try: async () => {
        const shared = await models()
        const unsubscribe = shared.subscribe(({ downloading }) => {
          if (downloading) {
            Effect.runSync(onProgress(downloading.received, downloading.total))
          }
        })
        const fetchMissing = () => shared.ensureReady({ groups: [SPEECH_DENOISE_MODEL.group] })
        const file = shared.pathFor(SPEECH_DENOISE_MODEL)
        try {
          await fetchMissing()
          // The manager checks a file only when it fetches it.
          if (await isDamaged(file)) {
            await rm(file, { force: true })
            await fetchMissing()
          }
        } finally {
          unsubscribe()
        }
        return file
      },
      catch: asError
    }).pipe(
      Effect.tapError((error) => Effect.sync(() => log.warn('Clear voice has no model:', error)))
    )

  const startProcess: ClearVoiceHost<MessagePortMain>['start'] = (model) =>
    Effect.gen(function* () {
      const child = yield* Effect.acquireRelease(
        Effect.try({
          try: () =>
            utilityProcess.fork(
              resolveWorkerBundle(import.meta.dirname, 'clear-voice-worker'),
              [],
              {
                env: sherpaWorkerEnv(undefined, { electronAsNode: false }),
                serviceName: 'VidBeep Clear voice',
                stdio: ['ignore', 'ignore', 'pipe']
              }
            ),
          catch: asError
        }),
        (started) =>
          Effect.sync(() => {
            // A process that is still being made cannot be ended yet.
            if (!started.kill()) {
              started.once('spawn', () => started.kill())
            }
          })
      )
      child.stderr?.on('data', (text) => log.warn('The process of Clear voice says:', String(text)))
      const exit = yield* Deferred.make<number>()
      child.once('exit', (code) => {
        Effect.runSync(Deferred.succeed(exit, code))
      })
      const { port1, port2 } = new MessageChannelMain()
      child.postMessage(model, [port1])
      yield* Effect.callback<void>((resume) => {
        child.once('message', () => resume(Effect.void))
      }).pipe(
        Effect.raceFirst(
          Effect.flatMap(Deferred.await(exit), (code) =>
            Effect.fail(new Error(`The process ended with ${code}.`))
          )
        ),
        Effect.timeoutOrElse({
          duration: START_MS,
          orElse: () => Effect.fail(new Error('The process did not answer.'))
        })
      )
      const ended = Effect.map(Deferred.await(exit), (code) => {
        log.warn(`The process of Clear voice ended with ${code}.`)
      })
      return { ended, sound: port2 }
    }).pipe(
      Effect.tapError((error) => Effect.sync(() => log.error('Clear voice cannot start:', error)))
    )

  ipcMain.on(clearVoiceChannel, ({ ports: [window] }) => {
    if (!window) {
      return
    }
    const serving = Effect.runFork(
      serveClearVoice<MessagePortMain>({
        model: fetchModel,
        start: startProcess,
        tell: (status, sound) => Effect.sync(() => window.postMessage(status, sound ? [sound] : []))
      }).pipe(
        Effect.tapDefect((defect) =>
          Effect.sync(() => log.error('Clear voice stopped working:', defect))
        )
      )
    )
    // The window closes its port when somebody switches Clear voice off, and with it when it goes away.
    window.on('close', () => Effect.runFork(Fiber.interrupt(serving)))
    window.start()
  })
}
