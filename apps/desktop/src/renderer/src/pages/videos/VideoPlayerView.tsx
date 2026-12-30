import * as DropdownMenuPrimitive from '@radix-ui/react-dropdown-menu'
import {
  Gesture,
  Hotkey,
  selectControls,
  useContainer,
  useContainerAttach,
  useMedia,
  usePlayer
} from '@videojs/react'
import * as Effect from 'effect/Effect'
import * as O from 'effect/Option'
import * as S from 'effect/Schema'
import {
  AppWindow,
  AudioLines,
  Check,
  ChevronLeft,
  ChevronRight,
  Copy,
  Ellipsis,
  ExternalLink,
  FileText,
  FolderOpen,
  LayoutGrid,
  type LucideIcon,
  Music,
  Plus,
  Repeat,
  Trash2,
  X
} from 'lucide-react'
import {
  type ComponentProps,
  type KeyboardEvent,
  type MouseEvent,
  type ReactNode,
  useCallback,
  useEffect,
  useRef,
  useState
} from 'react'
import { useTranslation } from 'react-i18next'
import { ClearVoiceStrength, defaultClearVoiceStrength } from '../../../../shared/ClearVoice.model'
import { TranscriptVideoJsPlayer } from '../../components/transcript/TranscriptVideoJsPlayer'
import { Button } from '../../components/ui/button'
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger
} from '../../components/ui/dropdown-menu'
import { useFullscreen } from '../../hooks/use-fullscreen'
import { usePlayerSound } from '../../hooks/use-player-sound'
import type { VideoActions } from '../../hooks/use-video-actions'
import type { VideoLibrary } from '../../hooks/use-video-library'
import { formatClock } from '../../lib/format-clock'
import { fileName, toLocalFileSrc } from '../../lib/LocalFiles.model'
import { DEFAULT_PLAYBACK_RATE } from '../../lib/transcript-playback'
import { cn } from '../../lib/utils'
import type { GalleryVideo } from '../../lib/VideoGallery.model'
import { videoPosition, withVideoPosition } from '../../lib/VideoPosition.model'
import { announceVideoPlaying } from '../../lib/video-playing'
import { PlayerSoundControl } from './PlayerSoundControl'

/** How the last video was played. The next one, and the next window, start the same way. */
const PlayerSettings = S.Struct({
  // Settings from before Clear voice have no answer.
  clearVoice: ClearVoiceStrength.pipe(
    S.withDecodingDefaultKey(Effect.succeed(defaultClearVoiceStrength))
  ),
  muted: S.Boolean,
  rate: S.Finite,
  // Settings from before the repeat button have no answer.
  repeat: S.Boolean.pipe(S.withDecodingDefaultKey(Effect.succeed(true))),
  volume: S.Finite.check(S.isBetween({ maximum: 1, minimum: 0 }))
})
type PlayerSettings = typeof PlayerSettings.Type

const SETTINGS_KEY = 'vidbee.videos.player'
/** Where the long videos were left. */
const POSITIONS_KEY = 'vidbee.videos.positions'
const DEFAULT_SETTINGS: PlayerSettings = {
  clearVoice: defaultClearVoiceStrength,
  muted: false,
  rate: DEFAULT_PLAYBACK_RATE,
  repeat: true,
  volume: 1
}
const decodeSettings = S.decodeUnknownOption(S.fromJsonString(PlayerSettings))
const isSameSettings = S.toEquivalence(PlayerSettings)

const readStored = (key: string): string | null => {
  try {
    return globalThis.localStorage.getItem(key)
  } catch {
    return null
  }
}

const writeStored = (key: string, text: string): void => {
  try {
    globalThis.localStorage.setItem(key, text)
  } catch {
    // Without storage the settings still hold until the window closes.
  }
}

const readSettings = (): PlayerSettings =>
  O.getOrElse(decodeSettings(readStored(SETTINGS_KEY)), () => DEFAULT_SETTINGS)

/** The sound that Electron can decode, next to plain PCM. Other sound stays silent without an error. */
const SOUND_CODECS: readonly string[] = ['aac', 'flac', 'mp3', 'opus', 'vorbis']

const isSilent = (codec: string): boolean =>
  !(SOUND_CODECS.includes(codec) || codec.startsWith('pcm_'))

const ARROW_SEEK_SECONDS = 5

/** Later than the end of any video. */
const PAST_THE_END = 1e7
/** Hides the clocks, which would show that time. */
const FINDING_LENGTH = 'data-finding-length'

/** In full screen the bar lies on the picture, where the skin shows its messages. */
const BELOW_BAR = '[&_.media-indicator]:top-14'

/** In a window the bar is in the row of the window buttons, above the picture. This leaves them free. */
const WINDOW_BAR = 'fixed end-[120px] top-1.5 h-8'
/** macOS has the window buttons at the left edge. */
const MAC_WINDOW_BAR = 'fixed end-0 top-1 h-8 pl-20'
/** In full screen the bar needs a dark veil to be read. It reaches further down than the buttons. */
const SCREEN_BAR =
  'absolute end-0 top-0 h-13 pb-3 before:pointer-events-none before:absolute before:inset-x-0 before:top-0 before:-z-10 before:h-22 before:bg-[linear-gradient(rgb(0_0_0/.78),rgb(0_0_0/.6)_40px,transparent)]'

