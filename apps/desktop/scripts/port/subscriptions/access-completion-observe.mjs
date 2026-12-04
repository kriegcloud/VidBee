import { profileFixture } from './audit-profile-harness.mjs'
import { clock, retained } from './harness.mjs'
import { nativeError } from './native-error.mjs'

export async function observe(mutation) {
  const rows = []
  // A fresh fixture per operation prevents later fetches from sharing its trace.
  // The earlier access-prefix recording stays immutable, including its shared trace.
  for (const platform of ['instagram', 'x', 'tiktok', 'threads', 'snapchat']) {
    for (const failure of [
      undefined,
      'deps.queue',
      'deps.settings',
      'subscription.title',
      'item.url'
    ]) {
      for (const reenter of [false, true]) {
        for (const operation of ['enqueue', 'fetch']) {
          const h = profileFixture(mutation, { platform, failure, reenter })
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
            reenter,
            operation,
            immediate,
            completedTrace: h.trace.slice(),
            clock: result.trace,
            nativeError:
              result.error instanceof Error ? nativeError(result.error, h.sentinel) : null
          })
        }
      }
    }
  }
  return retained(rows)
}
