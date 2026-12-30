import * as Arr from 'effect/Array'
import { useCallback, useMemo, useRef, useState } from 'react'
import { flushSync } from 'react-dom'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import {
  type LocalVideoSource,
  type LocalVideosTrashed,
  maxNamedVideos
} from '../../../shared/LocalVideos.model'
import { ipcServices } from '../lib/ipc'
import { logger } from '../lib/logger'
import type { GalleryVideo } from '../lib/VideoGallery.model'
import type { VideoTrashDialogProps } from '../pages/videos/VideoTrashDialog'
import { localVideosClient } from '../runtime/LocalVideosClient.entry'
import { type VideoLibrary, videoRevision } from './use-video-library'

/** What a person can do with a video, in the gallery and in the player. Every action reports its own failure. */
export interface VideoActions {
  /** Add a video to VidBeep without transcribing it. */
  readonly addToLibrary: (video: GalleryVideo) => void
  readonly copyPath: (video: GalleryVideo) => void
  /** Open the file with the default player of the system. */
  readonly openDefault: (video: GalleryVideo) => void
  /** Show the transcript in the main window. */
  readonly saveTranscript: (video: GalleryVideo) => void
  readonly openTranscript: (video: GalleryVideo) => void
  /** Play a video in a window of its own. */
  readonly playInNewWindow: (video: GalleryVideo) => void
  /** Show the file in the file manager. */
  readonly showInFolder: (video: GalleryVideo) => void
  /** Import videos for transcription and show the main window. */
  readonly transcribe: (videos: readonly GalleryVideo[]) => void
  /**
   * Ask, then move videos to the trash. Resolves with the paths that are gone, which is an empty list after "Cancel".
   * The list of the window is already up to date then.
   */
  readonly trash: (videos: readonly GalleryVideo[]) => Promise<readonly string[]>
}

/** Ask for a folder and show its videos in the video window. */
export const openVideoFolder = async (t: (key: string) => string): Promise<void> => {
  try {
    const path = await ipcServices.fs.selectDirectory()
    if (path) {
      const source = { _tag: 'Folder', path, recursive: true } as const
      await localVideosClient.open({ newWindow: false, play: null, source })
    }
  } catch (error) {
    logger.error('Failed to open a video folder:', error)
    toast.error(t('videos.notices.openFailed'))
  }
}

interface VideoActionOptions {
  readonly library: VideoLibrary
  /** Called with the paths that are gone, just before they leave the list. */
  readonly onTrashed: (paths: readonly string[]) => void
  readonly source: LocalVideoSource
}

/** One request names at most `maxNamedVideos` videos, so a larger selection goes out in parts, one after the other. */
const sendInParts = <A>(
  videos: readonly GalleryVideo[],
  send: (part: readonly GalleryVideo[]) => Promise<A>
) =>
  Arr.chunksOf(videos, maxNamedVideos).reduce<Promise<readonly A[]>>(
    (sent, part) => sent.then(async (answers) => [...answers, await send(part)]),
    Promise.resolve([])
  )

const moveToTrash = (videos: readonly GalleryVideo[]) =>
  localVideosClient.trash(videos.map(videoRevision)).catch((error: unknown): LocalVideosTrashed => {
    logger.error('Failed to move videos to the trash:', error)
    return { failed: videos.map(({ path }) => ({ path, reason: 'refused' })), trashed: [] }
  })