/** The grey of a secondary button is lost on a dark note. */
const STAGE_BUTTON = 'bg-white/20 text-white hover:bg-white/30 focus-visible:ring-white'

/** Less important buttons are in the menu when the window has no room for them in the bar. */
const ROOMY = 'max-[520px]:hidden'
const IN_MENU = 'min-[520px]:hidden'

/** A button that switches something says so with white, because green is for a selection. */
const SWITCHED_ON = 'bg-white/20 text-white hover:bg-white/20'
const SWITCHED_OFF = 'text-white/60 hover:bg-white/10 hover:text-white/60'

/** The bar runs the other way in a language that is read from the right, and the arrows have to follow. */
const FLIPPED = 'rtl:[&_svg]:-scale-x-100'

/** Letters choose an entry in a menu, and a dialog answers its own keys. */
const LAYERS = '[role="menu"], [role="dialog"], [role="alertdialog"]'
/** The settings of the player. */
const SETTINGS_MENU = '.media-menu-content'
/** The skin calls this a dialog as well, but it holds nothing except a slider. */
const VOLUME = '.media-volume-popover'

const isInside = (target: EventTarget | null, selector: string): boolean =>
  target instanceof Element && target.closest(selector) !== null

const leaveFullscreen = async (): Promise<void> => {
  if (document.fullscreenElement) {
    // It can end on its own before this call. Then there is nothing left to do.
    await document.exitFullscreen().catch(() => undefined)
  }
}

/**
 * Give the focus back to the surface, because the keys need it there.
 *
 * It is lost with whatever goes away, such as a player, the popover of the volume, or a question or
 * a message, which are outside of the surface. A button that is switched off keeps the focus, but
 * also the keys that would press it.
 */
const keepFocus = (surface: HTMLElement): (() => void) => {
  const listening = new AbortController()
  const { signal } = listening
  let byPointer = false
  let timer = 0
  const takeLostFocus = (): void => {
    // On its way from one button to the next the focus is nowhere, just when a tooltip goes away.
    window.clearTimeout(timer)
    timer = window.setTimeout(() => {
      if (document.activeElement === document.body) {
        surface.focus()
      }
    })
  }
  const observer = new MutationObserver((changes) => {
    const switchedOff = changes.some(
      ({ target, type }) =>
        type === 'attributes' &&
        target === document.activeElement &&
        target instanceof Element &&
        surface.contains(target) &&
        target.getAttribute('aria-disabled') === 'true'
    )
    if (switchedOff) {
      surface.focus()
    }
    takeLostFocus()
  })
  observer.observe(document.body, {
    attributeFilter: ['aria-disabled'],
    childList: true,
    subtree: true
  })
  // The settings only hide when they close, and the browser takes the focus away after that.
  surface.addEventListener('focusout', takeLostFocus, { signal })
  window.addEventListener(
    'pointerdown',
    () => {
      byPointer = true
    },
    { capture: true, signal }
  )
  window.addEventListener(
    'keydown',
    ({ key }) => {
      byPointer &&= key === 'Escape'
    },
    { capture: true, signal }
  )
  // Escape in the settings gives the focus to their button. That helps the keyboard only. Their entries
  // that open a second page look like that button, but are inside.
  surface.addEventListener(
    'focusin',
    ({ relatedTarget, target }) => {
      if (
        byPointer &&
        isInside(relatedTarget, '[role="menu"]') &&
        isInside(target, '[aria-haspopup="menu"]') &&
        !isInside(target, '[role="menu"]')
      ) {
        surface.focus()
      }
    },
    { signal }
  )
  return () => {
    listening.abort()
    window.clearTimeout(timer)
    observer.disconnect()
  }
}

/**
 * A recording made by a browser does not say how long it is. Its end tells, and the time line needs it.
 * `whenKnown` runs when the length is known and the video is back where it was, or at once for another video.
 */
const findLength = (media: HTMLVideoElement, whenKnown: () => void): void => {
  if (media.duration !== Number.POSITIVE_INFINITY) {
    whenKnown()
    return
  }
  const start = media.currentTime
  const player = media.closest('.transcript-player')
  const goBack = (): void => {
    if (Number.isFinite(media.duration)) {
      media.removeEventListener('durationchange', goBack)
      media.addEventListener('seeked', () => player?.removeAttribute(FINDING_LENGTH), {
        once: true
      })
      media.currentTime = start
      whenKnown()
    }
  }
  player?.setAttribute(FINDING_LENGTH, '')
  media.addEventListener('durationchange', goBack)
  media.currentTime = PAST_THE_END
}

/** The place in a long video is stored this often while it plays, in milliseconds. */
const STORE_PLACE_MS = 1000

/**
 * Go on where a long video was left, and store its place from now on. The result is that place, or null.
 * A video that fails loses its place. It would go on right before a damaged part and fail there every time.
 */
