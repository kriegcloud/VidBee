import * as Jotai from 'jotai'
import { createStore } from 'jotai/vanilla'
import { deferred, renderer, retained, rule, turns } from './harness.mjs'
import { reactHost } from './react-host.mjs'
import {
  capabilitiesModule,
  capabilitiesSource,
  projectionModule,
  selectedProjection
} from './selected-renderer-host.mjs'
export async function observe(mutation) {
  const rows = []
  for (const outcome of ['success', 'null', 'error', 'unmount']) {
    let actionOutcome = 'success'
    const requests = [],
      trace = [],
      downloads = Jotai.atom([]),
      store = createStore()
    let range
    let h, selected
    const noop = () => {}
    const inert = new Proxy({}, { get: (_t, key) => (key === '__esModule' ? true : noop) })
    const ipc = {
      fs: {
        openExternal: async (url) => {
          trace.push(['open', url, actionOutcome])
          if (actionOutcome === 'error') {
            throw new Error('open')
          }
          return actionOutcome !== 'false'
        }
      },
      subscriptions: {
        queueItem: async (...args) => {
          trace.push(['queue', ...args, actionOutcome])
          if (actionOutcome === 'error') {
            throw new Error('queue')
          }
          return actionOutcome !== 'false'
        }
      },
      history: {
        getHistoryById: (...args) => {
          const d = deferred()
          requests.push({ args, ...d })
          return d.promise
        }
      }
    }
    h = await reactHost(mutation, {
      jotai: Jotai,
      sonner: {
        toast: Object.fromEntries(
          ['error', 'success', 'info'].map((level) => [
            level,
            (...args) => trace.push(['toast', level, ...args])
          ])
        )
      },
      'react-i18next': {
        useTranslation: () => ({
          i18n: { language: 'en' },
          t: (key, p) => (p?.status ? `${key}:${p.status}` : key)
        })
      },
      '@renderer/store/downloads': { downloadsArrayAtom: downloads },
      '../lib/logger': { logger: { error: (...args) => trace.push(['error', ...args]) } },
      '@renderer/lib/utils': { cn: (...parts) => parts.filter(Boolean).join(' ') },
      '@vidbee/ui/components/ui/subscription-virtual-grid': {
        SubscriptionVirtualGrid: (props) => {
          range = props.onVisibleRangeChange
          h.React.useEffect(() => {
            range({ startIndex: 0, endIndex: 2 })
          }, [])
          return h.React.createElement(
            'div',
            null,
            props.entries.map((entry) =>
              h.React.createElement(
                h.React.Fragment,
                { key: entry.item.id },
                props.renderEntry(entry)
              )
            )
          )
        }
      },
      $transform: (source, file) =>
        source +
        (file === `${renderer}pages/Subscriptions.tsx`
          ? '\nexport {SubscriptionItems as characterizeItems};'
          : ''),
      $require: (id) => {
        if (id === projectionModule) {
          return selected.projection
        }
        if (id === capabilitiesModule) {
          return h.load(capabilitiesSource)
        }
        if (id.startsWith('@renderer/components/ui/')) {
          return h.ui
        }
        if (id === '@vidbee/ui/lib/format-date-time') {
          return h.load('packages/ui/src/lib/format-date-time.ts')
        }
        if (id.startsWith('@renderer/') || id.startsWith('@vidbee/ui/')) {
          return inert
        }
        return undefined
      }
    })
    try {
      selected = selectedProjection(h.load, store, ipc.subscriptions)
      selected.register()
      const { SubscriptionCapabilitiesProvider, selectSubscriptionCapabilities } =
        h.load(capabilitiesSource)
      const capabilities = selectSubscriptionCapabilities({
        files: ipc.fs,
        getHistoryById: ipc.history.getHistoryById
      })
      const Component = h.load(`${renderer}pages/Subscriptions.tsx`).characterizeItems
      const entries = ['a', 'b', 'c'].map((id) => ({
        subscription: rule(),
        item: { id, title: id, url: 'url', publishedAt: 0, downloadId: id, addedToQueue: true }
      }))
      const element = () =>
        h.React.createElement(
          h.React.StrictMode,
          null,
          h.React.createElement(
            Jotai.Provider,
            { store },
            h.React.createElement(
              SubscriptionCapabilitiesProvider,
              { capabilities },
              h.React.createElement(Component, { entries, viewport: null })
            )
          )
        )
      await h.render(element())
      const first = requests.map((r) => r.args)
      await h.act(async () => {
        range({ startIndex: 2, endIndex: 3 })
      })
      const scrolled = requests.map((r) => r.args)
      if (outcome === 'unmount') {
        await h.render(null)
      }
      await h.act(async () => {
        for (const r of requests) {
          if (outcome === 'error') {
            r.reject(new Error('history'))
          } else {
            r.resolve(outcome === 'null' ? null : { status: 'completed' })
          }
        }
        await turns(30)
      })
      const afterCleanup = h.container.textContent
      if (outcome === 'unmount') {
        await h.render(element())
        const remounted = requests.map((r) => r.args)
        await h.act(async () => {
          for (const r of requests) {
            r.resolve({ status: 'completed' })
          }
          await turns(30)
        })
        rows.push({
          outcome,
          first,
          scrolled,
          afterCleanup,
          remounted,
          afterRemount: h.container.textContent,
          trace: retained(trace)
        })
      } else {
        await h.act(async () => {
          range({ startIndex: 0, endIndex: 2 })
          await turns(20)
        })
        const back = { calls: requests.map((r) => r.args), text: h.container.textContent }
        await h.act(async () => {
          store.set(downloads, [{ id: 'a', status: 'downloading' }])
        })
        rows.push({
          outcome,
          first,
          scrolled,
          afterWindowCleanup: afterCleanup,
          back,
          live: h.container.textContent,
          trace: retained(trace)
        })
        if (outcome === 'success') {
          for (actionOutcome of ['success', 'false', 'error']) {
            Object.defineProperty(h.window.navigator, 'clipboard', {
              configurable: true,
              value: {
                writeText: async (url) => {
                  trace.push(['copy', url, actionOutcome])
                  if (actionOutcome === 'error') {
                    throw new Error('clipboard')
                  }
                }
              }
            })
            await h.act(async () => {
              h.controls.buttons['subscriptions.items.actions.open'].onClick()
              h.controls.buttons['subscriptions.items.actions.copyUrl'].onClick()
              await turns(20)
            })
          }
          Object.defineProperty(h.window.navigator, 'clipboard', {
            configurable: true,
            value: undefined
          })
          await h.act(async () =>
            h.controls.buttons['subscriptions.items.actions.copyUrl'].onClick()
          )
          entries[2] = { ...entries[2], item: { ...entries[2].item, addedToQueue: false } }
          await h.render(element())
          for (actionOutcome of ['success', 'false', 'error']) {
            await h.act(async () => {
              h.controls.buttons['subscriptions.items.actions.queue'].onClick()
              await turns(20)
            })
          }
          rows.push({ case: 'item-actions', trace: retained(trace) })
        }
      }
    } finally {
      await h.close()
      await selected?.close()
    }
  }
  return retained(rows)
}
