import assert from 'node:assert/strict'
import { deferred, retained, rule, turns } from './harness.mjs'
import { reactHost } from './react-host.mjs'

const file = 'packages/ui/src/components/subscription/subscription-form-dialog.tsx'
export async function observe(mutation) {
  const rows = []
  for (const mode of ['add', 'edit']) {
    const trace = [],
      timers = [],
      pending = []
    const h = await reactHost(mutation, {
      'react-i18next': { useTranslation: () => ({ i18n: { language: 'en' }, t: (key) => key }) },
      sonner: { toast: { error: (key) => trace.push(['toast', key]) } },
      'form-clock': {
        setTimeout: (fn, ms) => {
          const row = { fn, ms, live: true }
          timers.push(row)
          return timers.length
        },
        clearTimeout: (id) => {
          if (timers[id - 1]) {
            timers[id - 1].live = false
          }
        }
      },
      $transform: (source, name) => {
        if (name !== file) {
          return source
        }
        let text = source
        for (const field of [
          'url',
          'keywords',
          'tags',
          'downloadDirectory',
          'namingTemplate',
          'downloadType',
          'downloadQuality',
          'downloadContainer',
          'checkInterval'
        ]) {
          // Named state bindings only; no hook indexes enter the expectation.
          const token =
            field === 'downloadDirectory'
              ? 'value={linkedDirectory ?? downloadDirectory}'
              : `value={${field}}`
          assert(text.includes(token), `Form state adapter needs updating: ${field}`)
          text = text.replaceAll(token, `data-probe="${field}" ${token}`)
        }
        return `import {setTimeout,clearTimeout} from 'form-clock';\n${text}`
      }
    })
    try {
      const Component = h.load(file).SubscriptionFormDialog
      let props = {
        mode,
        open: true,
        initialUrl: 'https://fixture.invalid/feed',
        downloadPath: '/library',
        downloadDefaults: {
          downloadType: 'audio',
          downloadQuality: '720p',
          downloadContainer: 'mkv'
        },
        onlyLatestDefault: false,
        supportsSubtitleDownloads: true,
        subscription:
          mode === 'edit'
            ? rule({
                downloadDirectory: '/stored',
                downloadQuality: 'future-quality',
                downloadContainer: 'future-container',
                namingTemplate: 'saved',
                checkIntervalMs: 3_600_000
              })
            : undefined,
        onSave: async (data) => trace.push(['save', data]),
        onClose: () => trace.push(['close']),
        onResolveFeed: (url) => {
          trace.push(['resolve', url])
          const d = deferred()
          pending.push(d)
          return d.promise
        },
        onSelectDirectory: async () => '/picked',
        onOpenRssDocs: async () => trace.push(['docs'])
      }
      const render = () => h.render(h.React.createElement(Component, props))
      const snapshot = () => ({
        inputs: Object.fromEntries(
          Object.entries(h.controls.inputs)
            .filter(([k]) => k !== 'other')
            .map(([k, p]) => [k, p.value])
        ),
        selects: Object.fromEntries(
          Object.entries(h.controls.selects).map(([k, p]) => [k, p.value])
        ),
        timers: timers.filter((t) => t.live).map((t) => t.ms),
        text: h.container.textContent
      })
      await render()
      rows.push({ mode, case: 'opened', view: snapshot() })
      const save = () =>
        h.controls.buttons[
          mode === 'add' ? 'subscriptions.actions.add' : 'subscriptions.actions.save'
        ].onClick()
      if (mode === 'add') {
        assert(
          timers.some((t) => t.live),
          'Detection timer missing'
        )
        let detection
        await h.act(async () => {
          detection = timers.findLast((t) => t.live).fn()
          await turns(5)
        })
        await h.act(async () => {
          save()
          save()
          await turns(5)
        })
        rows.push({
          mode,
          case: 'detect-save-held',
          resolutions: pending.length,
          view: snapshot(),
          trace: retained(trace)
        })
        await h.act(async () => {
          pending[0].resolve({
            sourceKind: 'profile',
            platform: 'instagram',
            profileOwner: 'owner',
            availableCategories: ['stories', 'posts']
          })
          await detection
          await turns(30)
        })
      } else {
        await h.act(async () => {
          save()
          await turns(20)
        })
      }
      rows.push({ mode, case: 'saved', view: snapshot(), trace: retained(trace) })
      props = { ...props, open: false }
      await render()
      props = { ...props, open: true }
      await render()
      rows.push({ mode, case: 'reopened', view: snapshot(), trace: retained(trace) })
      // Actual picker handlers retain prior path on cancellation and failure.
      for (const outcome of ['selected', 'cancelled', 'failure']) {
        props = {
          ...props,
          onSelectDirectory: async () => {
            if (outcome === 'failure') {
              throw new Error('picker')
            }
            return outcome === 'cancelled' ? null : '/picked'
          }
        }
        await render()
        const button = Object.values(h.controls.buttons).find(
          (p) => p.children === 'subscriptions.fields.browse' || p.children === 'common.browse'
        )
        // Find the real callback by its source body rather than presentation text.
        const picker =
          button ??
          Object.values(h.controls.buttons).find((p) =>
            p.onClick?.toString().includes('handleSelectDirectory')
          )
        assert(picker, 'Directory button adapter needs updating')
        await h.act(async () => {
          picker.onClick()
          await turns(20)
        })
        rows.push({ mode, case: 'directory', outcome, view: snapshot(), trace: retained(trace) })
      }
    } finally {
      await h.close()
    }
  }
  return retained(rows)
}
