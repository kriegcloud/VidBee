import { $DesktopId } from "@vidbee/identity/packages";
import { LiteralKit } from "@vidbee/schema/LiteralKit";
import * as S from "effect/Schema";

const $I = $DesktopId.create("shared/LocalVideos.model");

const Count = S.Int.check(S.isGreaterThanOrEqualTo(0)).pipe(
  $I.annoteSchema("Count", { description: "A whole number that is not negative." })
);

/**
 * Most videos that one request may name. It keeps the address of a video window and a trash request small.
 *
 * **Example** (Check a selection before sending it)
 *
 * ```ts
 * import { maxNamedVideos } from "./LocalVideos.model.js"
 * export const fits = (paths: ReadonlyArray<string>) => paths.length <= maxNamedVideos
 * ```
 *
 * @category constants
 * @since 0.0.0
 */
export const maxNamedVideos = 1000;

/**
 * Most videos measured by one request. A gallery asks for its videos in batches of this size.
 *
 * **Example** (Take the first batch)
 *
 * ```ts
 * import { maxProbedVideos } from "./LocalVideos.model.js"
 * export const first = <A>(videos: ReadonlyArray<A>) => videos.slice(0, maxProbedVideos)
 * ```
 *
 * @category constants
 * @since 0.0.0
 */
export const maxProbedVideos = 32;

/**
 * An absolute path on this computer.
 *
 * **Example** (Accept a path)
 *
 * ```ts
 * import { LocalVideoPath } from "./LocalVideos.model.js"
 * import * as S from "effect/Schema"
 * S.is(LocalVideoPath)("/home/me/Videos/clip.mp4") // => true
 * ```
 *
 * @category schemas
 * @since 0.0.0
 */
export const LocalVideoPath = S.NonEmptyString.check(S.isMaxLength(4096)).pipe(
  $I.annoteSchema("LocalVideoPath", { description: "An absolute path of a video or a folder on this computer." })
);
/**
 * Decoded path. See {@link LocalVideoPath} for the codec.
 *
 * @category models
 * @since 0.0.0
 */
export type LocalVideoPath = typeof LocalVideoPath.Type;

/**
 * Where the videos of a window come from: a folder, with or without the folders below it, or the files named one by one.
 *
 * **Example** (A folder with everything below it)
 *
 * ```ts
 * import type { LocalVideoSource } from "./LocalVideos.model.js"
 * export const source: LocalVideoSource = { _tag: "Folder", path: "/home/me/Videos", recursive: true }
 * ```
 *
 * @category schemas
 * @since 0.0.0
 */
export const LocalVideoSource = S.Union([
  S.TaggedStruct("Folder", { path: LocalVideoPath, recursive: S.Boolean }),
  S.TaggedStruct("Files", {
    paths: S.Array(LocalVideoPath).check(S.isMinLength(1), S.isMaxLength(maxNamedVideos)),
  }),
]).pipe($I.annoteSchema("LocalVideoSource", { description: "A folder of videos or a list of video files." }));
/**
 * Decoded source. See {@link LocalVideoSource} for the codec.
 *
 * @category models
 * @since 0.0.0
 */
export type LocalVideoSource = typeof LocalVideoSource.Type;

/**
 * One state of a file. A later change of its size or time means that the user has not seen what is there now.
 *
 * **Example** (Name the version of a file that was shown)
 *
 * ```ts
 * import type { LocalVideoRevision } from "./LocalVideos.model.js"
 * export const seen: LocalVideoRevision = { path: "/clip.mp4", size: 1024, mtimeMs: 1.5 }
 * ```
 *
 * @category schemas
 * @since 0.0.0
 */
export const LocalVideoRevision = S.Struct({ path: LocalVideoPath, size: Count, mtimeMs: S.Finite }).pipe(
  $I.annoteSchema("LocalVideoRevision", { description: "A file with the size and change time it had when listed." })
);
/**
 * Decoded revision. See {@link LocalVideoRevision} for the codec.
 *
 * @category models
 * @since 0.0.0
 */
export type LocalVideoRevision = typeof LocalVideoRevision.Type;

/**
 * The library entry of a file that VidBeep downloaded or imported.
 *
 * **Example** (Offer the transcript of a known video)
 *
 * ```ts
 * import type { LocalVideoLibraryEntry } from "./LocalVideos.model.js"
 * export const readable = (entry: LocalVideoLibraryEntry | null) => entry?.transcript === true
 * ```
 *
 * @category schemas
 * @since 0.0.0
 */
