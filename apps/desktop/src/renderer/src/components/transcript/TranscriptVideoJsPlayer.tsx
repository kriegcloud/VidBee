import { TranscriptAudioEqualizer } from '@renderer/components/transcript/TranscriptAudioEqualizer'
import { TranscriptAudioStage } from '@renderer/components/transcript/TranscriptAudioStage'
import { TranscriptPlayerNotice } from '@renderer/components/transcript/TranscriptPlayerNotice'
import { RemoteImage } from '@renderer/components/ui/remote-image'
import { formatPlayerClock } from '@renderer/lib/format-clock'
import { mediaMimeType } from '@renderer/lib/local-file-src'
import { clampPlaybackRate, DEFAULT_PLAYBACK_RATE } from '@renderer/lib/transcript-playback'
import {
  DEFAULT_VIDEO_ASPECT_RATIO,
  readVideoAspectRatio,
  transcriptPlayerAspectStyle
} from '@renderer/lib/transcript-player-frame'
import { cn } from '@renderer/lib/utils'
import type {
  TranscriptPlaybackVolume,
  TranscriptPlayerControls
} from '@renderer/store/transcript-playback'
import { useMedia } from '@videojs/react'
import { Audio, AudioPlayer, AudioSkin, usePlayer as useAudioPlayer } from '@videojs/react/audio'
import { I18nProvider } from '@videojs/react/i18n'
import { usePlayer as useVideoPlayer, Video, VideoPlayer, VideoSkin } from '@videojs/react/video'
import type { ReactNode } from 'react'
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { useTranslation } from 'react-i18next'
import {
  readMediaElementError,
  readPlayerClock,
  readPlayerError,
  seekPlayer
} from './TranscriptVideoJsPlayer.model.js'
import '@videojs/react/audio/skin.css'
import '@videojs/react/video/skin.css'
import './transcript-player.css'

const PLAYER_HOST_CLASS = 'transcript-player-host flex w-full justify-center'
const DEFAULT_MEDIA_VOLUME: TranscriptPlaybackVolume = { muted: false, volume: 1 }
type MediaControls = Omit<TranscriptPlayerControls, 'seek'>

/**
 * Layout chrome for the in-page transcript player.
 *
 * @category models
 * @since 0.0.0
 */
export type TranscriptPlayerChrome = 'full' | 'mini'

interface TranscriptPlayerFrameProps {
  aspectRatio?: number
  children: ReactNode
  chrome?: TranscriptPlayerChrome
  fill?: boolean
  relative?: boolean
  variant?: 'audio' | 'video'
}

const createMediaHost = (): HTMLElement => {
  const host = document.createElement('div')
  host.className = 'contents'
  return host
}

/**
 * Place the media host in the current chrome before the browser notices that it left the document.
 */
function MediaSlot({ host }: { host: HTMLElement }): ReactNode {
  const slotRef = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    slotRef.current?.appendChild(host)
  }, [host])
  return <div className="contents" ref={slotRef} />
}

/**
 * Keep one media element while the chrome around it changes.
 *
 * The packaged skins cannot turn their controls off, so the mini preview renders without a skin.
 * As a child of the skin, the media element would remount and playback would start again.
 */
function PersistentMedia({
  children,
  media
}: {
  children: (slot: ReactNode) => ReactNode
  media: ReactNode
}): ReactNode {
  const [host] = useState(createMediaHost)
  return (
    <>
      {createPortal(media, host)}
      {children(<MediaSlot host={host} />)}
    </>
  )
}

/**
 * Size the video window to the source aspect ratio, or a listening card for audio.
 */
function TranscriptPlayerFrame({
  aspectRatio = DEFAULT_VIDEO_ASPECT_RATIO,
  children,
  chrome = 'full',
  fill = false,
  relative = false,
  variant = 'video'
}: TranscriptPlayerFrameProps): ReactNode {
  const isAudio = variant === 'audio'
  const isMini = chrome === 'mini'
  const fits = !(isMini || isAudio || fill)
  return (
    <div
      className={cn(
        PLAYER_HOST_CLASS,
        isMini || fill
          ? 'h-full min-h-0 overflow-hidden'
          : isAudio
            ? 'h-full min-h-0'
            : 'max-h-full min-h-0 overflow-hidden'
      )}
    >
      <div
        className={cn(
          'transcript-player',
          isMini && 'transcript-player--mini h-full min-h-0 w-full overflow-hidden bg-black',
          !isMini && isAudio && 'transcript-player--audio flex h-full min-h-0 w-full flex-col',
          fits && 'transcript-player--fit min-h-0 bg-black',
          fill && 'transcript-player--fill h-full min-h-0 w-full bg-black',
          relative && 'relative'
        )}
        style={fits ? transcriptPlayerAspectStyle(aspectRatio) : undefined}
      >
        {/* The names of the player controls follow the language of the document. */}
        <I18nProvider>{children}</I18nProvider>
      </div>
    </div>
  )
}

