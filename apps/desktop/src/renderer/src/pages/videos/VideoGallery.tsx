import { Button } from '@vidbee/ui/components/ui/button'
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuTrigger
} from '@vidbee/ui/components/ui/context-menu'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger
} from '@vidbee/ui/components/ui/dropdown-menu'
import { ListMarqueeBox } from '@vidbee/ui/components/ui/list-marquee-box'
import { useListMarqueeSelection } from '@vidbee/ui/lib/use-list-marquee'
import * as MutableHashMap from 'effect/MutableHashMap'
import * as Option from 'effect/Option'
import * as Schema from 'effect/Schema'
import {
  ArrowDownWideNarrow,
  FileText,
  FolderOpen,
  FolderTree,
  LayoutGrid,
  Search,
  Trash2,
  TriangleAlert,
  X
} from 'lucide-react'
import {
  type KeyboardEvent,
  type MouseEvent,
  type ReactNode,
  type RefObject,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState
} from 'react'
import { useTranslation } from 'react-i18next'
import type { LocalVideoSource } from '../../../../shared/LocalVideos.model'
import { useDownloadSelection } from '../../hooks/use-download-selection'
import { useGalleryView } from '../../hooks/use-gallery-view'
import { useTilePlayback, videoPathAt } from '../../hooks/use-tile-playback'
import type { VideoActions } from '../../hooks/use-video-actions'
import type { VideoLibrary } from '../../hooks/use-video-library'
import { cn } from '../../lib/utils'
import {
  filterVideos,
  GalleryMove,
  type GallerySettings,
  GallerySort,
  type GalleryVideo,
  parseGallerySettings,
  printGallerySettings,
  sortVideos,
  tileAfterMove,
  tileWidthRange
} from '../../lib/VideoGallery.model'
import { OpenFolderButton } from './OpenFolderButton'
import { VideoMenuItems, VideoTile } from './VideoTile'
import './video-gallery.css'

export interface VideoGalleryProps {
  readonly actions: VideoActions
  /** False while the player covers the gallery. It stays mounted, so it keeps its place and its pictures. */
  readonly active: boolean
  readonly library: VideoLibrary
  /** Path of the video that was played last. It gets the focus when the gallery comes back. */
  readonly lastPlayed: string | null
  /** Play a video. `order` holds the paths in the order of the gallery, also those that have no tile yet. */
  readonly onPlay: (path: string, order: readonly string[]) => void
  /** Turn the folders inside on or off. Only a folder source has them. */
  readonly onRecursive: (recursive: boolean) => void
  readonly source: LocalVideoSource
}

const settingsKey = 'vidbee.videos.gallery'
/** What the bar of a selection covers at the lower end, the same as the padding in video-gallery.css. */
const selectionBarPx = 72
const isMove = Schema.is(GalleryMove)
const isSort = Schema.is(GallerySort)

/** The gallery works without the storage. It only forgets its settings then. */
const readSettings = (): GallerySettings => {
  try {
    return parseGallerySettings(localStorage.getItem(settingsKey))
  } catch {
    return parseGallerySettings(null)
  }
}

const storeSettings = (settings: GallerySettings) => {
  try {
    localStorage.setItem(settingsKey, printGallerySettings(settings))
  } catch {
    // See readSettings.
  }
}

interface TileMenu {
  /** It opened on one of several selected videos, so it is for all of them. */
  readonly ofSelection: boolean
  readonly open: boolean
  /** Counts how often the menu opened. */
  readonly turn: number
  /** As it was when the menu opened. It may have disappeared from the list since. */
  readonly video: GalleryVideo
}

/** What a press of the pointer began on, because the click that follows does not tell. */
interface Press {
  readonly button: Element | null
  /** It closed the menu of a tile or of the toolbar. */
  readonly dismisses: boolean
  /** The tile whose menu it closed. */
  readonly menuOf: string | null
}

const closest = (target: EventTarget, selector: string): Element | null =>
  target instanceof Element ? target.closest(selector) : null

/** Keys belong to a text field, a menu or a dialog that has the focus. */
const takesKeys = (target: EventTarget | null) =>
  target instanceof Element &&
  target.closest(
    'input:not([type="range"]), textarea, [role="dialog"], [role="alertdialog"], [role="menu"]'
  ) !== null

