import { ErrorBoundary } from '@renderer/components/error/ErrorBoundary'
import { type ErrorInfo, ErrorPage } from '@renderer/components/error/ErrorPage'
import { Button } from '@renderer/components/ui/button'
import { Toaster } from '@renderer/components/ui/sonner'
import { TitleBar } from '@renderer/components/ui/title-bar'
import type { LocalVideoSource } from '@shared/LocalVideos.model'
import { type VideoWindowRequest, videoWindowRequest } from '@shared/VideoWindow.model'
import { DirectionProvider } from '@vidbee/ui/components/ui/direction'
import { ShapeProvider } from '@vidbee/ui/lib/shape-context'
import * as HashSet from 'effect/HashSet'
import * as Option from 'effect/Option'
import { useAtomValue, useSetAtom } from 'jotai'
import { FolderOpen } from 'lucide-react'
import { ThemeProvider, useTheme } from 'next-themes'
import {
  type ComponentType,
  type PropsWithChildren,
  type SyntheticEvent,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore
} from 'react'
import { createPortal } from 'react-dom'
import { useTranslation } from 'react-i18next'
import { openVideoFolder, useVideoActions } from '../../hooks/use-video-actions'
import { useVideoLibrary } from '../../hooks/use-video-library'
import { foundationEvents } from '../../lib/foundation'
import { fileName } from '../../lib/LocalFiles.model'
import { cn } from '../../lib/utils'
import { sortVideos } from '../../lib/VideoGallery.model'
import { loadSettingsAtom, settingsAtom, settingsLoadedAtom } from '../../store/settings'
import { VideoGallery } from './VideoGallery'
import { VideoPlayerView } from './VideoPlayerView'
import { VideoTrashDialog } from './VideoTrashDialog'

// The same workaround as in App.tsx: TypeScript 7 loses the children of this provider.
const ThemeProviderWithChildren = ThemeProvider as ComponentType<
  PropsWithChildren<Parameters<typeof ThemeProvider>[0]>
>

/** Follow the language and the theme of the settings, also when the main window changes them. */
const useSettings = () => {
  const loadSettings = useSetAtom(loadSettingsAtom)
  const loaded = useAtomValue(settingsLoadedAtom)
  const { theme } = useAtomValue(settingsAtom)
  const { setTheme } = useTheme()

  useEffect(() => {
    void loadSettings()
    const listener = foundationEvents.on('settings:changed', () => {
      void loadSettings()
    })
    return () => foundationEvents.removeListener('settings:changed', listener)
  }, [loadSettings])

  useEffect(() => {
    // Both windows share the stored theme, so the default before loading would reach the main window too.
    if (loaded) {
      setTheme(theme)
    }
  }, [loaded, setTheme, theme])
}

const keepFocus = (event: MouseEvent) => event.preventDefault()
/** A click in the bar or on a message leaves the focus where it is, so the keys of the page go on working. */
const leaveFocus = (element: HTMLDivElement) => {
  element.addEventListener('mousedown', keepFocus)
  return () => element.removeEventListener('mousedown', keepFocus)
}

/** The buttons of the window. Over a video the bar is as dark as the picture below it. */
const WindowBar = ({ playing }: { playing: boolean }) => {
  const { t } = useTranslation()
  const { platform } = window.electron.process
  return (
    <div className="shrink-0" ref={leaveFocus}>
      <TitleBar
        className={cn(
          'border-b-0 px-3',
          // macOS draws its own buttons at the left edge.
          platform === 'darwin' ? 'h-10 pl-20' : 'min-h-0 pt-2',
          playing && 'dark bg-black text-foreground'
        )}
        platform={platform}
      >
        {playing ? null : (
          <Button
            className="no-drag"
            onClick={() => void openVideoFolder(t)}
            size="sm"
            variant="ghost"
          >
            <FolderOpen aria-hidden="true" />
            {t('videos.openFolder')}
          </Button>
        )}
      </TitleBar>
    </div>
  )
}