interface TranscriptVideoJsPlayerProps {
  /** Parts of the caller that use the Video.js hooks of a video. They come first, so their keys and gestures win. */
  bridge?: ReactNode
  captionsSrc: string | null
  chrome?: TranscriptPlayerChrome
  currentSpeakerName?: string | null
  currentSpeakerSortIndex?: number | null
  /** Take the whole space of the caller. The picture keeps its shape inside, so nothing moves when it is known. */
  fill?: boolean
  isAudio: boolean
  onAspectRatio?: (ratio: number) => void
  onControlsReady?: (controls: MediaControls) => void
  onEnded?: () => void
  /** Called with true when the file itself cannot be played, so that a caller can show its own notice, and with false after that. */
  onPlaybackFailed?: (failed: boolean) => void
  onPlaybackRate?: (rate: number) => void
  onPlaying?: (playing: boolean) => void
  onRetryPrepare?: () => void
  onSeekReady: (seek: (seconds: number) => void) => void
  onTime: (currentTime: number, duration: number) => void
  onVolume?: (state: TranscriptPlaybackVolume) => void
  playbackRate?: number
  prepareError?: string | null
  preparing?: boolean
  src: string | null
  subtitle?: string | null
  thumbnail?: string | null
  title: string
  volumeState?: TranscriptPlaybackVolume
}

interface PlayerClockBridgeProps {
  onSeekReady: (seek: (seconds: number) => void) => void
  onTime: (currentTime: number, duration: number) => void
}

interface PlayerClockState {
  currentTime: number
  duration: number
  seek?: (time: number) => unknown
}

/**
 * Render a hidden clock for screen readers.
 */
function TranscriptClock({
  currentTime,
  duration
}: {
  currentTime: number
  duration: number
}): ReactNode {
  return (
    <span className="transcript-clock sr-only">
      {formatPlayerClock(currentTime)}
      {Number.isFinite(duration) ? ` / ${formatPlayerClock(duration)}` : null}
    </span>
  )
}

/**
 * Load a file again that failed before React had put the player on the page. Nothing heard that
 * failure, and it leaves no error on the media element.
 */
const repeatUnheardFailure = (media: unknown): (() => void) | undefined => {
  const node = media as HTMLMediaElement | null
  if (!node) {
    return
  }
  // A good file is in this state too, but only until the current task ends.
  const timer = window.setTimeout(() => {
    if (node.networkState === node.NETWORK_NO_SOURCE) {
      node.load()
    }
  })
  return () => window.clearTimeout(timer)
}

/**
 * Report Video.js playback failures so the transcript page can show its own copy.
 */
function VideoErrorBridge({ onError }: { onError: (message: string | null) => void }): ReactNode {
  const message = useVideoPlayer(readPlayerError)
  const media = useMedia()
  useEffect(() => repeatUnheardFailure(media), [media])
  useEffect(() => {
    const report = (): void => {
      onError(message ?? readMediaElementError(media))
    }
    report()
    if (!media || typeof media !== 'object' || !('addEventListener' in media)) {
      return
    }
    const node = media as HTMLMediaElement
    node.addEventListener('error', report)
    return () => {
      node.removeEventListener('error', report)
    }
  }, [media, message, onError])
  return null
}

/**
 * Report audio playback failures so the transcript page can show its own copy.
 */
function AudioErrorBridge({ onError }: { onError: (message: string | null) => void }): ReactNode {
  const message = useAudioPlayer(readPlayerError)
  const media = useMedia()
  useEffect(() => repeatUnheardFailure(media), [media])
  useEffect(() => {
    const report = (): void => {
      onError(message ?? readMediaElementError(media))
    }
    report()
    if (!media || typeof media !== 'object' || !('addEventListener' in media)) {
      return
    }
    const node = media as HTMLMediaElement
    node.addEventListener('error', report)
    return () => {
      node.removeEventListener('error', report)
    }
  }, [media, message, onError])
  return null
}

