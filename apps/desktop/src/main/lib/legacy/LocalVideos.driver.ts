import { accessSync, constants, statSync } from 'node:fs'
import { access, readdir, stat } from 'node:fs/promises'
import { basename, dirname, join, resolve } from 'node:path'
import * as NodePath from '@effect/platform-node/NodePath'
import { isDownloadTaskKind, type TaskQueueAPI } from '@vidbee/task-queue-legacy'
import * as Effect from 'effect/Effect'
import * as Layer from 'effect/Layer'
import * as MutableHashMap from 'effect/MutableHashMap'
import * as Option from 'effect/Option'
import * as Semaphore from 'effect/Semaphore'
import { shell } from 'electron'
import { DesktopOperationError } from '../../../shared/DesktopOperation.errors'
import type { LocalVideoAdded, LocalVideoLibraryEntry } from '../../../shared/LocalVideos.model'
import { scopedLoggers } from '../../utils/logger'
import { makeLocalImport } from '../LocalImport.layer'
import { localMediaKind } from '../LocalMediaDialog.model'
import { layer } from '../LocalVideos.layer'
import {
  type LocalVideoEntry,
  LocalVideos,
  LocalVideosHost,
  type LocalVideosShape
} from '../LocalVideos.service'
import { videoStillCache } from '../local-poster'
import { carry, tryHost } from '../MediaFiles.driver'
import { probeVideoText } from '../media-probe'
import { getDesktopTaskQueueRef, peekDesktopTaskQueueRef } from '../queue-ref'
import { waitForDesktopTaskQueueReady } from '../task-queue-host'
import { getTranscriptStatusMap } from '../transcript-host'

/** Sharp on a wide tile, and still a small file. */
const STILL_WIDTH = 640

const FOLDER_PROBLEMS: Readonly<Record<string, string>> = {
  EACCES: 'You do not have permission to open this folder.',
  ENOENT: 'This folder no longer exists.',
  ENOTDIR: 'This is not a folder.',
  EPERM: 'You do not have permission to open this folder.'
}

const codeOf = (error: unknown): string =>
  error instanceof Error && 'code' in error ? String(error.code) : ''

const folderProblem = (error: unknown): Error =>
  new Error(FOLDER_PROBLEMS[codeOf(error)] ?? 'This folder could not be read.')

const isDenied = (error: unknown): boolean => ['EACCES', 'EPERM'].includes(codeOf(error))

type PathKind = Exclude<LocalVideoEntry['kind'], 'linkedDirectory'>

const kindOf = (entry: { isDirectory: () => boolean; isFile: () => boolean }): PathKind => {
  if (entry.isDirectory()) {
    return 'directory'
  }
  return entry.isFile() ? 'file' : 'other'
}

/** Null only when nothing is there. A file on a lost network share still exists, so it is `other`. */
const statPath = async (
  path: string
): Promise<{ kind: PathKind; mtimeMs: number; size: number } | null> => {
  try {
    const info = await stat(path)
    return { kind: kindOf(info), mtimeMs: info.mtimeMs, size: info.size }
  } catch (error) {
    return ['ENOENT', 'ENOTDIR'].includes(codeOf(error))
      ? null
      : { kind: 'other', mtimeMs: 0, size: 0 }
  }
}

const readFolder = async (folder: string): Promise<LocalVideoEntry[]> => {
  const entries = await readdir(folder, { withFileTypes: true })
  return Promise.all(
    entries.map(async (entry) => {
      const linked = entry.isSymbolicLink() ? await statPath(join(folder, entry.name)) : null
      const kind = linked?.kind ?? kindOf(entry)
      return { kind: linked && kind === 'directory' ? 'linkedDirectory' : kind, name: entry.name }
    })
  )
}

const libraryKey = (path: string): string =>
  process.platform === 'win32' ? resolve(path).toLowerCase() : resolve(path)

/** `own` when the item is about this very file, and not only a post that contains it. */
interface LibraryOwner {
  readonly downloadId: string
  readonly own: boolean
}

/** Which library item each file belongs to. An item of its own comes before a post with the file. */
const indexLibrary = (queue: TaskQueueAPI): MutableHashMap.MutableHashMap<string, LibraryOwner> => {
  const owners = MutableHashMap.empty<string, LibraryOwner>()
  const claim = (path: string, owner: LibraryOwner) => {
    const before = Option.getOrUndefined(MutableHashMap.get(owners, libraryKey(path)))
    if (path && (!before || (owner.own && !before.own))) {
      MutableHashMap.set(owners, libraryKey(path), owner)
    }
  }
  let cursor: string | null = null
  do {
    const page: ReturnType<TaskQueueAPI['list']> = queue.list({ cursor, limit: 200 })
    for (const { id, input, kind, output, parentId } of page.tasks) {
      if (!isDownloadTaskKind(kind) || parentId) {
        continue
      }
      const imported = input.url.startsWith('file://') ? input.url.slice(7) : ''
      claim(output?.filePath || imported, { downloadId: id, own: true })
      for (const path of output?.memberPaths ?? []) {
        claim(path, { downloadId: id, own: false })
      }
    }
    cursor = page.nextCursor
  } while (cursor)
  return owners
}

const nothingKnown = (): null => null