interface View {
  /** The player can only lead back to a gallery that was there before. */
  readonly gallerySeen: boolean
  /**
   * All videos that matched in the gallery when it started the player, in its order, also those without a tile.
   * Those that are gone since stay in here and are left out when it is used. Null means by name.
   */
  readonly order: readonly string[] | null
  /** The video that plays or, in the gallery, the one that played last. */
  readonly path: string | null
  readonly playing: boolean
}

/** Most systems take two clicks within this time as a double click. */
const DOUBLE_CLICK_MS = 500

/** The player takes a focus that is nowhere. Its first button would take Space away from it. */
const leaveFocusToPlayer = (event: { readonly preventDefault: () => void }) =>
  event.preventDefault()

/** One request of a window: the gallery and the player over it. */
const Videos = ({ request }: { request: VideoWindowRequest }) => {
  const [source, setSource] = useState<LocalVideoSource>(request.source)
  const [view, setView] = useState<View>({
    gallerySeen: request.play === null,
    order: null,
    path: request.play,
    playing: request.play !== null
  })
  const library = useVideoLibrary(source, source === request.source ? request.play : null)
  const currentOrder = useRef<readonly string[]>([])
  const order = useMemo(() => {
    const listed = HashSet.fromIterable(library.videos.map((video) => video.path))
    const paths =
      view.order?.filter((path) => HashSet.has(listed, path)) ??
      sortVideos(library.videos, 'name').map((video) => video.path)
    const before = currentOrder.current
    const was = view.path === null || paths.includes(view.path) ? -1 : before.indexOf(view.path)
    if (view.path === null || was < 0) {
      return paths
    }
    // A video that disappears while it plays stays in front of the one after it, so there still is a next one.
    const following = before.slice(was + 1).find((path) => paths.includes(path))
    const place = following === undefined ? paths.length : paths.indexOf(following)
    return [...paths.slice(0, place), view.path, ...paths.slice(place)]
  }, [library.videos, view.order, view.path])
  currentOrder.current = order

  /** When something else came under the pointer: the player over a tile, or the page after the question. */
  const changedAt = useRef(Number.NEGATIVE_INFINITY)
  /**
   * The second half of a double click on a tile lands on the player, which would pause again or press
   * a control. A busy window may handle it late, so the time of the event itself counts.
   */
  const stopSecondClick = (event: SyntheticEvent) => {
    if (event.timeStamp - changedAt.current < DOUBLE_CLICK_MS) {
      // Otherwise the control under the pointer gets the focus, and with it the space bar.
      event.preventDefault()
      event.stopPropagation()
    }
  }

  const showGallery = useCallback(
    () => setView((current) => ({ ...current, gallerySeen: true, playing: false })),
    []
  )
  /** The next video follows one that went to the trash, or the one before it at the end. */
  const handleTrashed = useCallback((gone: readonly string[]) => {
    const before = currentOrder.current
    const isLeft = (path: string) => !gone.includes(path)
    setView((current) => {
      if (current.path === null || isLeft(current.path)) {
        return current
      }
      const place = before.indexOf(current.path)
      const path =
        before.slice(place + 1).find(isLeft) ?? before.slice(0, place).findLast(isLeft) ?? null
      const playing = current.playing && path !== null
      return { ...current, gallerySeen: current.gallerySeen || !playing, path, playing }
    })
  }, [])
  const { actions, trashDialog } = useVideoActions({ library, onTrashed: handleTrashed, source })
  useEffect(
    () =>
      trashDialog.open
        ? () => {
            changedAt.current = performance.now()
          }
        : undefined,
    [trashDialog.open]
  )

  const title = (view.playing && view.path && fileName(view.path)) || library.name
  useEffect(() => {
    document.title = title || 'VidBeep'
  }, [title])

  return (
    <div className="flex h-screen flex-col overflow-hidden bg-background text-foreground">
      <WindowBar playing={view.playing} />
      <div
        className="relative min-h-0 flex-1"
        onClickCapture={stopSecondClick}
        onDoubleClickCapture={stopSecondClick}
        onKeyDownCapture={(event) => {
          if (event.key === 'Enter') {
            stopSecondClick(event)
          }
        }}
        onPointerDownCapture={stopSecondClick}
      >
        {view.gallerySeen ? (
          // Hidden without leaving the layout, so the gallery keeps its width and its place.
          <div className={cn('h-full', view.playing && 'invisible')} inert={view.playing}>
            <VideoGallery
              actions={actions}
              active={!view.playing}
              lastPlayed={view.path}
              library={library}
              onPlay={(path, matching) => {
                changedAt.current = performance.now()
                setView({ gallerySeen: true, order: matching, path, playing: true })
              }}
              onRecursive={(recursive) =>
                setSource((current) =>
                  current._tag === 'Folder' ? { ...current, recursive } : current
                )
              }
              source={source}
            />
          </div>
        ) : null}
        {view.playing && view.path !== null ? (
          <div className="absolute inset-0">
            <VideoPlayerView
              actions={actions}
              library={library}
              onBack={view.gallerySeen ? showGallery : null}
              onFolder={showGallery}
              onPlay={(path) => setView((current) => ({ ...current, path }))}
              order={order}
              path={view.path}
            />
          </div>
        ) : null}
      </div>
      <VideoTrashDialog
        {...trashDialog}
        onCloseAutoFocus={view.playing ? leaveFocusToPlayer : undefined}
      />
    </div>
  )
}