export const LocalVideoLibraryEntry = S.Struct({ downloadId: S.NonEmptyString, transcript: S.Boolean }).pipe(
  $I.annoteSchema("LocalVideoLibraryEntry", {
    description: "The library entry of a video file and whether a transcript of it exists.",
  })
);
/**
 * Decoded entry. See {@link LocalVideoLibraryEntry} for the codec.
 *
 * @category models
 * @since 0.0.0
 */
export type LocalVideoLibraryEntry = typeof LocalVideoLibraryEntry.Type;

/**
 * One video file as the folder listing sees it, without opening the file. `folder` is the path of its folder below the
 * listed one, and empty for a video directly in it.
 *
 * **Example** (A video in a subfolder)
 *
 * ```ts
 * import type { LocalVideo } from "./LocalVideos.model.js"
 * export const video: LocalVideo = {
 *   path: "/videos/trip/clip.mp4", name: "clip.mp4", folder: "trip", size: 1024, mtimeMs: 1.5, library: null
 * }
 * ```
 *
 * @category schemas
 * @since 0.0.0
 */
export const LocalVideo = S.Struct({
  ...LocalVideoRevision.fields,
  name: S.NonEmptyString,
  folder: S.String,
  library: S.NullOr(LocalVideoLibraryEntry),
}).pipe($I.annoteSchema("LocalVideo", { description: "A video file of a folder and its library entry." }));
/**
 * Decoded video. See {@link LocalVideo} for the codec.
 *
 * @category models
 * @since 0.0.0
 */
export type LocalVideo = typeof LocalVideo.Type;

/**
 * The videos of a source and what was left out of them. `folders` counts the folders that hold the videos.
 *
 * **Details**
 *
 * `unreadable` counts the folders that could not be read. `linkedFolders` counts the links to folders that a search
 * with subfolders passed over, and `otherVideos` the video files of a kind that VidBeep does not show. `truncated`
 * tells that a limit ended the search.
 *
 * **Example** (An empty folder)
 *
 * ```ts
 * import type { LocalVideoList } from "./LocalVideos.model.js"
 * export const empty: LocalVideoList = {
 *   name: "Videos", videos: [], folders: 0, linkedFolders: 0, otherVideos: 0, unreadable: 0, truncated: false
 * }
 * ```
 *
 * @category schemas
 * @since 0.0.0
 */
export const LocalVideoList = S.Struct({
  name: S.String,
  videos: S.Array(LocalVideo),
  folders: Count,
  linkedFolders: Count,
  otherVideos: Count,
  unreadable: Count,
  truncated: S.Boolean,
}).pipe($I.annoteSchema("LocalVideoList", { description: "The videos found in a folder or in a list of files." }));
/**
 * Decoded list. See {@link LocalVideoList} for the codec.
 *
 * @category models
 * @since 0.0.0
 */
export type LocalVideoList = typeof LocalVideoList.Type;

/**
 * What a file holds. `width` and `height` are those of the upright picture, so a rotated recording is already turned.
 * A file without a picture that can be read is `Unreadable`, and one that the user may not open at all is `Denied`.
 *
 * **Example** (Shape of the tile)
 *
 * ```ts
 * import type { LocalVideoFacts } from "./LocalVideos.model.js"
 * export const ratio = (facts: LocalVideoFacts) => facts._tag === "Known" ? facts.width / facts.height : 16 / 9
 * ```
 *
 * @category schemas
 * @since 0.0.0
 */
export const LocalVideoFacts = S.Union([
  S.TaggedStruct("Known", {
    path: LocalVideoPath,
    width: S.Int.check(S.isGreaterThan(0)),
    height: S.Int.check(S.isGreaterThan(0)),
    durationMs: S.NullOr(Count),
    videoCodec: S.String,
    audioCodec: S.NullOr(S.String),
  }),
  S.TaggedStruct("Unreadable", { path: LocalVideoPath }),
  S.TaggedStruct("Denied", { path: LocalVideoPath }),
]).pipe($I.annoteSchema("LocalVideoFacts", { description: "Picture size, length and codecs of a video file." }));
/**
 * Decoded facts. See {@link LocalVideoFacts} for the codec.
 *
 * @category models
 * @since 0.0.0
 */
export type LocalVideoFacts = typeof LocalVideoFacts.Type;

