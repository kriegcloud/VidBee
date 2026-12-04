import {
  deferred,
  host,
  profile,
  rule,
  turns
} from '../../../../../packages/subscriptions-core-legacy/test/fixtures/api-host.ts'
import { retained } from './harness.mjs'
export async function observe() {
  const originalRandom = Math.random
  Math.random = () => 0.5
  try {
    const rows = []
    for (const kind of ['feed', 'profile']) {
      const gate = deferred(),
        h = host(
          { fetcher: { fetch: () => gate.promise }, profileFetcher: { fetch: () => gate.promise } },
          [kind === 'profile' ? profile() : rule()]
        )
      h.api.on('changed', (...args) => h.trace.push(['changed', ...args]))
      const p = h.api.refreshOne('sub')
      await turns(100)
      const held = retained(h.trace)
      gate.resolve(kind === 'profile' ? { items: [], categoryErrors: {} } : { items: [] })
      await p
      rows.push({ kind, held, complete: retained(h.trace) })
    }
    for (const link of [undefined, 'live', 'stale']) {
      for (const admission of [null, 'task', '']) {
        const h = host(
          {
            taskExists: (id) => id === 'live',
            enqueueItem: async (context) => {
              h.trace.push(['admission', context])
              return admission
            }
          },
          [
            rule({
              items: [
                {
                  id: 'item',
                  url: 'url',
                  title: 'Title',
                  publishedAt: 0,
                  addedToQueue: Boolean(link),
                  taskId: link
                }
              ]
            })
          ]
        )
        h.api.on('changed', () => h.trace.push(['changed']))
        const result = await h.api.itemsQueue({ subscriptionId: 'sub', itemId: 'item' })
        rows.push({ case: 'queue', link, admission, result, trace: retained(h.trace) })
      }
    }
    const h = host(
      {
        enqueueItem: async () => {
          h.trace.push(['admitted'])
          return 'task'
        }
      },
      [
        rule({
          items: [{ id: 'item', url: 'url', title: 'Item', publishedAt: 0, addedToQueue: false }]
        })
      ]
    )
    h.store.markItemQueued = async () => {
      h.trace.push(['mark-failed'])
      throw new Error('mark failed')
    }
    let error
    try {
      await h.api.itemsQueue({ subscriptionId: 'sub', itemId: 'item' })
    } catch (e) {
      error = e
    }
    rows.push({
      case: 'admission-before-link-failure',
      error: retained(error),
      trace: retained(h.trace)
    })
    return retained(rows)
  } finally {
    Math.random = originalRandom
  }
}
