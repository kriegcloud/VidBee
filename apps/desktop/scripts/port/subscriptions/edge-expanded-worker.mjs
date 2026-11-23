import * as Effect from 'effect/Effect'
import { deferred, retained, turns } from './harness.mjs'
import { kernelLoader } from './kernel-harness.mjs'
import { nativeError } from './native-error.mjs'

const mode = process.argv[2],
  mutation = process.env.SUBSCRIPTION_EDGE_MUTATION
    ? JSON.parse(process.env.SUBSCRIPTION_EDGE_MUTATION)
    : undefined
const trace = [],
  nativeErrors = []
const emit = () =>
  console.log(
    JSON.stringify({
      nativeErrors,
      trace: retained(trace),
      mutationApplied: mutation?.applied ?? false
    })
  )
if (mode === 'liveness') {
  const handles = []
  const load = kernelLoader(mutation, {
    $setTimeout: (fn, ms) => {
      const h = setTimeout(fn, ms)
      handles.push(h)
      return h
    }
  })
  const { hostServices } = load('packages/subscriptions-core-legacy/src/Host.driver.ts')
  let cancelInterval,
    count = 0
  const services = hostServices((op) => Effect.runSync(op))
  Effect.runSync(services.timers.after(20, { run: Effect.sync(() => trace.push(['after-fired'])) }))
  cancelInterval = Effect.runSync(
    services.timers.every(15, {
      run: Effect.sync(() => {
        trace.push(['interval-fired', ++count])
        if (count === 2) {
          Effect.runSync(cancelInterval)
        }
      })
    })
  )
  trace.push(['timer-references', handles.map((h) => h.hasRef())])
  process.once('beforeExit', () => {
    trace.push(['beforeExit', count])
    emit()
  })
} else if (mode === 'rejection') {
  const load = kernelLoader(mutation),
    { FeedCheckScheduler } = load('packages/subscriptions-core-legacy/src/scheduler.ts')
  const original = { fixture: 'logger failure' },
    displaced = { fixture: 'run failure' }
  let callback
  process.on('unhandledRejection', (error) => {
    trace.push(['unhandled', error === original, error === displaced])
  })
  const scheduler = new FeedCheckScheduler({
    runAll: () => Promise.reject(displaced),
    runOne: async () => {},
    isLeader: () => true,
    log: () => {
      trace.push(['log'])
      throw original
    },
    setTimeoutImpl: (fn) => {
      callback = fn
      return 1
    },
    clearTimeoutImpl: () => {}
  })
  scheduler.start()
  trace.push(['callback-return', callback()])
  await turns(100)
  process.once('beforeExit', () => {
    scheduler.stop()
    emit()
  })
} else if (mode === 'entropy-date') {
  class FixtureDate extends Date {
    static now() {
      trace.push(['Date.now'])
      return 1000
    }
    static parse(value) {
      trace.push(['Date.parse', value])
      return Date.parse(value)
    }
  }
  const load = kernelLoader(mutation, {
    $Date: FixtureDate,
    'node:crypto': {
      randomUUID: () => {
        trace.push(['UUID'])
        return 'fixture-uuid'
      }
    },
    ulid: {
      ulid: () => {
        trace.push(['ULID'])
        return 'fixture-lease'
      }
    },
    'fixture-entropy': {
      fixtureMath: Object.assign(Object.create(Math), {
        random: () => {
          trace.push(['random'])
          return 0.25
        }
      })
    }
  })
  const { host, rule, profile } = load(
    'packages/subscriptions-core-legacy/test/fixtures/api-host.ts'
  )
  for (const kind of ['feed', 'profile']) {
    const h = host(
      {
        now: () => {
          trace.push(['now', kind])
          return 1000
        },
        fetcher: {
          fetch: async () => ({
            items: [{ guid: 'item', title: 'Item', link: 'url', pubDate: '2020-01-01T00:00:00Z' }]
          })
        },
        profileFetcher: {
          fetch: async () => ({
            items: [
              { id: 'item', category: 'posts', url: 'url', title: 'Item', publishedAt: 'bad-date' }
            ],
            categoryErrors: {}
          })
        },
        leader: { scheduleInterval: () => 1, clearInterval: () => {} },
        scheduler: { setTimeoutImpl: () => 1, clearTimeoutImpl: () => {} }
      },
      [kind === 'feed' ? rule() : profile({ categories: ['posts'] })]
    )
    await h.api.start()
    await h.api.refreshOne('sub')
    await h.api.stop()
    trace.push(['result', kind, h.trace])
  }
  const fixture = load('packages/subscriptions-core-legacy/test/fixtures/store-scenario.ts')
  const sql = fixture.setup()
  try {
    const store = load(
      'packages/subscriptions-core-legacy/src/store.ts'
    ).createSqliteSubscriptionsStore({ db: sql.db })
    trace.push(['default-store-result', await store.add(fixture.baseInput)])
  } finally {
    sql.handle.close()
  }
  emit()
} else if (mode === 'feed-boundaries') {
  for (const spec of [
    ['request', { fixture: 'reason' }],
    ['body', { fixture: 'reason' }],
    ['parser', null],
    ['status', null],
    ['timeout', null],
    ...['request', 'body', 'preaborted'].flatMap((stage) =>
      [undefined, null, false, 0, 'reason'].map((reason) => [stage, reason])
    )
  ]) {
    const [phase, reason] = spec
    const request = deferred(),
      body = deferred(),
      controller = new AbortController()
    let timeoutCallback, received
    const load = kernelLoader(mutation, {
      $fetch: (url, options) => {
        trace.push([
          'request',
          phase,
          url,
          options.method,
          options.redirect,
          Object.keys(options.headers)
        ])
        received = options.signal
        options.signal.addEventListener('abort', () => {
          trace.push(['aborted', phase, options.signal.reason === reason])
          request.reject(options.signal.reason)
          body.reject(options.signal.reason)
        })
        return request.promise
      },
      $setTimeout: (fn, ms) => {
        trace.push(['timeout', phase, ms])
        timeoutCallback = fn
        return 1
      },
      'fixture-clone': { structuredClone, AbortSignal }
    })
    const { RssParserFeedFetcher } = load('packages/subscriptions-core-legacy/src/feed-parser.ts')
    const fetcher = new RssParserFeedFetcher()
    // Independently observe host promises: an intentionally broken cancellation
    // mutant must produce an assertion mismatch, never an unhandled host crash.
    request.promise.catch(() => {})
    body.promise.catch(() => {})
    let result
    if (phase === 'preaborted') {
      controller.abort(reason)
    }
    const work = fetcher.fetch('https://fixture.invalid/feed', controller.signal).then(
      (value) => {
        result = { value }
      },
      (error) => {
        if (error instanceof Error) {
          nativeErrors.push({ mode: phase, error: nativeError(error, reason) })
        }
        result = {
          same: error === reason,
          name: error?.name,
          message: error?.message,
          raw: typeof error === 'object' ? undefined : error
        }
      }
    )
    await turns(80)
    if (phase === 'request') {
      controller.abort(reason)
    } else if (phase === 'preaborted') {
    } else {
      request.resolve({
        ok: phase !== 'status',
        status: 503,
        url: '',
        text: () => {
          trace.push(['body', phase])
          return body.promise
        }
      })
      await turns(80)
      if (phase === 'body') {
        controller.abort(reason)
      } else if (phase === 'timeout') {
        if (!timeoutCallback) {
          throw new Error(`Timeout adapter not acquired: ${JSON.stringify({ trace, result })}`)
        }
        timeoutCallback()
      } else {
        body.resolve(
          phase === 'parser'
            ? '<invalid>'
            : '<rss version="2.0"><channel><title>F</title></channel></rss>'
        )
      }
    }
    await turns(150)
    trace.push(['settled-before-release', phase, result])
    // Finish held native promises even if a mutant lost the cancellation wire.
    request.resolve({ ok: true, status: 200, url: '', text: () => body.promise })
    body.resolve('<rss version="2.0"><channel><title>F</title></channel></rss>')
    await work
    trace.push(['result', phase, result, received?.aborted])
  }
  emit()
} else {
  throw new Error('Unknown edge mode')
}
