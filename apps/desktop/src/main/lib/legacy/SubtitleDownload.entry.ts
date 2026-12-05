import { open, rm } from 'node:fs/promises'
import path from 'node:path'
import { resolveSubtitleLanguages } from '@vidbee/downloader-core/subtitle-languages'
import { readPidStartTime } from '@vidbee/task-queue-legacy/process'
import * as Effect from 'effect/Effect'
import * as Layer from 'effect/Layer'
import * as ManagedRuntime from 'effect/ManagedRuntime'
import { buildSrtDocument, buildVttDocument } from '../../../shared/subtitle-export'
import { settingsManager } from '../../settings.compatibility'
import { LibraryExport } from '../LibraryExport.service'
import { libraryExportLive } from '../library-export'
import { getDesktopTaskQueueRef } from '../queue-ref'
import { remoteCaptionsEffect } from '../remote-captions'
import { makeSubtitleFileDriver, subtitlePromise, subtitleSync } from '../SubtitleDownload.driver'
import { subtitleDownloadLayer } from '../SubtitleDownload.layer'
import { subtitleDownloadExecutorLayer } from '../SubtitleDownloadExecutor.layer'
import {
  bindSubtitleDownload,
  bindSubtitleDownloadExecutor,
  subtitleDownloadSchema as retainedSchema,
  taskOptionsSchema
} from './SubtitleDownloadBoundary.entry'

const subtitleFileDriver = makeSubtitleFileDriver({ open, rm })

const download = Layer.unwrap(
  Effect.map(LibraryExport, (library) =>
    subtitleDownloadLayer({
      ...subtitleFileDriver,
      extract: remoteCaptionsEffect,
      serialize: (format, cues) =>
        subtitleSync(() => (format === 'srt' ? buildSrtDocument(cues) : buildVttDocument(cues))),
      defaultLanguages: subtitleSync(() =>
        resolveSubtitleLanguages(
          settingsManager.get('subtitleLanguages'),
          settingsManager.get('language')
        )
      ),
      allocate: (title, format, directory) =>
        subtitleSync(() =>
          directory === undefined
            ? path.join(settingsManager.get('downloadPath'), 'Exports')
            : directory
        ).pipe(Effect.flatMap((target) => library.allocate(title, format, target)))
    })
  )
).pipe(Layer.provide(libraryExportLive))

const execute = subtitleDownloadExecutorLayer({
  parse: (input) => subtitleSync(() => taskOptionsSchema.parse(input)),
  queue: subtitleSync(() => {
    const queue = getDesktopTaskQueueRef()
    return {
      title: (id) => subtitleSync(() => queue.get(id)?.input.title),
      rename: (id, title) => subtitlePromise(() => queue.rename(id, title))
    }
  }),
  loadCommit: subtitlePromise(() => import('./TranscriptStore.entry')).pipe(
    Effect.map(
      ({ getTranscriptStore }) =>
        (input) =>
          subtitleSync(() => getTranscriptStore().commit(input))
    )
  ),
  readPidStartTime,
  remove: subtitleFileDriver.remove,
  now: () => Date.now()
}).pipe(Layer.provideMerge(download))

const runtime = ManagedRuntime.make(execute)

export const subtitleDownloadSchema = retainedSchema
export const downloadSubtitles = bindSubtitleDownload(runtime)
export const SubtitleDownloadExecutor = bindSubtitleDownloadExecutor(runtime)
