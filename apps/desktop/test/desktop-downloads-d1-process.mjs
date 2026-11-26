import { strict as assert } from 'node:assert/strict'
import { Buffer } from 'node:buffer'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { EventEmitter } from 'node:events'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import * as Effect from 'effect/Effect'
import * as Fiber from 'effect/Fiber'
import * as Layer from 'effect/Layer'
import * as P from 'effect/Predicate'
import * as Str from 'effect/String'
import { transform } from 'esbuild'
import { captureMetadata, layer } from '../src/main/lib/MetadataProcess.driver.ts'
import { MetadataProcess } from '../src/main/lib/MetadataProcess.service.ts'
import { MetadataProcessHost } from '../src/main/lib/MetadataProcessHost.service.ts'

const baseSource = (name) =>
  execFileSync('git', ['show', `f28d553c:apps/desktop/src/main/lib/${name}.ts`], {
    encoding: 'utf8'
  })
const compile = async (source) => (await transform(source, { loader: 'ts', format: 'cjs' })).code
const bounded = { exports: {} }
new Function('module', 'exports', 'require', await compile(baseSource('bounded-output-buffer')))(
  bounded,
  bounded.exports,
  (id) => {
    if (id === 'effect/Predicate') {
      return P
    }
    if (id === 'effect/String') {
      return Str
    }
    throw new Error(`Unexpected import ${id}`)
  }
)
const processCode = await compile(baseSource('yt-dlp-metadata-command'))
const currentCode = await compile(
  readFileSync('apps/desktop/src/main/lib/yt-dlp-metadata-command.ts', 'utf8')
)
const supplierCode = await compile(
  readFileSync('apps/desktop/src/main/lib/legacy/MetadataProcess.entry.ts', 'utf8')
)
const native = (host, current = false, supplier = false) => {
  const module = { exports: {} }
  new Function(
    'module',
    'exports',
    'require',
    supplier ? supplierCode : current ? currentCode : processCode
  )(module, module.exports, (id) => {
    if (id === 'effect/Layer') {
      return Layer
    }
    if (id === '../MetadataProcessHost.service.js') {
      return { MetadataProcessHost }
    }
    if (id === 'node:child_process') {
      return { spawn: host.spawn }
    }
    if (id === '@vidbee/task-queue-legacy/process') {
      return {
        backgroundChildSpawnOptions: () => ({}),
        lowerChildPriority: host.lowerPriority,
        killProcessTree: host.kill
      }
    }
    if (id === './MetadataProcess.driver') {
      return { captureMetadata }
    }
    if (id === './bounded-output-buffer') {
      return bounded.exports
    }
    throw new Error(`Unexpected import ${id}`)
  })
  return supplier ? module.exports.metadataProcessHostLayer : module.exports.runYtDlpMetadataCommand
}
const fixture = (scenario, observeOptions) => {
  const argv = ['-j', 'url']
  const trace = []
  const child = new EventEmitter()
  child.pid = 123
  child.exitCode = null
  child.signalCode = null
  child.stdout = new EventEmitter()
  child.stderr = new EventEmitter()
  const controller = new AbortController()
  const original = new Error('original child failure')
  const host = {
    spawn: (executable, args, options) => {
      trace.push(['spawn', executable, args, args === argv, ...(observeOptions ? [options] : [])])
      if (scenario === 'spawn-throw') {
        throw original
      }
      return child
    },
    lowerPriority: (pid) => {
      trace.push(['priority', pid])
      if (scenario === 'priority-throw') {
        throw original
      }
    },
    kill: (pid) => trace.push(['kill', pid, 'SIGKILL'])
  }
  const add = controller.signal.addEventListener.bind(controller.signal)
  const remove = controller.signal.removeEventListener.bind(controller.signal)
  controller.signal.addEventListener = (...args) => {
    trace.push(['listen', args[0], args[2]])
    add(...args)
    if (scenario === 'abort-on-listen') {
      controller.abort(original)
    }
  }
  controller.signal.removeEventListener = (...args) => {
    trace.push(['unlisten', args[0]])
    remove(...args)
  }
  if (scenario === 'pre-aborted') {
    controller.abort(original)
  }
  const close = (code) => {
    child.exitCode = code
    child.emit('close', code)
  }
  const drive = () => {
    if (['pre-aborted', 'spawn-throw', 'priority-throw', 'abort-on-listen'].includes(scenario)) {
      return
    }
    if (scenario === 'success' || scenario === 'late-output') {
      const bytes = Buffer.from('a😀b')
      child.stdout.emit('data', bytes.subarray(0, 3))
      child.stdout.emit('data', bytes.subarray(3))
      close(0)
      if (scenario === 'late-output') {
        child.stdout.emit('data', Buffer.from('discard'))
        child.stderr.emit('data', Buffer.from('discard'))
        child.emit('error', original)
        child.emit('close', 3)
        controller.abort(original)
      }
    } else if (scenario === 'nonzero-output') {
      child.stdout.emit('data', Buffer.from('partial'))
      close(7)
    } else if (scenario === 'empty') {
      close(0)
    } else if (scenario === 'bad-exit') {
      close(9)
    } else if (scenario === 'null-exit') {
      child.emit('close', null)
    } else if (scenario === 'stderr') {
      child.stderr.emit('data', Buffer.from('diagnostic'))
      close(1)
    } else if (scenario === 'stderr-cap') {
      child.stderr.emit('data', Buffer.alloc(8 * 1024 * 1024, 120))
      child.stderr.emit('data', Buffer.from('tail'))
      close(1)
    } else if (scenario === 'limit' || scenario === 'exact-limit') {
      const block = Buffer.alloc(1024 * 1024, 120)
      for (let i = 0; i < 64; i++) {
        child.stdout.emit('data', block)
      }
      if (scenario === 'limit') {
        child.stdout.emit('data', Buffer.from('x'))
      }
      close(0)
    } else if (scenario === 'abort') {
      controller.abort(original)
      child.emit('close', null)
    } else if (scenario === 'stdout-error' || scenario === 'stderr-error') {
      child[scenario === 'stdout-error' ? 'stdout' : 'stderr'].emit('error', original)
      child.emit('close', null)
    } else if (scenario === 'child-error') {
      child.emit('error', original)
      child.emit('close', null)
    } else {
      throw new Error(`Unimplemented scenario ${scenario}`)
    }
  }
  return { trace, controller, host, drive, original, child, argv }
}
// Compact exact-byte fingerprints prevent a failed 64 MiB assertion from dumping media-sized output.
const textReceipt = (value) => ({
  length: value.length,
  sha256: createHash('sha256').update(value).digest('hex')
})
const result = (promise, original) =>
  promise.then(
    (value) => ({ value: textReceipt(value) }),
    (error) => ({
      error: { name: error.name, message: textReceipt(error.message), original: error === original }
    })
  )