interface GalleryToolbarProps {
  readonly fieldRef: RefObject<HTMLInputElement | null>
  readonly library: VideoLibrary
  readonly onQuery: (query: string) => void
  readonly onRecursive: (recursive: boolean) => void
  readonly onSettings: (settings: GallerySettings) => void
  /** The sort menu opened or closed. */
  readonly onSorting: (open: boolean) => void
  readonly query: string
  readonly settings: GallerySettings
  /** Number of videos that match the filter. */
  readonly shown: number
  readonly source: LocalVideoSource
}

const GalleryToolbar = ({
  fieldRef,
  library,
  onQuery,
  onRecursive,
  onSettings,
  onSorting,
  query,
  settings,
  shown,
  source
}: GalleryToolbarProps) => {
  const { t } = useTranslation()
  // macOS draws its own window buttons at the left edge.
  const isMac = window.electron.process.platform === 'darwin'
  const total = library.videos.length
  const videos = t('videos.count', { count: total })
  const all =
    library.folders > 1
      ? t('videos.countInFolders', {
          folders: t('videos.folderCount', { count: library.folders }),
          videos
        })
      : videos
  const isFiltered = shown !== total
  const isReading = library.measured < total
  // One statement at a time. Together they are too long for the row in many languages.
  let count = all
  if (isFiltered) {
    count = t('videos.countShown', { shown, total })
  } else if (isReading) {
    count = t('videos.reading', { done: library.measured, total })
  }

  return (
    // It begins in the strip that moves the window. Clicks beside its parts still reach the window buttons.
    // The first group asks for the same room whatever it says, so a number that changes never moves the tools to
    // another row. In a window without that room they always have their own row.
    <div
      className={cn(
        'pointer-events-none flex shrink-0 flex-wrap items-center gap-x-4 px-3 text-sm *:pointer-events-auto',
        isMac ? '-mt-10' : '-mt-11 min-[900px]:pe-[132px]'
      )}
    >
      <div
        className={cn(
          'flex min-w-0 grow items-center gap-2',
          isMac
            ? 'h-10 basis-[440px] pl-20 rtl:basis-full'
            : 'h-11 basis-[360px] max-[900px]:me-[120px] max-[900px]:basis-full'
        )}
      >
        <OpenFolderButton />
        {library.name ? (
          <h1
            className="no-drag w-[calc-size(max-content,min(size,120px))] min-w-0 max-w-max grow truncate font-semibold"
            dir="auto"
            title={source._tag === 'Folder' ? source.path : undefined}
          >
            {library.name}
          </h1>
        ) : null}
        {total > 0 ? (
          // It gives way before the name does.
          <span
            className="no-drag min-w-0 shrink-[9999] truncate text-muted-foreground tabular-nums"
            title={count}
          >
            {count}
          </span>
        ) : null}
      </div>
      <div
        className={cn('no-drag flex flex-wrap items-center gap-2', isMac ? 'min-h-10' : 'min-h-11')}
      >
        <label className="flex h-8 items-center gap-1.5 rounded-md border bg-background px-2 text-muted-foreground focus-within:border-ring">
          <Search aria-hidden="true" className="size-4 shrink-0" />
          <input
            aria-label={t('videos.filter')}
            className="w-32 min-w-0 bg-transparent text-foreground outline-none placeholder:text-muted-foreground placeholder:opacity-100"
            onChange={(event) => onQuery(event.target.value)}
            onKeyDown={(event) => {
              if (event.key !== 'Escape') {
                return
              }
              if (query) {
                onQuery('')
              } else {
                // The keys go back to the tiles.
                event.currentTarget.blur()
              }
            }}
            placeholder={t('videos.filter')}
            ref={fieldRef}
            spellCheck={false}
            value={query}
          />
        </label>
        <DropdownMenu modal={false} onOpenChange={onSorting}>
          <DropdownMenuTrigger asChild>
            <Button size="sm" title={t('videos.sort.label')} variant="outline">
              <ArrowDownWideNarrow aria-hidden="true" />
              {t(`videos.sort.${settings.sort}`)}
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="start">
            <DropdownMenuRadioGroup
              onValueChange={(sort) => {
                if (isSort(sort)) {
                  onSettings({ ...settings, sort })
                }
              }}
              value={settings.sort}
            >
              {GallerySort.literals.map((sort) => (
                <DropdownMenuRadioItem key={sort} value={sort}>
                  {t(`videos.sort.${sort}`)}
                </DropdownMenuRadioItem>
              ))}
            </DropdownMenuRadioGroup>
          </DropdownMenuContent>
        </DropdownMenu>
        {source._tag === 'Folder' ? (
          <Button
            aria-pressed={source.recursive}
            className="hover:bg-hover hover:text-foreground aria-pressed:border-transparent aria-pressed:bg-accent aria-pressed:text-accent-foreground aria-pressed:hover:bg-accent aria-pressed:hover:text-accent-foreground"
            onClick={() => onRecursive(!source.recursive)}
            size="sm"
            title={t('videos.subfoldersHint')}
            variant="outline"
          >
            <FolderTree aria-hidden="true" />
            <span className="max-[840px]:sr-only">{t('videos.subfolders')}</span>
          </Button>
        ) : null}
        <label
          className="flex items-center gap-1.5 text-muted-foreground"
          title={t('videos.tileSize')}
        >
          <LayoutGrid aria-hidden="true" className="size-4 shrink-0" />
          {/* The primary colour is too dark for a dark track, so Chromium would paint a white one. */}
          <input
            aria-label={t('videos.tileSize')}
            className="h-8 w-24 accent-ring"
            max={tileWidthRange.max}
            min={tileWidthRange.min}
            onChange={(event) => onSettings({ ...settings, tileWidth: event.target.valueAsNumber })}
            step={10}
            type="range"
            value={settings.tileWidth}
          />
        </label>
      </div>
    </div>
  )
}

