import assert from 'node:assert/strict'
import { sourceLoader } from '../../../../../scripts/desktop-foundation/source-harness.mjs'
import { deferred, observe } from './source-oracle.mjs'

const renderer = 'apps/desktop/src/renderer/src/'
const captionsPanePath = `${renderer}components/transcript/TranscriptCaptionsPane.tsx`
export const bilingualPath = `${renderer}hooks/use-bilingual-captions.ts`
export const modelsPath = `${renderer}store/transcript-models.ts`
export const mergePath = `${renderer}lib/transcript-detail-merge.ts`

async function mountHooks(transform, run, boundaries = () => ({})) {
  const { Window } = await import('happy-dom')
  const React = await import('react')
  const window = new Window({ url: 'https://fixture.invalid/' })
  const globals = { window, document: window.document, IS_REACT_ACT_ENVIRONMENT: true }
  const restore = Object.keys(globals).map((name) => [
    name,
    Object.getOwnPropertyDescriptor(globalThis, name)
  ])
  for (const [key, value] of Object.entries(globals)) {
    Object.defineProperty(globalThis, key, { value, configurable: true, writable: true })
  }
  const { createRoot } = await import('react-dom/client')
  const container = window.document.createElement('main')
  window.document.body.appendChild(container)
  const root = createRoot(container)
  const listeners = new Map()
  const reads = []
  const trace = []
  const fixture = {
    ipcEvents: {
      on: (channel, callback) => {
        trace.push(['on', channel])
        listeners.set(channel, callback)
        return callback
      },
      removeListener: (channel, callback) => {
        trace.push(['off', channel, listeners.get(channel) === callback])
        listeners.delete(channel)
      }
    },
    ipcServices: {
      transcript: Object.fromEntries(
        [
          'getSourceCues',
          'getModelPrepStatus',
          'getForDownload',
          'getDetail',
          'getPartials',
          'selectSource',
          'getModelStatus',
          'setTier',
          'updateSegment'
        ].map((method) => [
          method,
          (...args) => {
            trace.push(['read', method, args])
            const request = deferred()
            reads.push(request)
            return request.promise
          }
        ])
      )
    }
  }
  const load = sourceLoader({
    $transform: (source, file) => {
      const text = transform ? transform(source, file) : source
      return file === captionsPanePath
        ? `const { ResizeObserver, HTMLElement, Element, document, performance } = window;\n${text}`
        : text
    },
    $window: window,
    react: React,
    ...boundaries({
      React,
      trace,
      load: (...parameters) => Reflect.apply(load, undefined, parameters)
    }),
    '@renderer/composition/TranscriptBilingual': {
      get bilingualCaptionPorts() {
        return load(`${renderer}composition/TranscriptBilingual.ts`).bilingualCaptionPorts
      }
    },
    '@renderer/lib/ipc': fixture,
    './ipc': fixture,
    '@renderer/lib/transcript-routes': {
      transcriptActions: () => load(`${renderer}lib/transcript-routes.ts`).transcriptActions()
    },
    '../lib/ipc': fixture,
    '../lib/logger': { logger: { error: (...args) => trace.push(['log', ...args]) } },
    '@renderer/lib/transcript-bilingual': {
      alignBilingualCaptions: (...args) =>
        load(`${renderer}lib/transcript-bilingual.ts`).alignBilingualCaptions(...args),
      bilingualCaptionSources: (...args) =>
        load(`${renderer}lib/transcript-bilingual.ts`).bilingualCaptionSources(...args),
      captionLanguageFamily: (...args) =>
        load(`${renderer}lib/transcript-bilingual.ts`).captionLanguageFamily(...args)
    }
  })
  const render = (Probe, props) =>
    React.act(async () => root.render(React.createElement(Probe, props)))
  try {
    await run({ load, trace, listeners, reads, render, act: React.act, container })
  } finally {
    await React.act(async () => root.unmount())
    await window.happyDOM.close()
    for (const [name, descriptor] of restore) {
      if (descriptor) {
        Object.defineProperty(globalThis, name, descriptor)
      } else {
        Reflect.deleteProperty(globalThis, name)
      }
    }
  }
  assert.equal(listeners.size, 0, 'Unmount releases current listeners')
  return observe(trace)
}

