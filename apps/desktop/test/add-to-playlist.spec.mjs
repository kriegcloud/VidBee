// @vitest-environment happy-dom
import { it } from '@effect/vitest'
import { TooltipProvider } from '@renderer/components/ui/tooltip'
import { createStore, Provider } from 'jotai'
import { act, createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, vi } from 'vitest'
import { DownloadItem } from '../src/renderer/src/components/download/DownloadItem.js'
import { UnifiedDownloadHistory } from '../src/renderer/src/components/download/UnifiedDownloadHistory.js'
import { downloadsArrayAtom } from '../src/renderer/src/store/downloads.js'
import {
  playbackClockAtom,
  playbackSessionAtom,
  takePlaybackSessionAtom
} from '../src/renderer/src/store/transcript-playback.js'
import { playbackPlaylistAtom } from '../src/renderer/src/store/transcript-playlist.js'

const main = vi.hoisted(() => ({
  fileExists: vi.fn(),
  fly: vi.fn(),
  rowMenu: undefined,
  selectionMenu: undefined,
  selected: new Set(),
  toast: { error: vi.fn(), info: vi.fn(), success: vi.fn(), warning: vi.fn() }
}))
vi.mock('sonner', () => ({ toast: main.toast }))
vi.mock('../src/renderer/src/lib/ipc.js', () => {
  const service = new Proxy({}, { get: () => () => Promise.resolve(null) })
  return {
    ipcEvents: { on: () => () => undefined },
    ipcServices: new Proxy(
      { fs: { fileExists: main.fileExists } },
      { get: (services, name) => services[name] ?? service }
    ),
    visibleLegacyPorts: () => ({})
  }
})
vi.mock('../src/renderer/src/lib/transcript-playlist-fly.js', () => ({
  flyCoverToPlaylistButton: main.fly
}))
vi.mock('../src/renderer/src/store/downloads.js', async () => {
  const { atom } = await import('jotai')
  const action = () => atom(null, () => undefined)
  return {
    addDownloadAtom: action(),
    downloadsArrayAtom: atom([]),
    removeDownloadAtom: action(),
    removeHistoryRecordAtom: action(),
    removeHistoryRecordsAtom: action(),
    removeHistoryRecordsByPlaylistAtom: action()
  }
})
vi.mock('../src/renderer/src/pages/parties/PartyLinkItem.js', async () => {
  const { atom } = await import('jotai')
  return { PartyLinkItem: () => null, partyLinkRequestAtom: atom(null) }
})
vi.mock('../src/renderer/src/pages/parties/PartyShortcuts.js', () => ({
  PartyHistoryNotice: () => null
}))
vi.mock('../src/renderer/src/components/download/AgentTaskIndicator.js', () => ({
  AgentTaskIndicator: () => null
}))
vi.mock('../src/renderer/src/components/feedback/FeedbackLinks.js', () => ({
  useAppInfo: () => ({ appVersion: '0', osVersion: '' })
}))
vi.mock('../src/renderer/src/components/download/DownloadRecordContextMenuItems.js', () => ({
  DownloadRecordContextMenuItems: (props) => {
    main.rowMenu = props
    return null
  }
}))
vi.mock('../src/renderer/src/components/download/DownloadSelectionContextMenuItems.js', () => ({
  DownloadSelectionContextMenuItems: (props) => {
    main.selectionMenu = props
    return null
  }
}))
// The list itself is not under test. Rendering the selection menu gives its real handler.
vi.mock('../src/renderer/src/components/download/DownloadHistoryVirtualList.js', () => ({
  DownloadHistoryVirtualList: ({ selectionContextMenu }) => selectionContextMenu ?? null
}))
vi.mock('../src/renderer/src/components/download/DownloadDialog.js', () => ({
  DownloadDialog: () => null
}))
vi.mock('../src/renderer/src/components/download/DeleteFileDialog.js', async () => {
  const { atom } = await import('jotai')
  return { DeleteFileDialog: () => null, deleteFileRequestAtom: atom(null) }
})
vi.mock('../src/renderer/src/hooks/use-download-selection.js', () => ({
  useDownloadSelection: () => ({
    clearSelection: () => undefined,
    selectAll: () => undefined,
    selectedIds: main.selected,
    selectItem: () => undefined,
    setSelectedIds: () => undefined
  })
}))
vi.mock('@tanstack/react-router', () => ({ useNavigate: () => () => undefined }))
vi.mock('react-i18next', () => {
  const translation = {
    i18n: { language: 'en' },
    t: (key, options) => (options?.count === undefined ? key : `${key}:${options.count}`)
  }
  return {
    initReactI18next: { init: () => undefined, type: '3rdParty' },
    Trans: () => null,
    useTranslation: () => translation
  }
})

const playlist = 'transcript.player.playlist'
const video = (id, extra) => ({
  createdAt: 1,
  entryType: 'history',
  filePath: `/saved/${id}.mp4`,
  id,
  origin: 'manual',
  status: 'completed',
  title: id,
  type: 'video',
  url: `https://example.test/${id}`,
  ...extra
})
const input = (id) => ({
  downloadId: id,
  filePath: `/saved/${id}.mp4`,
  isAudio: false,
  subtitle: null,
  thumbnail: null,
  title: id
})

