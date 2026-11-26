import { strict as assert } from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { mock } from 'node:test'
import { transform } from 'esbuild'

let registered = []
let calls = []
let logs = []
let mode = 'success'
const original = new Error('injected original failure')
const engine = new Proxy(
  {},
  {
    get(_target, method) {
      return (...args) => {
        calls.push([method, args])
        if (mode === 'throw') {
          throw original
        }
        if (mode === 'reject') {
          return Promise.reject(original)
        }
        return { method, args }
      }
    }
  }
)
mock.module('electron', {
  namedExports: { ipcMain: { handle: (channel, handler) => registered.push([channel, handler]) } }
})
globalThis.d1RegistrationEngine = engine
const engineUrl = new URL('../../../.cache/d1x-engine.mjs', import.meta.url)
mkdirSync(new URL('../../../.cache/', import.meta.url), { recursive: true })
writeFileSync(engineUrl, 'export const downloadEngine = globalThis.d1RegistrationEngine')
const oldConsole = console.error
console.error = (...args) => logs.push(args)
try {
  const source = execFileSync(
    'git',
    ['show', 'f28d553c:apps/desktop/src/main/ipc/services/download-service.ts'],
    { encoding: 'utf8' }
  )
  const { code } = await transform(
    source.replace("'../../lib/download-facade'", JSON.stringify(engineUrl.href)),
    {
      loader: 'ts',
      format: 'esm',
      tsconfigRaw: { compilerOptions: { experimentalDecorators: true } }
    }
  )
  const target = new URL('../../../.cache/d1x-registration-base.mjs', import.meta.url)
  mkdirSync(new URL('../../../.cache/', import.meta.url), { recursive: true })
  writeFileSync(target, code)
  const base = await import(target.href)
  const currentSource = readFileSync(
    new URL('../src/main/ipc/services/download-service.ts', import.meta.url),
    'utf8'
  )
  const currentCode = await transform(
    currentSource
      .replace("'../../lib/download-facade'", JSON.stringify(engineUrl.href))
      .replace(
        "'../legacy/Downloads.entry'",
        JSON.stringify(new URL('../src/main/ipc/legacy/Downloads.entry.ts', import.meta.url).href)
      ),
    { loader: 'ts', format: 'esm' }
  )
  const currentTarget = new URL('../../../.cache/d1x-registration-current.mjs', import.meta.url)
  writeFileSync(currentTarget, currentCode.code)
  const current = await import(currentTarget.href)
  const run = async (Service) => {
    registered = []
    calls = []
    logs = []
    const first = new Service()
    const second = new Service()
    const channels = registered.map(([channel]) => channel)
    const results = []
    const event = { sender: { id: 7 } }
    for (const [channel, invoke] of registered) {
      const method = channel.slice('download.'.length)
      first[method] = () => 'replacement first'
      second[method] = () => 'replacement second'
      for (mode of method === 'updateDownloadInfo'
        ? ['success', 'throw']
        : ['success', 'throw', 'reject']) {
        await invoke(event, 'id', { value: 1 }, ['extra'], undefined).then(
          (value) => {
            results.push([channel, mode, 'value', value])
          },
          (error) => {
            assert.equal(error, original, 'failure object identity')
            results.push([channel, mode, 'failure', error])
          }
        )
      }
    }
    return { channels, calls, results, logs }
  }
  const expected = await run(base.DownloadService)
  const actual = await run(current.DownloadService)
  assert.equal(expected.channels.length, 32, 'all historical channels constructed')
  assert.deepEqual(actual, expected, 'registration, capture, forwarding and wrapper parity')
} finally {
  console.error = oldConsole
}