/** Shown when the address of the window holds no request that can be read. */
const DamagedAddress = () => {
  const { t } = useTranslation()
  return (
    <div className="flex h-screen flex-col bg-background text-foreground">
      <WindowBar playing={false} />
      <p className="m-auto p-6 text-muted-foreground text-sm" role="alert">
        {t('videos.folderFailed')}
      </p>
    </div>
  )
}

const watchHash = (notify: () => void) => {
  window.addEventListener('hashchange', notify)
  return () => window.removeEventListener('hashchange', notify)
}
const readHash = () => window.location.hash

const VideoWindow = () => {
  useSettings()
  const hash = useSyncExternalStore(watchHash, readHash)
  const request = useMemo(() => Option.getOrNull(videoWindowRequest(hash)), [hash])
  // The key makes a new request replace everything, such as the folder switch and the place in the gallery.
  return request ? <Videos key={hash} request={request} /> : <DamagedAddress />
}

/** Keeps messages above the controls of the player and the bar of a selection. */
const messageOffset = { bottom: 72 }

const watchFullscreen = (notify: () => void) => {
  document.addEventListener('fullscreenchange', notify)
  return () => document.removeEventListener('fullscreenchange', notify)
}
const readFullscreen = () => document.fullscreenElement

/** Full screen shows only its own element, so the messages go into it. */
const Messages = () => {
  const fullscreen = useSyncExternalStore(watchFullscreen, readFullscreen)
  return createPortal(
    // The mark tells the player that a click on a message is not one on the picture, which would pause.
    <div data-interactive ref={leaveFocus}>
      <Toaster mobileOffset={messageOffset} offset={messageOffset} richColors />
    </div>,
    fullscreen ?? document.body
  )
}

/**
 * The page has no frame of its own, so the title bar still closes and moves the window.
 *
 * The start page of the app has no place here, so only a reload is offered.
 */
const errorPage = (errorInfo: ErrorInfo) => (
  <div className="flex h-screen flex-col bg-background">
    <TitleBar platform={window.electron.process.platform} />
    <div className="min-h-0 flex-1">
      <ErrorPage errorInfo={errorInfo} />
    </div>
  </div>
)

/** The document of a video window: the gallery of a folder and the player over it. */
export const VideoWindowPage = () => {
  const { i18n } = useTranslation()
  return (
    <DirectionProvider direction={i18n.dir()}>
      <ErrorBoundary fallback={errorPage}>
        <ThemeProviderWithChildren attribute="class" defaultTheme="system" enableSystem>
          <ShapeProvider defaultShape="rounded">
            <VideoWindow />
            <Messages />
          </ShapeProvider>
        </ThemeProviderWithChildren>
      </ErrorBoundary>
    </DirectionProvider>
  )
}