const primary = [{ id: 'first', startMs: 0, endMs: 1500, text: 'primary' }]
const cues = (text) => [{ startMs: 0, endMs: 1500, text }]

export const rendererCases = {
  'renderer/transcript-bilingual': (transform) =>
    mountHooks(transform, async (fixture) => {
      const { load, trace, listeners, reads, render, act } = fixture
      const { useBilingualCaptions } = load(bilingualPath)
      const { bilingualCaptionPorts } = load(`${renderer}composition/TranscriptBilingual.ts`)
      function Probe({ id }) {
        const { retry: _retry, ...status } = useBilingualCaptions({
          downloadId: id,
          primary,
          sourceKey: 'captions:es',
          enabled: true,
          ports: bilingualCaptionPorts
        })
        trace.push(['render', id, status])
        return null
      }
      await render(Probe, { id: 'media' })
      await act(async () => listeners.get('transcript:updated')({ downloadTaskId: 'other' }))
      await act(async () => listeners.get('transcript:updated')({ downloadTaskId: 'media' }))
      assert.equal(reads.length, 2)
      await act(async () => reads[1].resolve(cues('fresh')))
      await act(async () => reads[0].resolve(cues('late')))
      await render(Probe, { id: 'other' })
      await act(async () => reads[2].resolve([]))
    }),
  'renderer/model-prep-live-wins': (transform) =>
    mountHooks(transform, async (fixture) => {
      const { load, trace, listeners, reads, render, act } = fixture
      const { useTranscriptModelPrep } = load(modelsPath)
      function Probe() {
        trace.push(['render', useTranscriptModelPrep()])
        return null
      }
      await render(Probe)
      await act(async () => listeners.get('transcript:models')({ ready: 'invalid', percent: 88 }))
      await act(async () =>
        listeners.get('transcript:models')({ downloading: true, ready: false, percent: 33.7 })
      )
      await act(async () => reads[0].resolve({ downloading: false, ready: true, percent: 100 }))
    }),
  'renderer/transcript-detail-freshness': async (transform) => {
    const {
      mergeTranscriptDetail,
      transcriptBodyKey,
      takeDetailResponse,
      stripTranscriptMapSnapshot
    } = sourceLoader({ $transform: transform })(mergePath)
    const old = {
      downloadTaskId: 'media',
      sourceKind: 'asr',
      record: {
        id: 'transcript',
        sourceKind: 'asr',
        language: 'en',
        updatedAt: 1,
        segments: [],
        speakers: []
      },
      sources: [{ key: 'asr' }]
    }
    const { segments: _segments, ...compactRecord } = old.record
    const compact = { ...old, record: { ...compactRecord, updatedAt: 2 } }
    const initial = mergeTranscriptDetail(null, old)
    const stale = mergeTranscriptDetail(initial, compact)
    const expected = { identity: transcriptBodyKey(compact), updatedAt: 2 }
    const latest = { ...compact, record: { ...compact.record, segments: [] } }
    return observe({
      initial,
      stale,
      outdatedRequest: takeDetailResponse(2, 1, stale, latest, expected),
      outdatedBody: takeDetailResponse(2, 2, stale, old, expected),
      current: takeDetailResponse(2, 2, stale, latest, expected),
      newIdentity: mergeTranscriptDetail(stale, { ...compact, sourceKind: 'captions' }),
      missing: mergeTranscriptDetail(stale, { ...compact, record: null }),
      library: stripTranscriptMapSnapshot(stale)
    })
  }
}

