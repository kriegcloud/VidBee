import assert from 'node:assert/strict'
import * as Jotai from 'jotai'
import { createStore } from 'jotai/vanilla'
import { renderer, retained, rule, turns } from './harness.mjs'
import { reactHost } from './react-host.mjs'
import {
  capabilitiesModule,
  capabilitiesSource,
  projectionModule,
  selectedProjection
} from './selected-renderer-host.mjs'

const shared = 'packages/ui/src/components/subscription/subscription-form-dialog.tsx'
export async function observe(mutation) {
  const rows = []
  for (const parent of ['page', 'download']) {
    const trace = [],
      timers = [],
      store = createStore()
    let picker = 'selected',
      docsFail = false,
      saveFail = false,
      interaction,
      h
    const noop = () => {},
      t = (key) => key,
      inert = new Proxy({}, { get: (_t, key) => (key === '__esModule' ? true : noop) })
    const write = () => Jotai.atom(null, noop)
    const settings = {
      settingsAtom: Jotai.atom({
        downloadPath: '/library',
        oneClickDownloadType: 'audio',
        oneClickQuality: 'retained-quality',
        oneClickContainer: 'retained-container',
        subscriptionOnlyLatestDefault: false
      }),
      loadSettingsAtom: write(),
      saveSettingAtom: write()
    }
    const video = Object.fromEntries(
      [
        'clearVideoInfoAtom',
        'fetchVideoInfoAtom',
        'currentVideoInfoAtom',
        'currentVideoInfoSourceUrlAtom',
        'videoInfoCommandAtom',
        'videoInfoErrorAtom',
        'videoInfoLoadingAtom'
      ].map((key) => [
        key,
        key.startsWith('clear') || key.startsWith('fetch') ? write() : Jotai.atom(null)
      ])
    )
    const ipc = {
      subscriptions: {
        list: async () => [],
        resolve: async (url) => {
          trace.push(['resolve', url])
          return {
            sourceKind: 'profile',
            platform: 'tiktok',
            profileOwner: 'owner',
            availableCategories: ['posts'],
            sourceUrl: url,
            feedUrl: url
          }
        },
        refresh: async (id) => {
          trace.push(['refresh-detached', id])
          return new Promise(() => {})
        },
        update: async (id, data) => {
          trace.push(['update', id, data])
          if (saveFail) {
            return Promise.reject({ error: { message: 'SUBSCRIPTION_DUPLICATE_FEED_URL' } })
          }
          return rule({ id, ...data, items: [] })
        },
        create: async (data) => {
          trace.push(['create', data])
          if (saveFail) {
            throw new Error('SUBSCRIPTION_DUPLICATE_FEED_URL')
          }
        }
      },
      fs: {
        selectDirectory: async () => {
          trace.push(['directory', picker])
          if (picker === 'failure') {
            throw new Error('picker')
          }
          return picker === 'cancelled' ? null : '/picked'
        },
        openExternal: async (url) => {
          trace.push(['open', url])
          if (docsFail) {
            throw new Error('link')
          }
        }
      }
    }
    const events = { on: (_n, fn) => fn, removeListener: noop }
    let selected
    h = await reactHost(mutation, {
      jotai: Jotai,
      'react-i18next': { useTranslation: () => ({ i18n: { language: 'en' }, t }) },
      sonner: {
        toast: {
          error: (key) => trace.push(['toast-error', key]),
          success: (key) => trace.push(['toast-success', key])
        }
      },
      'form-clock': {
        setTimeout: (fn, ms) => {
          timers.push({ fn, ms, live: true })
          return timers.length
        },
        clearTimeout: (id) => {
          timers[id - 1].live = false
        }
      },
      '@vidbee/ui/lib/use-add-url-interaction': {
        useAddUrlInteraction: (props) => {
          interaction = props
          return {}
        }
      },
      '@vidbee/ui/lib/use-home-ingest': {
        useHomeIngest: () => ({ dropKind: null, isDragging: false })
      },
      '@vidbee/ui/components/ui/download-transfer': {
        useDownloadTransfer: () => ({
          contentRef: { current: null },
          popoverRef: { current: null },
          transferToList: noop
        })
      },
      '@vidbee/ui/components/ui/social-profile-dialog': {
        SocialProfileDialog: (props) =>
          h.React.createElement(
            'button',
            {
              onClick: () => props.onSubscribe(props.url),
              'data-profile-subscribe': true,
              'data-subscribed': props.subscribed
            },
            'subscribe'
          )
      },
      // Owner-approved addition (PLAN.md amendments 2026-12-05): the profile-mapping job
      // queue. No fixture profile maps, so the dialog sees an empty job list.
      '@vidbee/ui/lib/mapping-queue': { jobsByCategory: () => new Map() },
      '@vidbee/ui/lib/download-metadata': {
        createMetadataRequestCoordinator: () => ({ invalidate: noop }),
        hasPlaylistEntries: () => false
      },
      $transform: (source, file) => {
        if (file !== shared) {
          return source
        }
        return `import {setTimeout,clearTimeout} from 'form-clock';\n${source.replaceAll('value={url}', 'data-probe="url" value={url}').replaceAll('value={linkedDirectory ?? downloadDirectory}', 'data-probe="downloadDirectory" value={linkedDirectory ?? downloadDirectory}')}`
      },
      $require: (id, _file) => {
        // These fixture feeds have no linked party folder.
        if (id.endsWith('/parties/PartyLauncher')) {
          return { profileFolder: async () => undefined }
        }
        if (id === projectionModule) {
          return selected.projection
        }
        if (id === capabilitiesModule) {
          return h.load(capabilitiesSource)
        }
        if (id.endsWith('/store/settings')) {
          return settings
        }
        if (id.endsWith('/store/video')) {
          return video
        }
        if (id.endsWith('/store/downloads')) {
          return {
            downloadsArrayAtom: Jotai.atom([]),
            addDownloadAtom: write(),
            removeDownloadAtom: write()
          }
        }
        // No fixture download fails to start, so the dialog has no notice to clear.
        if (id.endsWith('/store/download-notices')) {
          return { clearStartFailures: noop }
        }
        if (id.endsWith('/lib/ipc')) {
          return { ipcServices: ipc, ipcEvents: events }
        }
        if (id.endsWith('/lib/logger')) {
          return { logger: { error: (...x) => trace.push(['error', ...x]) } }
        }
        if (id.endsWith('/lib/url')) {
          return { withDesktopUtm: (x) => `${x}?fixture` }
        }
        if (id === '@renderer/lib/utils') {
          return { cn: (...x) => x.filter(Boolean).join(' ') }
        }
        if (id === '@renderer/components/subscription/SubscriptionFormDialog') {
          return h.load(`${renderer}components/subscription/SubscriptionFormDialog.tsx`)
        }
        if (id === '@vidbee/ui/components/subscription/subscription-form-dialog') {
          return h.load(shared)
        }
        if (id.startsWith('@renderer/components/ui/')) {
          return id.endsWith('download-dialog-layout') ? inert : h.ui
        }
        if (id.includes('use-mapping-jobs')) {
          return {
            useMappingJobs: () => [],
            refreshMappingJobs: async () => {},
            cancelMappingJob: async () => {}
          }
        }
        if (id.includes('use-import-local-media')) {
          return {
            useImportLocalMedia: () => ({ importMediaPaths: noop, pickAndImportMedia: noop })
          }
        }
        if (
          id.startsWith('@vidbee/ui/') ||
          id === './PlaylistDownload' ||
          id === './SingleVideoDownload'
        ) {
          return inert
        }
        if (id.startsWith('../../lib/')) {
          return inert
        }
        return undefined
      }
    })
    try {
      selected = selectedProjection(h.load, store, ipc.subscriptions)
      selected.register()
      h.window.setInterval = () => 1
      h.window.clearInterval = noop
      const Component = h.load(
        renderer +
          (parent === 'page' ? 'pages/Subscriptions.tsx' : 'components/download/DownloadDialog.tsx')
      )[parent === 'page' ? 'Subscriptions' : 'DownloadDialog']
      const { SubscriptionCapabilitiesProvider, selectSubscriptionCapabilities } =
        h.load(capabilitiesSource)
      const capabilities = selectSubscriptionCapabilities({ files: ipc.fs })
      await h.render(
        h.React.createElement(
          Jotai.Provider,
          { store },
          h.React.createElement(
            SubscriptionCapabilitiesProvider,
            { capabilities },
            h.React.createElement(Component)
          )
        )
      )
      const open = async () => {
        if (parent === 'page') {
          await h.act(async () => h.controls.buttons['subscriptions.add.title'].onClick())
        } else {
          await h.act(async () => interaction.onParseSocial('https://www.tiktok.com/@owner'))
          await h.act(async () => h.container.querySelector('[data-profile-subscribe]').click())
        }
      }
      await open()
      rows.push({
        parent,
        case: 'mounted',
        dialogs: h.container.querySelectorAll('[data-dialog]').length,
        url: h.controls.inputs.url.value,
        directory: h.controls.inputs.downloadDirectory.value
      })
      if (parent === 'page') {
        await h.act(async () => {
          h.controls.inputs.url.onChange({ target: { value: 'https://www.tiktok.com/@owner' } })
        })
      }
      for (picker of ['selected', 'cancelled', 'failure']) {
        const button = Object.values(h.controls.buttons).find((p) =>
          p.onClick?.toString().includes('handleSelectDirectory')
        )
        assert(button, 'Actual directory button missing')
        await h.act(async () => {
          button.onClick()
          await turns(20)
        })
        rows.push({
          parent,
          case: 'directory',
          picker,
          value: h.controls.inputs.downloadDirectory.value
        })
      }
      for (docsFail of [false, true]) {
        const button = Object.values(h.controls.buttons).find((p) =>
          p.onClick?.toString().includes('handleOpenRSSHubDocs')
        )
        assert(button, 'Actual docs button missing')
        await h.act(async () => {
          button.onClick()
          await turns(20)
        })
      }
      const detect = timers.findLast((x) => x.live)
      await h.act(async () => {
        await detect.fn()
        await turns(20)
      })
      saveFail = true
      await h.act(async () => {
        h.controls.buttons['subscriptions.actions.add'].onClick()
        await turns(30)
      })
      rows.push({
        parent,
        case: 'duplicate-retains-dialog',
        dialogs: h.container.querySelectorAll('[data-dialog]').length
      })
      saveFail = false
      await h.act(async () => {
        h.controls.buttons['subscriptions.actions.add'].onClick()
        await turns(30)
      })
      rows.push({
        parent,
        case: 'success-closes',
        dialogs: h.container.querySelectorAll('[data-dialog]').length
      })
      await open()
      if (parent === 'page') {
        const m = selected.projection
        await h.act(async () => {
          h.controls.buttons['download.cancel']?.onClick?.()
          store.set(m.setSubscriptionsAtom, [
            rule({
              items: [],
              downloadQuality: 'future-quality',
              downloadContainer: 'future-container',
              downloadDirectory: '/saved',
              namingTemplate: 'retained',
              checkIntervalMs: 3_600_000
            })
          ])
        })
        await h.act(async () => h.controls.buttons['subscriptions.actions.edit'].onClick())
        rows.push({
          parent,
          case: 'edit-open',
          url: h.controls.inputs.url.value,
          directory: h.controls.inputs.downloadDirectory.value
        })
        await h.act(async () =>
          h.controls.inputs.url.onChange({ target: { value: 'https://fixture.invalid/changed' } })
        )
        saveFail = true
        await h.act(async () => {
          h.controls.buttons['subscriptions.actions.save'].onClick()
          await turns(30)
        })
        rows.push({
          parent,
          case: 'edit-duplicate-retained',
          dialogs: h.container.querySelectorAll('[data-dialog]').length
        })
        saveFail = false
        await h.act(async () => {
          h.controls.buttons['subscriptions.actions.save'].onClick()
          await turns(30)
        })
        rows.push({
          parent,
          case: 'edit-before-refresh-completion',
          dialogs: h.container.querySelectorAll('[data-dialog]').length,
          stored: retained(store.get(m.subscriptionsAtom))
        })
        await h.act(async () => h.controls.buttons['subscriptions.actions.edit'].onClick())
        rows.push({
          parent,
          case: 'edit-reopen',
          url: h.controls.inputs.url.value,
          directory: h.controls.inputs.downloadDirectory.value
        })
      }
      rows.push({
        parent,
        case: 'reopen',
        dialogs: h.container.querySelectorAll('[data-dialog]').length,
        directory: h.controls.inputs.downloadDirectory.value,
        url: h.controls.inputs.url.value,
        trace: retained(trace)
      })
    } finally {
      await h.close()
      await selected?.close()
    }
  }
  return retained(rows)
}
