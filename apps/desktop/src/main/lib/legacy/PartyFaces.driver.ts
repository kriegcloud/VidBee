import { spawn } from 'node:child_process'
import { join } from 'node:path'
import { createInterface } from 'node:readline'
import { pathToFileURL } from 'node:url'
import * as Effect from 'effect/Effect'
import * as S from 'effect/Schema'
import * as Stream from 'effect/Stream'
import type { FaceReason } from '../../../shared/PartyFaces.model'
import { Detection, type FaceDriver, FaceProblem } from '../parties/PartyFaces'

const decode = S.decodeUnknownSync(S.fromJsonString(Detection))
const problem = (reason: FaceReason) => FaceProblem.make({ reason })
const unknown = () => problem('unknown')

/** worker.py ends an unsuccessful run with one line on stderr. */
const reasonFor = (code: number | null, notes: string): FaceReason => {
  // A launcher ends with these when it cannot start Python.
  if (code === 126 || code === 127) {
    return 'engine'
  }
  const message = notes.split('face worker: ').at(-1) ?? ''
  if (message === notes) {
    return 'unknown'
  }
  if (
    /^(OpenCV for Python is not available|Model (file is missing|could not be loaded))/.test(
      message
    )
  ) {
    return 'engine'
  }
  if (message.startsWith('The recognition model ')) {
    return 'unknown'
  }
  if (/^(The photo file is|The video frames are) too large|^MemoryError/.test(message)) {
    return 'large'
  }
  return message.startsWith('The input is not a local file') ? 'changed' : 'unreadable'
}

export const makeFaceDriver = (root: string, busy: () => boolean): FaceDriver => ({
  url: (path) => pathToFileURL(path).href,
  detect: (job) =>
    Stream.unwrap(
      Effect.gen(function* () {
        const worker = yield* Effect.acquireRelease(
          Effect.try({
            try: () => {
              const child = spawn(
                process.env.VIDBEE_FACE_PYTHON ||
                  (process.platform === 'linux' ? join(root, 'runtime/bin/python3.12') : 'python3'),
                [
                  '-I',
                  '-B',
                  '-u',
                  join(root, 'worker.py'),
                  '--models',
                  process.env.VIDBEE_FACE_MODELS || join(root, 'models'),
                  '--input',
                  job.path,
                  '--kind',
                  job.kind,
                  ...(job.deep ? ['--deep'] : [])
                ],
                { stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true }
              )
              let notes = ''
              child.stderr.setEncoding('utf8').on('data', (text: string) => {
                notes = (notes + text).slice(-8192)
              })
              const finished = new Promise<FaceReason | null>((resolve) => {
                child.once('error', () => resolve('engine'))
                child.once('close', (code) => resolve(code === 0 ? null : reasonFor(code, notes)))
              })
              // Give foreground work most of each second, even in a long shot without detections.
              let suspended = false
              let tick = 0
              const timer = setInterval(() => {
                if (
                  child.exitCode !== null ||
                  child.signalCode !== null ||
                  process.platform === 'win32'
                ) {
                  return
                }
                const pause = busy() && ++tick % 5 !== 0
                if (pause !== suspended && child.kill(pause ? 'SIGSTOP' : 'SIGCONT')) {
                  suspended = pause
                }
              }, 200)
              return { child, finished, timer }
            },
            catch: unknown
          }),
          ({ child, timer, finished }) =>
            Effect.promise(async () => {
              clearInterval(timer)
              if (child.exitCode === null && child.signalCode === null) {
                child.kill('SIGKILL')
              }
              await finished
            })
        )
        // The output of a program that never started does not end, so do not wait for it.
        if (worker.child.pid === undefined) {
          return Stream.fail(problem('engine'))
        }
        const lines = createInterface({
          input: worker.child.stdout,
          crlfDelay: Number.POSITIVE_INFINITY
        })
        const outcome = Effect.promise(() => worker.finished).pipe(
          Effect.flatMap((reason) => (reason === null ? Effect.void : Effect.fail(problem(reason))))
        )
        return Stream.fromAsyncIterable(lines, unknown).pipe(
          Stream.mapEffect((line) => Effect.try({ try: () => decode(line), catch: unknown })),
          Stream.concat(Stream.drain(Stream.fromEffect(outcome)))
        )
      })
    )
})
