import { profileFixture } from './audit-profile-harness.mjs'
import { clock, desktopHost, invokeHarness, retained, rule } from './harness.mjs'
export async function observe(mutation) {
  const rows = []
  for (const method of ['resolve', 'create', 'update', 'remove', 'refresh', 'queueItem', 'list']) {
    for (const mode of ['normal', 'throw', 'reenter']) {
      const acquisitions = [],
        sentinel = new RangeError('owner getter')
      let h,
        entered = false
      h = invokeHarness(mutation, {
        onAcquire: () => {
          acquisitions.push('owner')
          if (mode === 'throw') {
            throw sentinel
          }
          if (mode === 'reenter' && !entered) {
            entered = true
            h.instance.resolve({}, 'nested')
          }
        }
      })
      const args = {
        resolve: ['url'],
        create: [{ url: 'url' }],
        update: ['sub', {}],
        remove: ['sub'],
        refresh: ['sub'],
        queueItem: ['sub', 'item'],
        list: []
      }[method]
      let immediate
      const result = await clock(
        () => {
          const pending = h.instance[method]({}, ...args)
          immediate = [...acquisitions]
          return pending
        },
        () => h.pending.resolve()
      )
      rows.push({
        method,
        mode,
        immediate,
        acquisitions,
        clock: result.trace,
        same: result.error === sentinel
      })
    }
  }
  for (const mode of ['normal', 'throw', 'reenter']) {
    const h = desktopHost(mutation),
      reads = [],
      sentinel = new RangeError('title getter')
    let entered = false
    const watch = (label, value) =>
      new Proxy(value, {
        get(target, key, receiver) {
          reads.push([label, String(key)])
          if (label === 'sub' && key === 'title') {
            if (mode === 'throw') {
              throw sentinel
            }
            if (mode === 'reenter' && !entered) {
              entered = true
              h.host.projectSubscriptionForRenderer(watch('nested', rule()))
            }
          }
          return Reflect.get(target, key, receiver)
        }
      })
    const sub = rule()
    sub.items = [watch('item', sub.items[0])]
    let value, error
    try {
      value = h.host.projectSubscriptionForRenderer(watch('sub', sub))
    } catch (e) {
      error = e
    }
    rows.push({ project: mode, reads, value, error, same: error === sentinel })
  }
  for (const platform of ['instagram', 'x', 'tiktok', 'threads', 'snapchat']) {
    for (const failure of [
      undefined,
      'deps.queue',
      'deps.settings',
      'subscription.title',
      'item.url'
    ]) {
      const h = profileFixture(mutation, { platform, failure, reenter: true })
      for (const operation of ['enqueue', 'fetch']) {
        h.trace.length = 0
        let immediate
        const result = await clock(() => {
          const pending =
            operation === 'enqueue'
              ? h.module.enqueueProfileSubscriptionItem(h.deps, h.context)
              : h.module
                  .createDesktopProfileFetcher(h.deps)
                  .fetch(h.subscription, new AbortController().signal)
          immediate = h.trace.slice()
          return pending
        })
        rows.push({
          platform,
          failure,
          operation,
          immediate,
          trace: h.trace,
          clock: result.trace,
          same: result.error === h.sentinel
        })
      }
    }
  }
  return retained(rows)
}
