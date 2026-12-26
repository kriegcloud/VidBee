import { TranscriptPlaybackSlot } from '@renderer/components/transcript/TranscriptPlaybackSlot'
import { Button } from '@renderer/components/ui/button'
import { Popover, PopoverContent, PopoverTrigger } from '@renderer/components/ui/popover'
import { RemoteImage } from '@renderer/components/ui/remote-image'
import { clampSeekSeconds, formatClock } from '@renderer/lib/format-clock'
import {
  DEFAULT_PLAYBACK_RATE,
  formatPlaybackRate,
  PLAYBACK_BAR_CONTROL_CLASS,
  PLAYBACK_BAR_HEIGHT_PX,
  PLAYBACK_RATES,
  playbackBarCoverRatio,
  playbackSeekPercent,
  playbackSeekTimeFromClientX
} from '@renderer/lib/transcript-playback'
import { readImageAspectRatio } from '@renderer/lib/transcript-player-frame'
import { cn } from '@renderer/lib/utils'
import { FileAudio, FileVideo, Pause, Play, Volume1, Volume2, VolumeX, X } from 'lucide-react'
import type { CSSProperties, KeyboardEvent, PointerEvent, ReactNode } from 'react'
import { useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'

/**
 * Props for the transcript playback bar presentation.
 *
 * @category models
 * @since 0.0.0
 */
export interface TranscriptPlaybackBarViewProps {
  closeLabel?: string
  compact?: boolean
  currentLine: string | null
  currentTime: number
  duration: number
  failed?: boolean
  isAudio: boolean
  muted?: boolean
  onClose?: () => void
  onOpen: () => void
  onPlaybackRateChange?: (rate: number) => void
  onSeek: (seconds: number) => void
  onToggle: () => void
  onToggleMute?: () => void
  onVolumeChange?: (volume: number) => void
  playbackRate?: number
  playing: boolean
  playlistControl?: ReactNode
  thumbnail: string | null
  title: string
  videoRatio?: number | null
  volume?: number
}

const SEEK_KEY_SECONDS = 5

/** One arrow key press. The track always runs from left to right. */
const seekKeyOffset = (key: string): number => {
  if (key === 'ArrowRight' || key === 'ArrowUp') {
    return SEEK_KEY_SECONDS
  }
  return key === 'ArrowLeft' || key === 'ArrowDown' ? -SEEK_KEY_SECONDS : 0
}

/**
 * Crossfade Lucide play and pause with a shared rotation so the swap stays in family.
 */
function PlaybackToggleIcon({ playing }: { playing: boolean }): ReactNode {
  return (
    <span
      aria-hidden="true"
      className="transcript-playback-bar-toggle-icons"
      data-playing={playing ? 'true' : 'false'}
    >
      <Play data-icon="play" />
      <Pause data-icon="pause" />
    </span>
  )
}

/**
 * Render the speaker icon that matches the current volume state.
 */
function VolumeGlyph({ muted, volume }: { muted: boolean; volume: number }): ReactNode {
  if (muted || volume === 0) {
    return <VolumeX className="size-5" />
  }
  if (volume < 0.5) {
    return <Volume1 className="size-5" />
  }
  return <Volume2 className="size-5" />
}

/**
 * Presentational now-playing bar.
 *
 * **Example** (Bar chrome)
 * ```ts
 * import { TranscriptPlaybackBarView } from "@renderer/components/transcript/TranscriptPlaybackBarView.js";
 * // <TranscriptPlaybackBarView title="Talk" isAudio={false} duration={0} currentTime={0} onSeek={() => {}} />
 * ```
 *
 * @category components
 * @since 0.0.0
 */
export function TranscriptPlaybackBarView({
  closeLabel,
  compact = false,
  currentLine,
  currentTime,
  duration,
  failed = false,
  isAudio,
  muted = false,
  onClose,
  onOpen,
  onPlaybackRateChange,
  onSeek,
  onToggleMute,
  onToggle,
  onVolumeChange,
  playbackRate = DEFAULT_PLAYBACK_RATE,
  playlistControl,
  playing,
  thumbnail,
  title,
  videoRatio = null,
  volume = 1
}: TranscriptPlaybackBarViewProps): ReactNode {
  const { t } = useTranslation()
  const coverRef = useRef<HTMLDivElement>(null)
  const [hoverTime, setHoverTime] = useState<number | null>(null)
  const [imageRatio, setImageRatio] = useState<number | null>(null)
  const [rateOpen, setRateOpen] = useState(false)
  const rateLabel = formatPlaybackRate(playbackRate)
  const max = duration > 0 ? duration : 0
  const percent = playbackSeekPercent(currentTime, duration)
  const previewTime = hoverTime ?? currentTime
  const previewPercent = playbackSeekPercent(previewTime, duration)
  const coverRatio = playbackBarCoverRatio({ imageRatio, isAudio, videoRatio })
  const playLabel = playing ? t('transcript.player.pause') : t('transcript.player.play')
  const displayedVolume = muted ? 0 : volume
  const volumePercent = Math.round(displayedVolume * 100)
  const volumeLabel = muted ? t('transcript.player.unmute') : t('transcript.player.mute')

  /**
   * Preview the time under the pointer without committing a seek.
   */
  const onSeekPointerMove = (event: PointerEvent<HTMLInputElement>): void => {
    setHoverTime(
      playbackSeekTimeFromClientX(
        event.clientX,
        event.currentTarget.getBoundingClientRect(),
        duration
      )
    )
  }

  /** The native step fits the pointer. One key press must move far enough to notice. */
  const onSeekKeyDown = (event: KeyboardEvent<HTMLInputElement>): void => {
    const offset = seekKeyOffset(event.key)
    if (offset === 0) {
      return
    }
    event.preventDefault()
    onSeek(clampSeekSeconds(currentTime + offset, duration))
  }

  const failedText = isAudio
    ? t('transcript.player.failedAudioTitle')
    : t('transcript.player.failedTitle')
  const CoverIcon = isAudio ? FileAudio : FileVideo

  return (
    <div
      className="transcript-playback-bar relative shrink-0 bg-background"
      data-inset={compact ? 'detail' : 'home'}
      data-testid="transcript-playback-bar"
      style={{ height: PLAYBACK_BAR_HEIGHT_PX }}
    >
      <div className="transcript-playback-bar-seek-wrap">
        <div aria-hidden="true" className="transcript-playback-bar-seek-track">
          <div
            className="transcript-playback-bar-seek-fill"
            data-testid="transcript-playback-bar-seek-fill"
            style={{ width: `${percent}%` }}
          />
        </div>
        <div
          aria-hidden="true"
          className="transcript-playback-bar-seek-thumb"
          data-testid="transcript-playback-bar-seek-thumb"
          style={{ left: `${percent}%` }}
        />
        <div
          aria-hidden="true"
          className="transcript-playback-bar-seek-time"
          data-testid="transcript-playback-bar-seek-time"
          style={{ '--seek-preview': `${previewPercent}%` } as CSSProperties}
        >
          <bdi>
            {formatClock(previewTime)} / {formatClock(duration)}
          </bdi>
        </div>
        <input
          aria-label={t('transcript.player.seek')}
          aria-valuemax={max}
          aria-valuemin={0}
          aria-valuenow={Math.min(currentTime, max)}
          aria-valuetext={t('transcript.player.time', {
            current: formatClock(currentTime),
            duration: formatClock(duration)
          })}
          className="transcript-playback-bar-seek"
          data-testid="transcript-playback-bar-seek"
          disabled={failed || max <= 0}
          max={max}
          min={0}
          onChange={(event) => {
            onSeek(Number(event.target.value))
          }}
          onKeyDown={onSeekKeyDown}
          onPointerDown={onSeekPointerMove}
          onPointerLeave={() => {
            setHoverTime(null)
          }}
          onPointerMove={onSeekPointerMove}
          step={0.1}
          type="range"
          value={Math.min(currentTime, max)}
        />
      </div>
      <div className="transcript-playback-bar-inset flex h-full items-center gap-4">
        <div
          className="relative h-12 max-w-36 shrink-0 overflow-hidden rounded bg-muted"
          data-testid="transcript-playback-bar-cover"
          ref={coverRef}
          style={{ aspectRatio: String(coverRatio) }}
        >
          {isAudio || failed ? (
            <RemoteImage
              alt=""
              className="h-full w-full object-contain [&_img]:object-contain"
              fallbackIcon={<CoverIcon className="h-6 w-6 text-primary" />}
              onLoadingChange={(loading) => {
                if (loading) {
                  setImageRatio(null)
                  return
                }
                setImageRatio(readImageAspectRatio(coverRef.current?.querySelector('img') ?? null))
              }}
              src={thumbnail ?? undefined}
            />
          ) : (
            <TranscriptPlaybackSlot className="h-full w-full" slot="bar" />
          )}
          <button
            aria-label={t('transcript.player.openTranscript')}
            className="absolute inset-0 cursor-pointer"
            onClick={onOpen}
            type="button"
          />
        </div>
        <button className="min-w-0 flex-1 cursor-pointer text-start" onClick={onOpen} type="button">
          <p className="truncate font-medium text-[15px] leading-5" dir="auto">
            {title}
          </p>
          <p
            className={cn(
              'truncate text-[13px]',
              failed ? 'text-destructive' : 'text-muted-foreground',
              'leading-4'
            )}
            dir="auto"
            role={failed ? 'alert' : undefined}
          >
            {failed ? failedText : currentLine || t('transcript.player.nowPlaying')}
          </p>
        </button>
        {failed ? null : (
          <span className="hidden shrink-0 text-[13px] text-muted-foreground tabular-nums sm:block">
            <bdi>
              {formatClock(currentTime)} / {formatClock(duration)}
            </bdi>
          </span>
        )}
        <div className="flex shrink-0 items-center gap-0.5">
          <Button
            aria-label={playLabel}
            className={PLAYBACK_BAR_CONTROL_CLASS}
            data-testid="transcript-playback-bar-toggle"
            disabled={failed}
            onClick={onToggle}
            size="icon"
            type="button"
            variant="ghost"
          >
            <PlaybackToggleIcon playing={playing} />
          </Button>
          <Popover>
            <PopoverTrigger asChild>
              <Button
                aria-label={t('transcript.player.volume')}
                className={PLAYBACK_BAR_CONTROL_CLASS}
                data-testid="transcript-playback-bar-volume-trigger"
                size="icon"
                type="button"
                variant="ghost"
              >
                <VolumeGlyph muted={muted} volume={volume} />
              </Button>
            </PopoverTrigger>
            <PopoverContent
              align="center"
              aria-label={t('transcript.player.volume')}
              className="w-16 p-2"
              side="top"
              sideOffset={12}
            >
              <div className="flex flex-col items-center gap-2">
                <span className="text-muted-foreground text-xs tabular-nums">
                  {t('transcript.player.volumePercent', { percent: volumePercent })}
                </span>
                <input
                  aria-label={t('transcript.player.volume')}
                  aria-orientation="vertical"
                  aria-valuetext={t('transcript.player.volumePercent', { percent: volumePercent })}
                  className="transcript-playback-bar-volume"
                  data-testid="transcript-playback-bar-volume"
                  max={1}
                  min={0}
                  onChange={(event) => {
                    onVolumeChange?.(Number(event.target.value))
                  }}
                  step={0.01}
                  style={{ '--volume-percent': `${volumePercent}%` } as CSSProperties}
                  type="range"
                  value={displayedVolume}
                />
                <Button
                  aria-label={volumeLabel}
                  className="h-8 w-8 shrink-0"
                  data-testid="transcript-playback-bar-mute"
                  onClick={onToggleMute}
                  size="icon"
                  type="button"
                  variant="ghost"
                >
                  <VolumeGlyph muted={muted} volume={volume} />
                </Button>
              </div>
            </PopoverContent>
          </Popover>
          <Popover onOpenChange={setRateOpen} open={rateOpen}>
            <PopoverTrigger asChild>
              <Button
                aria-label={t('transcript.player.playbackRate')}
                className={cn(PLAYBACK_BAR_CONTROL_CLASS, 'text-[15px] leading-none')}
                data-testid="transcript-playback-bar-rate"
                size="icon"
                type="button"
                variant="ghost"
              >
                <span className="font-medium text-[15px] tabular-nums leading-none">
                  {t('transcript.player.playbackRateValue', { rate: rateLabel })}
                </span>
              </Button>
            </PopoverTrigger>
            <PopoverContent
              align="center"
              aria-label={t('transcript.player.playbackRate')}
              className="w-24 p-1"
              side="top"
              sideOffset={12}
            >
              <div className="flex flex-col">
                {PLAYBACK_RATES.map((rate) => {
                  const selected = rate === playbackRate
                  return (
                    <button
                      aria-pressed={selected}
                      className={cn(
                        'rounded-sm px-2 py-1.5 text-center text-sm tabular-nums',
                        selected
                          ? 'bg-accent font-medium text-accent-foreground'
                          : 'text-foreground hover:bg-accent/60'
                      )}
                      data-testid={`transcript-playback-bar-rate-${rate}`}
                      key={rate}
                      onClick={() => {
                        onPlaybackRateChange?.(rate)
                        setRateOpen(false)
                      }}
                      type="button"
                    >
                      {t('transcript.player.playbackRateValue', {
                        rate: formatPlaybackRate(rate)
                      })}
                    </button>
                  )
                })}
              </div>
            </PopoverContent>
          </Popover>
          {playlistControl}
          {failed ? (
            <Button
              aria-label={closeLabel}
              className={PLAYBACK_BAR_CONTROL_CLASS}
              data-testid="transcript-playback-bar-close"
              onClick={onClose}
              size="icon"
              title={closeLabel}
              type="button"
              variant="ghost"
            >
              <X />
            </Button>
          ) : null}
        </div>
      </div>
    </div>
  )
}
