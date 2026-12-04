import { deferred, retained, turns } from './harness.mjs'
import { kernelHost, kernelLoader } from './kernel-harness.mjs'

export async function observe(mutation) {
  const { host, rule, profile } = kernelHost(mutation)
  const rows = []
  for (const kind of ['feed', 'profile']) {
    for (const action of ['stop', 'remove']) {
      const gate = deferred(),
        trace = []
      const h = host(
        {
          fetcher: {
            fetch: () => {
              trace.push(['feed-fetch'])
              return gate.promise
            }
          },
          profileFetcher: {
            fetch: (_sub, signal) => {
              trace.push(['profile-fetch', signal.aborted])
              signal.addEventListener('abort', () => trace.push(['abort', signal.reason?.name]))
              return gate.promise
            }
          },
          enqueueItem: async (context) => {
            trace.push(['admission', context.item.id])
            return 'task'
          },
          leader: {
            scheduleInterval: () => 1,
            clearInterval: () => trace.push(['clear-heartbeat'])
          },
          scheduler: {
            setTimeoutImpl: () => 1,
            clearTimeoutImpl: () => trace.push(['clear-scheduler'])
          }
        },
        [kind === 'profile' ? profile({ categories: ['posts'] }) : rule()]
      )
      h.api.on('changed', () => trace.push(['changed']))
      const work = h.api.refreshOne('sub')
      let settled = false
      work.then(
        () => {
          settled = true
        },
        (error) => {
          settled = true
          trace.push(['work-rejected', retained(error)])
        }
      )
      await turns(100)
      if (action === 'stop') {
        await h.api.stop()
      } else {
        await h.api.remove({ id: 'sub' })
      }
      rows.push({
        case: 'held-check',
        kind,
        action,
        settled,
        trace: retained(trace),
        store: retained(h.trace)
      })
      gate.resolve(
        kind === 'profile'
          ? {
              items: [{ id: 'p', category: 'posts', url: 'https://fixture.invalid/p', title: 'P' }],
              categoryErrors: {}
            }
          : {
              items: [
                {
                  guid: 'a',
                  link: 'https://fixture.invalid/a',
                  title: 'A',
                  isoDate: '2020-01-01T00:00:00Z'
                }
              ]
            }
      )
      await work.catch(() => {})
      rows.push({
        case: 'settled-check',
        kind,
        action,
        trace: retained(trace),
        store: retained(h.trace),
        exists: h.rows.has('sub')
      })
      if (action === 'stop') {
        await h.api.update({ id: 'sub', title: 'After stop' })
        rows.push({
          case: 'stop-context-survives',
          kind,
          title: (await h.api.get({ id: 'sub' })).title
        })
      }
    }
  }
  {
    const h = host(),
      gate = deferred(),
      batches = []
    h.store.clearQueueLinks = (selector) => {
      batches.push(selector)
      return batches.length === 1 ? gate.promise : Promise.resolve(1)
    }
    h.api.noteTaskRemoved(' first ')
    h.api.noteTaskRemoved('first')
    h.api.noteTaskRemoved('second')
    h.api.noteTaskRemoved(' ')
    const synchronous = batches.slice()
    await turns(80)
    h.api.noteTaskRemoved('third')
    await h.api.stop()
    await turns(80)
    rows.push({
      case: 'batch-held-through-stop',
      synchronous: retained(synchronous),
      batches: retained(batches)
    })
    gate.resolve(2)
    await turns(80)
    rows.push({ case: 'batch-released', batches: retained(batches), trace: retained(h.trace) })
  }
  // Manual calls deliberately have no per-item lock. Both admissions begin.
  {
    const gates = [],
      h = host(
        {
          enqueueItem: (context) => {
            h.trace.push(['admit', context.item.id])
            const d = deferred()
            gates.push(d)
            return d.promise
          }
        },
        [
          rule({
            items: [{ id: 'item', url: 'url', title: 'Item', publishedAt: 0, addedToQueue: false }]
          })
        ]
      )
    const a = h.api.itemsQueue({ subscriptionId: 'sub', itemId: 'item' }),
      b = h.api.itemsQueue({ subscriptionId: 'sub', itemId: 'item' })
    await turns(80)
    rows.push({ case: 'concurrent-admissions', count: gates.length, trace: retained(h.trace) })
    gates.forEach((d) => {
      d.resolve('task')
    })
    rows.push({
      case: 'concurrent-results',
      values: await Promise.all([a, b]),
      trace: retained(h.trace)
    })
  }
  // Failure before the profile cleanup region remains observable on removal.
  {
    const h = host({ profileFetcher: { fetch: async () => ({ items: [], categoryErrors: {} }) } }, [
      profile()
    ])
    h.store.update = async () => {
      throw new Error('checking write')
    }
    let failed
    try {
      await h.api.refreshOne('sub')
    } catch (error) {
      failed = error.message
    }
    await h.api.remove({ id: 'sub' })
    rows.push({ case: 'checking-write-failure', failed, trace: retained(h.trace) })
  }
  for (const stage of ['success', 'fetch-failure', 'checking-failure', 'final-failure']) {
    const trace = []
    class ObservedController extends AbortController {
      constructor() {
        super()
        trace.push(['controller'])
        this.signal.addEventListener('abort', () => trace.push(['abort', this.signal.reason.name]))
      }
    }
    const load = kernelLoader(mutation, {
      'controller-host': { ObservedController },
      $transform: (source, file) =>
        file === 'packages/subscriptions-core-legacy/src/api.ts'
          ? `import {ObservedController as AbortController} from 'controller-host';\n${source}`
          : source
    })
    const fixture = load('packages/subscriptions-core-legacy/test/fixtures/api-host.ts')
    const h = fixture.host(
      {
        profileFetcher: {
          fetch: async () => {
            trace.push(['fetch'])
            if (stage === 'fetch-failure') {
              throw new Error('fetch')
            }
            return { items: [], categoryErrors: {} }
          }
        }
      },
      [fixture.profile()]
    )
    const update = h.store.update
    h.store.update = (id, patch) => {
      if (
        (stage === 'checking-failure' && patch.status === 'checking') ||
        (stage === 'final-failure' && patch.status !== 'checking')
      ) {
        throw new Error(stage)
      }
      return update(id, patch)
    }
    try {
      await h.api.refreshOne('sub')
    } catch (error) {
      trace.push(['rejected', error.message])
    }
    trace.push(['before-remove'])
    await h.api.remove({ id: 'sub' })
    trace.push(['removed'])
    rows.push({ case: 'controller-cleanup', stage, trace })
  }
  return rows
}
