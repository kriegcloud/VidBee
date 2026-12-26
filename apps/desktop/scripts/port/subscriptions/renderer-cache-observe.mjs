import { deferred, renderer, retained, rule, sourceLoader, transformer, turns } from './harness.mjs'
export async function observe(mutation) {
  const rows = []
  for (const outcome of ['success', 'null', 'error', 'cleanup']) {
    const slots = [],
      effects = [],
      trace = [],
      requests = []
    let cursor = 0,
      live = []
    const jsx = (type, props) => ({
      type: typeof type === 'function' ? 'component' : String(type),
      props
    })
    const noop = () => {}
    const auto = new Proxy({}, { get: (_t, k) => (k === '__esModule' ? true : noop) })
    const react = {
      useMemo: (fn) => fn(),
      useCallback: (fn) => fn,
      useState: (initial) => {
        const i = cursor++
        if (!(i in slots)) {
          slots[i] = typeof initial === 'function' ? initial() : initial
        }
        return [
          slots[i],
          (value) => {
            slots[i] = typeof value === 'function' ? value(slots[i]) : value
            trace.push(['state', i, slots[i]])
          }
        ]
      },
      useRef: (initial) => {
        const i = cursor++
        slots[i] ??= { current: initial }
        return slots[i]
      },
      useEffect: (fn) => effects.push(fn)
    }
    const load = sourceLoader({
      $transform: (s, f) =>
        transformer(mutation)(s, f) +
        (f === `${renderer}pages/Subscriptions.tsx`
          ? '\nexport {SubscriptionItems as characterizeItems};'
          : ''),
      react,
      'react/jsx-runtime': { jsx, jsxs: jsx },
      jotai: { useAtomValue: () => live, useSetAtom: () => noop },
      'react-i18next': { useTranslation: () => ({ i18n: { language: 'en' }, t: (x) => x }) },
      '@renderer/composition/SubscriptionCapabilitiesProvider': {
        useSubscriptionCapabilities: () => ({
          historyStatus: (id) => {
            const d = deferred()
            requests.push({ id, ...d })
            return d.promise.then((row) => row?.status ?? null)
          }
        })
      },
      '../lib/logger': { logger: { error: (...args) => trace.push(['log', ...args]) } },
      $require: (id) =>
        id.startsWith('@renderer/') ||
        id.startsWith('@vidbee/ui/') ||
        id === 'sonner' ||
        id === 'lucide-react'
          ? auto
          : undefined
    })
    const Component = load(`${renderer}pages/Subscriptions.tsx`).characterizeItems
    const entries = ['a', 'b', 'c'].map((id) => ({
      subscription: rule(),
      item: { id, addedToQueue: true, downloadId: id, url: 'url', title: id, publishedAt: 0 }
    }))
    const render = () => {
      cursor = 0
      effects.length = 0
      return Component({ entries, viewport: null })
    }
    const initial = render()
    slots[0] = { startIndex: 0, endIndex: 2 }
    render()
    let off = effects[0]()
    off?.()
    render()
    off = effects[0]()
    const held = requests.map((r) => r.id)
    if (outcome === 'cleanup') {
      off?.()
    }
    for (const d of requests) {
      if (outcome === 'error') {
        d.reject(new Error('history'))
      } else {
        d.resolve(outcome === 'null' ? null : { status: 'completed' })
      }
    }
    await turns()
    render()
    effects[0]()
    await turns()
    const after = requests.map((r) => r.id)
    live = [{ id: 'a', status: 'running' }]
    const current = render()
    rows.push({
      outcome,
      initial: initial.props,
      held,
      after,
      cache: retained(slots[1]),
      retainedRequests: slots[2].current.size,
      trace: retained(trace),
      liveProps: retained(
        Object.fromEntries(Object.entries(current.props).filter(([, v]) => typeof v !== 'function'))
      )
    })
  }
  return retained(rows)
}
