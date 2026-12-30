import { lstatSync } from 'node:fs'
import { join, parse } from 'node:path'
import { type TranslationDictionary, translationResources } from '@vidbee/i18n'
import { normalizeLanguageCode } from '@vidbee/i18n/languages'
import { listTranscriptionChildren } from '@vidbee/transcription-legacy'
import * as Effect from 'effect/Effect'
import { Notification, shell } from 'electron'
import { DesktopOperationError } from '../../../shared/DesktopOperation.errors'
import type { LocalVideoRevision } from '../../../shared/LocalVideos.model'
import { settingsManager } from '../../settings.compatibility'
import { scopedLoggers } from '../../utils/logger'
import { localMediaKind } from '../LocalMediaDialog.model'
import { getDesktopTaskQueueRef } from '../queue-ref'
import { getTranscriptStore, readTranscriptDetail } from '../transcript-host'
import { saveCopy, transcriptText } from './transcript-copy.driver'

interface Request {
  readonly downloadId: string
  readonly video: LocalVideoRevision
}

const save = async (
  { downloadId, video }: Request,
  record = readTranscriptDetail(downloadId).record
): Promise<string> => {
  if (
    !record ||
    record.downloadTaskId !== downloadId ||
    record.sourceFilePath !== video.path ||
    localMediaKind(video.path) !== 'video'
  ) {
    throw new Error('No transcript for this video')
  }
  return saveCopy(video, transcriptText(record.segments))
}

export const saveLocalTranscript = (request: Request) =>
  Effect.tryPromise({
    try: () => save(request),
    catch: () =>
      DesktopOperationError.make({
        operation: 'LocalVideos.SaveTranscript',
        message: 'Could not save the transcript beside this video.'
      })
  })

export const captureVideo = (path: string): LocalVideoRevision | undefined => {
  if (localMediaKind(path) !== 'video') {
    return
  }
  try {
    const info = lstatSync(path)
    if (info.isFile()) {
      return { path, size: info.size, mtimeMs: info.mtimeMs }
    }
  } catch {
    // The import reports unreadable files.
  }
  return
}

const report = (path: string, saved: boolean) => {
  const language = normalizeLanguageCode(settingsManager.get('language'))
  const copy = (
    (translationResources[language] ?? translationResources.en).translation as TranslationDictionary
  ).videos.actions
  const title = saved ? copy.textSaved : copy.textFailed
  if (!Notification.isSupported()) {
    scopedLoggers.storage.warn(title, path)
    return
  }
  const notice = new Notification({
    title,
    body: saved ? `${path}\n${copy.showInFolder}` : path
  })
  if (saved) {
    notice.on('click', () => shell.showItemInFolder(path))
  }
  notice.show()
}

// Bind only jobs requested through the video window. Check immediately as
// import can reuse a finished task or finish before this listener is installed.
export const followLocalTranscript = (request: Request): void => {
  const queue = getDesktopTaskQueueRef()
  const task = listTranscriptionChildren(queue, request.downloadId)[0]
  if (!task) {
    return
  }
  const settle = () => {
    const current = queue.get(task.id)
    if (!current || current.status === 'failed' || current.status === 'cancelled') {
      unsubscribe()
      return
    }
    if (current.status !== 'completed') {
      return
    }
    unsubscribe()
    const record = getTranscriptStore().getByTranscriptionTaskId(task.id)
    if (!record?.segments.some((segment) => segment.text.trim())) {
      return
    }
    void save(request, record)
      .then(
        (path) => report(path, true),
        (error) => {
          scopedLoggers.storage.warn('Failed to save transcript copy', error)
          const { dir, name } = parse(request.video.path)
          report(join(dir, `${name}.txt`), false)
        }
      )
      .catch((error) => scopedLoggers.storage.warn('Transcript notification failed', error))
  }
  const unsubscribe = queue.subscribe((event) => {
    if (event.type === 'transition' && event.taskId === task.id) {
      settle()
    }
  })
  settle()
}