const run = async (strict, scenario, compatibility = false, supplier = false) => {
  const f = fixture(scenario, compatibility || supplier)
  let promise
  if (strict && !compatibility) {
    const program = Effect.flatMap(MetadataProcess, (service) =>
      service.run('yt-dlp', f.argv, f.controller.signal)
    )
    promise = Effect.runPromise(
      program.pipe(
        Effect.provide(layer),
        supplier
          ? Effect.provide(native(f.host, false, true))
          : Effect.provideService(MetadataProcessHost, f.host),
        Effect.mapError((failure) => failure.original)
      )
    )
  } else {
    promise = native(f.host, strict && compatibility)('yt-dlp', f.argv, f.controller.signal)
  }
  const outcome = result(promise, f.original)
  // Both listener installations must finish in the invoking stack.
  const prefix = [...f.trace]
  f.drive()
  const turns = []
  let settled = false
  outcome.then(() => {
    settled = true
  })
  for (let turn = 0; turn < 12; turn++) {
    await Promise.resolve()
    turns.push({ settled, trace: [...f.trace] })
  }
  return { prefix, trace: f.trace, ...(compatibility ? { turns } : {}), outcome: await outcome }
}
for (const scenario of [
  'success',
  'late-output',
  'pre-aborted',
  'spawn-throw',
  'priority-throw',
  'abort-on-listen',
  'nonzero-output',
  'empty',
  'bad-exit',
  'null-exit',
  'stderr',
  'stderr-cap',
  'limit',
  'exact-limit',
  'abort',
  'stdout-error',
  'stderr-error',
  'child-error'
]) {
  test(`MetadataProcess real driver matches live base: ${scenario}`, async () => {
    assert.deepEqual(await run(true, scenario), await run(false, scenario))
  })
  test(`MetadataProcess actual primitive supplier matches live base: ${scenario}`, async () => {
    assert.deepEqual(
      await run(true, scenario, false, true),
      await run(false, scenario, false, true)
    )
  })
  test(`MetadataProcess actual compatibility shares owner and Promise turns with live base: ${scenario}`, async () => {
    const expected = await run(false, scenario, true)
    // Compile the live base independently; only the current side supplies the new driver import.
    assert.deepEqual(await run(true, scenario, true), expected)
  })
}
test('MetadataProcess fiber interruption releases signal listener and kills its live child once', async () => {
  const f = fixture('success')
  const fiber = Effect.runFork(
    Effect.flatMap(MetadataProcess, (service) =>
      service.run('yt-dlp', [], f.controller.signal)
    ).pipe(Effect.provide(layer), Effect.provideService(MetadataProcessHost, f.host))
  )
  assert.deepEqual(
    f.trace.map((entry) => entry[0]),
    ['spawn', 'priority', 'listen']
  )
  await Effect.runPromise(Fiber.interrupt(fiber))
  assert.deepEqual(
    f.trace.map((entry) => entry[0]),
    ['spawn', 'priority', 'listen', 'unlisten', 'kill']
  )
  f.child.emit('close', null)
  f.controller.abort()
  assert.equal(f.trace.filter((entry) => entry[0] === 'kill').length, 1)
})