/**
 * The videos to measure.
 *
 * **Example** (Measure one video)
 *
 * ```ts
 * import type { LocalVideosProbe } from "./LocalVideos.model.js"
 * export const request: LocalVideosProbe = { videos: [{ path: "/clip.mp4", size: 1024, mtimeMs: 1.5 }] }
 * ```
 *
 * @category schemas
 * @since 0.0.0
 */
export const LocalVideosProbe = S.Struct({
  videos: S.Array(LocalVideoRevision).check(S.isMinLength(1), S.isMaxLength(maxProbedVideos)),
}).pipe($I.annoteSchema("LocalVideosProbe", { description: "One batch of videos to measure." }));
/**
 * Decoded request. See {@link LocalVideosProbe} for the codec.
 *
 * @category models
 * @since 0.0.0
 */
export type LocalVideosProbe = typeof LocalVideosProbe.Type;

/**
 * The videos to move to the trash, in the state in which the user saw them.
 *
 * **Example** (Trash one video)
 *
 * ```ts
 * import type { LocalVideosTrash } from "./LocalVideos.model.js"
 * export const request: LocalVideosTrash = { videos: [{ path: "/clip.mp4", size: 1024, mtimeMs: 1.5 }] }
 * ```
 *
 * @category schemas
 * @since 0.0.0
 */
export const LocalVideosTrash = S.Struct({
  videos: S.Array(LocalVideoRevision).check(S.isMinLength(1), S.isMaxLength(maxNamedVideos)),
}).pipe($I.annoteSchema("LocalVideosTrash", { description: "The videos to move to the trash." }));
/**
 * Decoded request. See {@link LocalVideosTrash} for the codec.
 *
 * @category models
 * @since 0.0.0
 */
export type LocalVideosTrash = typeof LocalVideosTrash.Type;

/**
 * Why a video stayed where it was: it is no longer the file that was shown, it is gone, or the system refused.
 *
 * **Example** (List the reasons)
 *
 * ```ts
 * import { LocalVideoTrashFailure } from "./LocalVideos.model.js"
 * LocalVideoTrashFailure.literals.length // => 3
 * ```
 *
 * @category schemas
 * @since 0.0.0
 */
export const LocalVideoTrashFailure = LiteralKit(["changed", "missing", "refused"]).pipe(
  $I.annoteSchema("LocalVideoTrashFailure", { description: "Why a video was not moved to the trash." })
);
/**
 * Decoded reason. See {@link LocalVideoTrashFailure} for the codec.
 *
 * @category models
 * @since 0.0.0
 */
export type LocalVideoTrashFailure = typeof LocalVideoTrashFailure.Type;

/**
 * Which videos are in the trash now and which are not.
 *
 * **Example** (Everything went)
 *
 * ```ts
 * import type { LocalVideosTrashed } from "./LocalVideos.model.js"
 * export const done: LocalVideosTrashed = { trashed: ["/clip.mp4"], failed: [] }
 * ```
 *
 * @category schemas
 * @since 0.0.0
 */
export const LocalVideosTrashed = S.Struct({
  trashed: S.Array(LocalVideoPath),
  failed: S.Array(S.Struct({ path: LocalVideoPath, reason: LocalVideoTrashFailure })),
}).pipe($I.annoteSchema("LocalVideosTrashed", { description: "The result of moving videos to the trash." }));
/**
 * Decoded result. See {@link LocalVideosTrashed} for the codec.
 *
 * @category models
 * @since 0.0.0
 */
export type LocalVideosTrashed = typeof LocalVideosTrashed.Type;

/**
 * The library entry of a video after it was added. `created` is false when the library already had the file.
 *
 * **Example** (Tell a new entry from a known one)
 *
 * ```ts
 * import type { LocalVideoAdded } from "./LocalVideos.model.js"
 * export const isNew = (result: LocalVideoAdded) => result.created
 * ```
 *
 * @category schemas
 * @since 0.0.0
 */
export const LocalVideoAdded = S.Struct({ downloadId: S.NonEmptyString, created: S.Boolean }).pipe(
  $I.annoteSchema("LocalVideoAdded", { description: "The library entry of a video that was added." })
);
/**
 * Decoded result. See {@link LocalVideoAdded} for the codec.
 *
 * @category models
 * @since 0.0.0
 */
export type LocalVideoAdded = typeof LocalVideoAdded.Type;