const keepPlace = (media: HTMLVideoElement, path: string): number | null => {
  const place = videoPosition({ duration: media.duration, path, stored: readStored(POSITIONS_KEY) })
  if (place !== null) {
    media.currentTime = place
  }
  let storedAt = 0
  const store = ({ type }: Event): void => {
    const now = Date.now()
    if (type === 'timeupdate' && Math.abs(now - storedAt) < STORE_PLACE_MS) {
      return
    }
    storedAt = now
    const text = withVideoPosition({
      duration: media.duration,
      now,
      path,
      seconds: media.error ? 0 : media.currentTime,
      stored: readStored(POSITIONS_KEY)
    })
    if (text !== null) {
      writeStored(POSITIONS_KEY, text)
    }
  }
  // The player listens for errors too, and takes the video away before other listeners run. Capture runs first.
  for (const event of ['error', 'pause', 'seeked', 'timeupdate']) {
    media.addEventListener(event, store, { capture: true })
  }
  return place
}

const noop = (): void => undefined

/** One function for every video, because the player calls a new one again and would undo a pause. */
const startPlaying = (controls: { readonly play: () => void }): void => controls.play()

interface PlayerBridgeProps {
  /** Keep the controls on screen, as long as a menu of the bar is open. */
  readonly locked: boolean
  /** A long video goes on where it was left, at this second. */
  readonly onContinue: (seconds: number) => void
  readonly onControlsVisible: (visible: boolean) => void
  /** The element that plays, or null when it goes away. */
  readonly onMedia: (media: HTMLVideoElement | null) => void
  /** The file was opened, but Chromium found no picture in it. */
  readonly onNoPicture: () => void
  readonly path: string
  /** Start again at the end. */
  readonly repeat: boolean
  /** The file is known to have only sound. */
  readonly soundOnly: boolean
  /** The element that holds the bar and the player. */
  readonly surface: HTMLElement | null
}

/** Connects the player to the element around it, which outlives the player when the next video starts. */
const PlayerBridge = ({
  locked,
  onContinue,
  onControlsVisible,
  onMedia,
  onNoPicture,
  path,
  repeat,
  soundOnly,
  surface
}: PlayerBridgeProps): ReactNode => {
  const container = useContainer()
  const attachContainer = useContainerAttach()
  const controls = usePlayer(selectControls)
  const media = useMedia()
  const controlsVisible = controls?.controlsVisible ?? true
  const requestControlsLock = controls?.requestControlsLock

  // The skin offers its own element first. Full screen, keys and pointer have to cover the bar as well.
  useEffect(() => {
    if (surface && container !== surface) {
      attachContainer?.(surface)
    }
  }, [attachContainer, container, surface])

  useEffect(() => onControlsVisible(controlsVisible), [controlsVisible, onControlsVisible])
  useEffect(() => () => onControlsVisible(true), [onControlsVisible])

  useEffect(() => (locked ? requestControlsLock?.() : undefined), [locked, requestControlsLock])

  useEffect(() => {
    if (media instanceof HTMLVideoElement) {
      media.loop = repeat
    }
  }, [media, repeat])

  useEffect(() => {
    if (!(media instanceof HTMLVideoElement)) {
      return
    }
    onMedia(media)
    return () => onMedia(null)
  }, [media, onMedia])

  // The player starts before it knows the file. One that VidBeep cannot open never plays, so it says nothing. One
  // without a picture waits until it is known to be a sound file, because a notice replaces a broken video.
  useEffect(() => {
    if (!(media instanceof HTMLVideoElement)) {
      return
    }
    const announce = (): void => {
      const opened = media.readyState >= HTMLMediaElement.HAVE_METADATA
      if (!media.paused && opened && (media.videoWidth > 0 || soundOnly)) {
        announceVideoPlaying()
      }
    }
    announce()
    media.addEventListener('loadedmetadata', announce)
    media.addEventListener('play', announce)
    return () => {
      media.removeEventListener('loadedmetadata', announce)
      media.removeEventListener('play', announce)
    }
  }, [media, soundOnly])

  useEffect(() => {
    if (!(media instanceof HTMLVideoElement)) {
      return
    }
    const inspect = (): void => {
      if (media.videoWidth === 0) {
        onNoPicture()
      }
      findLength(media, () => {
        const place = keepPlace(media, path)
        if (place !== null) {
          onContinue(place)
        }
      })
    }
    if (media.readyState >= HTMLMediaElement.HAVE_METADATA) {
      inspect()
    } else {
      media.addEventListener('loadedmetadata', inspect, { once: true })
    }
    return () => {
      media.removeEventListener('loadedmetadata', inspect)
      // A removed video element keeps its decoder until it is collected. Loading nothing frees it now.
      if (!media.isConnected) {
        media.pause()
        media.replaceChildren()
        media.load()
      }
    }
  }, [media, onContinue, onNoPicture, path])

  return (
    <>
      <Hotkey action="seekStep" keys="ArrowLeft" value={-ARROW_SEEK_SECONDS} />
      <Hotkey action="seekStep" keys="ArrowRight" value={ARROW_SEEK_SECONDS} />
      {/* The skin seeks after a double click near the sides. That is made for fingers. */}
      <Gesture action="toggleFullscreen" pointer="mouse" region="left" type="doubletap" />
      <Gesture action="toggleFullscreen" pointer="mouse" region="right" type="doubletap" />
    </>
  )
}

interface VideoNoticeProps {
  readonly children?: ReactNode
  readonly detail?: string
  readonly title: string
}

