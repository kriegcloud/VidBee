import { strict as assert } from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { test } from 'node:test'
import * as Effect from 'effect/Effect'
import * as Fiber from 'effect/Fiber'
import * as Scheduler from 'effect/Scheduler'
import * as Stream from 'effect/Stream'
import { transform } from 'esbuild'
import { makeDownloadsStreams } from '../src/main/DownloadsStreams.service.ts'
import { createKeyedCoalescer } from '../src/main/lib/ipc-coalescer.ts'

const source = execFileSync('git', ['show', 'f28d553c:apps/desktop/src/main/index.ts'], {
  encoding: 'utf8'
})
const start = source.indexOf('const progressIpc =')
const end = source.indexOf('\n}\n', source.indexOf('function setupDownloadEvents()', start)) + 3
const { code } = await transform(source.slice(start, end), { loader: 'ts' })
const coalescerSource = execFileSync(
  'git',
  ['show', 'f28d553c:apps/desktop/src/main/lib/ipc-coalescer.ts'],
  { encoding: 'utf8' }
)
const baseFactory = new Function(
  (await transform(coalescerSource.replaceAll('export ', ''), { loader: 'ts' })).code +
    ';return createKeyedCoalescer'
)()

const fakeTime = () => {
  let drain = () => {}
  let now = 0
  let serial = 0
  const timers = new Map()
  const oldSet = globalThis.setTimeout
  const oldClear = globalThis.clearTimeout
  globalThis.setTimeout = (run, ms) => {
    const id = ++serial
    timers.set(id, { run, at: now + ms })
    return id
  }
  globalThis.clearTimeout = (id) => timers.delete(id)
  return {
    now: () => now,
    setDrain: (next) => {
      drain = next
    },
    advance: (ms) => {
      const until = now + ms
      while (true) {
        let next
        for (const entry of timers) {
          if (entry[1].at <= until && (!next || entry[1].at < next[1].at)) {
            next = entry
          }
        }
        if (!next) {
          break
        }
        now = next[1].at
        timers.delete(next[0])
        next[1].run()
        drain()
      }
      now = until
    },
    restore: () => {
      globalThis.setTimeout = oldSet
      globalThis.clearTimeout = oldClear
    }
  }
}

const names = {
  Progress: 'progress',
  Log: 'log',
  Completed: 'completed',
  Error: 'error',
  Cancelled: 'cancelled',
  Removed: 'removed',
  Queued: 'queued',
  Started: 'started',
  Updated: 'updated'
}
const legacyPayload = (event) => {
  if (event._tag === 'Progress') {
    return { id: event.id, progress: event.progress }
  }
  if (event._tag === 'Log') {
    return { id: event.id, chunk: event.chunk }
  }
  if (event._tag === 'Error') {
    return { id: event.id, error: event.error }
  }
  if (event._tag === 'Queued') {
    return event.item
  }
  return event.id
}
const item = {
  id: 'task',
  url: 'https://example.test',
  title: 'title',
  type: 'video',
  status: 'pending',
  createdAt: 1
}
const scenarios = [
  [
    'interleaved keys and a new interval after terminal flush',
    [
      ['download-progress', 'a', { percent: 1 }],
      ['download-progress', 'a', { percent: 2 }],
      ['advance', 100],
      ['download-progress', 'a', { percent: 3 }],
      ['advance', 200],
      ['download-completed', 'a'],
      ['download-progress', 'b', { percent: 9 }],
      ['advance', 250],
      ['download-queued', { ...item, id: 'b' }],
      ['download-progress', 'b', { percent: 10 }],
      ['advance', 250]
    ]
  ],
  [
    'progress then completed',
    [
      ['download-progress', 'task', { percent: 1 }],
      ['download-completed', 'task']
    ]
  ],
  [
    'log then error',
    [
      ['download-log', 'task', 'a'],
      ['download-log', 'task', 'b'],
      ['download-error', 'task', new Error('failed')]
    ]
  ],
  [
    'cancel',
    [
      ['download-progress', 'task', { percent: 1 }],
      ['download-log', 'task', 'a'],
      ['download-cancelled', 'task']
    ]
  ],
  [
    'removal',
    [
      ['download-progress', 'task', { percent: 1 }],
      ['download-log', 'task', 'a'],
      ['download-removed', 'task']
    ]
  ],
  [
    'clear on queued',
    [
      ['download-progress', 'task', { percent: 1 }],
      ['download-log', 'task', 'a'],
      ['download-queued', item],
      ['advance', 300]
    ]
  ],
  [
    'deadlines and latest progress',
    [
      ['download-progress', 'task', { percent: 1 }],
      ['download-progress', 'task', { percent: 2 }],
      ['download-log', 'task', 'a'],
      ['download-log', 'task', 'b'],
      ['advance', 199],
      ['advance', 1],
      ['advance', 49],
      ['advance', 1]
    ]
  ],
  [
    'dispose',
    [
      ['download-progress', 'task', { percent: 1 }],
      ['download-log', 'task', 'a'],
      ['dispose'],
      ['advance', 300]
    ]
  ]
]

for (const [name, steps] of scenarios) {
  test(`real Watch same-stack differential: ${name}`, async () => {
    const run = async (native) => {
      const clock = fakeTime()
      const trace = []
      const listeners = {}
      let flush = () => {}
      let dispose
      try {
        if (native) {
          const owner = makeDownloadsStreams({
            epoch: 'epoch',
            coalesce: createKeyedCoalescer,
            server: {
              requestLease: () => Effect.succeed({ request: { session: 'document', client: 1 } }),
              ownSubscription: () => Effect.void
            }
          })
          const fiber = Effect.runFork(
            Effect.scoped(
              owner
                .watch({}, (event, fn) => {
                  listeners[event] = fn
                  return () => {
                    delete listeners[event]
                  }
                })
                .pipe(
                  Stream.runForEach((event) =>
                    Effect.sync(() => {
                      if (event._tag === 'Observation') {
                        trace.push({
                          at: clock.now(),
                          channel: `download:${names[event.value._tag]}`,
                          value: legacyPayload(event.value)
                        })
                      }
                    })
                  )
                )
            ),
            { scheduler: new Scheduler.MixedScheduler('sync') }
          )
          flush = () => fiber.currentDispatcher.flush()
          clock.setDrain(flush)
          flush()
          dispose = async () => {
            await Effect.runPromise(Fiber.interrupt(fiber))
          }
        } else {
          const base = new Function(
            'createKeyedCoalescer',
            'PROGRESS_IPC_INTERVAL_MS',
            'LOG_IPC_INTERVAL_MS',
            'downloadEngine',
            'sendToRenderer',
            `${code};setupDownloadEvents();return { progressIpc, logIpc }`
          )(
            baseFactory,
            250,
            200,
            {
              on: (event, fn) => {
                listeners[event] = fn
              }
            },
            (channel, value) => trace.push({ at: clock.now(), channel, value })
          )
          dispose = () => {
            base.progressIpc.dispose()
            base.logIpc.dispose()
          }
        }
        for (const [kind, ...args] of steps) {
          if (kind === 'advance') {
            flush()
            clock.advance(args[0])
          } else if (kind === 'dispose') {
            await dispose()
          } else {
            listeners[kind](...args)
          }
          // One drain after the entire synchronous source stack, preserving its ordering.
          if (kind === 'advance') {
            flush()
          }
        }
        flush()
        await dispose()
        return trace
      } finally {
        clock.restore()
      }
    }
    const expected = await run(false)
    const actual = await run(true)
    assert.deepEqual(
      actual,
      expected,
      'values, order and fake-clock publication timing match live base'
    )
  })
}
