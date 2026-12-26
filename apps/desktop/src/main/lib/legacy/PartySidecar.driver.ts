import { spawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import * as S from 'effect/Schema'
import { discoveryResponseByteLimit } from '../../../shared/PartyDiscovery.model'

const answer = S.Struct({
  status: S.Literals(['complete', 'empty', 'blocked', 'unsupported', 'failed']),
  handle: S.NullOr(S.NonEmptyString.check(S.isPattern(/^[A-Za-z0-9._-]{1,64}$/))),
  native: S.NullOr(S.NonEmptyString.check(S.isPattern(/^[A-Za-z0-9._:-]{1,160}$/)))
})
const decode = S.decodeUnknownSync(S.fromJsonString(answer))
const failed = () => new Error('Parser unavailable')

export interface SidecarInput {
  tool: 'maigret' | 'socid'
  site: string
  handle: string
  url: string
  status: number
  body: string
}

export function sidecarPaths(root: string, packaged: boolean) {
  const dir = join(root, 'party-sidecars')
  return {
    python: packaged
      ? join(root, 'face-recognition/runtime/bin/python3')
      : join(dir, process.platform === 'win32' ? '.venv/Scripts/python.exe' : '.venv/bin/python'),
    worker: join(dir, 'worker.py'),
    pins: packaged ? join(dir, 'pins.json') : undefined
  }
}

export function makePartySidecar(paths: ReturnType<typeof sidecarPaths>) {
  const ready = () =>
    existsSync(paths.python) &&
    existsSync(paths.worker) &&
    (paths.pins === undefined || existsSync(paths.pins))
  const parse = (input: SidecarInput, signal: AbortSignal) =>
    new Promise<typeof answer.Type>((resolve, reject) => {
      if (
        !ready() ||
        signal.aborted ||
        Buffer.byteLength(input.body) > discoveryResponseByteLimit
      ) {
        reject(failed())
        return
      }
      // No cookies, tokens, proxy configuration, participant values or response data in argv.
      const child = spawn(paths.python, ['-I', '-B', '-u', paths.worker], {
        env: {
          LANG: 'C.UTF-8',
          ...(process.platform === 'win32' ? { SystemRoot: process.env.SystemRoot } : {})
        },
        stdio: ['pipe', 'pipe', 'ignore'],
        windowsHide: true
      })
      let output = ''
      const abort = () => {
        child.kill('SIGKILL')
        reject(failed())
      }
      const timer = setTimeout(abort, 8500)
      const done = () => {
        clearTimeout(timer)
        signal.removeEventListener('abort', abort)
      }
      signal.addEventListener('abort', abort, { once: true })
      child.once('error', () => {
        done()
        reject(failed())
      })
      child.stdin.once('error', abort)
      child.stdout.setEncoding('utf8')
      child.stdout.on('data', (chunk: string) => {
        output += chunk
        if (output.length > 2048) {
          abort()
        }
      })
      child.once('close', (code) => {
        done()
        try {
          if (code !== 0 || signal.aborted) {
            throw failed()
          }
          resolve(decode(output))
        } catch {
          reject(failed())
        }
      })
      child.stdin.end(JSON.stringify(input))
    })
  return { ready, parse }
}