/** Stands in for a video that cannot be shown. */
const VideoNotice = ({ children, detail, title }: VideoNoticeProps): ReactNode => (
  <div
    className="flex h-full w-full items-center justify-center p-6 text-center text-white"
    role="alert"
  >
    <div className="max-w-sm space-y-3">
      <p className="font-medium">{title}</p>
      {detail ? <p className="text-sm text-white/70">{detail}</p> : null}
      {children}
    </div>
  </div>
)

/** How long a note stays that closes by itself, in milliseconds. */
const NOTE_MS = 8000

interface PlayerNoteProps {
  readonly children: ReactNode
  /** Close the note after a while, but not under a pointer that moves, or under the keyboard. */
  readonly closesItself?: boolean
  readonly onClose: () => void
}

/** Says something about the video that plays, below the bar. */
const PlayerNote = ({ children, closesItself = false, onClose }: PlayerNoteProps): ReactNode => {
  const { t } = useTranslation()
  const note = useRef<HTMLDivElement>(null)
  /** The note may appear under a pointer that lies still. Nobody uses it then. */
  const pointed = useRef(false)
  useEffect(() => {
    if (!closesItself) {
      return
    }
    const timer = window.setInterval(() => {
      if (!(pointed.current || note.current?.contains(document.activeElement))) {
        onClose()
      }
      pointed.current = false
    }, NOTE_MS)
    return () => window.clearInterval(timer)
  }, [closesItself, onClose])
  return (
    <div
      className="pointer-events-auto flex max-w-full items-center gap-2 rounded-md bg-black/80 py-1.5 ps-3 pe-1.5 text-sm text-white"
      data-interactive
      onPointerMove={() => {
        pointed.current = true
      }}
      ref={note}
      role="status"
    >
      {children}
      <BarButton icon={X} label={t('downloadNotice.dismiss')} onClick={onClose} />
    </div>
  )
}

interface VideoStageProps {
  readonly children?: ReactNode
  readonly locked: boolean
  /** The file is not in its folder any more. */
  readonly missing: boolean
  readonly onControlsVisible: (visible: boolean) => void
  readonly onFailure: () => void
  readonly onMedia: (media: HTMLVideoElement | null) => void
  readonly onOpenDefault: () => void
  readonly onRate: (rate: number) => void
  readonly onShowInFolder: () => void
  readonly onVolume: (volume: Pick<PlayerSettings, 'muted' | 'volume'>) => void
  readonly path: string
  readonly settings: PlayerSettings
  readonly surface: HTMLElement | null
  readonly video: GalleryVideo | null
}