rendererCases['renderer/player-cue-overlap'] = async (transform) => {
  const { createStore } = await import('jotai')
  const load = sourceLoader({
    $transform: transform,
    '@renderer/store/TranscriptPlaybackViews.model.js': sourceLoader({ $transform: transform })(
      `${renderer}store/TranscriptPlaybackViews.model.ts`
    )
  })
  const {
    bindPlaybackCueSyncPorts,
    releasePlaybackCueSyncPorts,
    playbackCueStateAtom,
    syncPlaybackCuesAtom
  } = load(`${renderer}store/transcript-playback-cues.ts`)
  const store = createStore()
  const trace = []
  const last = () => store.get(playbackCueStateAtom)
  const reads = []
  bindPlaybackCueSyncPorts({
    getPlaybackCues: (downloadId) => {
      trace.push(['read', downloadId])
      const response = deferred()
      reads.push(response)
      return response.promise
    }
  })
  const request = (updatedAt) => ({
    downloadTaskId: 'media',
    identity: 'track',
    transcriptId: 'transcript',
    language: 'en',
    sourceKind: 'asr',
    snapshotSourceKind: 'asr',
    updatedAt
  })
  const result = (updatedAt, text) => ({
    language: 'en',
    sourceKind: 'asr',
    snapshotSourceKind: 'asr',
    transcriptId: 'transcript',
    updatedAt,
    segments: [
      {
        id: 'cue',
        text,
        confidence: null,
        startMs: 0,
        endMs: 900,
        sortIndex: 0,
        speakerId: null,
        words: [{ text }]
      }
    ]
  })
  try {
    const first = store.set(syncPlaybackCuesAtom, request(1))
    const second = store.set(syncPlaybackCuesAtom, request(2))
    assert.equal(reads.length, 2)
    reads[1].resolve(result(2, 'new'))
    await second
    trace.push(['new', last()])
    reads[0].resolve(result(1, 'old'))
    await first
    trace.push(['after late', last()])
    await store.set(syncPlaybackCuesAtom, { ...request(3), paused: true })
    trace.push(['paused', last()])
    const third = store.set(syncPlaybackCuesAtom, request(3))
    reads[2].reject(new Error('fixture cue read'))
    await third
    trace.push(['failed', last()])
  } finally {
    releasePlaybackCueSyncPorts()
  }
  return observe(trace)
}

