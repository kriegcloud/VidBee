import { retained } from './harness.mjs'
import { kernelHost } from './kernel-harness.mjs'
export async function observe(mutation) {
  const { host, rule } = kernelHost(mutation),
    rows = []
  for (const method of ['get', 'update', 'refresh', 'itemsList', 'itemsQueue']) {
    const h = host({}, [])
    try {
      await h.api[method](
        method === 'itemsList' || method === 'itemsQueue'
          ? { subscriptionId: 'missing', itemId: 'item' }
          : { id: 'missing' }
      )
      rows.push({ method, fulfilled: true })
    } catch (error) {
      rows.push({ method, error: retained(error) })
    }
  }
  for (const input of [
    { platform: 'instagram', categories: [] },
    { platform: 'instagram', categories: ['posts'] },
    { platform: 'custom', feedUrl: 'https://fixture.invalid/feed' }
  ]) {
    const h = host()
    try {
      rows.push({
        input,
        result: await h.api.add({ sourceUrl: 'source', feedUrl: 'another', ...input })
      })
    } catch (error) {
      rows.push({ input, error: retained(error) })
    }
  }
  for (const original of [new Error('driver failure'), false, 0, 'rejected', null]) {
    for (const method of ['get', 'update', 'itemsList', 'itemsQueue']) {
      const h = host()
      h.store.get = () => Promise.reject(original)
      let caught
      try {
        await h.api[method](
          method === 'itemsList' || method === 'itemsQueue'
            ? { subscriptionId: 'sub', itemId: 'item' }
            : { id: 'sub' }
        )
      } catch (error) {
        caught = error
      }
      rows.push({
        method,
        original: retained(original),
        caught: retained(caught),
        same: caught === original
      })
    }
  }
  for (const kind of ['feed', 'profile']) {
    for (const stage of ['fetch', 'mark', 'log', 'final-write']) {
      const h = host(
        {
          profileFetcher: {
            fetch: async () => {
              if (stage === 'fetch' || stage === 'log') {
                throw new Error('fetch')
              }
              return {
                items:
                  stage === 'mark' ? [{ id: 'p', url: 'url', title: 'P', category: 'posts' }] : [],
                categoryErrors: {}
              }
            }
          },
          fetcher: {
            fetch: async () => {
              if (stage === 'fetch' || stage === 'log') {
                throw new Error('fetch')
              }
              return { items: stage === 'mark' ? [{ guid: 'a', link: 'url', title: 'A' }] : [] }
            }
          },
          log: () => {
            if (stage === 'log') {
              throw new Error('logger')
            }
          }
        },
        [rule({ sourceKind: kind, categories: kind === 'profile' ? ['posts'] : [] })]
      )
      if (stage === 'mark') {
        h.store.markItemQueued = () => Promise.reject(new Error('mark'))
      }
      if (stage === 'final-write') {
        const update = h.store.update
        h.store.update = (id, patch) =>
          patch.status === 'checking' ? update(id, patch) : Promise.reject(new Error('final-write'))
      }
      let result
      try {
        await h.api.refreshOne('sub')
        result = 'fulfilled'
      } catch (error) {
        result = retained(error)
      }
      rows.push({ kind, stage, result, trace: retained(h.trace) })
    }
  }
  return retained(rows)
}
