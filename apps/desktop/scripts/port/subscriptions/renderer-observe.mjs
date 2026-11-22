import * as Jotai from 'jotai'
import { createStore } from 'jotai/vanilla'
import { deferred, retained, sourceLoader, storeFile, transformer, turns } from './harness.mjs'
export async function observe(mutation) {
  const trace = [],
    calls = [],
    pending = []
  const ipc = new Proxy(
    {},
    {
      get:
        (_target, method) =>
        (...args) => {
          const d = deferred()
          pending.push(d)
          calls.push([method, ...args])
          return d.promise
        }
    }
  )
  const m = sourceLoader({
    $transform: transformer(mutation),
    jotai: Jotai,
    '../lib/ipc': { ipcServices: { subscriptions: ipc } },
    '../lib/logger': { logger: { error: (...args) => trace.push(['error', ...args]) } }
  })(storeFile)
  const store = createStore()
  store.sub(m.subscriptionsAtom, () => trace.push(['view', store.get(m.subscriptionsAtom)]))
  const row = (title, id = 'sub') => ({ id, title, items: [] })
  const a = store.set(m.loadSubscriptionsAtom),
    b = store.set(m.loadSubscriptionsAtom)
  pending[1].resolve([row('new')])
  await b
  pending[0].resolve([row('old')])
  await a
  const unchangedBefore = trace.length
  store.set(m.setSubscriptionsAtom, [row('old')])
  const equalitySuppressed = trace.length === unchangedBefore
  store.set(m.setSubscriptionsAtom, [{ title: 'old', id: 'sub', items: [] }])
  const keyOrderPublished = trace.length > unchangedBefore
  const fail = store.set(m.loadSubscriptionsAtom)
  pending[2].reject(new Error('list failed'))
  await fail
  store.set(m.setSubscriptionsAtom, [row('event')])
  const poll = store.set(m.loadSubscriptionsAtom)
  pending[3].resolve([row('poll')])
  await poll
  const update = store
    .set(m.updateSubscriptionAtom, { id: 'sub', data: { title: 'edited' } })
    .then(() => trace.push(['update-ack', store.get(m.subscriptionsAtom)]))
  pending[4].resolve(row('edited'))
  await update
  const absent = store.set(m.updateSubscriptionAtom, { id: 'missing', data: { title: 'absent' } })
  pending[5].resolve(row('absent', 'missing'))
  await absent
  const missing = store.set(m.updateSubscriptionAtom, { id: 'sub', data: {} })
  pending[6].resolve(undefined)
  await missing
  const create = store.set(m.createSubscriptionAtom, {
    url: 'url',
    keywords: ' a, b,a, ,B ',
    tags: 'x,x, y',
    enabled: false
  })
  const beforeCreate = store.get(m.subscriptionsAtom)
  pending[7].resolve(row('created', 'created'))
  await create
  const remove = store.set(m.removeSubscriptionAtom, 'sub')
  const beforeRemove = store.get(m.subscriptionsAtom)
  pending[8].resolve(true)
  await remove
  const refresh = store.set(m.refreshSubscriptionAtom, 'sub')
  pending[9].resolve()
  await refresh
  const resolve = store.set(m.resolveFeedAtom, ' url ')
  pending[10].resolve({ sourceUrl: 'resolved' })
  await resolve
  await turns()
  return {
    trace: retained(trace),
    calls: retained(calls),
    equalitySuppressed,
    keyOrderPublished,
    beforeCreate: retained(beforeCreate),
    beforeRemove: retained(beforeRemove),
    final: retained(store.get(m.subscriptionsAtom))
  }
}
