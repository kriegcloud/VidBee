import { isAbsolute, join } from 'node:path'
import { Worker } from 'node:worker_threads'
import * as Effect from 'effect/Effect'
import * as S from 'effect/Schema'
import { PartyFailure } from '../../../shared/Parties.model'
import { Observation, ParticipantData } from '../../../shared/PartyDiscovery.model'
import { fail } from '../parties/PartyStore'

export const participantWorkerPath = (directory: string) =>
  join(
    directory.replace(/([/\\])app\.asar([/\\])/, '$1app.asar.unpacked$2'),
    'party-participant-worker.js'
  )

// Both imports and saved HTML can expand substantially. Parse one bounded input in
// a disposable worker so a malformed page cannot stall Electron or follow any URL.
const runWorker = (
  input: string | { body: string; url: string },
  signal: AbortSignal,
  workerPath = participantWorkerPath(import.meta.dirname)
) =>
  new Promise<unknown>((resolve, reject) => {
    signal.throwIfAborted()
    const worker = new Worker(workerPath, {
      workerData: input,
      execArgv: [],
      resourceLimits: { maxOldGenerationSizeMb: 256 }
    })
    const stop = () => {
      worker.removeListener('exit', cancel)
      clearTimeout(timer)
      signal.removeEventListener('abort', cancel)
      void worker.terminate()
    }
    const cancel = () => {
      stop()
      reject(new Error('Parser unavailable'))
    }
    const timer = setTimeout(cancel, typeof input === 'string' ? 30_000 : 10_000)
    signal.addEventListener('abort', cancel, { once: true })
    worker.once('message', (data: unknown) => {
      stop()
      resolve(data)
    })
    worker.once('error', cancel)
    worker.once('exit', cancel)
  })

const Page = S.Struct({ links: S.NullOr(S.Array(Observation).check(S.isMaxLength(101))) })

export const readDeclarations = async (body: string, url: string, signal: AbortSignal) => {
  const data = await runWorker({ body, url }, signal)
  if (!S.is(Page)(data)) {
    throw new Error('Invalid page')
  }
  return data.links
}

export const readParticipant = (
  file: string,
  workerPath = participantWorkerPath(import.meta.dirname)
) =>
  isAbsolute(file) && /\.(?:vcf|vcard|jcard|json|zip)$/i.test(file)
    ? Effect.tryPromise({
        try: (signal) => runWorker(file, signal, workerPath),
        catch: () => PartyFailure.make({ code: 'unavailable' })
      }).pipe(
        Effect.flatMap((data) =>
          S.is(ParticipantData)(data) ? Effect.succeed(data) : fail('invalid')
        )
      )
    : fail('invalid')

export const participantFile = (choose: () => Promise<string | undefined>) => (file?: string) =>
  (file === undefined
    ? Effect.tryPromise({
        try: choose,
        catch: () => PartyFailure.make({ code: 'unavailable' })
      })
    : Effect.succeed(file)
  ).pipe(Effect.flatMap((path) => (path ? readParticipant(path) : fail('cancelled'))))
