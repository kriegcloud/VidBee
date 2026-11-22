import { SubscriptionsApi } from '@vidbee/subscriptions-core-legacy/api'
import { InMemoryMetaStore } from '@vidbee/subscriptions-core-legacy/store'
import { setup } from '../../../../../packages/subscriptions-core-legacy/test/fixtures/store-scenario.ts'
import { invokeHarness, retained } from './harness.mjs'
export async function observe(mutation) {
  const rows = []
  for (const options of [
    { enabled: false, autoDownload: 0 },
    { enabled: false, checkIntervalMs: Number.NaN },
    { enabled: false, checkIntervalMs: -0 }
  ]) {
    const h = setup()
    try {
      const api = new SubscriptionsApi({
        kind: 'desktop',
        pid: 1,
        store: h.store,
        metaStore: new InMemoryMetaStore(),
        now: () => 1000,
        fetcher: { fetch: async () => ({ items: [] }) },
        enqueueItem: async () => null
      })
      const channel = invokeHarness(mutation)
      channel.api.resolve = (input) => api.resolve(input)
      channel.api.add = (input) => api.add(input)
      channel.api.update = (input) => api.update(input)
      const created = await channel.instance.create(
        {},
        { url: 'https://fixture.invalid/feed', ...options }
      )
      await h.store.replaceItems(created.id, [
        {
          id: 'child',
          url: 'https://fixture.invalid/item',
          title: 'Child',
          thumbnail: '',
          publishedAt: 0
        }
      ])
      await h.store.markItemQueued(created.id, 'child', 'task')
      const updated = await channel.instance.update({}, created.id, {
        downloadDirectory: null,
        downloadQuality: 'future-quality',
        checkIntervalMs: undefined
      })
      const reread = channel.instance.list({})
      const stored = await api.get({ id: created.id })
      rows.push({
        options,
        created,
        updated,
        stored,
        missing: await channel.instance.update({}, 'absent', {}),
        trace: channel.trace,
        queries: h.queries
      })
      await reread
    } finally {
      h.handle.close()
    }
  }
  return retained(rows)
}
