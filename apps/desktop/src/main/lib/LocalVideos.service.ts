import { $DesktopId } from "@vidbee/identity/packages";
import * as Context from "effect/Context";
import type * as Effect from "effect/Effect";
import type { DesktopOperationError } from "../../shared/DesktopOperation.errors.js";
import type {
  LocalVideoFacts,
  LocalVideoLibraryEntry,
  LocalVideoList,
  LocalVideoRevision,
  LocalVideoSource,
  LocalVideosTrashed,
} from "../../shared/LocalVideos.model.js";

const $I = $DesktopId.create("main/lib/LocalVideos.service");

/**
 * Work on the video files of this computer. Nothing here changes a file except `trash`.
 *
 * **Details**
 *
 * `list` never opens a file. It leaves out hidden entries and does not follow links to folders, so a link back to a
 * parent cannot loop. Such a link, a folder that cannot be read and a video file of a kind that VidBeep does not show
 * are counted and skipped, but a source that cannot be read fails.
 * `probe` answers in the order of the request and never fails for one bad file. `poster` returns an address the
 * renderer can load, or null when the file has no picture. `trash` compares size and time first, so a file that was
 * replaced after the user saw it stays.
 *
 * **Example** (Name the methods)
 *
 * ```ts
 * import type { LocalVideosShape } from "./LocalVideos.service.js"
 * export const names: ReadonlyArray<keyof LocalVideosShape> = ["list", "probe", "poster", "trash"]
 * ```
 *
 * @category services
 * @since 0.0.0
 */
export interface LocalVideosShape {
  readonly list: (source: LocalVideoSource) => Effect.Effect<LocalVideoList, DesktopOperationError>;
  readonly poster: (path: string) => Effect.Effect<string | null, DesktopOperationError>;
  readonly probe: (
    videos: ReadonlyArray<LocalVideoRevision>
  ) => Effect.Effect<ReadonlyArray<LocalVideoFacts>, DesktopOperationError>;
  readonly trash: (
    videos: ReadonlyArray<LocalVideoRevision>
  ) => Effect.Effect<LocalVideosTrashed, DesktopOperationError>;
}

/**
 * The service behind the video window and the agent tools for folders of videos.
 *
 * **Example** (Read the contract)
 *
 * ```ts
 * import { LocalVideos } from "./LocalVideos.service.js"
 * void LocalVideos
 * ```
 *
 * @category services
 * @since 0.0.0
 */
export class LocalVideos extends Context.Service<LocalVideos, LocalVideosShape>()($I`LocalVideos`) {}

/**
 * One entry of a folder. A link to a file counts as a file, a link to a folder as `linkedDirectory`.
 *
 * **Example** (A video file)
 *
 * ```ts
 * import type { LocalVideoEntry } from "./LocalVideos.service.js"
 * export const entry: LocalVideoEntry = { name: "clip.mp4", kind: "file" }
 * ```
 *
 * @category models
 * @since 0.0.0
 */
export interface LocalVideoEntry {
  readonly kind: "directory" | "file" | "linkedDirectory" | "other";
  readonly name: string;
}

/**
 * What the service needs from the computer and from the running application. Every failure is a plain `Error` whose
 * message the user may read.
 *
 * **Details**
 *
 * `stat` answers null only for a missing path, and `other` for one that cannot be read. `denied` tells whether the
 * file is there and the user may not read it. `library` reads the library once for a whole list. `probe` returns the
 * text that ffprobe printed as JSON. `poster` returns null for a file without a picture. `trash` moves one file.
 *
 * **Example** (Read the contract)
 *
 * ```ts
 * import { LocalVideosHost } from "./LocalVideos.service.js"
 * void LocalVideosHost
 * ```
 *
 * @category services
 * @since 0.0.0
 */
export class LocalVideosHost extends Context.Service<
  LocalVideosHost,
  {
    readonly denied: (path: string) => Effect.Effect<boolean>;
    readonly library: Effect.Effect<(path: string) => LocalVideoLibraryEntry | null>;
    readonly poster: (path: string) => Effect.Effect<string | null, Error>;
    readonly probe: (path: string) => Effect.Effect<string, Error>;
    readonly readDirectory: (path: string) => Effect.Effect<ReadonlyArray<LocalVideoEntry>, Error>;
    readonly stat: (path: string) => Effect.Effect<{
      readonly kind: "directory" | "file" | "other";
      readonly mtimeMs: number;
      readonly size: number;
    } | null>;
    readonly trash: (path: string) => Effect.Effect<void, Error>;
  }
>()($I`LocalVideosHost`) {}
