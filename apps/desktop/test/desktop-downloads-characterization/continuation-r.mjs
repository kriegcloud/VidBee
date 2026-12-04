import assert from 'node:assert/strict'
import { atom, createStore } from 'jotai/vanilla'
import { deferred, loader, mutation, turns } from './continuation-harness.mjs'
import { recordConsumerError, rememberOriginalError } from './fix1-errors.mjs'

const root = 'apps/desktop/src/renderer/src/'
function state(mutant, extra = {}) {
  const playlist = atom(null, (_get, _set, ids) => trace.push(['playlist-remove', ids])),
    trace = []
  const load = loader(
    {
      jotai: { atom },
      './transcript-playlist': { removePlaybackPlaylistItemsAtom: playlist },
      ...extra
    },
    mutant
  )
  const api = load(`${root}store/downloads.ts`),
    live = load(`${root}store/download-live-patch.ts`),
    store = createStore()
  const snapshot = () => ({
    records: [...store.get(api.downloadRecordsAtom)],
    live: [...store.get(live.downloadLivePatchesAtom)],
    stats: store.get(api.downloadStatsAtom),
    historyStats: store.get(api.historyStatsAtom),
    activeCount: store.get(api.activeDownloadsCountAtom),
    ordered: store.get(api.downloadsArrayAtom).map((x) => x.id),
    trace: [...trace]
  })
  return { load, api, live, store, snapshot, trace }
}
export const rCases = {
  'R/atom-projections-overlay-history-selection'(mutant) {
    const h = state(mutant),
      { api: a, live: l, store: s } = h,
      out = []
    for (const status of [
      'pending',
      'downloading',
      'processing',
      'completed',
      'error',
      'cancelled'
    ]) {
      s.set(a.addDownloadAtom, {
        id: status,
        status,
        createdAt: 10,
        url: 'u',
        title: 'optimistic',
        selectedFormat: { formatId: '137' }
      })
    }
    out.push(h.snapshot())
    s.set(a.updateDownloadAtom, {
      id: 'pending',
      changes: {
        title: undefined,
        speed: '',
        progress: { percent: 3, currentSpeed: 'x' },
        ytDlpLog: 'one'
      }
    })
    out.push(h.snapshot())
    const before = s.get(a.downloadRecordsAtom),
      patches = s.get(l.downloadLivePatchesAtom)
    s.set(a.updateDownloadAtom, {
      id: 'pending',
      changes: { progress: { percent: 3 }, title: undefined }
    })
    out.push({
      structureSame: before === s.get(a.downloadRecordsAtom),
      liveSame: patches === s.get(l.downloadLivePatchesAtom),
      snapshot: h.snapshot()
    })
    s.set(a.updateDownloadAtom, { id: 'missing', changes: { title: 'ignored' } })
    for (const status of ['pending', 'completed']) {
      s.set(a.addHistoryRecordAtom, {
        id: 'pending',
        status,
        downloadedAt: 25,
        title: 'history',
        ytDlpLog: 'not eager',
        selectedFormat: { formatId: '137' }
      })
      out.push(h.snapshot())
    }
    s.set(a.replaceHistoryRecordsAtom, [
      { id: 'downloading', status: 'pending', downloadedAt: 1 },
      { id: 'processing', status: 'error', downloadedAt: 2 },
      { id: 'new', status: 'completed', downloadedAt: 3, playlistId: 'playlist' }
    ])
    out.push(h.snapshot())
    for (const [method, arg] of [
      ['clearCompletedAtom', undefined],
      ['removeHistoryRecordsByPlaylistAtom', 'playlist'],
      ['clearHistoryRecordsByStatusAtom', 'error'],
      ['removeDownloadAtom', 'error'],
      ['clearHistoryRecordsAtom', undefined]
    ]) {
      s.set(a[method], arg)
      out.push({ method, snapshot: h.snapshot() })
    }
    return out
  },
  async 'R/metadata-overlap-clear-failure-formats'(mutant) {
    const reads = [],
      load = loader(
        {
          jotai: { atom },
          i18next: { t: (key) => key },
          '../lib/ipc': {
            ipcServices: {
              download: {
                getVideoInfoWithCommand: (url) => {
                  const d = deferred()
                  reads.push({ ...d, url })
                  return d.promise
                }
              }
            }
          }
        },
        mutant
      )
    const a = load(`${root}store/video.ts`),
      s = createStore(),
      out = [],
      snap = () =>
        Object.fromEntries(
          [
            'currentVideoInfoAtom',
            'currentVideoInfoSourceUrlAtom',
            'videoInfoLoadingAtom',
            'videoInfoErrorAtom',
            'videoInfoCommandAtom'
          ].map((key) => [key, s.get(a[key])])
        )
    const first = s.set(a.fetchVideoInfoAtom, 'A'),
      second = s.set(a.fetchVideoInfoAtom, 'B')
    out.push(snap())
    reads[1].resolve({
      info: {
        title: 'B',
        formats: [{ format_id: 'audio', acodec: 'opus', vcodec: 'none', video_ext: 'none' }]
      },
      ytDlpCommand: 'B command'
    })
    await second
    out.push(snap())
    reads[0].resolve({
      info: { title: 'A', formats: [{ format_id: 'video', vcodec: 'avc1' }] },
      ytDlpCommand: 'A command'
    })
    await first
    out.push(snap())
    const third = s.set(a.fetchVideoInfoAtom, 'C')
    s.set(a.clearVideoInfoAtom)
    reads[2].reject(rememberOriginalError(new Error('late')))
    await third
    out.push(snap())
    for (const info of [
      null,
      { formats: [] },
      { formats: [{ acodec: 'opus' }] },
      { formats: [{ formatId: 'v', vcodec: 'avc1' }] }
    ]) {
      const p = s.set(a.fetchVideoInfoAtom, 'D')
      reads.at(-1).resolve({ info, error: 'no formats', ytDlpCommand: '' })
      await p
      out.push(snap())
    }
    return out
  },
  async 'R/events-overlap-notification-cookie-remount'(mutant) {
    const rows = []
    for (const enabled of [false, true]) {
      for (const configured of [false, true]) {
        const listeners = new Map(),
          cleanups = [],
          reads = [],
          effects = [],
          settings = atom(configured ? { browserForCookies: 'chrome' } : {}),
          prompted = atom(false),
          request = atom(null),
          notifications = atom(enabled),
          trace = []
        const h = state(mutant, {
          react: { useCallback: (fn) => fn, useEffect: (fn) => effects.push(fn) },
          'react-i18next': { useTranslation: () => ({ t: (key) => key }) },
          sonner: {
            toast: {
              error: (...args) => {
                trace.push(['toast', args[0], Boolean(args[1]?.action)])
                args[1]?.action.onClick()
              }
            }
          },
          '../store/settings': {
            settingsAtom: settings,
            enableDownloadNotificationsAtom: notifications
          },
          '../store/cookie-setup': {
            cookieSetupAutoPromptedAtom: prompted,
            cookieSetupRequestAtom: request
          },
          '../lib/logger': { logger: { error: (...a) => trace.push(['error', ...a]) } },
          '../lib/ipc': {
            ipcServices: {
              download: {
                getActiveDownloads: async () => [
                  { id: 'id', title: 'initial', createdAt: 1, status: 'downloading' }
                ]
              },
              history: {
                getHistoryById: (id) => {
                  const d = deferred()
                  reads.push({ ...d, id })
                  trace.push(['read', reads.length])
                  return d.promise
                }
              },
              fs: {
                showDownloadCompletedNotification: (...a) => trace.push(['notification', ...a])
              }
            },
            ipcEvents: {
              on: (key, fn) => {
                assert(!listeners.has(key))
                listeners.set(key, fn)
                return fn
              },
              removeListener: (key, fn) => {
                assert.equal(listeners.get(key), fn)
                listeners.delete(key)
                trace.push(['remove', key])
              }
            }
          }
        })
        h.load.inRealm('(host=>Object.assign(globalThis,host))')({
          Date: class extends Date {
            static now() {
              return 1000
            }
          }
        })
        // Native Jotai store drives the actual hook actions; only React scheduling is controlled.
        const realJotai = {
          atom,
          useSetAtom:
            (a) =>
            (...args) =>
              h.store.set(a, ...args),
          useAtomValue: (a) => h.store.get(a),
          useStore: () => h.store
        }
        // sourceLoader captures overrides by reference, so use a second loader sharing the actual atom module exports.
        const hookLoad = loader(
          {
            jotai: realJotai,
            react: { useCallback: (fn) => fn, useEffect: (fn) => effects.push(fn) },
            'react-i18next': { useTranslation: () => ({ t: (key) => key }) },
            sonner: {
              toast: {
                error: (message, options) => {
                  trace.push(['toast', message, Boolean(options?.action)])
                  options?.action.onClick()
                }
              }
            },
            '../store/settings': {
              settingsAtom: settings,
              enableDownloadNotificationsAtom: notifications
            },
            '../store/cookie-setup': {
              cookieSetupAutoPromptedAtom: prompted,
              cookieSetupRequestAtom: request
            },
            '../store/downloads': h.api,
            '../store/download-live-patch': h.live,
            '../lib/logger': { logger: { error: (...a) => trace.push(['error', ...a]) } },
            '../lib/ipc': {
              ipcServices: {
                download: {
                  getActiveDownloads: async () => [
                    { id: 'id', title: 'initial', createdAt: 1, status: 'downloading' }
                  ]
                },
                history: {
                  getHistoryById: (id) => {
                    const d = deferred()
                    reads.push({ ...d, id })
                    return d.promise
                  }
                },
                fs: {
                  showDownloadCompletedNotification: (...args) =>
                    trace.push(['notification', ...args])
                }
              },
              ipcEvents: {
                on: (key, fn) => {
                  assert(!listeners.has(key))
                  listeners.set(key, fn)
                  return fn
                },
                removeListener: (key, fn) => {
                  assert.equal(listeners.get(key), fn)
                  listeners.delete(key)
                  trace.push(['remove', key])
                }
              }
            }
          },
          mutant
        )
        hookLoad.inRealm('(host=>{globalThis.Date=host})')(
          class extends Date {
            static now() {
              return 1000
            }
          }
        )
        const HookProbe = hookLoad(`${root}hooks/use-download-events.ts`).useDownloadEvents
        const mount = () => {
          HookProbe()
          for (const effect of effects.splice(0)) {
            const cleanup = effect()
            if (cleanup) {
              cleanups.push(cleanup)
            }
          }
        }
        mount()
        await turns()
        const emit = (key, arg) => listeners.get(`download:${key}`)(arg)
        emit('queued', { id: 'id', title: 'duplicate' })
        emit('started', 'id')
        emit('progress', { id: 'id', progress: { percent: Number.NaN, currentSpeed: '' } })
        emit('log', { id: 'id', chunk: 'first\n' })
        emit('log', { id: 'id', chunk: 'second\n' })
        const live = h.snapshot()
        emit('updated', { id: 'id', updates: { status: 'completed' } })
        emit('completed', 'id')
        assert.equal(reads.length, 2)
        reads[1].resolve({
          id: 'id',
          status: 'completed',
          downloadedAt: 3,
          title: 'completed',
          downloadPath: '/fixture',
          savedFileName: 'actual.MKV',
          selectedFormat: { ext: 'mp4' }
        })
        await turns()
        const complete = h.snapshot()
        reads[0].resolve({ id: 'id', status: 'error', downloadedAt: 2, title: 'older' })
        await turns()
        const older = h.snapshot()
        emit('error', {
          id: 'id',
          error:
            'Sign in to confirm your age. Use --cookies-from-browser or --cookies for the authentication.'
        })
        reads[2].resolve(null)
        await turns()
        emit('error', { id: 'id', error: 'generic failure' })
        reads[3].reject(rememberOriginalError(new Error('history sentinel')))
        await turns()
        emit('cancelled', 'id')
        for (const cleanup of cleanups.splice(0)) {
          cleanup()
        }
        assert.equal(listeners.size, 0)
        mount()
        await turns()
        emit('removed', 'id')
        for (const cleanup of cleanups.splice(0)) {
          cleanup()
        }
        rows.push({
          enabled,
          configured,
          live,
          complete,
          older,
          final: h.snapshot(),
          trace,
          prompted: h.store.get(prompted),
          request: h.store.get(request),
          listeners: listeners.size
        })
      }
    }
    return rows
  }
}
export const rMutations = [
  mutation(
    'R/atom-projections-overlay-history-selection',
    `${root}store/download-live-patch.ts`,
    'value === undefined',
    "value === undefined || value === ''",
    'lose empty live values'
  ),
  mutation(
    'R/metadata-overlap-clear-failure-formats',
    'packages/ui/src/lib/download-metadata.ts',
    'requestId === currentRequestId',
    'true',
    'accept stale metadata'
  ),
  mutation(
    'R/events-overlap-notification-cookie-remount',
    `${root}hooks/use-download-events.ts`,
    'enableDownloadNotifications === false',
    'false',
    'notify when disabled'
  )
]
rCases['R/single-dialog-false-start-selected-format-next-request'] = async (mutant) => {
  const file = `${root}components/download/DownloadDialog.tsx`,
    rows = []
  for (const mode of ['success', 'false', 'reject', 'stale', 'no-info', 'audio']) {
    const trace = [],
      load = loader({}, mutant, (source, path) => {
        if (path !== file) {
          return source
        }
        const body = source
          .slice(
            source.indexOf('  const handleSingleVideoDownload = useCallback(async () => {'),
            source.indexOf('  const handleOpenChange = useCallback(')
          )
          .replace(
            'const handleSingleVideoDownload = useCallback(async () => {',
            'return async () => {'
          )
          .replace(
            /}, \[videoInfo, videoInfoSourceUrl, singleVideoState, addDownload, t, url, transferToList\]\)\s*$/,
            '}'
          )
        return `import {buildVideoInfoDownloadMetadata} from '@shared/utils/video-info-metadata';import {buildSingleVideoFormatSelector,isMuxedVideoFormat} from '@vidbee/downloader-core/format-selector';import {resolveDownloadTargetUrl} from '../../lib/download-url';export function make(scope){const {videoInfo,videoInfoSourceUrl,singleVideoState,addDownload,t,url,transferToList,toast,ipcServices,logger,setOpen}=scope;${body}}`
      })
    load.inRealm('(host=>{globalThis.Date=host.Date;Math.random=host.random})')({
      Date: class extends Date {
        static now() {
          return 1000
        }
      },
      random: () => 0.123_456
    })
    const format = {
        format_id: '137',
        vcodec: 'avc1',
        acodec: mode === 'audio' ? 'opus' : 'none',
        ext: 'mp4',
        http_headers: { X: 'fixture' },
        filesize: null
      },
      videoInfo =
        mode === 'no-info'
          ? null
          : { title: 'producer', formats: [format], webpage_url: 'https://fixture.invalid/video' },
      scope = {
        videoInfo,
        videoInfoSourceUrl: mode === 'stale' ? 'other' : 'https://fixture.invalid/video',
        url: ' https://fixture.invalid/video ',
        singleVideoState: {
          activeTab: mode === 'audio' ? 'audio' : 'video',
          selectedVideoFormat: '137',
          selectedAudioFormat: '137',
          title: '',
          startTime: ' 1 ',
          endTime: ' ',
          customDownloadPath: ' /fixture/output '
        },
        addDownload: (item) => trace.push(['add', item]),
        t: (key) => key,
        transferToList: (id) => trace.push(['transfer', id]),
        toast: {
          info: (key) => trace.push(['toast-info', key]),
          error: (key) => trace.push(['toast-error', key])
        },
        ipcServices: {
          download: {
            startDownload: async (id, options) => {
              assert.equal(
                options.selectedFormat,
                format,
                'Selector must preserve producer identity'
              )
              trace.push(['request', id, options])
              if (mode === 'reject') {
                throw rememberOriginalError(new Error('start sentinel'))
              }
              return mode !== 'false'
            }
          }
        },
        logger: { error: (...args) => trace.push(['log', ...args]) },
        setOpen: (value) => trace.push(['open', value])
      }
    await load(file).make(scope)()
    rows.push({ mode, trace })
  }
  return rows
}
rCases['R/selection-range-filter-remount'] = (mutant) => {
  const values = [],
    refs = [],
    effects = [],
    trace = []
  let cursor = 0,
    rc = 0
  const load = loader(
      {
        react: {
          useState: (initial) => {
            const i = cursor++
            values[i] ??= initial
            return [
              values[i],
              (next) => {
                values[i] = typeof next === 'function' ? next(values[i]) : next
              }
            ]
          },
          useRef: (initial) => {
            const i = rc++
            refs[i] ??= { current: initial }
            return refs[i]
          },
          useCallback: (fn) => fn,
          useEffect: (fn) => effects.push(fn)
        }
      },
      mutant
    ),
    HookProbe = load(`${root}hooks/use-download-selection.ts`).useDownloadSelection
  let ordered = ['a', 'b', 'c', 'd'],
    range = ['a', 'c', 'd'],
    api
  const render = () => {
    cursor = 0
    rc = 0
    api = HookProbe(ordered, range)
    for (const fn of effects.splice(0)) {
      fn()
    }
    trace.push({ selected: [...values[0]], all: api.allSelected, anchor: refs[0].current })
  }
  render()
  api.selectItem('c')
  render()
  api.selectItem('d', { range: true })
  render()
  api.selectItem('a', { range: true, toggle: false })
  render()
  api.selectItem('missing')
  render()
  api.selectAll()
  render()
  api.toggleSelectAll()
  render()
  api.selectIds(['d', 'b', 'missing', 'd'])
  render()
  ordered = ['a', 'b']
  range = ['a', 'b']
  render()
  api.clearSelection()
  render()
  return trace
}
rMutations.push(
  mutation(
    'R/single-dialog-false-start-selected-format-next-request',
    `${root}components/download/DownloadDialog.tsx`,
    'if (!started) {\n        toast.info',
    'if (false) {\n        toast.info',
    'treat false acknowledgement as started'
  ),
  mutation(
    'R/selection-range-filter-remount',
    `${root}hooks/use-download-selection.ts`,
    'Math.max(anchorIndex, targetIndex) + 1',
    'Math.max(anchorIndex, targetIndex)',
    'exclude range target'
  )
)
rCases['R/optimistic-one-click-false-start'] = async (mutant) => {
  const file = `${root}components/download/DownloadDialog.tsx`,
    rows = []
  for (const mode of ['success', 'false', 'reject', 'collection-reject']) {
    const trace = [],
      load = loader({}, mutant, (source, path) => {
        if (path !== file) {
          return source
        }
        const start = source.indexOf(
            '      const id = `download_',
            source.indexOf("toast.error(t('playlist.downloadFailed'))")
          ),
          end = source.indexOf('\n    },\n    [settings, addDownload', start),
          body = source.slice(start, end)
        return `export function make(scope){const {trimmedUrl,requestedType,format,containerFormat,options,source,addDownload,removeDownload,toast,t,ipcServices,transferToList,setUrl,logger}=scope;return async()=>{${body}}}`
      })
    load.inRealm('(host=>{globalThis.Date=host.Date;Math.random=host.random})')({
      Date: class extends Date {
        static now() {
          return 1000
        }
      },
      random: () => 0.123_456
    })
    const scope = {
      trimmedUrl: 'https://fixture.invalid/video',
      requestedType: 'video',
      format: 'best',
      containerFormat: 'mp4',
      options: { clearInput: true, collection: mode === 'collection-reject' },
      source: 'source-element',
      addDownload: (item) => trace.push(['add', item]),
      removeDownload: (id) => trace.push(['remove', id]),
      toast: {
        error: (key) => trace.push(['error', key]),
        info: (key) => trace.push(['info', key]),
        success: (key) => trace.push(['success', key])
      },
      t: (key) => key,
      ipcServices: {
        download: {
          startDownload: async (...args) => {
            trace.push(['start', ...args])
            if (mode.includes('reject')) {
              throw rememberOriginalError(new Error('start sentinel'))
            }
            return mode !== 'false'
          }
        }
      },
      transferToList: (...args) => trace.push(['transfer', ...args]),
      setUrl: (value) => trace.push(['url', value]),
      logger: { error: (...args) => trace.push(['log', ...args]) }
    }
    let result
    try {
      result = { value: await load(file).make(scope)() }
    } catch (error) {
      recordConsumerError(error)
      result = { error: error.message }
    }
    rows.push({ mode, result, trace })
  }
  return rows
}
rMutations.push(
  mutation(
    'R/optimistic-one-click-false-start',
    `${root}components/download/DownloadDialog.tsx`,
    'if (!started) {\n          removeDownload(id)',
    'if (false) {\n          removeDownload(id)',
    'retain optimistic duplicate row'
  )
)
rMutations.push(
  mutation(
    'R/single-dialog-false-start-selected-format-next-request',
    `${root}components/download/DownloadDialog.tsx`,
    'selectedFormat: selectedDownloadFormat',
    'selectedFormat: selectedDownloadFormat ? {format_id:selectedDownloadFormat.format_id} : undefined',
    'restrict selected metadata fields'
  )
)
rCases['R/row-control-false-and-history-guards'] = async (mutant) => {
  const file = `${root}components/download/DownloadItem.tsx`,
    rows = []
  for (const isHistory of [false, true]) {
    for (const result of [false, true, 'error']) {
      const trace = [],
        gates = [],
        load = loader({}, mutant, (source, path) =>
          path === file
            ? `export function make(scope){const {download,isHistory,ipcServices,removeDownload,logger}=scope;${source.slice(source.indexOf('  const handleCancel ='), source.indexOf('  const handleRetryDownload ='))};return {handleCancel,handlePause,handleResume}}`
            : source
        ),
        api = load(file).make({
          download: { id: 'fixture' },
          isHistory,
          ipcServices: {
            download: Object.fromEntries(
              ['cancelDownload', 'pauseDownload', 'resumeDownload'].map((name) => [
                name,
                (id) => {
                  trace.push(['request', name, id])
                  const d = deferred()
                  gates.push(d)
                  return d.promise
                }
              ])
            )
          },
          removeDownload: (id) => trace.push(['remove', id]),
          logger: { error: (...args) => trace.push(['error', ...args]) }
        })
      for (const name of ['handleCancel', 'handlePause', 'handleResume']) {
        const p = api[name]()
        trace.push(['returned', name])
        await turns(3)
        if (gates.length) {
          const d = gates.shift()
          if (result === 'error') {
            d.reject(rememberOriginalError(new Error('control sentinel')))
          } else {
            d.resolve(result)
          }
        }
        await p
        trace.push(['settled', name])
      }
      rows.push({ isHistory, result, trace })
    }
  }
  return rows
}
rMutations.push(
  mutation(
    'R/row-control-false-and-history-guards',
    `${root}components/download/DownloadItem.tsx`,
    'if (cancelled) {',
    'if (true) {',
    'remove row on false cancellation'
  )
)
