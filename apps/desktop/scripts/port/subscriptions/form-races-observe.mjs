import assert from 'node:assert/strict'
import { deferred, retained, turns } from './harness.mjs'
import { reactHost } from './react-host.mjs'

const file = 'packages/ui/src/components/subscription/subscription-form-dialog.tsx'
export async function observe(mutation) {
  const rows = []
  for (const mode of ['failed-detection', 'close-held', 'changed-url']) {
    const requests = [],
      timers = [],
      trace = []
    const h = await reactHost(mutation, {
      'react-i18next': { useTranslation: () => ({ i18n: { language: 'en' }, t: (key) => key }) },
      sonner: { toast: { error: (key) => trace.push(['toast', key]) } },
      'form-clock': {
        setTimeout: (fn, ms) => {
          timers.push({ fn, ms, live: true })
          return timers.length
        },
        clearTimeout: (id) => {
          timers[id - 1].live = false
        }
      },
      $transform: (source, name) =>
        name === file
          ? `import {setTimeout,clearTimeout} from 'form-clock';\n${source.replaceAll('value={url}', 'data-probe="url" value={url}')}`
          : source
    })
    try {
      const Component = h.load(file).SubscriptionFormDialog
      let props = {
        mode: 'add',
        open: true,
        initialUrl: 'https://fixture.invalid/a',
        downloadPath: '/library',
        supportsSubtitleDownloads: true,
        onClose: () => {},
        onSave: async (data) => trace.push(['save', data]),
        onResolveFeed: (url) => {
          const d = deferred()
          requests.push({ url, ...d })
          return d.promise
        }
      }
      const render = () => h.render(h.React.createElement(Component, props))
      const start = async () => {
        const timer = timers.findLast((t) => t.live)
        assert(timer)
        let running
        await h.act(async () => {
          running = timer.fn()
          await turns(5)
        })
        return { running }
      }
      await render()
      const a = await start()
      if (mode === 'failed-detection') {
        await h.act(async () => {
          requests[0].reject(new Error('detection'))
          await a.running
          await turns(20)
        })
        await h.act(async () => {
          h.controls.buttons['subscriptions.actions.add'].onClick()
          h.controls.buttons['subscriptions.actions.add'].onClick()
          await turns(10)
        })
        rows.push({
          mode,
          case: 'retry-held',
          requests: requests.map((r) => r.url),
          trace: retained(trace)
        })
        await h.act(async () => {
          requests.at(-1).resolve({ sourceKind: 'feed', platform: 'custom' })
          await turns(30)
        })
      } else if (mode === 'close-held') {
        props = { ...props, open: false }
        await render()
        await h.act(async () => {
          requests[0].resolve({
            sourceKind: 'profile',
            platform: 'instagram',
            profileOwner: 'old',
            availableCategories: ['stories']
          })
          await a.running
        })
        rows.push({
          mode,
          case: 'closed-settlement',
          text: h.container.textContent,
          requests: requests.map((r) => r.url)
        })
        props = { ...props, open: true }
        await render()
        const b = await start()
        await h.act(async () => {
          requests.at(-1).resolve({ sourceKind: 'feed', platform: 'custom' })
          await b.running
        })
      } else {
        await h.act(async () =>
          h.controls.inputs.url.onChange({ target: { value: 'https://fixture.invalid/b' } })
        )
        const b = await start()
        await h.act(async () => {
          requests[1].resolve({
            sourceKind: 'profile',
            platform: 'tiktok',
            profileOwner: 'new',
            availableCategories: ['posts']
          })
          await b.running
        })
        await h.act(async () => {
          requests[0].resolve({
            sourceKind: 'profile',
            platform: 'instagram',
            profileOwner: 'old',
            availableCategories: ['stories']
          })
          await a.running
        })
        await h.act(async () => {
          h.controls.buttons['subscriptions.actions.add'].onClick()
          await turns(30)
        })
      }
      rows.push({
        mode,
        case: 'settled',
        text: h.container.textContent,
        requests: requests.map((r) => r.url),
        trace: retained(trace)
      })
    } finally {
      await h.close()
    }
  }
  return retained(rows)
}