/**
 * Push native media seek/time events into the transcript clock.
 */
const bindMediaClock = (
  media: unknown,
  onTime: (currentTime: number, duration: number) => void
): (() => void) | undefined => {
  if (!media || typeof media !== 'object' || !('addEventListener' in media)) {
    return
  }
  const node = media as HTMLMediaElement
  const report = (): void => {
    const nextDuration = Number.isFinite(node.duration) ? node.duration : 0
    onTime(node.currentTime, nextDuration)
  }
  node.addEventListener('seeked', report)
  node.addEventListener('timeupdate', report)
  return () => {
    node.removeEventListener('seeked', report)
    node.removeEventListener('timeupdate', report)
  }
}

/**
 * Sync the video store clock into the transcript list.
 */
function VideoClockBridge({ onSeekReady, onTime }: PlayerClockBridgeProps): ReactNode {
  const { currentTime, duration } = useVideoPlayer(readPlayerClock)
  const store = useVideoPlayer() as unknown as PlayerClockState
  const media = useMedia()
  useEffect(() => {
    onSeekReady((seconds: number) => {
      seekPlayer(store, media, seconds)
    })
  }, [media, onSeekReady, store])

  useEffect(() => {
    onTime(currentTime, duration)
  }, [currentTime, duration, onTime])

  useEffect(() => bindMediaClock(media, onTime), [media, onTime])
  return <TranscriptClock currentTime={currentTime} duration={duration} />
}

/**
 * Keep the video window matched to the source width÷height.
 */
function VideoAspectBridge({
  onAspectRatio
}: {
  onAspectRatio: (ratio: number) => void
}): ReactNode {
  const media = useMedia()
  useEffect(() => {
    if (!media || typeof media !== 'object' || !('addEventListener' in media)) {
      return
    }
    const node = media as HTMLVideoElement
    const report = (): void => {
      const ratio = readVideoAspectRatio(node)
      if (ratio) {
        onAspectRatio(ratio)
      }
    }
    report()
    node.addEventListener('loadeddata', report)
    node.addEventListener('loadedmetadata', report)
    node.addEventListener('resize', report)
    return () => {
      node.removeEventListener('loadeddata', report)
      node.removeEventListener('loadedmetadata', report)
      node.removeEventListener('resize', report)
    }
  }, [media, onAspectRatio])

  return null
}

/**
 * Sync the audio store clock into the transcript list.
 */
function AudioClockBridge({ onSeekReady, onTime }: PlayerClockBridgeProps): ReactNode {
  const { currentTime, duration } = useAudioPlayer(readPlayerClock)
  const store = useAudioPlayer() as unknown as PlayerClockState
  const media = useMedia()
  useEffect(() => {
    onSeekReady((seconds: number) => {
      seekPlayer(store, media, seconds)
    })
  }, [media, onSeekReady, store])

  useEffect(() => {
    onTime(currentTime, duration)
  }, [currentTime, duration, onTime])

  useEffect(() => bindMediaClock(media, onTime), [media, onTime])
  return <TranscriptClock currentTime={currentTime} duration={duration} />
}

/**
 * Report whether a media element is currently playing.
 */
const bindMediaPlaying = (
  media: unknown,
  onPlaying: (playing: boolean) => void
): (() => void) | undefined => {
  if (!media || typeof media !== 'object' || !('addEventListener' in media)) {
    onPlaying(false)
    return
  }
  const node = media as HTMLMediaElement
  const report = (): void => {
    onPlaying(!node.paused)
  }
  report()
  node.addEventListener('ended', report)
  node.addEventListener('pause', report)
  node.addEventListener('play', report)
  return () => {
    node.removeEventListener('ended', report)
    node.removeEventListener('pause', report)
    node.removeEventListener('play', report)
  }
}

/**
 * Expose play/pause on the live media element.
 */