/** A video can open the app, and then the window asks before the library has started. */
const readLibrary = (): ((path: string) => LocalVideoLibraryEntry | null) => {
  try {
    const queue = peekDesktopTaskQueueRef()
    const owners = queue && indexLibrary(queue)
    if (!owners || MutableHashMap.size(owners) === 0) {
      return nothingKnown
    }
    const transcripts = getTranscriptStatusMap()
    return (path) => {
      const owner = Option.getOrUndefined(MutableHashMap.get(owners, libraryKey(path)))
      if (!owner) {
        return null
      }
      const { downloadId, own } = owner
      // The transcript of a post is that of its main file.
      const record = own ? transcripts[downloadId]?.record : null
      return { downloadId, transcript: record != null && record.resultKind !== 'no-speech' }
    }
  } catch (error) {
    scopedLoggers.storage.warn('Failed to read the library for a list of videos:', error)
    return nothingKnown
  }
}

const isReadable = (path: string): boolean => {
  try {
    accessSync(path, constants.R_OK)
    return true
  } catch {
    return false
  }
}

const isImportable = (path: string): boolean =>
  localMediaKind(path) !== null &&
  isReadable(path) &&
  (statSync(path, { throwIfNoEntry: false })?.size ?? 0) > 0

/** The files that the import takes. It would refuse the others only after the main window came up. */
export const importableFiles: (
  paths: readonly string[]
) => Effect.Effect<readonly string[], DesktopOperationError> = Effect.fnUntraced(function* (
  paths: readonly string[]
) {
  const importable = paths.filter(isImportable)
  if (importable.length === 0) {
    return yield* DesktopOperationError.make({
      operation: 'LocalVideos.Transcribe',
      message: 'None of these files is a video or audio file that can be read.'
    })
  }
  return importable
})

const host = Layer.succeed(LocalVideosHost, {
  denied: (path) => Effect.promise(() => access(path, constants.R_OK).then(() => false, isDenied)),
  library: Effect.sync(readLibrary),
  poster: (path) =>
    Effect.tryPromise({
      try: () => videoStillCache.getVideoStillUrl(path, STILL_WIDTH),
      catch: () => new Error('No picture could be made of this video.')
    }),
  probe: (path) =>
    Effect.tryPromise({
      try: (signal) => probeVideoText(path, signal),
      catch: () => new Error('This video could not be read.')
    }),
  readDirectory: (path) => Effect.tryPromise({ try: () => readFolder(path), catch: folderProblem }),
  stat: (path) => Effect.promise(() => statPath(path)),
  trash: (path) =>
    Effect.tryPromise({
      try: () => shell.trashItem(path),
      catch: () => new Error('This file could not be moved to the trash.')
    })
})

/** Lists, measures, pictures and trashes the videos of this computer. */
export const localVideos: LocalVideosShape = Effect.runSync(
  Effect.provide(LocalVideos, Layer.provide(layer, Layer.merge(host, NodePath.layer)))
)

const notAdded = (message: string) =>
  DesktopOperationError.make({ operation: 'LocalVideos.AddToLibrary', message })

const importWithoutTranscript = (queue: TaskQueueAPI, path: string) => {
  const local = <A>(run: () => A) =>
    Effect.try({ try: run, catch: (error) => carry('localVideos.import', error) })
  return makeLocalImport({
    host: {
      basename,
      dirname,
      // The import looks at nothing but the size, and a file nobody can open must not become an entry.
      exists: (file) => local(() => isReadable(file)),
      get: (id) => local(() => queue.get(id)),
      importCompleted: (request) =>
        tryHost('localVideos.import', () => queue.importCompleted(request)),
      list: (query) => local(() => queue.list(query)),
      resolve,
      size: (file) => local(() => statSync(file).size),
      windows: process.platform === 'win32'
    },
    options: {},
    projection: { projectHistory: (task) => Effect.succeed(task.id) },
    transcript: { enqueueImported: () => Effect.void }
  }).importPaths([path])
}

/** Two quick clicks must not give one file two entries. */
const oneAtATime = Semaphore.makeUnsafe(1)

const addOnce = Effect.fnUntraced(function* (path: string) {
  const queue = getDesktopTaskQueueRef()
  const owner = MutableHashMap.get(indexLibrary(queue), libraryKey(path))
  if (Option.isSome(owner)) {
    return { created: false, downloadId: owner.value.downloadId }
  }
  const { imported, rejected } = yield* importWithoutTranscript(queue, path)
  const added = imported[0]
  if (added) {
    return { created: added.created, downloadId: added.downloadId }
  }
  return yield* notAdded(
    rejected[0]?.reason === 'not-media'
      ? 'This is not a video or audio file.'
      : 'This file no longer exists, is empty or cannot be read.'
  )
}, Semaphore.withPermit(oneAtATime))

/**
 * Waits for the start of the app to start the queue. Started any earlier, without yt-dlp and ffmpeg,
 * the saved downloads would fail for good. A start that failed is never reported, hence the limit.
 */
const queueReady = Effect.tryPromise({
  try: (signal) => waitForDesktopTaskQueueReady(signal),
  catch: (error) => carry('localVideos.queueReady', error)
}).pipe(Effect.timeout('60 seconds'))

/** Adds a file to the library without transcribing it. The file stays where it is. */
export const addVideoToLibrary: (
  path: string
) => Effect.Effect<LocalVideoAdded, DesktopOperationError> = Effect.fn('LocalVideos.addToLibrary')(
  function* (path: string) {
    yield* queueReady
    return yield* addOnce(path)
  },
  Effect.catchTag(['MainFailure', 'TimeoutError'], () =>
    notAdded('This file could not be added to the library.')
  )
)
