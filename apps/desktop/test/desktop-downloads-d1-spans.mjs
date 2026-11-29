import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import * as NodePath from '@effect/platform-node/NodePath'
import * as Cause from 'effect/Cause'
import * as Effect from 'effect/Effect'
import * as Exit from 'effect/Exit'
import * as Layer from 'effect/Layer'
import * as ManagedRuntime from 'effect/ManagedRuntime'
import * as Scheduler from 'effect/Scheduler'
import * as Tracer from 'effect/Tracer'
import { transform } from 'esbuild'
import * as Control from '../src/main/lib/DownloadsControl.driver.ts'
import * as Policy from '../src/main/lib/download-path-policy.ts'
import { tryHost } from '../src/main/lib/MediaFiles.driver.ts'

const compile = async (path, imports) => {
  const module = { exports: {} }
  const { code } = await transform(readFileSync(path, 'utf8'), { loader: 'ts', format: 'cjs' })
  new Function('module', 'exports', 'require', code)(module, module.exports, (id) => {
    assert.ok(Object.hasOwn(imports, id), `adapter import ${id}`)
    return imports[id]
  })
  return module.exports
}

test('compatibility adapters emit no spans with a collecting test tracer', async () => {
  const names = []
  const tracer = Tracer.make({
    span(options) {
      names.push(options.name)
      return new Tracer.NativeSpan(options)
    }
  })
  const traced = (program) => program.pipe(Effect.provideService(Tracer.Tracer, tracer))
  // Inject only runtime execution: the real adapter and complete strict programs run unchanged.
  const adapters = await compile('apps/desktop/src/main/lib/legacy/DownloadsCleanup.entry.ts', {
    'effect/Cause': Cause,
    'effect/Exit': Exit,
    'effect/Scheduler': Scheduler,
    'effect/Effect': { ...Effect, runFork: (program) => Effect.runFork(traced(program)) },
    '../DownloadsControl.driver.js': Control,
    '../MediaFiles.driver.js': { tryHost }
  })
  const task = {
    id: 'task',
    kind: 'video',
    input: { options: { downloadPath: '/dl' } },
    output: {}
  }
  await adapters.cleanupCancelledTask(task, {
    getTaskLog: async () => 'log',
    targets: () => [{ directory: '/dl', basenames: ['part'] }],
    deleteParts: async () => {},
    warn: () => assert.fail('unexpected warning')
  })
  assert.deepEqual(names, [], 'cleanup adapter has no named spans, including inner cleanup')
  await adapters.prepareTaskInput(
    'task',
    { url: 'u', type: 'video' },
    {
      hydrate: async (options) => options,
      applyPath: (options) => options,
      readSettings: () => ({ downloadPath: '/dl' }),
      runtimeSettings: () => ({}),
      resolveKind: (_url, type) => type,
      resolveSource: () => undefined,
      parseSocialOptions: (value) => value,
      mkdir: () => {},
      warn: () => assert.fail('unexpected warning')
    }
  )
  assert.deepEqual(names, [], 'preparation adapter has no named spans')
  await adapters.cancelAllTasks(
    { active: () => [{ id: 'task' }], pendingIds: () => [], getTask: () => task },
    async () => true
  )
  assert.deepEqual(names, [], 'cancel-all adapter has no named spans')
  const runtimes = []
  const policy = await compile('apps/desktop/src/main/lib/download-path-policy.entry.ts', {
    '@effect/platform-node/NodePath': NodePath,
    'effect/Effect': Effect,
    'effect/ManagedRuntime': {
      ...ManagedRuntime,
      make: (layer) => {
        const runtime = ManagedRuntime.make(
          Layer.merge(layer, Layer.succeed(Tracer.Tracer, tracer))
        )
        runtimes.push(runtime)
        return runtime
      }
    },
    './download-path-policy.js': Policy
  })
  try {
    assert.equal(
      policy.resolveStartupDownloadPath({
        currentPath: '/old/video',
        defaultPath: '/dl',
        oldDefaultPath: '/old',
        portableMode: true,
        portableRoot: '/new',
        previousPortableRoot: '/old'
      }),
      '/new/video'
    )
    assert.deepEqual(names, [], 'synchronous resolver and inside-root helper have no named spans')
    Effect.runSync(traced(Effect.withSpan(Effect.void, 'positive tracer control')))
    assert.deepEqual(names, ['positive tracer control'], 'test tracer is active')
  } finally {
    await Promise.all(runtimes.map((runtime) => runtime.dispose()))
  }
})
