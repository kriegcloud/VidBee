import assert from 'node:assert/strict'
import { renderer, retained, sourceLoader, transformer } from './harness.mjs'
// Narrow source adapter isolates the actual two subscription effects from the
// unrelated page/layout capabilities. It does not claim React DOM reconciliation.
export async function observe(mutation) {
  const trace = [],
    effects = [],
    listeners = {}
  let tick
  for (const [file, startText, endText] of [
    [
      'app-layout.tsx',
      '  useEffect(() => {\n    loadSubscriptions()',
      '  }, [loadSubscriptions, setSubscriptions])'
    ],
    [
      'pages/Subscriptions.tsx',
      '  useEffect(() => {\n    // Another host',
      '  }, [loadSubscriptions])'
    ]
  ]) {
    const load = sourceLoader({
      $window: {
        setInterval: (fn, ms) => {
          tick = fn
          trace.push(['timer', ms])
          return 1
        },
        clearInterval: (id) => trace.push(['clear', id])
      },
      $transform: (rawSource, name) => {
        const source = transformer(mutation)(rawSource, name)
        if (name !== renderer + file) {
          return source
        }
        const start = source.indexOf(startText),
          end = source.indexOf(endText, start)
        assert(start >= 0 && end >= start, `Startup effect adapter needs updating: ${file}`)
        return `import {useEffect,loadSubscriptions,setSubscriptions,ipcEvents} from 'fixture';${source.match(/const POLL_INTERVAL_MS = \d+/)?.[0] ?? ''};export function mount(){${source.slice(start, end + endText.length)}}`
      },
      fixture: {
        useEffect: (fn) => effects.push(fn),
        loadSubscriptions: () => trace.push(['load', file]),
        setSubscriptions: (value) => trace.push(['publish', value]),
        ipcEvents: {
          on: (name, fn) => {
            listeners[name] = fn
            trace.push(['on', name])
          },
          removeListener: (name, fn) => {
            trace.push(['off', name, listeners[name] === fn])
            delete listeners[name]
          }
        }
      }
    })
    load(renderer + file).mount()
  }
  const cleanup = effects.map((fn) => fn())
  listeners['subscriptions:updated']({ invalid: true })
  listeners['subscriptions:updated']([{ id: 'event' }])
  tick()
  tick()
  cleanup.forEach((off) => {
    off?.()
  })
  return retained(trace)
}