const bindMediaControls = (
  media: unknown,
  onControlsReady: (controls: MediaControls) => void
): void => {
  if (!media || typeof media !== 'object' || !('play' in media) || !('pause' in media)) {
    return
  }
  const node = media as HTMLMediaElement
  const play = (): void => {
    void node.play()?.catch(() => undefined)
  }
  const pause = (): void => {
    node.pause()
  }
  onControlsReady({
    pause,
    play,
    setPlaybackRate: (rate: number) => {
      const next = clampPlaybackRate(rate)
      node.defaultPlaybackRate = next
      node.playbackRate = next
    },
    setVolume: (volume: number) => {
      node.volume = Math.min(1, Math.max(0, volume))
      if (volume > 0) {
        node.muted = false
      }
    },
    toggle: () => {
      if (node.paused) {
        play()
        return
      }
      pause()
    },
    toggleMute: () => {
      node.muted = !node.muted
    }
  })
}

/**
 * Keep the shared volume state synchronized with the native media element.
 */
function MediaVolumeBridge({
  onVolume,
  volumeState = DEFAULT_MEDIA_VOLUME
}: {
  onVolume: (state: TranscriptPlaybackVolume) => void
  volumeState: TranscriptPlaybackVolume
}): ReactNode {
  const media = useMedia()
  useEffect(() => {
    if (!media || typeof media !== 'object' || !('volume' in media) || !('muted' in media)) {
      return
    }
    const node = media as HTMLMediaElement
    node.volume = volumeState.volume
    node.muted = volumeState.muted
  }, [media, volumeState.muted, volumeState.volume])

  useEffect(() => {
    if (
      !media ||
      typeof media !== 'object' ||
      !('addEventListener' in media) ||
      !('volume' in media) ||
      !('muted' in media)
    ) {
      return
    }
    const node = media as HTMLMediaElement
    const report = (): void => {
      onVolume({ muted: node.muted, volume: node.volume })
    }
    report()
    node.addEventListener('volumechange', report)
    return () => {
      node.removeEventListener('volumechange', report)
    }
  }, [media, onVolume])
  return null
}

/**
 * Keep the shared playback rate synchronized with the native media element.
 */
function MediaPlaybackRateBridge({
  onPlaybackRate,
  playbackRate = DEFAULT_PLAYBACK_RATE
}: {
  onPlaybackRate: (rate: number) => void
  playbackRate: number
}): ReactNode {
  const media = useMedia()
  useEffect(() => {
    if (!media || typeof media !== 'object' || !('playbackRate' in media)) {
      return
    }
    const node = media as HTMLMediaElement
    const next = clampPlaybackRate(playbackRate)
    node.defaultPlaybackRate = next
    node.playbackRate = next
  }, [media, playbackRate])

  useEffect(() => {
    if (
      !media ||
      typeof media !== 'object' ||
      !('addEventListener' in media) ||
      !('playbackRate' in media)
    ) {
      return
    }
    const node = media as HTMLMediaElement
    const report = (): void => {
      onPlaybackRate(clampPlaybackRate(node.playbackRate))
    }
    report()
    node.addEventListener('ratechange', report)
    return () => {
      node.removeEventListener('ratechange', report)
    }
  }, [media, onPlaybackRate])
  return null
}

/**
 * Report whether the audio element is currently playing.
 */
function AudioPlayingBridge({ onPlaying }: { onPlaying: (playing: boolean) => void }): ReactNode {
  const media = useMedia()
  useEffect(() => bindMediaPlaying(media, onPlaying), [media, onPlaying])
  return null
}

/**
 * Report whether the video element is currently playing.
 */
function VideoPlayingBridge({ onPlaying }: { onPlaying: (playing: boolean) => void }): ReactNode {
  const media = useMedia()
  useEffect(() => bindMediaPlaying(media, onPlaying), [media, onPlaying])
  return null
}

/**
 * Notify the shared queue when the active native media reaches its end.
 */
function MediaEndedBridge({ onEnded }: { onEnded: () => void }): ReactNode {
  const media = useMedia()
  useEffect(() => {
    if (!media || typeof media !== 'object' || !('addEventListener' in media)) {
      return
    }
    const node = media as HTMLMediaElement
    node.addEventListener('ended', onEnded)
    return () => {
      node.removeEventListener('ended', onEnded)
    }
  }, [media, onEnded])
  return null
}

/**
 * End picture-in-picture together with the player that owns it. The browser would keep the last frame on top.
 */