/** One video, or the reason why it cannot be shown. It is made anew for every path. `children` are more notes. */
const VideoStage = ({
  children,
  locked,
  missing,
  onControlsVisible,
  onFailure,
  onMedia,
  onOpenDefault,
  onRate,
  onShowInFolder,
  onVolume,
  path,
  settings,
  surface,
  video
}: VideoStageProps): ReactNode => {
  const { t } = useTranslation()
  // The player reports every change. Giving the changes back would pull the volume slider away from the pointer.
  const [start, setStart] = useState(settings)
  const [failed, setFailed] = useState(false)
  const [pictureless, setPictureless] = useState(false)
  const [silentClosed, setSilentClosed] = useState(false)
  /** The second at which the video went on, as long as the note about it is open. */
  const [continued, setContinued] = useState<number | null>(null)
  const closeContinued = useCallback(() => setContinued(null), [])
  const facts = video?.facts?._tag === 'Known' ? video.facts : null
  const unplayable = failed || (pictureless && facts !== null)
  const blocked = missing || video?.size === 0 || video?.facts?._tag === 'Denied'
  /** The file as the list knows it. */
  const file = blocked ? 'blocked' : video && `${video.mtimeMs} ${video.size}`
  /** The file as it was when the player opened it. It is unknown when a failure came before the list. */
  const [opened, setOpened] = useState<string | null>(null)
  /** The person came back to the window since the video gave way to a notice. */
  const [returned, setReturned] = useState(false)
  /** Another number makes another player. The old one would go on with the file that it has opened. */
  const [attempt, setAttempt] = useState(0)
  useEffect(() => {
    if (!unplayable) {
      return
    }
    const comeBack = () => setReturned(true)
    window.addEventListener('focus', comeBack)
    return () => window.removeEventListener('focus', comeBack)
  }, [unplayable])
  // Nobody can hold the volume slider while there is no player, and the next one starts with these.
  if (unplayable && start !== settings) {
    setStart(settings)
  }
  const seen = file ?? (failed ? 'unknown' : null)
  if (opened === null && seen !== null) {
    setOpened(seen)
  } else if (unplayable && file !== null && file !== opened) {
    if (blocked) {
      setOpened(file)
    } else if (opened === 'blocked' || opened === 'unknown' || returned || !failed) {
      // A failure reads the list again. Without the return, a file that still grows would be tried all the time.
      setFailed(false)
      setPictureless(false)
      setContinued(null)
      setOpened(file)
      setReturned(false)
      setAttempt(attempt + 1)
    }
  }
  /** The last answer about the content. The player goes on with a file that is gone or locked now. */
  const [measured, setMeasured] = useState<'Known' | 'Unreadable' | null>(null)
  const answer = video?.facts?._tag ?? null
  if (answer !== null && answer !== 'Denied' && answer !== measured) {
    setMeasured(answer)
  }
  // The measurement knows videos only, so a file that plays without a picture is a sound file.
  const soundOnly = pictureless && measured === 'Unreadable'
  const handleNoPicture = useCallback(() => setPictureless(true), [])
  const silentCodec = facts?.audioCodec && isSilent(facts.audioCodec) ? facts.audioCodec : null

  const startOver = (): void => {
    const media = surface?.querySelector('video')
    if (media) {
      media.currentTime = 0
      media.play().catch(() => undefined)
    }
    closeContinued()
  }

  const openDefault = (
    <Button
      className={STAGE_BUTTON}
      disabled={!video}
      onClick={onOpenDefault}
      size="sm"
      variant="secondary"
    >
      {t('videos.actions.openDefault')}
    </Button>
  )

  if (unplayable && missing) {
    return <VideoNotice title={t('videos.player.missing')} />
  }
  if (unplayable) {
    // No other player can open these either.
    const denied = video?.facts?._tag === 'Denied' ? t('videos.player.denied') : null
    const problem = video?.size === 0 ? t('videos.player.empty') : denied
    return (
      <VideoNotice
        detail={problem ? undefined : t('videos.player.unsupportedDetail')}
        title={problem ?? t('videos.player.unsupported')}
      >
        <div className="flex flex-wrap justify-center gap-2">
          {problem ? null : openDefault}
          <Button
            className={STAGE_BUTTON}
            disabled={!video}
            onClick={onShowInFolder}
            size="sm"
            variant="secondary"
          >
            {t('videos.actions.showInFolder')}
          </Button>
        </div>
      </VideoNotice>
    )
  }
  return (
    <>
      <TranscriptVideoJsPlayer
        bridge={
          <PlayerBridge
            locked={locked}
            onContinue={setContinued}
            onControlsVisible={onControlsVisible}
            onMedia={onMedia}
            onNoPicture={handleNoPicture}
            path={path}
            repeat={settings.repeat}
            soundOnly={soundOnly}
            surface={surface}
          />
        }
        captionsSrc={null}
        fill
        isAudio={false}
        key={attempt}
        onControlsReady={startPlaying}
        onPlaybackFailed={(unplayed) => {
          if (unplayed) {
            setFailed(true)
            onFailure()
          }
        }}
        onPlaybackRate={onRate}
        onSeekReady={noop}
        onTime={noop}
        onVolume={onVolume}
        playbackRate={start.rate}
        src={toLocalFileSrc(path)}
        title={fileName(path)}
        volumeState={start}
      />
      {soundOnly ? (
        <Music
          aria-hidden="true"
          className="pointer-events-none absolute inset-x-0 top-1/4 mx-auto size-16 text-white/40"
        />
      ) : null}
      <div className="pointer-events-none absolute inset-x-0 in-[:fullscreen]:top-25 top-14 z-10 flex flex-col items-center gap-2 px-2">
        {continued === null ? null : (
          <PlayerNote closesItself onClose={closeContinued}>
            <span>{t('videos.player.continued', { time: formatClock(continued) })}</span>
            <Button className={STAGE_BUTTON} onClick={startOver} size="sm" variant="secondary">
              {t('videos.player.startOver')}
            </Button>
          </PlayerNote>
        )}
        {silentCodec && !silentClosed ? (
          <PlayerNote onClose={() => setSilentClosed(true)}>
            <span>{t('videos.player.silent', { codec: silentCodec.toUpperCase() })}</span>
            {openDefault}
          </PlayerNote>
        ) : null}
        {children}
      </div>
    </>
  )
}

interface BarButtonProps extends Omit<ComponentProps<typeof Button>, 'children' | 'title'> {
  readonly icon: LucideIcon
  readonly label: string
  /** Write the label next to the icon while the window is wide enough. */
  readonly labelled?: boolean
}

/** A quiet button for use on the picture. */
const BarButton = ({
  className,
  icon: Icon,
  label,
  labelled = false,
  ...props
}: BarButtonProps): ReactNode => (
  <Button
    className={cn(
      'no-drag h-8 shrink-0 gap-1.5 px-2 text-white/80 hover:bg-white/15 hover:text-white focus-visible:ring-white',
      className
    )}
    size="sm"
    title={label}
    variant="ghost"
    {...props}
  >
    <Icon aria-hidden="true" />
    <span className={labelled ? 'max-[900px]:sr-only' : 'sr-only'}>{label}</span>
  </Button>
)

export interface VideoPlayerViewProps {
  readonly actions: VideoActions
  readonly library: VideoLibrary
  /** Esc goes back to the gallery. Null when this window never showed one, so Esc does nothing. */
  readonly onBack: (() => void) | null
  /** Show the gallery of the folder. */
  readonly onFolder: () => void
  /** Play another video of `order`. */
  readonly onPlay: (path: string) => void
  /** Paths to step through. It is empty until the folder was read. */
  readonly order: readonly string[]
  /** The video that plays. It may be missing in `library` while the folder is being read. */
  readonly path: string
}

