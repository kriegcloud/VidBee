import { deferred, desktopHost, retained, rule, turns } from './harness.mjs'
export async function observe(mutation) {
  const rows = []
  for (const missing of [false, true]) {
    const cancel = deferred()
    let page = 0
    const api = {
      get: async () => {
        if (missing) {
          throw new Error('lookup')
        }
        return rule({ items: [{ taskId: 'linked' }, { taskId: 'done' }, { taskId: 'linked' }] })
      },
      remove: async () => {
        h.trace.push(['core-remove'])
      }
    }
    const h = desktopHost(mutation, {
      api,
      queue: {
        cancel: (id) => {
          h.trace.push(['cancel', id])
          if (id === 'linked') {
            return cancel.promise
          }
          return Promise.reject(new Error('finished'))
        },
        list: (input) => {
          h.trace.push(['page', input])
          return ++page === 1
            ? {
                tasks: [
                  'queued',
                  'running',
                  'processing',
                  'paused',
                  'retry-scheduled',
                  'completed',
                  'failed',
                  'cancelled'
                ].map((status) => ({ id: status, status })),
                nextCursor: 'next'
              }
            : { tasks: [], nextCursor: null }
        }
      }
    })
    let settled = false
    const p = h.host.removeDesktopSubscription('sub').then(() => {
      settled = true
    })
    await turns()
    const before = { settled, trace: retained(h.trace) }
    cancel.resolve()
    await p
    rows.push({ missing, before, after: retained(h.trace) })
  }
  const h = desktopHost(mutation)
  const a = h.host.startDesktopSubscriptions(),
    b = h.host.startDesktopSubscriptions()
  await turns()
  const held = retained(h.trace)
  h.gate.resolve()
  await Promise.all([a, b])
  h.listeners.forEach((fn) => {
    fn({ taskId: 'removed' })
  })
  await h.host.stopDesktopSubscriptions()
  await h.host.stopDesktopSubscriptions()
  rows.push({
    case: 'concurrent-start-stop',
    held,
    after: retained(h.trace),
    listenerCount: h.listeners.length,
    sameOwner: h.host.getDesktopSubscriptions() === h.api
  })
  return rows
}
