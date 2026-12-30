import {
  ContextMenuItem,
  ContextMenuLabel,
  ContextMenuSeparator
} from '@vidbee/ui/components/ui/context-menu'
import * as MutableHashMap from 'effect/MutableHashMap'
import * as Option from 'effect/Option'
import {
  AppWindow,
  Check,
  Copy,
  Ellipsis,
  ExternalLink,
  FileText,
  Film,
  FolderOpen,
  Play,
  Plus,
  Trash2,
  VideoOff,
  X
} from 'lucide-react'
import { memo, useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { VideoActions } from '../../hooks/use-video-actions'
import { formatClock } from '../../lib/format-clock'
import { toLocalFileSrc } from '../../lib/LocalFiles.model'
import { queuePoster } from '../../lib/media-requests'
import { openContextMenuFromClick } from '../../lib/open-context-menu'
import {
  type GalleryTile,
  type GalleryVideo,
  leavesBars,
  resolutionLabel
} from '../../lib/VideoGallery.model'
import { localVideosClient } from '../../runtime/LocalVideosClient.entry'

/** Addresses of the pictures so far, so a tile that scrolls back into view has its picture at once. */
const pictures = MutableHashMap.empty<string, string>()

/** The still picture of a video, null when there is none, or undefined until that is known. */
const usePicture = ({ mtimeMs, path }: GalleryVideo): string | null | undefined => {
  const key = `${mtimeMs} ${path}`
  const [answer, setAnswer] = useState<{ key: string; src: string | null } | null>(null)

  useEffect(() => {
    if (MutableHashMap.has(pictures, key)) {
      return
    }
    let wanted = true
    const show = (src: string | null) => {
      if (wanted) {
        setAnswer({ key, src })
      }
    }
    queuePoster(
      () => localVideosClient.poster(path),
      () => wanted
    ).then(
      (src) => {
        if (src) {
          MutableHashMap.set(pictures, key, src)
        }
        show(src ?? null)
      },
      () => show(null)
    )
    return () => {
      wanted = false
    }
  }, [key, path])

  const known = Option.getOrUndefined(MutableHashMap.get(pictures, key))
  return known ?? (answer?.key === key ? answer.src : undefined)
}

const TilePicture = ({ video }: { video: GalleryVideo }) => {
  const src = usePicture(video)
  const [broken, setBroken] = useState<string | null>(null)
  if (src === undefined) {
    return null
  }
  return src === null || broken === src ? (
    <Film aria-hidden="true" className="video-tile-icon" />
  ) : (
    <img
      alt=""
      className="video-tile-picture"
      decoding="async"
      draggable={false}
      onError={() => setBroken(src)}
      src={src}
    />
  )
}

/** Plays a video without sound over its still picture. Mounting starts it and unmounting frees the decoder. */
const TilePlayback = ({ path }: { path: string }) => {
  const videoRef = useRef<HTMLVideoElement>(null)
  const progressRef = useRef<HTMLSpanElement>(null)
  const [hasPicture, setHasPicture] = useState(false)

  useEffect(() => {
    const video = videoRef.current
    if (!video) {
      return
    }
    let request = 0
    const onFrame = () => {
      // A codec that can not be shown here still runs, but without a size. The still picture stays then.
      if (video.videoWidth > 0) {
        setHasPicture(true)
      }
      if (progressRef.current) {
        progressRef.current.style.transform = `scaleX(${video.currentTime / video.duration})`
      }
      request = video.requestVideoFrameCallback(onFrame)
    }
    request = video.requestVideoFrameCallback(onFrame)
    video.src = toLocalFileSrc(path)
    // Leaving early rejects, and so does a file that can not be played. Both keep the still picture.
    video.play().catch(() => undefined)
    return () => {
      video.cancelVideoFrameCallback(request)
      video.pause()
      video.removeAttribute('src')
      video.load()
    }
  }, [path])

  return (
    <>
      <video
        aria-hidden="true"
        className="video-tile-picture video-tile-playback"
        data-shown={hasPicture}
        disablePictureInPicture
        loop
        muted
        playsInline
        ref={videoRef}
        tabIndex={-1}
      />
      <span className="video-tile-progress">
        <span ref={progressRef} />
      </span>
    </>
  )
}

interface VideoTileProps {
  readonly isPlaying: boolean
  readonly isSelected: boolean
  readonly isTabStop: boolean
  readonly place: GalleryTile
  readonly position: number
  readonly total: number
  readonly video: GalleryVideo
}

/**
 * One video of the gallery. The gallery handles all events, so a tile renders only when it changes.
 * It must not be a button or a link itself, because a selection can not be dragged from those.
 */
export const VideoTile = memo(
  ({ isPlaying, isSelected, isTabStop, place, position, total, video }: VideoTileProps) => {
    const { t } = useTranslation()
    const { facts, library, name, path } = video
    const known = facts?._tag === 'Known' ? facts : null
    const problem = t(facts?._tag === 'Denied' ? 'videos.player.denied' : 'videos.tile.unreadable')
    // The whole length is rounded first, so it never shows 60 seconds.
    const length =
      known && known.durationMs !== null ? formatClock(Math.round(known.durationMs / 1000)) : null
    // The name replaces the content of the tile for a screen reader, so the rest is told as its description.
    const details = [
      known ? length : problem,
      library?.transcript ? t('videos.tile.transcript') : null
    ].filter((detail) => detail !== null)

    return (
      <div
        aria-description={details.length > 0 ? details.join(', ') : undefined}
        aria-label={name}
        aria-posinset={position}
        aria-selected={isSelected}
        aria-setsize={total}
        className="video-tile"
        data-framed={known && leavesBars(known) ? '' : undefined}
        data-video-path={path}
        role="option"
        style={{ height: place.height, left: place.left, top: place.top, width: place.width }}
        tabIndex={isTabStop ? 0 : -1}
        title={name}
      >
        {known ? (
          <TilePicture video={video} />
        ) : (
          <span className="video-tile-unreadable">
            <VideoOff aria-hidden="true" />
            <span className="video-tile-unreadable-text">{problem}</span>
          </span>
        )}
        {isPlaying && known ? <TilePlayback path={path} /> : null}
        {length === null ? null : (
          <span className="video-tile-badge video-tile-length">{length}</span>
        )}
        {known ? (
          // The width comes first in every language.
          <span className="video-tile-badge video-tile-resolution">
            <bdi dir="ltr">{resolutionLabel(known)}</bdi>
          </span>
        ) : null}
        {library?.transcript ? (
          <span className="video-tile-badge video-tile-transcript">
            <FileText aria-label={t('videos.tile.transcript')} role="img" />
          </span>
        ) : null}
        <button
          aria-label={t('videos.tile.select', { name })}
          aria-pressed={isSelected}
          className="video-tile-control video-tile-select"
          data-video-select
          tabIndex={-1}
          type="button"
        >
          <Check aria-hidden="true" strokeWidth={3.75} />
        </button>
        <button
          aria-haspopup="menu"
          aria-label={t('videos.tile.more', { name })}
          className="video-tile-control video-tile-more"
          onClick={openContextMenuFromClick}
          tabIndex={-1}
          type="button"
        >
          <Ellipsis aria-hidden="true" />
        </button>
      </div>
    )
  }
)
VideoTile.displayName = 'VideoTile'

interface VideoMenuItemsProps {
  readonly actions: VideoActions
  readonly onClear: () => void
  readonly onPlay: (video: GalleryVideo) => void
  readonly onTrash: (videos: readonly GalleryVideo[]) => void
  /** The selected videos when the video is one of several, else empty. */
  readonly selection: readonly GalleryVideo[]
  readonly video: GalleryVideo
}

/** What can be done with a video, or with the whole selection that holds it. */
export const VideoMenuItems = ({
  actions,
  onClear,
  onPlay,
  onTrash,
  selection,
  video
}: VideoMenuItemsProps) => {
  const { t } = useTranslation()
  if (selection.length > 0) {
    return (
      <>
        <ContextMenuLabel>
          {t('history.selectedCount', { count: selection.length })}
        </ContextMenuLabel>
        <ContextMenuItem onSelect={() => actions.transcribe(selection)}>
          <FileText />
          {t('transcript.transcribe')}
        </ContextMenuItem>
        <ContextMenuItem onSelect={onClear}>
          <X />
          {t('history.clearSelection')}
        </ContextMenuItem>
        <ContextMenuSeparator />
        <ContextMenuItem onSelect={() => onTrash(selection)} variant="destructive">
          <Trash2 />
          {t('videos.actions.trash')}
        </ContextMenuItem>
      </>
    )
  }
  return (
    <>
      <ContextMenuItem onSelect={() => onPlay(video)}>
        <Play />
        {t('videos.actions.play')}
      </ContextMenuItem>
      <ContextMenuItem onSelect={() => actions.playInNewWindow(video)}>
        <AppWindow />
        {t('videos.actions.playNewWindow')}
      </ContextMenuItem>
      <ContextMenuSeparator />
      {video.library?.transcript ? (
        <ContextMenuItem onSelect={() => actions.openTranscript(video)}>
          <FileText />
          {t('videos.actions.openTranscript')}
        </ContextMenuItem>
      ) : (
        <ContextMenuItem onSelect={() => actions.transcribe([video])}>
          <FileText />
          {t('transcript.transcribe')}
        </ContextMenuItem>
      )}
      {video.library?.transcript ? (
        <ContextMenuItem onSelect={() => actions.saveTranscript(video)}>
          <FileText />
          {t('videos.actions.saveTranscript')}
        </ContextMenuItem>
      ) : null}
      {video.library ? null : (
        <ContextMenuItem onSelect={() => actions.addToLibrary(video)}>
          <Plus />
          {t('videos.actions.addToLibrary')}
        </ContextMenuItem>
      )}
      <ContextMenuSeparator />
      <ContextMenuItem onSelect={() => actions.showInFolder(video)}>
        <FolderOpen />
        {t('videos.actions.showInFolder')}
      </ContextMenuItem>
      <ContextMenuItem onSelect={() => actions.openDefault(video)}>
        <ExternalLink />
        {t('videos.actions.openDefault')}
      </ContextMenuItem>
      <ContextMenuItem onSelect={() => actions.copyPath(video)}>
        <Copy />
        {t('videos.actions.copyPath')}
      </ContextMenuItem>
      <ContextMenuSeparator />
      <ContextMenuItem onSelect={() => onTrash([video])} variant="destructive">
        <Trash2 />
        {t('videos.actions.trash')}
      </ContextMenuItem>
    </>
  )
}