rendererCases['renderer/transcript-page-overlap'] = async (transform) => {
  const { atom } = await import('jotai')
  const noop = () => undefined
  const readOnly = (value) => atom(value)
  let route = 'first'
  let select
  const inputs = (id, state, revision, text) => ({
    downloadTaskId: id,
    listState: state,
    updatedAt: revision,
    sourceKind: 'asr',
    sourceFilePath: null,
    stageHistory: [],
    asrTier: null,
    speakerCount: 'auto',
    sources: [
      { key: 'asr', kind: 'asr', selected: true },
      { key: 'captions:es', kind: 'captions', selected: false }
    ],
    record:
      text === null
        ? null
        : {
            id,
            sourceKind: 'asr',
            modelVersion: 'fixture',
            updatedAt: revision,
            speakers: [],
            ...(text === undefined
              ? {}
              : { segments: [{ id: 'cue', startMs: 0, endMs: 1000, text, speakerId: null }] })
          }
  })
  return mountHooks(
    transform,
    async ({ load, trace, listeners, reads, render, act, container }) => {
      const { TranscriptRoute } = load(`${renderer}composition/TranscriptRoute.tsx`)
      const output = () => container.querySelector('[data-fixture-captions]').textContent
      await render(TranscriptRoute)
      await act(async () => reads[0].resolve(inputs('first', 'running', 1, null)))
      assert.equal(reads.length, 2)
      route = 'second'
      await render(TranscriptRoute)
      await act(async () => reads[2].resolve(inputs('second', 'running', 1, null)))
      assert.equal(reads.length, 5)
      const partial = (text) => [
        { startMs: 0, endMs: 1000, speakerKey: null, confidence: null, text }
      ]
      await act(async () => reads[4].resolve(partial('second restored')))
      trace.push(['restored second', output()])
      await act(async () => reads[1].resolve(partial('obsolete first restored')))
      trace.push(['late first affects second', output()])
      await act(async () =>
        listeners.get('transcript:partial')({
          downloadTaskId: 'first',
          segments: partial('foreign')
        })
      )
      trace.push(['foreign partial ignored', output()])
      await act(async () =>
        listeners.get('transcript:partial')({
          downloadTaskId: 'second',
          segments: partial('live second')
        })
      )
      trace.push(['matching partial', output()])
      await act(async () =>
        listeners.get('transcript:updated')(inputs('second', 'completed', 2, undefined))
      )
      const detail1 = reads.at(-1)
      await act(async () =>
        listeners.get('transcript:updated')(inputs('second', 'completed', 3, undefined))
      )
      const detail2 = reads.at(-1)
      await act(async () => detail2.resolve(inputs('second', 'completed', 3, 'fresh detail')))
      await act(async () => detail1.resolve(inputs('second', 'completed', 2, 'stale detail')))
      trace.push(['detail after both replies', output()])
      await act(async () => {
        select('captions:es')
        select('captions:es')
      })
      await act(async () =>
        reads.at(-1).resolve(inputs('second', 'completed', 5, 'second action reply'))
      )
      trace.push(['second action', output()])
      await act(async () =>
        reads.at(-2).resolve(inputs('second', 'completed', 4, 'first action reply'))
      )
      trace.push(['first action finishing last', output()])
    },
    ({ React, trace, load }) => {
      const childrenOnly = ({ children }) => children ?? null
      const renderNull = () => null
      const View = ({ downloadId, segments }) =>
        React.createElement(
          'output',
          { 'data-fixture-captions': downloadId },
          segments.map(({ text }) => text).join('|')
        )
      const options = {
        '@tanstack/react-router': {
          useParams: () => ({ downloadId: route }),
          useSearch: () => ({}),
          useNavigate: () => noop
        },
        'react-i18next': { useTranslation: () => ({ t: translation }) },
        'react-resizable-panels': {
          usePanelRef: () => React.useRef(null),
          useDefaultLayout: () => ({})
        },
        sonner: { toast: { error: (message) => trace.push(['toast error', message]) } },
        '@renderer/desktop-chrome': {
          DesktopChromeContext: React.createContext(true),
          useTitleBar: noop
        },
        '@renderer/hooks/use-cached-thumbnail': { useCachedThumbnail: noop },
        '@renderer/store/transcript-playback': {
          playbackSessionAtom: readOnly(null),
          playbackClockAtom: readOnly({ currentTime: 0, duration: 0 }),
          playbackControlsAtom: readOnly(null),
          ensurePlaybackSessionAtom: atom(null, noop),
          playbackPresentationAtom: atom(null, noop),
          releaseIdlePlaybackAtom: atom(null, noop),
          takePlaybackSessionAtom: atom(null, noop)
        },
        '@renderer/store/transcript-playback-cues': { seedPlaybackCuesAtom: atom(null, noop) },
        '@renderer/store/transcripts': {
          upsertTranscriptAtom: atom(null, (_get, _set, snapshot) => {
            trace.push(['upsert', snapshot.downloadTaskId, snapshot.record?.updatedAt])
          })
        },
        '../store/downloads': { downloadRecordsAtom: readOnly(new Map()) },
        '../components/download/download-item-utils': {},
        '@vidbee/ui/components/ui/drag-region': { DragRegion: childrenOnly, NoDrag: childrenOnly },
        '@vidbee/ui/lib/download-platform': {},
        '@renderer/components/ui/button': { Button: childrenOnly },
        '@renderer/components/ui/tooltip': {
          Tooltip: childrenOnly,
          TooltipContent: childrenOnly,
          TooltipTrigger: childrenOnly
        },
        '@renderer/components/ui/resizable': {
          ResizablePanelGroup: childrenOnly,
          ResizablePanel: childrenOnly,
          ResizableHandle: renderNull
        },
        '@renderer/composition/TranscriptCaptions': { TranscriptCaptionsPane: View },
        '@renderer/composition/TranscriptConversation': {
          useTranscriptConversation: () => ({
            activePrompt: null,
            tabs: null,
            history: null,
            onTranslate: noop
          })
        },
        '@renderer/composition/TranscriptWidgets': {
          transcriptWidgetPorts: {
            source: {},
            speakers: {},
            export: {},
            upgrade: {},
            speakerCount: {}
          }
        },
        '@renderer/components/transcript/TranscriptSourceSwitch': {
          TranscriptSourceSwitch: renderNull
        },
        '@renderer/components/transcript/TranscriptInfoPane': { fileNameFromPath: noop },
        '@renderer/components/transcript/TranscriptSpeakersPane': {
          TranscriptSpeakersPane: renderNull
        },
        '@renderer/components/transcript/TranscriptExportDialog': {
          TranscriptExportDialog: renderNull
        },
        '@renderer/components/transcript/SpeakerCountDialog': { SpeakerCountDialog: renderNull },
        '@renderer/components/transcript/AsrUpgradeDialog': { AsrUpgradeDialog: renderNull }
      }
      options['@renderer/desktop-chrome'].useTitleBar = (header) => {
        // The real page renders the source selector into the titlebar. Inspect its props
        // through the documented source-switch child boundary without selecting a tab visually.
        select = header.props.sourceSwitch?.props.onSelect
      }
      return {
        ...options,
        $require: (id) => {
          if (id === '@renderer/components/transcript/TranscriptSidePanel') {
            return load(`${renderer}components/transcript/TranscriptSidePanel.tsx`)
          }
          if (id.startsWith('@renderer/lib/')) {
            return load(`${renderer}lib/${id.split('/').at(-1)}.ts`)
          }
          if (id.startsWith('@renderer/components/transcript/')) {
            return { [id.split('/').at(-1)]: renderNull }
          }
        }
      }
    }
  )

  function translation(key) {
    return key
  }
}