const GalleryNote = ({ children }: { children: ReactNode }) => (
  <p className="flex shrink-0 items-center gap-1.5 px-3 pb-1.5 text-muted-foreground text-xs">
    <TriangleAlert aria-hidden="true" className="size-3.5 shrink-0" />
    {children}
  </p>
)

interface SelectionBarProps {
  readonly actions: VideoActions
  readonly onClear: () => void
  readonly onTrash: (videos: readonly GalleryVideo[]) => void
  readonly selection: readonly GalleryVideo[]
}

const SelectionBar = ({ actions, onClear, onTrash, selection }: SelectionBarProps) => {
  const { t } = useTranslation()
  const label = t('history.selectedCount', { count: selection.length })
  return (
    <div aria-label={label} className="video-selection-bar" role="toolbar">
      <span className="me-2 whitespace-nowrap font-semibold tabular-nums">{label}</span>
      <Button
        onClick={() => actions.transcribe(selection)}
        size="sm"
        title={t('transcript.transcribe')}
        variant="ghost"
      >
        <FileText aria-hidden="true" />
        <span className="max-[720px]:sr-only">{t('transcript.transcribe')}</span>
      </Button>
      {selection.length === 1 ? (
        <Button
          onClick={() => actions.showInFolder(selection[0])}
          size="sm"
          title={t('videos.actions.showInFolder')}
          variant="ghost"
        >
          <FolderOpen aria-hidden="true" />
          <span className="max-[720px]:sr-only">{t('videos.actions.showInFolder')}</span>
        </Button>
      ) : null}
      <Button
        className="text-destructive hover:bg-destructive/10 hover:text-destructive"
        onClick={() => onTrash(selection)}
        size="sm"
        variant="ghost"
      >
        <Trash2 aria-hidden="true" />
        {t('videos.actions.trash')}
      </Button>
      <Button
        aria-label={t('history.clearSelection')}
        className="px-2"
        onClick={onClear}
        size="sm"
        title={t('history.clearSelection')}
        variant="ghost"
      >
        <X aria-hidden="true" />
      </Button>
    </div>
  )
}

