import { strict as assert } from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { EventEmitter } from 'node:events'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { resolveDownloadTaskKind } from '@vidbee/downloader-core'
import { resolveSocialSource } from '@vidbee/downloader-core/social-media'
import { downloadIdentity, PRIORITY_USER } from '@vidbee/task-queue-legacy'
import * as Cause from 'effect/Cause'
import * as Effect from 'effect/Effect'
import * as Exit from 'effect/Exit'
import * as Scheduler from 'effect/Scheduler'
import { transform } from 'esbuild'
import { toSharedSettings } from '../src/main/download-engine/args-builder.ts'
import * as Control from '../src/main/lib/DownloadsControl.driver.ts'
import * as QueueEvents from '../src/main/lib/download-queue-events.ts'
import { applyAutoVideoDownloadPath } from '../src/main/lib/path-resolver.ts'

const compile = async (source) => (await transform(source, { loader: 'ts', format: 'cjs' })).code
const base = await compile(
  execFileSync('git', ['show', 'f28d553c:apps/desktop/src/main/lib/download-facade.ts'], {
    encoding: 'utf8'
  })
)
const current = await compile(
  readFileSync(new URL('../src/main/lib/download-facade.ts', import.meta.url), 'utf8')
)
const entryCode = await compile(
  readFileSync(new URL('../src/main/lib/legacy/DownloadsCleanup.entry.ts', import.meta.url), 'utf8')
)
const load = (code, imports) => {
  const module = { exports: {} }
  new Function('module', 'exports', 'require', code)(module, module.exports, (id) => {
    if (Object.hasOwn(imports, id)) {
      return imports[id]
    }
    return new Proxy(
      {},
      {
        get: (_target, key) => () => {
          throw new Error(`unexpected start provider ${id}.${String(key)}`)
        }
      }
    )
  })
  return module.exports
}
const entry = load(entryCode, {
  'effect/Effect': Effect,
  'effect/Cause': Cause,
  'effect/Exit': Exit,
  'effect/Scheduler': Scheduler,
  '../DownloadsControl.driver.js': Control
})
const original = new Error('original start failure')
const fixture = (scenario, shape) => {
  const trace = []
  const options = { url: 'https://youtube.com/watch?v=x', type: 'video', ...shape }
  const settings = { downloadPath: '/root', sequentialFilenames: true }
  let engine
  let release
  const held = new Promise((resolve) => {
    release = resolve
  })
  const action = (name, value) => {
    trace.push([name, value])
    if (scenario === `${name}-throw`) {
      throw original
    }
    if (scenario === `${name}-reject`) {
      return Promise.reject(original)
    }
    if (scenario === `${name}-cancel`) {
      engine.pendingStarts.get('client').cancelled = true
    }
    if (scenario === `${name}-replace`) {
      engine.pendingStarts.set('client', { cancelled: false, identity: 'replacement' })
    }
    if (scenario === `${name}-held` || scenario === `${name}-held-cancel`) {
      return held
    }
    return null
  }
  const queue = {
    on: (name) => {
      trace.push(['on', name])
      return queue
    },
    get: (id) => {
      trace.push(['get', id])
      if (scenario === 'get-throw') {
        throw original
      }
      return scenario === 'existing' ? { id } : undefined
    },
    findDuplicateDownload: (input) => {
      trace.push(['duplicate', input])
      if (scenario === 'duplicate-throw') {
        throw original
      }
      return scenario === 'duplicate' ? { id: 'other' } : undefined
    },
    add: (request) =>
      action('add', request) ??
      Promise.resolve({ id: scenario === 'redirect' ? 'other' : request.id }),
    cancel: (id, reason) => action('cancel', { id, reason }) ?? Promise.resolve()
  }
  const add = queue.add
  Object.defineProperty(queue, 'add', {
    get: () => {
      trace.push(['acquire-add'])
      if (scenario === 'add-acquire-throw') {
        throw original
      }
      return add
    }
  })
  const imports = {
    'node:events': { EventEmitter },
    'node:fs': {
      readdirSync: (directory) => {
        trace.push(['list', directory])
        return ['4.mp4']
      },
      mkdirSync: (directory, flags) => {
        trace.push(['mkdir', directory, flags])
        if (scenario === 'mkdir-throw') {
          throw original
        }
      }
    },
    '@vidbee/downloader-core': {
      resolveDownloadTaskKind:
        scenario === 'borrowed-routing' ? (_url, type) => type : resolveDownloadTaskKind
    },
    '@vidbee/downloader-core/social-media': {
      resolveSocialSource:
        scenario === 'borrowed-routing' ? () => ({ platform: 'x' }) : resolveSocialSource
    },
    '@vidbee/task-queue-legacy': {
      downloadIdentity,
      PRIORITY_USER: scenario === 'borrowed-routing' ? 1 : PRIORITY_USER
    },
    '@vidbee/downloader-core-legacy': {
      expandTikTokShortLink: (url) =>
        action('expand', url) ??
        Promise.resolve(scenario === 'expanded-social' ? 'https://x.com/person/status/123' : url)
    },
    '@vidbee/downloader-core-legacy/social-media': {
      SocialMediaOptionsSchema: { parse: (value) => ({ media: 'all', ...value }) }
    },
    '../../compatibility/shared/utils/pending-download': {
      buildPendingDownloadItem: (id, value) => {
        trace.push(['pending-item', id, value === options])
        return { id, title: value.title }
      }
    },
    '../settings.compatibility': {
      settingsManager: {
        getAll: () => {
          trace.push(['settings'])
          if (scenario === 'settings-throw') {
            throw original
          }
          return settings
        }
      }
    },
    './command-utils': { toSharedSettings },
    './download-metadata': {
      hydrateDownloadMetadata: (value) =>
        action('hydrate', value) ??
        Promise.resolve({ ...value, uploader: 'Channel', title: 'Hydrated' })
    },
    './path-resolver': {
      applyAutoVideoDownloadPath:
        scenario === 'borrowed-routing'
          ? (value) => {
              trace.push(['borrowed-path'])
              return value
            }
          : applyAutoVideoDownloadPath
    },
    './DownloadsControl.driver': Control,
    './download-queue-events': QueueEvents,
    './legacy/DownloadsCleanup.entry': entry,
    './task-queue-host': {
      getDesktopTaskQueue: () => {
        trace.push(['queue'])
        return queue
      },
      get startDesktopTaskQueue() {
        if (scenario === 'startup-acquire-throw') {
          throw original
        }
        return () => action('startup', null) ?? Promise.resolve()
      }
    },
    '../utils/logger': {
      scopedLoggers: {
        download: {
          warn: (message, error) => trace.push(['warn', message, error === original]),
          error: (message, error) => trace.push(['error', message, error === original])
        }
      }
    }
  }
  return {
    trace,
    options,
    imports,
    release,
    setEngine: (value) => {
      engine = value
    }
  }
}
const run = async (mode, scenario, shape) => {
  const f = fixture(scenario, shape)
  const engine = load(mode === 'base' ? base : current, f.imports).downloadEngine
  f.setEngine(engine)
  if (scenario === 'pending-id') {
    engine.pendingStarts.set('client', { cancelled: false, identity: null })
  }
  if (scenario === 'pending-identity') {
    engine.pendingStarts.set('other', {
      cancelled: false,
      identity: downloadIdentity(
        Control.buildDownloadTaskInput('client', f.options, {
          readSettings: () => ({ downloadPath: '/root', sequentialFilenames: true }),
          resolveKind: resolveDownloadTaskKind,
          resolveSource: resolveSocialSource,
          runtimeSettings: toSharedSettings,
          parseSocialOptions: (value) => ({ media: 'all', ...value })
        })
      )
    })
  }
  let reentered = false
  for (const name of ['download-queued', 'download-error', 'download-removed']) {
    engine.on(name, (...args) => {
      f.trace.push([
        'event',
        name,
        ...args.map((value) =>
          value instanceof Error ? { message: value.message, original: value === original } : value
        )
      ])
      if (scenario === 'queued-reentry' && name === 'download-queued' && !reentered) {
        reentered = true
        f.trace.push(['reentry-result', engine.startDownload('client', f.options)])
      }
    })
  }
  let acknowledged
  let thrown
  try {
    acknowledged = engine.startDownload('client', f.options)
  } catch (error) {
    if (error !== original) {
      throw error
    }
    assert.equal(error, original)
    thrown = error.message
  }
  const snapshot = () => ({
    trace: structuredClone(f.trace),
    pending: structuredClone([...engine.pendingStarts])
  })
  const synchronous = snapshot()
  const turns = []
  for (let turn = 0; turn < 30; turn += 1) {
    await Promise.resolve()
    if (turn === 5 && scenario.endsWith('-held-cancel')) {
      const pending = engine.pendingStarts.get('client')
      if (pending) {
        pending.cancelled = true
      } else {
        f.trace.push(['cancellation-after-settlement'])
      }
    }
    if (turn === 10 && (scenario.endsWith('-held') || scenario.endsWith('-held-cancel'))) {
      f.trace.push(['release', scenario])
      const stage = scenario.split('-')[0]
      if (stage === 'hydrate') {
        f.release({ ...f.options, uploader: 'Held' })
      } else if (stage === 'expand') {
        f.release(f.options.url)
      } else if (stage === 'add') {
        f.release({ id: 'client' })
      } else {
        f.release()
      }
    }
    turns.push(snapshot())
  }
  if (scenario === 'success') {
    assert.equal(acknowledged, true, 'normal start is admitted')
    assert.equal(
      f.trace.filter((row) => row[0] === 'add').length,
      1,
      'normal start durably enqueues once'
    )
    assert.equal(engine.pendingStarts.size, 0, 'settled start releases pending identity')
  }
  return { acknowledged, thrown, synchronous, turns, final: snapshot() }
}
const shapes = [
  {},
  { url: 'https://x.com/person/status/123', socialMedia: { media: 'images' } },
  { type: 'audio', customDownloadPath: '/custom' },
  { url: 'https://www.instagram.com/p/ABC/', singleVideo: true }
]
const scenarios = [
  'success',
  'borrowed-routing',
  'get-throw',
  'duplicate-throw',
  'pending-id',
  'pending-identity',
  'add-acquire-throw',
  'startup-acquire-throw',
  'existing',
  'duplicate',
  'redirect',
  'settings-throw',
  'mkdir-throw',
  'expanded-social',
  'queued-reentry',
  ...['startup', 'expand', 'hydrate', 'add'].flatMap((stage) => [
    `${stage}-throw`,
    `${stage}-reject`,
    `${stage}-held`,
    `${stage}-held-cancel`,
    `${stage}-cancel`,
    `${stage}-replace`
  ])
]
for (const [index, shape] of shapes.entries()) {
  for (const scenario of scenarios) {
    test(`interactive start ${scenario} shape ${index} equals live f28d553c`, async () => {
      const actual = await run('current', scenario, shape)
      const expected = await run('base', scenario, shape)
      assert.equal(actual.acknowledged, expected.acknowledged, 'same immediate acknowledgement')
      assert.equal(actual.thrown, expected.thrown, 'same immediate failure')
      assert.deepEqual(actual.synchronous, expected.synchronous, 'same synchronous prefix')
      for (const [turn, snapshot] of actual.turns.entries()) {
        assert.deepEqual(snapshot, expected.turns[turn], `same Promise turn ${turn}`)
      }
      assert.deepEqual(actual.final, expected.final, 'same final trace and pending owner')
    })
  }
}
