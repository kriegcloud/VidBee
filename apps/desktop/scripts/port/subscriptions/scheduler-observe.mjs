import { deferred, retained, turns } from './harness.mjs'
import { kernelHost, kernelLoader } from './kernel-harness.mjs'

export async function observe(mutation) {
  const rows = []
  const { host, rule } = kernelHost(mutation)
  // Two forced passes must read independently while per-ID checks share work.
  {
    const fetched = deferred()
    const h = host({
      fetcher: {
        fetch: () => {
          h.trace.push(['fetch-held'])
          return fetched.promise
        }
      }
    })
    let aDone = false,
      bDone = false
    const a = h.api.refreshAll({ force: true }).then(() => {
      aDone = true
    })
    const b = h.api.refreshAll({ force: true }).then(() => {
      bDone = true
    })
    await turns(100)
    rows.push({ case: 'forced-overlap-held', aDone, bDone, trace: retained(h.trace) })
    fetched.resolve({ items: [] })
    await Promise.all([a, b])
    rows.push({ case: 'forced-overlap-done', aDone, bDone, trace: retained(h.trace) })
  }
  // Synchronous store callback re-entry precedes visible deduplication.
  {
    const h = host()
    const get = h.store.get
    let nested,
      entered = false
    h.store.get = (id) => {
      h.trace.push(['get-prefix', id])
      if (!entered) {
        entered = true
        nested = h.api.refreshOne(id)
        h.trace.push(['nested-returned'])
      }
      return get(id)
    }
    const first = h.api.refreshOne('sub')
    h.trace.push(['outer-returned'])
    await first
    await nested
    await h.api.refreshOne('sub')
    rows.push({ case: 'reentry-and-no-stale-registration', trace: retained(h.trace) })
  }
  // Scheduler pending is one rerun; duplicate triggers do not join held work.
  const { FeedCheckScheduler } = kernelLoader(mutation)(
    'packages/subscriptions-core-legacy/src/scheduler.ts'
  )
  for (const stopHeld of [false, true]) {
    const trace = [],
      gates = [],
      scheduled = []
    let now = 1000,
      runs = 0
    const scheduler = new FeedCheckScheduler({
      runAll: () => {
        const d = deferred()
        gates.push(d)
        trace.push(['all', ++runs])
        return d.promise
      },
      runOne: (id) => {
        const d = deferred()
        gates.push(d)
        trace.push(['one', id])
        return d.promise
      },
      isLeader: () => true,
      now: () => now,
      intervalMs: 500,
      setTimeoutImpl: (fn, ms) => {
        scheduled.push(fn)
        trace.push(['after', ms])
        return scheduled.length
      },
      clearTimeoutImpl: (handle) => {
        trace.push(['clear', handle])
      },
      log: (...args) => {
        trace.push(['log', ...args])
      }
    })
    scheduler.start()
    scheduled[0]()
    await turns(40)
    await scheduler.triggerNow()
    await scheduler.triggerNow()
    trace.push(['overlap-acknowledged', runs])
    if (stopHeld) {
      scheduler.stop()
      trace.push(['stopped-held'])
      scheduled[0]()
      await turns(30)
      trace.push(['stale-tick-invoked'])
    }
    gates[0].resolve()
    await turns(100)
    trace.push(['after-first', runs])
    gates[1]?.resolve()
    await turns(100)
    let joined = false
    const first = scheduler.triggerNow('same').then(() => {
      joined = true
    })
    await turns(30)
    let duplicateDone = false
    const duplicate = scheduler.triggerNow('same').then(() => {
      duplicateDone = true
    })
    await turns(80)
    trace.push(['dedupe-returned', joined, duplicateDone])
    gates.forEach((d) => {
      d.resolve()
    })
    await Promise.all([first, duplicate])
    now += 30_000
    const next = scheduler.triggerNow('same')
    await turns(30)
    gates.at(-1).resolve()
    await next
    scheduler.stop()
    rows.push({ case: 'scheduler', stopHeld, trace: retained(trace) })
  }
  // Forced passes bypass due/leadership but continue to skip disabled rules.
  {
    const h = host({}, [rule({ nextCheckAt: 999_999 }), rule({ id: 'disabled', enabled: false })])
    await h.api.refreshAll()
    const ordinary = retained(h.trace)
    await h.api.refreshAll({ force: true })
    rows.push({ case: 'force-due-disabled', ordinary, forced: retained(h.trace) })
  }
  return rows
}
