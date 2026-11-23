import * as Jotai from 'jotai'
import { createStore } from 'jotai/vanilla'
import { clock, deferred, retained, sourceLoader, storeFile, transformer } from './harness.mjs'
import { nativeError } from './native-error.mjs'
export async function observe(mutation) {
  const rows = []
  for (const mode of ['resolved', 'held', 'rejected', 'held-rejected']) {
    const trace = [],
      gate = deferred(),
      original = new RangeError('create rejected', { cause: null })
    const m = sourceLoader({
      $transform: transformer(mutation),
      jotai: Jotai,
      '../lib/ipc': {
        ipcServices: {
          subscriptions: {
            create: (input) => {
              trace.push(['ipc', input])
              return mode === 'resolved'
                ? Promise.resolve({ id: 'created' })
                : mode === 'rejected'
                  ? Promise.reject(original)
                  : gate.promise
            }
          }
        }
      },
      '../lib/logger': { logger: { error: (...args) => trace.push(['log', ...args]) } }
    })(storeFile)
    const store = createStore()
    store.sub(m.subscriptionsAtom, () => trace.push(['view', store.get(m.subscriptionsAtom)]))
    const payload = { url: 'url', keywords: ' a, b,a ', tags: 'x,x,y', enabled: false }
    let immediate
    const result = await clock(
      () => {
        const pending = store.set(m.createSubscriptionAtom, payload)
        immediate = trace.slice()
        return pending
      },
      () => {
        trace.push(['ipc-settle'])
        if (mode === 'held-rejected') {
          gate.reject(original)
        } else {
          gate.resolve({ id: 'created' })
        }
      }
    )
    rows.push({
      mode,
      immediate,
      trace,
      clock: result.trace,
      same: result.error === original,
      error: result.error instanceof Error ? nativeError(result.error, original) : null,
      final: store.get(m.subscriptionsAtom)
    })
  }
  return retained(rows)
}