rendererCases['renderer/model-picker-reverse-actions'] = (transform) =>
  mountHooks(
    transform,
    async ({ load, trace, reads, render, act, container }) => {
      const { AsrModelPicker } = load(`${renderer}composition/AsrSettings.tsx`)
      let nextTimer = 0
      const window = container.ownerDocument.defaultView
      window.setInterval = (_run, delay) => {
        trace.push(['interval start', ++nextTimer, delay])
        return nextTimer
      }
      window.clearInterval = (token) => trace.push(['interval stop', token])
      const props = {
        activeTier: 'minimal',
        onSelectTier: (tier) => trace.push(['selected', tier])
      }
      const pending = (tier) =>
        container.querySelector(`[data-tier="${tier}"]`).getAttribute('data-busy')
      const click = (tier) => container.querySelector(`[data-tier="${tier}"]`).click()
      const status = { bytes: 0, ready: false }
      await render(AsrModelPicker, props)
      await act(async () => reads[0].resolve(status))
      const balancedIndex = reads.length
      await act(async () => click('balanced'))
      const balanced = reads[balancedIndex]
      const whisperIndex = reads.length
      await act(async () => click('whisper-base'))
      const whisper = reads[whisperIndex]
      trace.push(['both pending', pending('balanced'), pending('whisper-base')])
      await act(async () => whisper.resolve())
      await act(async () => reads.at(-1).resolve(status))
      trace.push(['after second action', pending('balanced'), pending('whisper-base')])
      await act(async () => balanced.resolve())
      await act(async () => reads.at(-1).resolve(status))
      trace.push(['after first action', pending('balanced'), pending('whisper-base')])
    },
    ({ React, trace }) => {
      const passthrough = ({ children }) => children ?? null
      return {
        '@renderer/components/ui/item': Object.fromEntries(
          [
            'Item',
            'ItemActions',
            'ItemContent',
            'ItemDescription',
            'ItemGroup',
            'ItemSeparator',
            'ItemTitle'
          ].map((name) => [name, passthrough])
        ),
        '@renderer/components/ui/select': {},
        '@renderer/components/ui/switch': {},
        '@renderer/lib/logger': {
          logger: { error: (message, error) => trace.push(['log', message, error.message]) }
        },
        'react-i18next': { useTranslation: () => ({ t: (key) => key, i18n: { language: 'en' } }) },
        sonner: { toast: { error: (message) => trace.push(['toast', message]) } },
        '@renderer/components/ui/badge': { Badge: passthrough },
        '@renderer/components/ui/button': { Button: passthrough },
        '@renderer/hooks/use-cloud-account': {
          useCloudAccount: () => ({ user: null, credits: null, loading: false })
        },
        '../components/settings/asr-model-row': {
          AsrModelRow: ({ tier, busy, onSelect }) =>
            React.createElement(
              'button',
              { 'data-tier': tier, 'data-busy': busy, onClick: () => onSelect(tier) },
              tier
            )
        }
      }
    }
  )

