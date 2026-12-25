import { renderer, retained, rule, sourceLoader, transformer } from './harness.mjs'
export async function observe(mutation) {
  const rows = []
  for (const outcome of ['selected', 'cancelled', 'failure']) {
    const trace = []
    const auto = {}
    const jsx = (type, props) => ({ type: typeof type === 'function' ? 'component' : type, props })
    const files = {
      selectDirectory: async () => {
        trace.push(['select'])
        if (outcome === 'failure') {
          throw new Error('picker')
        }
        return outcome === 'cancelled' ? null : '/selected'
      },
      openExternal: async (url) => {
        trace.push(['open', url])
        if (outcome === 'failure') {
          throw new Error('external')
        }
      }
    }
    const load = sourceLoader({
      $transform: transformer(mutation),
      react: { useCallback: (fn) => fn },
      'react/jsx-runtime': { jsx },
      '@renderer/composition/SubscriptionCapabilitiesProvider': {
        useSubscriptionCapabilities: () => files
      },
      '@renderer/lib/url': { withDesktopUtm: (url) => `${url}?fixture` },
      '@renderer/store/settings': { settingsAtom: auto },
      '@renderer/runtime/SubscriptionProjection.atoms': { resolveFeedAtom: auto },
      '@vidbee/ui/components/subscription/subscription-form-dialog': {
        SubscriptionFormDialog: () => {}
      },
      jotai: {
        useAtom: () => [
          {
            downloadPath: '/downloads',
            oneClickDownloadType: 'audio',
            oneClickQuality: '720p',
            oneClickContainer: 'mkv',
            subscriptionOnlyLatestDefault: false
          }
        ],
        useSetAtom: () => (url) => {
          trace.push(['resolve', url])
          return Promise.resolve({ feedUrl: 'feed' })
        }
      },
      'react-i18next': { useTranslation: () => ({ i18n: { language: 'en' }, t: (x) => x }) },
      sonner: { toast: { error: (x) => trace.push(['toast', x]) } },
      '../../lib/logger': { logger: { error: (...args) => trace.push(['log', ...args]) } }
    })
    const Wrapper = load(
      `${renderer}components/subscription/SubscriptionFormDialog.tsx`
    ).SubscriptionFormDialog
    for (const mount of ['Subscriptions', 'Downloads/profile']) {
      const view = Wrapper({
        mode: 'edit',
        subscription: rule(),
        open: true,
        onSave: () => {},
        onClose: () => {}
      })
      const directory = await view.props.onSelectDirectory()
      await view.props.onOpenRssDocs()
      await view.props.onResolveFeed('url')
      rows.push({
        outcome,
        mount,
        directory,
        defaults: view.props.downloadDefaults,
        path: view.props.downloadPath,
        onlyLatest: view.props.onlyLatestDefault,
        subtitle: view.props.supportsSubtitleDownloads,
        trace: retained(trace)
      })
    }
  }
  let state = null
  const trace = []
  const load = sourceLoader({
    $transform: transformer(mutation),
    react: {
      useCallback: (fn) => fn,
      useState: () => [
        state,
        (value) => {
          state = value
        }
      ]
    },
    'react/jsx-runtime': { jsx: (_type, props) => props },
    '@renderer/runtime/SubscriptionProjection.atoms': {},
    jotai: {
      useAtomValue: () => [
        rule({ platform: 'instagram', sourceKind: 'profile', profileOwner: 'OwNeR' })
      ],
      useSetAtom: () => async (input) => trace.push(['create', input])
    },
    'react-i18next': { useTranslation: () => ({ i18n: { language: 'en' }, t: (x) => x }) },
    sonner: {
      toast: { success: (x) => trace.push(['success', x]), error: (x) => trace.push(['error', x]) }
    },
    '../../lib/logger': { logger: { error: (...v) => trace.push(['log', ...v]) } },
    './SubscriptionFormDialog': { SubscriptionFormDialog: () => {} }
  })
  const hook = load(
    `${renderer}components/subscription/useProfileSubscribe.tsx`
  ).useProfileSubscribe
  const closed = hook()
  const matching = [
    closed.isSubscribed('instagram', 'owner'),
    closed.isSubscribed('Instagram', 'owner'),
    closed.isSubscribed(undefined, 'owner')
  ]
  closed.openSubscribe('https://instagram.com/owner')
  const opened = hook()
  await opened.dialog.onSave({
    url: undefined,
    tags: ['one', 'two'],
    autoDownload: false,
    downloadDirectory: '/custom',
    categories: ['stories'],
    checkIntervalMs: null,
    keywords: ['ignored'],
    onlyDownloadLatest: false,
    downloadType: 'audio',
    namingTemplate: 'ignored'
  })
  rows.push({
    case: 'profile-hook',
    matching,
    trace: retained(trace),
    closedAfterSave: state === null
  })
  return rows
}