/** The videos of a folder as tiles that play under the pointer. */
export const VideoGallery = ({
  actions,
  active,
  lastPlayed,
  library,
  onPlay,
  onRecursive,
  source
}: VideoGalleryProps) => {
  const { i18n, t } = useTranslation()
  const fieldRef = useRef<HTMLInputElement>(null)
  const [settings, setSettings] = useState(readSettings)
  const [query, setQuery] = useState('')
  const [focused, setFocused] = useState<string | null>(null)
  /** The tile that gets the focus as soon as it is mounted. */
  const [focusNext, setFocusNext] = useState<string | null>(null)
  const [menu, setMenu] = useState<TileMenu | null>(null)
  const press = useRef<Press | null>(null)
  const [isSorting, setIsSorting] = useState(false)
  const [isTrashing, setIsTrashing] = useState(false)
  const recursive = source._tag === 'Folder' && source.recursive
  const direction = i18n.dir()

  const arrange = useCallback(
    (videos: readonly GalleryVideo[]) => sortVideos(filterVideos(videos, query), settings.sort),
    [query, settings.sort]
  )
  const { measureIn } = library
  useLayoutEffect(() => measureIn(arrange), [arrange, measureIn])
  const matching = useMemo(() => arrange(library.videos), [arrange, library.videos])
  const videoOf = useMemo(
    () => MutableHashMap.fromIterable(matching.map((video) => [video.path, video] as const)),
    [matching]
  )
  const {
    first,
    firstInView,
    gridRef,
    layout,
    onScroll,
    pageHeight,
    placesInView,
    reveal,
    scrollerRef,
    visible
  } = useGalleryView({
    active,
    deal: `${settings.sort} ${recursive} ${direction} ${query}`,
    rightToLeft: direction === 'rtl',
    sort: settings.sort,
    tileWidth: settings.tileWidth,
    videos: matching
  })
  const order = useMemo(() => layout.tiles.map((tile) => tile.path), [layout])
  const matchingPaths = useMemo(() => matching.map((video) => video.path), [matching])
  const { clearSelection, selectedIds, selectIds, selectItem } = useDownloadSelection(
    matchingPaths,
    order
  )
  const selection = useMemo(
    () => (selectedIds.size > 0 ? matching.filter((video) => selectedIds.has(video.path)) : []),
    [matching, selectedIds]
  )

  const {
    finishPointer,
    marquee,
    onClickCapture,
    onContextMenuCapture,
    onPointerDown,
    onPointerMove: onMarqueeMove
  } = useListMarqueeSelection({
    containerRef: gridRef,
    geometryRows: () => {
      const { left, top } = gridRef.current?.getBoundingClientRect() ?? { left: 0, top: 0 }
      return layout.tiles.map((tile) => ({
        id: tile.path,
        rect: {
          bottom: top + tile.top + tile.height,
          left: left + tile.left,
          right: left + tile.left + tile.width,
          top: top + tile.top
        }
      }))
    },
    getScrollElement: () => scrollerRef.current,
    onSelectIds: selectIds,
    selectedIds
  })
  const playback = useTilePlayback(
    active && !(marquee || menu?.open || isSorting || isTrashing),
    layout
  )

  const focusTile = useCallback((path: string) => {
    setFocused(path)
    setFocusNext(path)
  }, [])

  useLayoutEffect(() => {
    if (focusNext === null) {
      return
    }
    const place = order.indexOf(focusNext)
    // A gallery that has just opened has no tiles yet, and later ones come as the videos are measured.
    const isComing = place < 0 && (order.length === 0 || MutableHashMap.has(videoOf, focusNext))
    if (!isComing) {
      reveal(place, selection.length > 0 ? selectionBarPx : 0)
      gridRef.current
        ?.querySelector<HTMLElement>(`[data-video-path="${CSS.escape(focusNext)}"]`)
        ?.focus({ preventScroll: true })
      // Once only. A later layout must not take the focus from another element.
      setFocusNext(null)
      return
    }
    // The request waits for its tile, unless the person goes to another element before.
    const forget = () => setFocusNext(null)
    window.addEventListener('focusin', forget)
    return () => window.removeEventListener('focusin', forget)
  })

  // The player went away. Its video may be another one than the one that was opened here, and a window
  // that started with a video gets its gallery only now.
  const wasActive = useRef(false)
  useLayoutEffect(() => {
    if (active && !wasActive.current && lastPlayed !== null) {
      focusTile(lastPlayed)
    }
    wasActive.current = active
  }, [active, focusTile, lastPlayed])

  const play = (video: GalleryVideo) => {
    // The menu may be about a video that has disappeared since. It keeps its place.
    const paths = MutableHashMap.has(videoOf, video.path)
      ? matchingPaths
      : arrange([...library.videos, video]).map(({ path }) => path)
    onPlay(video.path, paths)
  }

  const lastFocused = focused !== null && order.includes(focused) ? focused : null
  /** The tile that Tab leads to. Until one had the focus it is the first one in view. */
  const tabStop = lastFocused ?? order[first] ?? null

  /** The gallery as it is now, for an action that waited for an answer. */
  const latest = useRef({ firstInView, order, placesInView })
  latest.current = { firstInView, order, placesInView }

  const moveToTrash = async (videos: readonly GalleryVideo[]) => {
    const isGoing = ({ path }: { readonly path: string }) =>
      videos.some((video) => video.path === path)
    // A focused tile may be far away by now, and going back to it would lose the place.
    const seen =
      firstInView(({ path }) => path === lastFocused) ?? firstInView(isGoing) ?? firstInView()
    const from = seen?.path ?? tabStop
    const place = from === null ? 0 : Math.max(order.indexOf(from), 0)
    /** From this tile on, and then back from it. */
    const outward = [...order.slice(place), ...order.slice(0, place).reverse()]
    setIsTrashing(true)
    try {
      const gone = await actions.trash(videos)
      // Others may have gone from the folder while the question was open.
      const now = latest.current
      const nearestOf = (paths: readonly string[]) =>
        outward.find((path) => paths.includes(path) && !gone.includes(path))
      // Tiles keep their columns, so the one that follows in the order may be far away. Those that are
      // in view by now come first, with the ones that took the place.
      const inView = now.placesInView().map((index) => now.order[index])
      const next = nearestOf(inView) ?? nearestOf(now.order) ?? now.firstInView()?.path
      if (next !== undefined) {
        focusTile(next)
      }
    } finally {
      setIsTrashing(false)
    }
  }

  const changeSettings = (next: GallerySettings) => {
    setSettings(next)
    storeSettings(next)
  }

  const handleClickCapture = (event: MouseEvent<HTMLDivElement>) => {
    onClickCapture(event)
    // The three dots open their menu, and close it again.
    const path = closest(event.target, '[aria-haspopup="menu"]') && videoPathAt(event.target)
    if (event.detail > 0 && path !== null && path === press.current?.menuOf) {
      event.stopPropagation()
    }
  }

  const handleClick = (event: MouseEvent<HTMLDivElement>) => {
    const began = event.detail > 0 ? press.current : null
    const slippedOff =
      began?.button && !(event.target instanceof Node && began.button.contains(event.target))
    if (began?.dismisses || slippedOff) {
      return
    }
    const path = videoPathAt(event.target)
    const video = path === null ? null : Option.getOrNull(MutableHashMap.get(videoOf, path))
    const adds = event.ctrlKey || event.metaKey
    if (!video) {
      if (!(adds || event.shiftKey)) {
        clearSelection()
      }
      return
    }
    if (event.shiftKey) {
      selectItem(video.path, { range: true })
    } else if (closest(event.target, '[data-video-select]') || adds || selectedIds.size > 0) {
      selectItem(video.path)
    } else {
      play(video)
    }
  }

  const handleContextMenu = (event: MouseEvent<HTMLDivElement>) => {
    const path = videoPathAt(event.target)
    const video = path === null ? null : Option.getOrNull(MutableHashMap.get(videoOf, path))
    if (!video) {
      event.preventDefault()
      return
    }
    const ofSelection = selection.length > 1 && selectedIds.has(video.path)
    setMenu((current) => ({ ofSelection, open: true, turn: (current?.turn ?? 0) + 1, video }))
  }

  /** Keys of the tile that has the focus. Without one they go to the window. */
  const handleTileKey = (event: KeyboardEvent<HTMLDivElement>) => {
    const path = videoPathAt(event.target)
    const video = path === null ? null : Option.getOrNull(MutableHashMap.get(videoOf, path))
    if (event.defaultPrevented || event.altKey || event.ctrlKey || event.metaKey || !video) {
      return
    }
    if (isMove(event.key)) {
      event.preventDefault()
      const from = order.indexOf(video.path)
      focusTile(order[tileAfterMove({ from, layout, move: event.key, page: pageHeight })])
    } else if (event.key === 'Delete') {
      event.preventDefault()
      void moveToTrash(selection.length > 0 ? selection : [video])
    } else if (event.target instanceof HTMLButtonElement) {
      // Enter and Space press the button of a tile.
      return
    } else if (event.key === 'Enter') {
      event.preventDefault()
      // One that is still held down may have answered the question before the trash.
      if (!event.repeat) {
        play(video)
      }
    } else if (event.key === ' ') {
      event.preventDefault()
      selectItem(video.path)
    }
  }

  const findVideo = () => {
    fieldRef.current?.focus()
    fieldRef.current?.select()
  }

  /** Keys of the whole window, wherever the focus is. */
  const handleWindowKey = (event: globalThis.KeyboardEvent) => {
    if (event.defaultPrevented || event.altKey) {
      return
    }
    setFocusNext(null)
    const command = event.ctrlKey || event.metaKey
    const key = event.key.toLowerCase()
    if (command && key === 'f' && !isTrashing) {
      event.preventDefault()
      findVideo()
    } else if (takesKeys(event.target)) {
      return
    } else if (command && key === 'a') {
      event.preventDefault()
      if (selectedIds.size === order.length) {
        clearSelection()
      } else {
        selectIds(order)
      }
    } else if (command) {
      return
    } else if (key === '/') {
      event.preventDefault()
      findVideo()
    } else if (key === 'escape') {
      clearSelection()
    } else if (
      isTrashing ||
      !(event.target === document.body || event.target === gridRef.current)
    ) {
      // The other keys belong to the element that has the focus. The tiles handle them on their own.
      return
    } else if (isMove(event.key) && tabStop !== null) {
      event.preventDefault()
      const ends = { End: order.at(-1), Home: order[0] }
      const end = event.key === 'End' || event.key === 'Home' ? ends[event.key] : undefined
      focusTile(end ?? lastFocused ?? firstInView()?.path ?? tabStop)
    } else if (key === 'delete' && selection.length > 0) {
      event.preventDefault()
      void moveToTrash(selection)
    }
  }
  const windowKey = useRef(handleWindowKey)
  windowKey.current = handleWindowKey
  useEffect(() => {
    if (!active) {
      return
    }
    const listener = (event: globalThis.KeyboardEvent) => windowKey.current(event)
    window.addEventListener('keydown', listener)
    return () => window.removeEventListener('keydown', listener)
  }, [active])

  const mounted = [...visible]
  const tabStopIndex = tabStop === null ? -1 : order.indexOf(tabStop)
  // The focus would be lost with its tile, so that tile stays when it scrolls away.
  if (tabStopIndex >= 0 && !mounted.includes(tabStopIndex)) {
    mounted.push(tabStopIndex)
  }

  const emptyFolderKey = recursive ? 'videos.emptyWithSubfolders' : 'videos.empty'
  const emptyKey = source._tag === 'Files' ? 'videos.emptyFiles' : emptyFolderKey
  // A folder of recordings that VidBeep does not show is not a folder without videos.
  const nothingKey = library.otherVideos > 0 ? 'videos.emptyOtherVideos' : emptyKey
  const message = (): ReactNode => {
    if (library.status === 'failed') {
      return (
        <>
          <p className="font-medium text-foreground">
            {t(source._tag === 'Folder' ? 'videos.folderFailed' : 'videos.filesFailed')}
          </p>
          <Button
            className="text-foreground"
            disabled={library.retrying}
            onClick={() => library.refresh()}
            size="sm"
            variant="outline"
          >
            {t('videos.retry')}
          </Button>
        </>
      )
    }
    if (library.videos.length === 0) {
      return library.status === 'loading' ? t('videos.loading') : t(nothingKey)
    }
    if (matching.length === 0) {
      return (
        <>
          <p>{t('videos.emptyFilter', { query: query.trim() })}</p>
          <Button
            className="text-foreground"
            onClick={() => setQuery('')}
            size="sm"
            variant="outline"
          >
            {t('videos.clearFilter')}
          </Button>
        </>
      )
    }
    return order.length === 0
      ? t('videos.reading', { done: library.measured, total: library.videos.length })
      : null
  }
  const shownMessage = message()
  const matches = query.trim()
    ? t('videos.countShown', { shown: matching.length, total: library.videos.length })
    : ''
  const menuVideo =
    menu && Option.getOrElse(MutableHashMap.get(videoOf, menu.video.path), () => menu.video)
  /** What a menu of a selection is for. Its entries must not change when the selected videos disappear. */
  const menuSelection = menuVideo && selection.length === 0 ? [menuVideo] : selection

  return (
    <div className="flex h-full min-h-0 flex-col">
      <GalleryToolbar
        fieldRef={fieldRef}
        library={library}
        onQuery={setQuery}
        onRecursive={onRecursive}
        onSettings={changeSettings}
        onSorting={setIsSorting}
        query={query}
        settings={settings}
        shown={matching.length}
        source={source}
      />
      {library.truncated ? (
        <GalleryNote>{t('videos.truncated', { count: library.videos.length })}</GalleryNote>
      ) : null}
      {library.unreadable > 0 ? (
        <GalleryNote>{t('videos.unreadable', { count: library.unreadable })}</GalleryNote>
      ) : null}
      {library.linkedFolders > 0 ? (
        <GalleryNote>{t('videos.linkedFolders', { count: library.linkedFolders })}</GalleryNote>
      ) : null}
      {library.otherVideos > 0 ? (
        <GalleryNote>{t('videos.otherVideos', { count: library.otherVideos })}</GalleryNote>
      ) : null}
      <div className="relative min-h-0 flex-1">
        <ContextMenu
          modal={false}
          onOpenChange={(open) => setMenu((current) => current && { ...current, open })}
        >
          <div
            className="video-gallery-scroll"
            data-selecting={selection.length > 0}
            onScroll={() => {
              if (onScroll()) {
                setFocusNext(null)
              }
              playback.onScroll()
            }}
            ref={scrollerRef}
          >
            <ContextMenuTrigger asChild>
              <div
                aria-label={library.name || t('videos.count', { count: library.videos.length })}
                aria-multiselectable="true"
                className="video-grid"
                onBlur={playback.onBlur}
                onClick={handleClick}
                onClickCapture={handleClickCapture}
                onContextMenu={handleContextMenu}
                onContextMenuCapture={onContextMenuCapture}
                onFocus={(event) => {
                  // A drag or a click beside the tiles leaves the last one.
                  setFocused(videoPathAt(event.target))
                  playback.onFocus(event)
                }}
                onKeyDown={handleTileKey}
                onPointerCancel={finishPointer}
                onPointerDown={onPointerDown}
                onPointerDownCapture={(event) => {
                  press.current = {
                    button: closest(event.target, 'button'),
                    dismisses: isSorting || menu?.open === true,
                    menuOf: menu?.open ? menu.video.path : null
                  }
                }}
                onPointerLeave={playback.onPointerLeave}
                onPointerMove={(event) => {
                  onMarqueeMove(event)
                  playback.onPointerMove(event)
                }}
                onPointerUp={finishPointer}
                ref={gridRef}
                role="listbox"
                style={{ height: layout.height }}
                tabIndex={-1}
              >
                {mounted.map((index) => {
                  const place = layout.tiles[index]
                  const video = Option.getOrNull(MutableHashMap.get(videoOf, place.path))
                  return video ? (
                    <VideoTile
                      isPlaying={playback.playing === place.path}
                      isSelected={selectedIds.has(place.path)}
                      isTabStop={place.path === tabStop}
                      key={place.path}
                      place={place}
                      position={index + 1}
                      total={order.length}
                      video={video}
                    />
                  ) : null
                })}
                {marquee ? <ListMarqueeBox marquee={marquee} /> : null}
              </div>
            </ContextMenuTrigger>
          </div>
          {/* A menu that opens while the last one still fades out would get neither the focus nor the keys. */}
          <ContextMenuContent key={menu?.turn}>
            {menuVideo ? (
              <VideoMenuItems
                actions={actions}
                onClear={clearSelection}
                onPlay={play}
                onTrash={moveToTrash}
                selection={menu?.ofSelection ? menuSelection : []}
                video={menuVideo}
              />
            ) : null}
          </ContextMenuContent>
        </ContextMenu>
        {shownMessage ? (
          <div className="video-gallery-message" role="status">
            {shownMessage}
          </div>
        ) : null}
        <output className="sr-only">
          {selection.length > 0 ? t('history.selectedCount', { count: selection.length }) : matches}
        </output>
        {selection.length > 0 ? (
          <SelectionBar
            actions={actions}
            onClear={clearSelection}
            onTrash={moveToTrash}
            selection={selection}
          />
        ) : null}
      </div>
    </div>
  )
}