/** One video over the whole window, with the way to the next one and to its folder. */
export const VideoPlayerView = ({
  actions,
  library,
  onBack,
  onFolder,
  onPlay,
  order,
  path
}: VideoPlayerViewProps): ReactNode => {
  const { i18n, t } = useTranslation()
  const [surface, setSurface] = useState<HTMLElement | null>(null)
  const [menuLayer, setMenuLayer] = useState<HTMLDivElement | null>(null)
  const [menuOpen, setMenuOpen] = useState(false)
  const [soundOpen, setSoundOpen] = useState(false)
  const [media, setMedia] = useState<HTMLVideoElement | null>(null)
  const [controlsVisible, setControlsVisible] = useState(true)
  const fullscreen = useFullscreen() !== null
  const [settings, setSettings] = useState(readSettings)
  const latest = useRef(settings)
  /** Store only what changed. Another window may have stored another choice since this one was opened. */
  const change = useCallback((part: Partial<PlayerSettings>) => {
    const changed = { ...latest.current, ...part }
    // The player reports the volume of every video that starts.
    if (!isSameSettings(changed, latest.current)) {
      latest.current = changed
      setSettings(changed)
      writeStored(SETTINGS_KEY, JSON.stringify({ ...readSettings(), ...part }))
    }
  }, [])
  const sound = usePlayerSound(media, settings.clearVoice)
  const soundLabel = t(sound.mode ? `videos.${sound.mode}.isOn` : 'videos.closeUp.both')
  const handleRate = useCallback((rate: number) => change({ rate }), [change])
  const handleVolume = useCallback(
    ({ muted, volume }: Pick<PlayerSettings, 'muted' | 'volume'>) => change({ muted, volume }),
    [change]
  )
  useEffect(() => {
    surface?.focus()
    return surface ? keepFocus(surface) : undefined
  }, [surface])

  const video = library.videos.find((item) => item.path === path) ?? null
  const facts = video?.facts?._tag === 'Known' ? video.facts : null
  /** Nothing can be changed in a video that is known to have no sound here. */
  const hasSound = facts === null || (facts.audioCodec !== null && !isSilent(facts.audioCodec))
  // The facts can arrive while the panel is open. It goes away then, and must not come back with the next video.
  if (soundOpen && !hasSound) {
    setSoundOpen(false)
  }
  const name = fileName(path)
  const index = order.indexOf(path)
  const position =
    index < 0 ? null : t('videos.player.position', { index: index + 1, total: order.length })
  const previous = index > 0 ? order[index - 1] : undefined
  const next = index < 0 ? undefined : order[index + 1]
  // A list that was cut off proves nothing about a file that is not in it, unless somebody looked for the file.
  const isComplete = library.status === 'ready' && !library.truncated
  const missing = !video && (library.status === 'failed' || isComplete || library.gone === path)

  /** Run an action that shows something outside of this element. Full screen would cover it. */
  const leaveFor = async (run: (video: GalleryVideo) => void): Promise<void> => {
    if (video) {
      await leaveFullscreen()
      run(video)
    }
  }
  /** The same for an action after which something else may play. Two sounds at once help nobody. */
  const playElsewhere = (run: (video: GalleryVideo) => void): void => {
    surface?.querySelector('video')?.pause()
    void leaveFor(run)
  }
  const askToTrash = (): void => {
    void leaveFor((gone) => void actions.trash([gone]))
  }
  const toggleRepeat = (): void => change({ repeat: !settings.repeat })
  const transcript = video?.library?.transcript
    ? {
        label: t('videos.actions.openTranscript'),
        run: () => playElsewhere(actions.openTranscript)
      }
    : {
        label: t('transcript.transcribe'),
        run: () => void leaveFor((item) => actions.transcribe([item]))
      }
  const addToLibrary = (): void => {
    if (video) {
      actions.addToLibrary(video)
    }
  }

  /** Space pauses, also after a click on a button or a slider. Those keep the focus for the keyboard only. */
  const handleClick = (event: MouseEvent<HTMLElement>): void => {
    const byPointer = event.detail > 0
    if (byPointer && !isInside(event.target, LAYERS)) {
      surface?.focus()
    }
  }
  const toggleFullscreen = (): void => {
    if (document.fullscreenElement) {
      void leaveFullscreen()
      return
    }
    // Without full screen the window stays as it is.
    surface?.requestFullscreen().catch(() => undefined)
  }
  /** A notice takes the place of the player, which handles its own keys and clicks. */
  const showsNotice = (): boolean => surface?.querySelector('video') === null
  const handleDoubleClick = (event: MouseEvent<HTMLElement>): void => {
    if (showsNotice() && !isInside(event.target, '[data-interactive], button')) {
      toggleFullscreen()
    }
  }
  const handleEscape = (): void => {
    if (document.fullscreenElement) {
      void leaveFullscreen()
      return
    }
    onBack?.()
  }
  const togglePlaying = (): void => {
    const media = surface?.querySelector('video')
    if (media?.paused) {
      media.play().catch(() => undefined)
      return
    }
    media?.pause()
  }
  const isTurning = useRef(false)
  /**
   * In a language that is read from the right the settings of the player turn their arrows around, but not the keys.
   * There the other key goes on in place of the one that was pressed.
   */
  const turnMenuKeys = (event: KeyboardEvent<HTMLElement>): void => {
    const { key, target } = event
    const isSideways = key === 'ArrowLeft' || key === 'ArrowRight'
    if (
      isTurning.current ||
      !isSideways ||
      i18n.dir() !== 'rtl' ||
      !isInside(target, SETTINGS_MENU)
    ) {
      return
    }
    event.preventDefault()
    event.stopPropagation()
    isTurning.current = true
    target.dispatchEvent(
      new globalThis.KeyboardEvent('keydown', {
        bubbles: true,
        cancelable: true,
        key: key === 'ArrowLeft' ? 'ArrowRight' : 'ArrowLeft'
      })
    )
    isTurning.current = false
  }
  /**
   * The player itself handles pause, seeking, volume, mute and full screen. It leaves out Space on a slider.
   */
  const handleKeyDown = (event: KeyboardEvent<HTMLElement>): void => {
    if (
      event.defaultPrevented ||
      event.repeat ||
      event.altKey ||
      event.ctrlKey ||
      event.metaKey ||
      event.shiftKey ||
      (isInside(event.target, LAYERS) && !isInside(event.target, VOLUME))
    ) {
      return
    }
    switch (event.key) {
      case ' ':
        if (!isInside(event.target, '[role="slider"]')) {
          return
        }
        togglePlaying()
        break
      case 'Delete':
        askToTrash()
        break
      case 'Escape':
        // The player closes the volume by itself, and one key closes one thing.
        if (surface?.querySelector(VOLUME)) {
          return
        }
        handleEscape()
        break
      case 'f':
      case 'F':
        if (!showsNotice()) {
          return
        }
        toggleFullscreen()
        break
      case 'n':
      case 'N':
      case 'PageDown':
        if (next) {
          onPlay(next)
        }
        break
      case 'p':
      case 'P':
      case 'PageUp':
        if (previous) {
          onPlay(previous)
        }
        break
      default:
        return
    }
    event.preventDefault()
  }

  const windowBar = window.electron.process.platform === 'darwin' ? MAC_WINDOW_BAR : WINDOW_BAR

  return (
    <section
      aria-label={name}
      className={cn(
        // The shared focus style rounds what has the focus. The picture reaches into the corners.
        // The picture is dark in every theme, and so are the menus over it.
        'dark relative h-full min-h-0 w-full overflow-hidden rounded-none bg-black text-foreground outline-none',
        fullscreen && BELOW_BAR
      )}
      onClick={handleClick}
      onDoubleClick={handleDoubleClick}
      onKeyDown={handleKeyDown}
      onKeyDownCapture={turnMenuKeys}
      ref={setSurface}
      tabIndex={-1}
    >
      <VideoStage
        key={path}
        locked={menuOpen || soundOpen}
        missing={missing}
        onControlsVisible={setControlsVisible}
        onFailure={() => library.refresh(path)}
        onMedia={setMedia}
        onOpenDefault={() => playElsewhere(actions.openDefault)}
        onRate={handleRate}
        onShowInFolder={() => void leaveFor(actions.showInFolder)}
        onVolume={handleVolume}
        path={path}
        settings={settings}
        surface={surface}
        video={video}
      >
        {sound.problem && !soundOpen ? (
          <PlayerNote onClose={sound.dismiss}>
            <span>{t(`videos.clearVoice.problem.${sound.problem}`)}</span>
          </PlayerNote>
        ) : null}
      </VideoStage>
      <div
        className={cn(
          // Nothing of the bar may ever cover the window buttons beside it.
          'start-0 z-10 flex items-center gap-1 overflow-x-clip px-2 text-white transition-opacity ease-[cubic-bezier(0,0,0.2,1)] motion-reduce:transition-none',
          fullscreen ? SCREEN_BAR : windowBar,
          controlsVisible ? 'duration-100' : 'duration-300 has-[:focus-visible]:opacity-100',
          // The keyboard still reaches the buttons of a hidden bar, so the one that has the focus shows it.
          !controlsVisible &&
            fullscreen &&
            'pointer-events-none opacity-0 has-[:focus-visible]:pointer-events-auto',
          // The row of a window moves the window, so a pointer in it would not bring a hidden bar back.
          !(controlsVisible || fullscreen) && 'opacity-50 hover:opacity-100'
        )}
        data-interactive
        data-visible={controlsVisible}
      >
        <BarButton
          icon={LayoutGrid}
          label={t('videos.player.folder')}
          labelled
          onClick={onFolder}
        />
        <BarButton
          className={FLIPPED}
          disabled={!previous}
          icon={ChevronLeft}
          label={t('videos.player.previous')}
          onClick={() => previous && onPlay(previous)}
        />
        {position ? (
          <span className="shrink-0 text-white/80 text-xs tabular-nums max-[600px]:hidden">
            {position}
          </span>
        ) : null}
        <BarButton
          className={FLIPPED}
          disabled={!next}
          icon={ChevronRight}
          label={t('videos.player.next')}
          onClick={() => next && onPlay(next)}
        />
        {/* After the buttons, which would move with the length of every name. */}
        <span
          className="no-drag min-w-0 truncate px-1 font-semibold text-sm"
          dir="auto"
          title={name}
        >
          {name}
        </span>
        {/* The row of a window moves the window, so a long name leaves a part of it free. */}
        <span className="min-w-4 flex-1 min-[400px]:min-w-16" />
        {hasSound ? (
          <PlayerSoundControl
            container={menuLayer}
            onOpenChange={setSoundOpen}
            onStrength={(strength) => change({ clearVoice: strength })}
            open={soundOpen}
            sound={sound}
            strength={settings.clearVoice}
            trigger={
              <BarButton
                className={cn(ROOMY, sound.mode ? SWITCHED_ON : SWITCHED_OFF)}
                icon={AudioLines}
                label={soundLabel}
              />
            }
          />
        ) : null}
        <BarButton
          aria-pressed={settings.repeat}
          className={cn(ROOMY, settings.repeat ? SWITCHED_ON : SWITCHED_OFF)}
          icon={Repeat}
          label={t('videos.player.repeat')}
          onClick={toggleRepeat}
        />
        <BarButton
          className={ROOMY}
          disabled={!video}
          icon={FileText}
          label={transcript.label}
          labelled
          onClick={transcript.run}
        />
        {video?.library ? (
          <span
            className={cn(
              ROOMY,
              'no-drag flex shrink-0 items-center gap-1.5 px-2 text-white/80 text-xs'
            )}
            title={t('videos.actions.inLibrary')}
          >
            <Check aria-hidden="true" className="size-4" />
            <span className="max-[900px]:sr-only">{t('videos.actions.inLibrary')}</span>
          </span>
        ) : (
          <BarButton
            className={ROOMY}
            disabled={!video}
            icon={Plus}
            label={t('videos.actions.addToLibrary')}
            labelled
            onClick={addToLibrary}
          />
        )}
        <DropdownMenu onOpenChange={setMenuOpen} open={menuOpen}>
          <DropdownMenuTrigger asChild disabled={!video}>
            <BarButton icon={Ellipsis} label={t('videos.tile.more', { name })} />
          </DropdownMenuTrigger>
          {/* The shared menu opens in the page body, which full screen does not show. */}
          <DropdownMenuPrimitive.Portal container={menuLayer}>
            <DropdownMenuPrimitive.Content
              align="end"
              className="data-[state=open]:fade-in-0 data-[state=open]:zoom-in-95 data-[side=bottom]:slide-in-from-top-2 z-50 max-h-(--radix-dropdown-menu-content-available-height) min-w-52 origin-(--radix-dropdown-menu-content-transform-origin) overflow-y-auto overflow-x-hidden overscroll-contain rounded-md border bg-popover p-1 text-popover-foreground shadow-md data-[state=open]:animate-in motion-reduce:data-[state=open]:animate-none"
              data-slot="dropdown-menu-content"
              // Not the button gets the focus back, but the player, unless a question already has it.
              onCloseAutoFocus={(event) => event.preventDefault()}
              // Keys of the menu are not keys of the player around it.
              onKeyDown={(event) => event.stopPropagation()}
              sideOffset={4}
            >
              <DropdownMenuPrimitive.Group className={IN_MENU}>
                {hasSound ? (
                  <DropdownMenuItem onSelect={() => setSoundOpen(true)}>
                    <AudioLines />
                    {soundLabel}
                  </DropdownMenuItem>
                ) : null}
                <DropdownMenuCheckboxItem checked={settings.repeat} onCheckedChange={toggleRepeat}>
                  {t('videos.player.repeat')}
                </DropdownMenuCheckboxItem>
                <DropdownMenuItem onSelect={transcript.run}>
                  <FileText />
                  {transcript.label}
                </DropdownMenuItem>
                <DropdownMenuItem disabled={Boolean(video?.library)} onSelect={addToLibrary}>
                  {video?.library ? <Check /> : <Plus />}
                  {t(video?.library ? 'videos.actions.inLibrary' : 'videos.actions.addToLibrary')}
                </DropdownMenuItem>
                <DropdownMenuSeparator />
              </DropdownMenuPrimitive.Group>
              {video?.library?.transcript ? (
                <DropdownMenuItem onSelect={() => actions.saveTranscript(video)}>
                  <FileText />
                  {t('videos.actions.saveTranscript')}
                </DropdownMenuItem>
              ) : null}
              <DropdownMenuItem onSelect={() => playElsewhere(actions.playInNewWindow)}>
                <AppWindow />
                {t('videos.actions.playNewWindow')}
              </DropdownMenuItem>
              <DropdownMenuSeparator />
              <DropdownMenuItem onSelect={() => void leaveFor(actions.showInFolder)}>
                <FolderOpen />
                {t('videos.actions.showInFolder')}
              </DropdownMenuItem>
              <DropdownMenuItem onSelect={() => playElsewhere(actions.openDefault)}>
                <ExternalLink />
                {t('videos.actions.openDefault')}
              </DropdownMenuItem>
              <DropdownMenuItem onSelect={() => video && actions.copyPath(video)}>
                <Copy />
                {t('videos.actions.copyPath')}
              </DropdownMenuItem>
              <DropdownMenuSeparator />
              <DropdownMenuItem onSelect={askToTrash} variant="destructive">
                <Trash2 />
                {t('videos.actions.trash')}
              </DropdownMenuItem>
            </DropdownMenuPrimitive.Content>
          </DropdownMenuPrimitive.Portal>
        </DropdownMenu>
      </div>
      <span aria-live="polite" className="sr-only">
        {position ? `${name}, ${position}` : name}
      </span>
      <div ref={setMenuLayer} />
    </section>
  )
}
