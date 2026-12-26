import { spawn } from 'node:child_process'
import { join } from 'node:path'
import { createInterface } from 'node:readline'
import { pathToFileURL } from 'node:url'
import * as Effect from 'effect/Effect'
import * as S from 'effect/Schema'
import * as Stream from 'effect/Stream'
import { PartyFailure } from '../../../shared/Parties.model'
import { Detection, type FaceDriver } from '../parties/PartyFaces'

const decode = S.decodeUnknownSync(S.fromJsonString(Detection))
const unavailable = () => PartyFailure.make({ code: 'unavailable' })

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
                { stdio: ['ignore', 'pipe', 'ignore'], windowsHide: true }
              )
              const finished = new Promise<boolean>((resolve) => {
                child.once('error', () => resolve(false))
                child.once('close', (code) => resolve(code === 0))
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
            catch: unavailable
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
        const lines = createInterface({
          input: worker.child.stdout,
          crlfDelay: Number.POSITIVE_INFINITY
        })
        return Stream.fromAsyncIterable(lines, unavailable).pipe(
          Stream.mapEffect((line) => Effect.try({ try: () => decode(line), catch: unavailable })),
          Stream.concat(
            Stream.drain(
              Stream.fromEffect(
                Effect.tryPromise({
                  try: async () => {
                    if (!(await worker.finished)) {
                      throw new Error('Face processor failed')
                    }
                  },
                  catch: unavailable
                })
              )
            )
          )
        )
      })
    )
})