function PictureInPictureBridge(): ReactNode {
  const media = useMedia()
  useLayoutEffect(
    () => () => {
      if (media && document.pictureInPictureElement === (media as HTMLVideoElement)) {
        // It can end on its own before this call. Then there is nothing left to do.
        document.exitPictureInPicture().catch(() => undefined)
      }
    },
    [media]
  )
  return null
}

/**
 * Push play/pause onto the transcript host from the audio element.
 */
function AudioControlsBridge({
  onControlsReady
}: {
  onControlsReady: (controls: MediaControls) => void
}): ReactNode {
  const media = useMedia()
  useEffect(() => {
    bindMediaControls(media, onControlsReady)
  }, [media, onControlsReady])
  return null
}

/**
 * Push play/pause onto the transcript host from the video element.
 */
function VideoControlsBridge({
  onControlsReady
}: {
  onControlsReady: (controls: MediaControls) => void
}): ReactNode {
  const media = useMedia()
  useEffect(() => {
    bindMediaControls(media, onControlsReady)
  }, [media, onControlsReady])
  return null
}

/**
 * In-page Video.js v10 player for transcript media, including captions and chrome.
 *
 * **Example** (Mounted player)
 * ```ts
 * import { TranscriptVideoJsPlayer } from "@renderer/components/transcript/TranscriptVideoJsPlayer.js";
 * // <TranscriptVideoJsPlayer title="Talk" isAudio={false} src={src} onSeekReady={() => {}} onTime={() => {}} />
 * ```
 *
 * @category components
 * @since 0.0.0
 */
