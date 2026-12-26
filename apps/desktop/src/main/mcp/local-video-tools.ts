import path from 'node:path'
import * as Arr from 'effect/Array'
import * as Effect from 'effect/Effect'
import * as Order from 'effect/Order'
import * as S from 'effect/Schema'
import {
  type LocalVideo,
  type LocalVideoFacts,
  LocalVideoRevision,
  maxProbedVideos
} from '../../shared/LocalVideos.model'
import { localMediaKind } from '../lib/LocalMediaDialog.model'
import { localVideos } from '../lib/legacy/LocalVideos.driver'
import { defineMcpSchemaTool, mcpAbsolutePath } from './tool'

const read = { readOnlyHint: true, idempotentHint: true }
const maxTrashedVideos = 100

// These tools take a path from the caller, so they must not reach any other kind of file.
const videoPath = mcpAbsolutePath.check(
  S.makeFilter(
    (value) =>
      (path.normalize(value) === value && localMediaKind(value) === 'video') ||
      'Give the path of a video as list_folder_videos returns it'
  )
)

// The cursor below depends on this order, so it is not left to the service.
const newestFirst = Order.combineAll<LocalVideo>([
  Order.mapInput(Order.flip(Order.Number), (video) => video.mtimeMs),
  Order.mapInput(Order.String, (video) => video.path)
])
// The place of the last video, not a count: a file that comes or goes in between moves no other one.
const Cursor = S.TemplateLiteralParser([S.Finite, ':', S.String])
const cursorOf = ({ mtimeMs, path: file }: LocalVideo) => `${mtimeMs}:${file}`
const isAfter =
  ([mtimeMs, , file]: typeof Cursor.Type) =>
  (video: LocalVideo) =>
    video.mtimeMs < mtimeMs || (video.mtimeMs === mtimeMs && video.path > file)

const detailsOf = (facts: LocalVideoFacts) =>
  facts._tag === 'Known'
    ? {
        width: facts.width,
        height: facts.height,
        durationMs: facts.durationMs,
        videoCodec: facts.videoCodec,
        audioCodec: facts.audioCodec
      }
    : null
const revisionOf = ({ path: file, size, mtimeMs }: LocalVideo) => ({ path: file, size, mtimeMs })

const measure = Effect.fnUntraced(function* (videos: readonly LocalVideo[]) {
  const facts = yield* Effect.forEach(Arr.chunksOf(videos, maxProbedVideos), (batch) =>
    localVideos.probe(batch.map(revisionOf))
  )
  return Arr.zipWith(videos, facts.flat(), (video, answer) => ({
    ...video,
    details: detailsOf(answer)
  }))
})

/** The videos of a folder on this computer, as the gallery of the video window shows them. */
export function createMcpLocalVideoTools() {
  return [
    defineMcpSchemaTool(
      'list_folder_videos',
      'List the video files of a folder on this computer, newest first, without changing anything. The folder can be any absolute path; it does not have to belong to the library. recursive=true (the default) also reads the folders below it. Each video has its size in bytes, the time of its last change in milliseconds since 1970 (mtimeMs) and folder, the place below the listed folder. library names the library entry of the file and tells whether a transcript exists; it is null for a file that VidBeep does not know, and import_media adds such a file. details=true also opens each file of this page and adds width and height as shown, durationMs and the codecs; details is null for a file that cannot be read as a video. That is slower, so ask for it only when you need it. total counts all videos found, folders the folders that hold them. unreadable counts folders that could not be read, linkedFolders the links to folders that a recursive search passes over (list such a folder by its own path) and otherVideos the video files of a kind that VidBeep does not show, such as .flv and .m2ts. truncated=true means that the folder holds more than VidBeep reads at once: list a folder below it instead. Pass nextCursor as cursor, with the same path and recursive, until it is null.',
      S.Struct({
        path: mcpAbsolutePath,
        recursive: S.optionalKey(S.Boolean),
        details: S.optionalKey(S.Boolean),
        cursor: S.optionalKey(Cursor),
        limit: S.optionalKey(S.Int.check(S.isBetween({ minimum: 1, maximum: 100 })))
      }),
      (input, signal) =>
        Effect.gen(function* () {
          const { recursive = true, details = false, cursor, limit = 25 } = input
          const found = yield* localVideos.list({
            _tag: 'Folder',
            path: path.resolve(input.path),
            recursive
          })
          const sorted = Arr.sort(found.videos, newestFirst)
          const rest = cursor ? sorted.filter(isAfter(cursor)) : sorted
          const page = rest.slice(0, limit)
          const last = page.at(-1)
          return {
            name: found.name,
            total: sorted.length,
            folders: found.folders,
            linkedFolders: found.linkedFolders,
            otherVideos: found.otherVideos,
            unreadable: found.unreadable,
            truncated: found.truncated,
            videos: details ? yield* measure(page) : page,
            nextCursor: last && rest.length > limit ? cursorOf(last) : null
          }
        }).pipe((listing) => Effect.runPromise(listing, { signal })),
      read
    ),
    defineMcpSchemaTool(
      'preview_trash_videos',
      'Show which video files trash_videos would move to the trash, without changing anything. Take the paths from list_folder_videos. videos names each file with its size and time as they are now; show the user what will go, then pass this list unchanged to trash_videos. totalBytes is their sum. missing lists paths without a file. The call fails when none of the files exists. library lists the files that belong to a library entry: the entry and its transcript stay after the file is gone. To remove a download with its record, use preview_delete_download_file with that downloadId instead.',
      S.Struct({
        paths: S.Array(videoPath).check(S.isMinLength(1), S.isMaxLength(maxTrashedVideos))
      }),
      async ({ paths }, signal) => {
        const wanted = Arr.dedupe(paths)
        const { videos } = await Effect.runPromise(
          localVideos.list({ _tag: 'Files', paths: wanted }),
          { signal }
        )
        return {
          videos: videos.map(revisionOf),
          totalBytes: videos.reduce((sum, { size }) => sum + size, 0),
          missing: wanted.filter((file) => !videos.some((video) => video.path === file)),
          library: videos.flatMap(({ path: file, library }) =>
            library ? [{ path: file, ...library }] : []
          )
        }
      },
      read
    ),
    defineMcpSchemaTool(
      'trash_videos',
      'Move video files to the trash of this computer, where the user can restore them. Supply videos from preview_trash_videos unchanged, and confirm=true after the user agreed. A file whose size or time differs from the preview stays where it is. trashed lists the files that are gone, failed the others with a reason: changed (preview it again), missing (there is no such file) or refused (the system did not take it, for example on a drive without a trash). One failure does not stop the others. Library entries and transcripts of these files stay; remove_download_history_item removes an entry.',
      S.Struct({
        videos: S.Array(S.Struct({ ...LocalVideoRevision.fields, path: videoPath })).check(
          S.isMinLength(1),
          S.isMaxLength(maxTrashedVideos)
        ),
        confirm: S.Literal(true)
      }),
      // Not cancellable half way: the reply must name every file that is gone.
      ({ videos }) => Effect.runPromise(localVideos.trash(videos)),
      { destructiveHint: true }
    )
  ]
}