rendererCases['renderer/reverse-caption-edits'] = async (transform) => {
  const { atom } = await import('jotai')
  return mountHooks(
    transform,
    async ({ load, trace, reads, render, act, container }) => {
      const { TranscriptCaptionsPane } = load(`${renderer}composition/TranscriptCaptions.tsx`)
      await render(TranscriptCaptionsPane, {
        collapsed: false,
        currentSegmentId: null,
        currentTimeMs: 0,
        downloadId: 'media',
        noSpeech: false,
        onSeek() {},
        ready: true,
        resolveColorIndex: () => null,
        resolveSpeaker: () => 'Unknown',
        running: false,
        runningLabel: '',
        segments: [{ ...primary[0], speakerId: null, words: [] }],
        speakers: [{ id: 'speaker', displayName: 'Known', sortIndex: 0 }]
      })
      const click = (label) => {
        const control = [...container.querySelectorAll('[data-caption-action]')].find(
          (button) => button.textContent === label
        )
        assert(control, label)
        control.click()
      }
      await act(async () => click('transcript.captionEdit'))
      const editor = () => container.querySelector('[data-caption-editor]')
      const textarea = editor()
      assert(textarea)
      const dom = container.ownerDocument.defaultView
      await act(async () => {
        const { set } = Object.getOwnPropertyDescriptor(dom.HTMLTextAreaElement.prototype, 'value')
        set.call(textarea, '  edited text  ')
        textarea.dispatchEvent(new dom.Event('input', { bubbles: true }))
      })
      await act(async () => {
        textarea.dispatchEvent(new dom.KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))
      })
      assert.equal(reads.length, 1, JSON.stringify(trace))
      trace.push(['editor after submit', Boolean(editor())])
      await act(async () => click('Known'))
      assert.equal(reads.length, 2, JSON.stringify(trace))
      await act(async () => reads[1].reject(new Error('fixture speaker failure')))
      trace.push(['speaker rejected with text pending'])
      await act(async () => reads[0].resolve({ updatedAt: 7 }))
      trace.push(['text fulfilled last', Boolean(editor())])
    },
    ({ React, trace, load }) => {
      const noop = () => undefined
      const passthrough = ({ children }) => children ?? null
      const radio = React.createContext(noop)
      const action = ({ children, onClick }) =>
        React.createElement('button', { onClick, 'data-caption-action': true }, children)
      return {
        '@renderer/components/ui/button': { Button: action },
        '@renderer/components/ui/context-menu': {
          ContextMenu: passthrough,
          ContextMenuContent: passthrough,
          ContextMenuItem: action,
          ContextMenuRadioGroup: ({ onValueChange, children }) =>
            React.createElement(radio.Provider, { value: onValueChange }, children),
          ContextMenuRadioItem({ children, value }) {
            const select = React.useContext(radio)
            return action({ children, onClick: () => select(value) })
          },
          ContextMenuSeparator: noop,
          ContextMenuSub: passthrough,
          ContextMenuSubContent: passthrough,
          ContextMenuSubTrigger: passthrough,
          ContextMenuTrigger: passthrough
        },
        '@renderer/components/ui/dialog': {
          Dialog: ({ open, children }) => (open ? children : null),
          DialogContent: passthrough,
          DialogDescription: passthrough,
          DialogFooter: passthrough,
          DialogHeader: passthrough,
          DialogTitle: passthrough
        },
        '@renderer/components/ui/dropdown-menu': {
          DropdownMenu: passthrough,
          DropdownMenuContent: passthrough,
          DropdownMenuItem: action,
          DropdownMenuLabel: passthrough,
          DropdownMenuRadioGroup: passthrough,
          DropdownMenuRadioItem: passthrough,
          DropdownMenuSeparator: noop,
          DropdownMenuTrigger: passthrough
        },
        '@renderer/components/ui/input': { Input: () => null },
        '@renderer/components/ui/tooltip': {
          Tooltip: passthrough,
          TooltipContent: passthrough,
          TooltipTrigger: passthrough
        },
        '@renderer/components/transcript/SpeakerAvatar': { SpeakerAvatar: () => null },
        '@renderer/components/transcript/TranscriptProgressThinking': {
          TranscriptProgressThinking: () => null
        },
        '@renderer/components/transcript/TranscriptShareImageDialog': {
          TranscriptShareImageDialog: () => null
        },
        '@renderer/components/transcript/TranscriptSourceSwitch': { transcriptSourceLabel: noop },
        '@renderer/store/transcript-reading': {
          transcriptBilingualPreferencesAtom: atom({}),
          transcriptCaptionDraftsAtom: atom({})
        },
        '@renderer/lib/utils': { cn: (...parts) => parts.filter(Boolean).join(' ') },
        '@tanstack/react-virtual': {
          useVirtualizer: ({ count }) => ({
            getTotalSize: () => count * 50,
            getVirtualItems: () =>
              Array.from({ length: count }, (_, index) => ({
                index,
                key: index,
                start: index * 50
              })),
            measure: noop,
            measureElement: noop,
            scrollToIndex: noop
          })
        },
        'react-i18next': { useTranslation: () => ({ t: (key) => key, i18n: { language: 'en' } }) },
        sonner: { toast: { error: (message) => trace.push(['toast', message]) } },
        $require(id) {
          if (id.startsWith('@renderer/lib/') || id.startsWith('@renderer/hooks/')) {
            return load(`${renderer}${id.slice('@renderer/'.length)}.ts`)
          }
        }
      }
    }
  )
}