export function TranscriptVideoJsPlayer({
  bridge,
  captionsSrc,
  chrome = 'full',
  currentSpeakerName = null,
  currentSpeakerSortIndex = null,
  fill = false,
  isAudio,
  onAspectRatio,
  onControlsReady,
  onEnded,
  onPlaybackFailed,
  onPlaybackRate,
  onPlaying,
  onRetryPrepare,
  onSeekReady,
  onTime,
  onVolume,
  playbackRate = DEFAULT_PLAYBACK_RATE,
  prepareError = null,
  preparing = false,
  src,
  subtitle = null,
  thumbnail = null,
  title,
  volumeState = DEFAULT_MEDIA_VOLUME
}: TranscriptVideoJsPlayerProps): ReactNode {
  const { t } = useTranslation()
  // Both name the file that failed, so the next file never starts with the failure of the one before it.
  const [playbackFailure, setPlaybackFailure] = useState<string | null>(null)
  const [sourceFailure, setSourceFailure] = useState<string | null>(null)
  const [playbackAttempt, setPlaybackAttempt] = useState(0)
  const [playing, setPlaying] = useState(false)
  const [videoAspect, setVideoAspect] = useState(DEFAULT_VIDEO_ASPECT_RATIO)
  const handleAspectRatio = useCallback(
    (ratio: number) => {
      setVideoAspect(ratio)
      onAspectRatio?.(ratio)
    },
    [onAspectRatio]
  )
  const frameVariant = isAudio ? 'audio' : 'video'
  useEffect(() => {
    setPlaybackFailure(null)
    setSourceFailure(null)
    setPlaying(false)
    setVideoAspect(DEFAULT_VIDEO_ASPECT_RATIO)
    setPlaybackAttempt(0)
    if (!src) {
      return
    }
  }, [src])
  const captions = captionsSrc ? (
    <track kind="captions" label={t('transcript.title')} src={captionsSrc} />
  ) : null
  const mimeType = src ? mediaMimeType(src) : undefined
  // A file that cannot be read fails on its source element. That event does not bubble and leaves no media error.
  const mediaSource = src ? (
    <source onError={() => setSourceFailure(src)} src={src} type={mimeType} />
  ) : null
  const failedTitle = isAudio
    ? t('transcript.player.failedAudioTitle')
    : t('transcript.player.failedTitle')
  const failedNotice = (
    <TranscriptPlayerNotice
      detail={captionsSrc ? t('transcript.player.failedDetail') : undefined}
      onRetry={
        prepareError
          ? onRetryPrepare
          : () => {
              setPlaybackFailure(null)
              setSourceFailure(null)
              setPlaybackAttempt((current) => current + 1)
            }
      }
      retryLabel={t('transcript.player.retry')}
      title={failedTitle}
      variant={frameVariant}
    />
  )

  const handlePlaying = useCallback(
    (nextPlaying: boolean) => {
      setPlaying(nextPlaying)
      onPlaying?.(nextPlaying)
    },
    [onPlaying]
  )
  const handlePlaybackError = useCallback(
    (message: string | null) => setPlaybackFailure(message ? src : null),
    [src]
  )
  const failed = Boolean(src) && (sourceFailure === src || playbackFailure === src)
  useEffect(() => {
    onPlaybackFailed?.(failed)
  }, [failed, onPlaybackFailed])
  const showFailure = chrome === 'full' && failed
  if (!src) {
    return (
      <TranscriptPlayerFrame aspectRatio={videoAspect} chrome={chrome} variant={frameVariant}>
        {chrome === 'mini' ? null : prepareError ? (
          failedNotice
        ) : (
          <TranscriptPlayerNotice
            title={preparing ? t('transcript.player.preparing') : t('transcript.mediaMissing')}
            variant={frameVariant}
          />
        )}
      </TranscriptPlayerFrame>
    )
  }

  if (isAudio) {
    return (
      <TranscriptPlayerFrame chrome={chrome} relative variant="audio">
        <AudioPlayer key={`${src}:${playbackAttempt}`}>
          <PersistentMedia
            media={
              <Audio aria-label={title} preload="metadata">
                {mediaSource}
                {captions}
              </Audio>
            }
          >
            {(slot) =>
              chrome === 'mini' ? (
                slot
              ) : (
                <div className="flex h-full min-h-0 w-full flex-col">
                  <TranscriptAudioStage
                    currentSpeakerName={currentSpeakerName}
                    currentSpeakerSortIndex={currentSpeakerSortIndex}
                    playing={playing}
                    ports={{ RemoteImage, TranscriptAudioEqualizer }}
                    subtitle={subtitle}
                    thumbnail={thumbnail}
                    title={title}
                  />
                  <AudioSkin className="transcript-audio-skin w-full shrink-0">{slot}</AudioSkin>
                </div>
              )
            }
          </PersistentMedia>
          <AudioClockBridge onSeekReady={onSeekReady} onTime={onTime} />
          <AudioErrorBridge onError={handlePlaybackError} />
          <AudioPlayingBridge onPlaying={handlePlaying} />
          {onEnded ? <MediaEndedBridge onEnded={onEnded} /> : null}
          {onControlsReady ? <AudioControlsBridge onControlsReady={onControlsReady} /> : null}
          {onPlaybackRate ? (
            <MediaPlaybackRateBridge onPlaybackRate={onPlaybackRate} playbackRate={playbackRate} />
          ) : null}
          {onVolume ? <MediaVolumeBridge onVolume={onVolume} volumeState={volumeState} /> : null}
        </AudioPlayer>
        {showFailure ? <div className="absolute inset-0 z-20">{failedNotice}</div> : null}
      </TranscriptPlayerFrame>
    )
  }

  return (
    <TranscriptPlayerFrame aspectRatio={videoAspect} chrome={chrome} fill={fill} relative>
      <VideoPlayer key={`${src}:${playbackAttempt}`}>
        {bridge}
        <PersistentMedia
          media={
            <Video aria-label={title} playsInline preload="metadata">
              {mediaSource}
              {captions}
            </Video>
          }
        >
          {(slot) =>
            chrome === 'mini' ? (
              slot
            ) : (
              <VideoSkin className="h-full min-h-0 w-full">{slot}</VideoSkin>
            )
          }
        </PersistentMedia>
        <VideoAspectBridge onAspectRatio={handleAspectRatio} />
        <VideoClockBridge onSeekReady={onSeekReady} onTime={onTime} />
        <VideoErrorBridge onError={handlePlaybackError} />
        <VideoPlayingBridge onPlaying={handlePlaying} />
        <PictureInPictureBridge />
        {onEnded ? <MediaEndedBridge onEnded={onEnded} /> : null}
        {onControlsReady ? <VideoControlsBridge onControlsReady={onControlsReady} /> : null}
        {onPlaybackRate ? (
          <MediaPlaybackRateBridge onPlaybackRate={onPlaybackRate} playbackRate={playbackRate} />
        ) : null}
        {onVolume ? <MediaVolumeBridge onVolume={onVolume} volumeState={volumeState} /> : null}
      </VideoPlayer>
      {showFailure ? <div className="absolute inset-0 z-20">{failedNotice}</div> : null}
    </TranscriptPlayerFrame>
  )
}
