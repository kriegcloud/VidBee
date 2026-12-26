import assert from 'node:assert/strict'
import { observe as core } from './core-observe.mjs'
import { deferred, main, retained, sourceLoader, transformer, turns } from './harness.mjs'
export async function observe(mutation) {
  const trace = [],
    reads = []
  let changed,
    active = { webContents: { send: (...args) => trace.push(['send', ...args]) } }
  const _m = sourceLoader({
    $transform: (rawSource, file) => {
      const source = transformer(mutation)(rawSource, file)
      if (file !== `${main}index.ts`) {
        return source
      }
      const start = source.indexOf('const sendToRenderer = '),
        end = source.indexOf('\nconst showMainWindowWhenReady', start)
      const bridgeStart = source.indexOf('let listingSubscriptions = false'),
        eventStart = source.indexOf("getDesktopSubscriptions().on('changed', () => {", bridgeStart),
        bridgeEnd = source.indexOf('\n})', eventStart) + 3
      assert(
        start >= 0 && end > start && bridgeStart >= 0 && eventStart > bridgeStart,
        'Publication adapter needs updating'
      )
      assert(bridgeEnd > eventStart, 'Publication adapter needs updating')
      return `import {getActiveMainWindow,getDesktopSubscriptions,listDesktopSubscriptionsSnapshot,log,publishFoundationKernel,recordDesktopEvent} from 'fixture';\n${source.slice(start, end)}\n${source.slice(bridgeStart, bridgeEnd)}`
    },
    fixture: {
      getActiveMainWindow: () => active,
      getDesktopSubscriptions: () => ({
        on: (name, fn) => {
          trace.push(['subscribe', name])
          changed = fn
        }
      }),
      listDesktopSubscriptionsSnapshot: () => {
        const d = deferred()
        reads.push(d)
        trace.push(['read', reads.length])
        return d.promise
      },
      log: { warn: (...args) => trace.push(['warn', ...args]) },
      recordDesktopEvent: () => undefined,
      publishFoundationKernel: () => {
        throw new Error('not a kernel event')
      }
    }
  })(`${main}index.ts`)
  changed()
  changed()
  const pending = retained(trace)
  // The second change waits for the first read, so the newest list always arrives last.
  assert.equal(reads.length, 1, 'Changes during a read must share the next read')
  reads[0].resolve([{ id: 'old' }])
  await turns()
  reads[1].resolve([{ id: 'new' }])
  await turns()
  changed()
  reads[2].reject(new Error('read failed'))
  await turns()
  active = null
  changed()
  reads[3].resolve([{ id: 'absent' }])
  await turns()
  active = {
    webContents: {
      send: () => {
        throw new Error('recipient closed')
      }
    }
  }
  changed()
  reads[4].resolve([{ id: 'closed' }])
  await turns()
  return { core: await core(), pending, complete: retained(trace) }
}