rendererCases['renderer/player-transfer-and-storage'] = async (transform) => {
  const { Window } = await import('happy-dom')
  const { createStore } = await import('jotai')
  const window = new Window({ url: 'https://fixture.invalid/' })
  const trace = []
  let failRead = false
  let failWrite = false
  const persisted = new Map()
  const fixture = {
    document: window.document,
    localStorage: {
      getItem(key) {
        trace.push(['read storage', key])
        if (failRead) {
          throw new Error('fixture read denied')
        }
        return persisted.get(key) ?? null
      },
      setItem(key, value) {
        trace.push(['write storage', key, JSON.parse(value), failWrite])
        if (failWrite) {
          throw new Error('fixture write denied')
        }
        persisted.set(key, value)
      }
    }
  }
  const makeLoader = () =>
    sourceLoader({
      $window: fixture,
      $transform: (source, file) => {
        const text = transform ? transform(source, file) : source
        if (file.endsWith('/transcript-playback.ts')) {
          return `const { document } = window;\n${text}`
        }
        if (/\/Transcript(Playlist|PlaybackPosition)\.model\.ts$/.test(file)) {
          return `const { localStorage } = window;\n${text}`
        }
        return text
      },
      $require(id) {
        if (id.startsWith('@renderer/lib/')) {
          return load(`${renderer}lib/${id.split('/').at(-1).replace(/\.js$/, '.ts')}`)
        }
      }
    })
  let load = makeLoader()
  try {
    const player = load(`${renderer}lib/transcript-playback.ts`)
    const document = fixture.document
    const [page, bar, park, media, detached] = ['page', 'bar', 'park', 'media', 'detached'].map(
      (id) => Object.assign(document.createElement('div'), { id })
    )
    document.body.append(page, bar, park)
    park.append(media)
    player.setPlaybackPlayerWrapEl(media)
    player.setPlaybackParkingEl(park)
    for (const target of [page, bar, detached]) {
      player.attachPlaybackPlayer(target)
      trace.push(['parent', target.id, media.parentElement.id, media.isConnected])
    }
    player.attachPlaybackPlayer(page)
    player.parkPlaybackPlayer()
    page.remove()
    trace.push(['after route removal', media.parentElement.id, media.isConnected])
    const playlistPath = `${renderer}store/transcript-playlist.ts`
    const positionPath = `${renderer}lib/TranscriptPlaybackPosition.model.ts`
    let playlist = load(playlistPath)
    let positions = load(positionPath)
    let store = createStore()
    store.set(playlist.addPlaybackPlaylistItemsAtom, ['z', 'a', 'z'])
    positions.savePlaybackPosition('z', 37, 1234, 120)
    failWrite = true
    store.set(playlist.addPlaybackPlaylistItemAtom, 'volatile')
    trace.push(['after write failure', store.get(playlist.playbackPlaylistAtom)])
    failWrite = false
    load = makeLoader()
    playlist = load(playlistPath)
    positions = load(positionPath)
    store = createStore()
    trace.push([
      'new document',
      store.get(playlist.playbackPlaylistAtom),
      store.get(playlist.playlistPlaybackProgressAtom),
      positions.readPlaybackPosition('z')
    ])
    failRead = true
    load = makeLoader()
    playlist = load(playlistPath)
    positions = load(positionPath)
    store = createStore()
    trace.push([
      'read denied',
      store.get(playlist.playbackPlaylistAtom),
      store.get(playlist.playlistPlaybackProgressAtom),
      positions.readPlaybackPosition('z')
    ])
    return observe(trace)
  } finally {
    await window.happyDOM.close()
  }
}