/** The actions of a video window and the state of the question before the trash. */
export const useVideoActions = ({
  library,
  onTrashed,
  source
}: VideoActionOptions): {
  readonly actions: VideoActions
  readonly trashDialog: VideoTrashDialogProps
} => {
  const { t } = useTranslation()
  const { added, refresh, removed } = library
  const [question, setQuestion] = useState<Pick<VideoTrashDialogProps, 'busy' | 'open' | 'videos'>>(
    {
      busy: false,
      open: false,
      videos: []
    }
  )
  const answer = useRef<((paths: readonly string[]) => void) | null>(null)

  const settle = useCallback((paths: readonly string[]) => {
    answer.current?.(paths)
    answer.current = null
    // The videos stay, so the text does not change while the dialog fades out.
    setQuestion(({ videos }) => ({ busy: false, open: false, videos }))
  }, [])

  const confirmTrash = async () => {
    // The dialog takes a click while it fades out, for example the second one of a double click.
    if (question.busy || answer.current === null) {
      return
    }
    const { videos } = question
    setQuestion({ busy: true, open: true, videos })
    const answers = await sendInParts(videos, moveToTrash)
    const trashed = answers.flatMap((part) => part.trashed)
    const failed = answers.flatMap((part) => part.failed)
    const count = (reason: 'changed' | 'missing' | 'refused') =>
      failed.filter((failure) => failure.reason === reason).length
    const missing = failed.filter(({ reason }) => reason === 'missing').map(({ path }) => path)
    const gone = [...trashed, ...missing]
    if (gone.length > 0) {
      // Whoever waits for the answer must find the shorter list.
      flushSync(() => {
        onTrashed(gone)
        removed(gone)
      })
    } else if (count('changed') > 0) {
      // Asking again helps only with the size and the time that the file has now.
      refresh()
    }
    if (trashed.length > 0) {
      toast.success(t('videos.trash.done', { count: trashed.length }))
    } else if (missing.length > 0) {
      toast.info(t('videos.trash.missing', { count: missing.length }))
    }
    if (count('changed') > 0) {
      toast.error(t('videos.trash.changed', { count: count('changed') }))
    }
    if (count('refused') > 0) {
      toast.error(t('videos.trash.refused', { count: count('refused') }))
    }
    settle(gone)
  }

  const actions = useMemo<VideoActions>(() => {
    const report = (key: string) => (error?: unknown) => {
      logger.warn('A video action failed:', error)
      toast.error(t(key))
    }
    const revealCopy = (path: string) => {
      ipcServices.fs.openFileLocation(path).catch(report('notifications.openFolderFailed'))
    }
    const runFileAction =
      (run: (path: string) => Promise<boolean>, key: string) =>
      ({ path }: GalleryVideo) => {
        run(path).then((done) => {
          if (!done) {
            report(key)()
          }
        }, report(key))
      }
    return {
      addToLibrary: ({ library: entry, path }) => {
        localVideosClient.addToLibrary(path).then(({ downloadId }) => {
          added(path, { downloadId, transcript: entry?.transcript ?? false })
          toast.success(t('videos.notices.added'))
        }, report('videos.notices.addFailed'))
      },
      copyPath: ({ path }) => {
        navigator.clipboard
          .writeText(path)
          .then(
            () => toast.success(t('videos.notices.pathCopied')),
            report('videos.notices.copyFailed')
          )
      },
      openDefault: runFileAction(ipcServices.fs.openFile, 'notifications.openFileFailed'),
      saveTranscript: (video) => {
        if (!video.library?.transcript) {
          return
        }
        localVideosClient
          .saveTranscript({
            downloadId: video.library.downloadId,
            video: videoRevision(video)
          })
          .then((path) => {
            toast.success(t('videos.actions.textSaved'), {
              description: path,
              action: {
                label: t('videos.actions.showInFolder'),
                onClick: () => revealCopy(path)
              }
            })
          })
          .catch(() => toast.error(t('videos.actions.textFailed'), { description: video.path }))
      },
      openTranscript: ({ library: entry }) => {
        if (entry) {
          localVideosClient.showTranscript(entry.downloadId).catch(report('error.title'))
        }
      },
      playInNewWindow: ({ path }) => {
        localVideosClient
          .open({ newWindow: true, play: path, source })
          .catch(report('videos.notices.openFailed'))
      },
      showInFolder: runFileAction(
        ipcServices.fs.openFileLocation,
        'notifications.openFolderFailed'
      ),
      transcribe: (videos) => {
        sendInParts(videos, (part) =>
          localVideosClient.transcribe(part.map(({ path }) => path))
        ).catch(report('videos.notices.transcribeFailed'))
      },
      trash: (videos) => {
        // Only one question can be open. A key that repeats must not ask twice.
        if (answer.current || videos.length === 0) {
          return Promise.resolve([])
        }
        setQuestion({ busy: false, open: true, videos })
        return new Promise((resolve) => {
          answer.current = resolve
        })
      }
    }
  }, [added, source, t])

  return {
    actions,
    trashDialog: {
      ...question,
      onCancel: () => settle([]),
      onConfirm: () => void confirmTrash()
    }
  }
}
