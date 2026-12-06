import { strict as assert } from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { mock } from 'node:test'
import { isDeepStrictEqual } from 'node:util'
import { transform } from 'esbuild'

let registered = []
let calls = []
let logs = []
let mode = 'success'
let release
let phase = []
const original = new Error('injected original failure')
const engine = new Proxy(
  {},
  {
    get(_target, method) {
      calls.push(['acquire', method])
      if (mode === 'acquire-throw') {
        throw original
      }
      return function (...args) {
        calls.push([method, args, this === engine])
        if (mode === 'throw') {
          throw original
        }
        if (mode === 'reject') {
          return Promise.reject(original)
        }
        const value = { method, args }
        if (mode === 'resolved') {
          return Promise.resolve(value)
        }
        if (mode === 'held-success' || mode === 'held-reject') {
          const rejectHeld = mode === 'held-reject'
          return new Promise((resolve, reject) => {
            release = () => {
              phase.push('release')
              if (rejectHeld) {
                reject(original)
              } else {
                resolve(value)
              }
            }
          })
        }
        return value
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
  // Owner-approved additions (PLAN.md amendments 2026-12-05): the profile-mapping job queue
  // registers two channels after cancelInstagramProfileMapping. The base has neither, so the
  // parity receipt leaves them out; they run afterwards on a fresh trace and pin their forwarding.
  const mappingQueueChannels = ['download.listMappingJobs', 'download.cancelMappingJob']
  const run = async (Service) => {
    mode = 'success'
    registered = []
    calls = []
    logs = []
    const first = new Service()
    const second = new Service()
    const channels = registered.map(([channel]) => channel)
    const event = { sender: { id: 7 } }
    const historical = registered.filter(([channel]) => !mappingQueueChannels.includes(channel))
    const added = registered.filter(([channel]) => mappingQueueChannels.includes(channel))
    const exercise = async (entries) => {
      const results = []
      for (const [channel, invoke] of entries) {
        const method = channel.slice('download.'.length)
        const direct = first[method].bind(first)
        first[method] = () => 'replacement first'
        second[method] = () => 'replacement second'
        for (const path of ['direct', 'registered']) {
          for (mode of method === 'updateDownloadInfo'
            ? ['success', 'throw', 'acquire-throw']
            : [
                'success',
                'resolved',
                'throw',
                'acquire-throw',
                'reject',
                'held-success',
                'held-reject'
              ]) {
            phase = []
            release = undefined
            const snapshots = []
            // Each scenario records only its own engine calls, so an earlier scenario's
            // forwarding cannot stand in for a later one that never reached the engine.
            const offset = calls.length
            const snapshot = () => ({
              calls: calls.slice(offset),
              logs: [...logs],
              phase: [...phase]
            })
            try {
              const value = (path === 'direct' ? direct : invoke)(
                event,
                'id',
                { value: 1 },
                ['extra'],
                undefined
              )
              phase.push(['return', value instanceof Promise ? 'promise' : value])
              Promise.resolve(value).then(
                (result) => phase.push(['value', result]),
                (error) => {
                  assert.equal(error, original, 'failure object identity')
                  phase.push(['rejection', error])
                }
              )
            } catch (error) {
              if (error !== original) {
                throw error
              }
              assert.equal(error, original, 'synchronous failure object identity')
              phase.push(['throw', error])
            }
            snapshots.push(snapshot())
            for (let turn = 0; turn < 60; turn += 1) {
              if (turn === 12 && release) {
                release()
              }
              await Promise.resolve()
              snapshots.push(snapshot())
            }
            assert.ok(
              phase.some(
                (entry) =>
                  Array.isArray(entry) && ['value', 'rejection', 'throw'].includes(entry[0])
              ),
              `${channel} ${path} ${mode} must settle`
            )
            results.push([channel, path, mode, snapshots])
          }
        }
      }
      return results
    }
    const results = await exercise(historical)
    const receipt = { channels, calls: [...calls], results, logs: [...logs] }
    calls = []
    logs = []
    return { receipt, added: await exercise(added) }
  }
  const { receipt: expected, added: none } = await run(base.DownloadService)
  const { receipt: actual, added } = await run(current.DownloadService)
  assert.equal(none.length, 0, 'the base registers no mapping-queue channel')
  assert.equal(expected.channels.length, 32, 'all historical channels constructed')
  assert.equal(
    expected.results.length,
    440,
    'all methods, paths and provider timing scenarios executed'
  )
  const anchor = expected.channels.indexOf('download.cancelInstagramProfileMapping') + 1
  assert.ok(anchor > 0, 'historical cancelInstagramProfileMapping channel')
  assert.ok(
    isDeepStrictEqual(actual, {
      ...expected,
      channels: [
        ...expected.channels.slice(0, anchor),
        ...mappingQueueChannels,
        ...expected.channels.slice(anchor)
      ]
    }),
    'registration, capture, forwarding and wrapper parity'
  )
  assert.equal(added.length, 28, 'both added methods, paths and timing scenarios executed')
  for (const [channel, path, scenario, snapshots] of added) {
    const method = channel.slice('download.'.length)
    const last = snapshots.at(-1)
    assert.ok(
      last.calls.some((entry) => isDeepStrictEqual(entry, ['acquire', method])),
      `${channel} ${path} ${scenario} acquires the engine method`
    )
    if (scenario !== 'acquire-throw') {
      assert.ok(
        last.calls.some((entry) =>
          isDeepStrictEqual(entry, [method, method === 'listMappingJobs' ? [] : ['id'], true])
        ),
        `${channel} ${path} ${scenario} forwards to the engine`
      )
    }
  }
} finally {
  console.error = oldConsole
}