describe('Add to playlist', () => {
  let host
  let root
  let store
  const show = (component, props) =>
    act(async () =>
      root.render(
        createElement(
          Provider,
          { store },
          createElement(TooltipProvider, null, createElement(component, props))
        )
      )
    )
  /** Show one row and open its context menu, which mounts the menu items. */
  const showRow = async (record) => {
    await show(DownloadItem, { download: record })
    const cover = host.querySelector('.aspect-video')
    await act(async () => cover.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true })))
  }
  const addSelection = async (records) => {
    main.selected = new Set(records.map((record) => record.id))
    store.set(downloadsArrayAtom, records)
    await show(UnifiedDownloadHistory, {})
    await act(async () => main.selectionMenu.onAddToPlaylist())
  }
  /** Start "a" and let it run to second 12. */
  const play = (id) => {
    store.set(takePlaybackSessionAtom, input(id))
    store.set(playbackClockAtom, { currentTime: 12, duration: 60, playing: true })
  }
  beforeEach(() => {
    globalThis.IS_REACT_ACT_ENVIRONMENT = true
    vi.clearAllMocks()
    localStorage.clear()
    main.fileExists.mockResolvedValue(true)
    store = createStore()
    store.set(playbackPlaylistAtom, [])
    host = document.createElement('div')
    document.body.append(host)
    root = createRoot(host)
  })
  afterEach(async () => {
    await act(async () => root.unmount())
    host.remove()
  })

  it('adds one item behind what is playing, and only once', async () => {
    play('a')
    const session = store.get(playbackSessionAtom)
    const clock = store.get(playbackClockAtom)
    await showRow(video('b'))
    await act(async () => main.rowMenu.onAddToPlaylist())
    expect(store.get(playbackPlaylistAtom)).toEqual(['a', 'b'])
    expect(store.get(playbackSessionAtom)).toBe(session)
    expect(store.get(playbackClockAtom)).toBe(clock)
    expect(main.toast.success.mock.calls).toEqual([[`${playlist}.addedCount:1`]])
    expect(main.fly).toHaveBeenCalledTimes(1)

    await act(async () => main.rowMenu.onAddToPlaylist())
    expect(store.get(playbackPlaylistAtom)).toEqual(['a', 'b'])
    expect(main.toast.info.mock.calls).toEqual([[`${playlist}.alreadyAdded`]])
    expect(main.toast.success).toHaveBeenCalledTimes(1)
    expect(main.fly).toHaveBeenCalledTimes(1)
  })

  it('queues one item and starts nothing when nothing was playing', async () => {
    await showRow(video('b'))
    await act(async () => main.rowMenu.onAddToPlaylist())
    expect(store.get(playbackPlaylistAtom)).toEqual(['b'])
    expect(store.get(playbackSessionAtom)).toBeNull()
  })

  it('still plays at once from the cover button', async () => {
    play('a')
    await showRow(video('b'))
    await act(async () => host.querySelector('[aria-label="transcript.player.play"]').click())
    expect(store.get(playbackPlaylistAtom)).toEqual(['b', 'a'])
    expect(store.get(playbackSessionAtom).downloadId).toBe('b')
  })

  it('does not add an item whose file is gone', async () => {
    main.fileExists.mockResolvedValue(false)
    await showRow(video('b'))
    // The entry stays, so the message can say why nothing was added.
    expect(main.rowMenu.showAddToPlaylist).not.toBe(false)
    await act(async () => main.rowMenu.onAddToPlaylist())
    expect(store.get(playbackPlaylistAtom)).toEqual([])
    expect(main.toast.error.mock.calls).toEqual([['transcript.mediaMissing']])
    expect(main.fly).not.toHaveBeenCalled()
  })

  it('adds the playable part of a selection and counts the rest', async () => {
    play('a')
    const session = store.get(playbackSessionAtom)
    main.fileExists.mockImplementation((path) => Promise.resolve(!path.includes('gone')))
    await addSelection([
      video('a', { createdAt: 5 }),
      video('gone', { createdAt: 4 }),
      video('b', { createdAt: 3 }),
      video('photo', { createdAt: 2, filePath: '/saved/photo.jpg' }),
      video('c', { createdAt: 1 })
    ])
    expect(store.get(playbackPlaylistAtom)).toEqual(['a', 'b', 'c'])
    expect(store.get(playbackSessionAtom)).toBe(session)
    expect(main.toast.success.mock.calls).toEqual([
      [`${playlist}.addedCount:2`, { description: `${playlist}.notPlayableCount:2` }]
    ])
  })

  it('says so when a whole selection is queued already or has no file', async () => {
    store.set(playbackPlaylistAtom, ['b', 'a'])
    await addSelection([video('a'), video('b')])
    expect(store.get(playbackPlaylistAtom)).toEqual(['b', 'a'])
    expect(main.toast.info.mock.calls).toEqual([[`${playlist}.alreadyAdded`, undefined]])
    main.fileExists.mockResolvedValue(false)
    await addSelection([video('c'), video('d')])
    expect(store.get(playbackPlaylistAtom)).toEqual(['b', 'a'])
    expect(main.toast.error.mock.calls).toEqual([['transcript.mediaMissing']])
    expect(store.get(playbackSessionAtom)).toBeNull()
  })
})
