import { LocalVideosRpcs } from "../../shared/LocalVideos.rpc.js";
import type * as Effect from "effect/Effect";
import type { DesktopOperationError } from "../../shared/DesktopOperation.errors.js";
import type { LocalVideoAdded, LocalVideoRevision } from "../../shared/LocalVideos.model.js";
import type { VideoWindowOpen } from "../../shared/VideoWindow.model.js";
import type { LocalVideosShape } from "../lib/LocalVideos.service.js";

/**
 * Everything the video window may ask for. The four methods of the service work on files. The others belong to the
 * application: its windows, its library and its transcripts.
 *
 * **Example** (Name the application's part)
 *
 * ```ts
 * import type { LocalVideosOperations } from "./LocalVideosRpc.layer.js"
 * export const names: ReadonlyArray<keyof LocalVideosOperations> = ["open", "addToLibrary", "transcribe", "showTranscript"]
 * ```
 *
 * @category models
 * @since 0.0.0
 */
export interface LocalVideosOperations extends LocalVideosShape {
  /** Add a file to the library without transcribing it. */
  readonly addToLibrary: (path: string) => Effect.Effect<LocalVideoAdded, DesktopOperationError>;
  /** Show the videos in the last used video window or in a new one. */
  readonly open: (request: VideoWindowOpen) => Effect.Effect<void, DesktopOperationError>;
  /** Save the current text next to the listed video. */
  readonly saveTranscript: (request: {
    readonly downloadId: string;
    readonly video: LocalVideoRevision;
  }) => Effect.Effect<string, DesktopOperationError>;
  /** Show the transcript of a download in the main window. */
  readonly showTranscript: (downloadId: string) => Effect.Effect<void, DesktopOperationError>;
  /** Import files for transcription and show the main window, as dropping them there does. */
  readonly transcribe: (paths: ReadonlyArray<string>) => Effect.Effect<void, DesktopOperationError>;
}

/**
 * Register the commands of the video window.
 *
 * **Example** (Mount the handlers)
 *
 * ```ts
 * import { localVideosHandlers, type LocalVideosOperations } from "./LocalVideosRpc.layer.js"
 * export const mount = (operations: LocalVideosOperations) => localVideosHandlers(operations)
 * ```
 *
 * @category layers
 * @since 0.0.0
 */
export const localVideosHandlers = (operations: LocalVideosOperations) =>
  LocalVideosRpcs.toLayer(
    LocalVideosRpcs.of({
      "LocalVideos.List": (source) => operations.list(source),
      "LocalVideos.Probe": ({ videos }) => operations.probe(videos),
      "LocalVideos.Poster": ({ path }) => operations.poster(path),
      "LocalVideos.Trash": ({ videos }) => operations.trash(videos),
      "LocalVideos.Open": (request) => operations.open(request),
      "LocalVideos.AddToLibrary": ({ path }) => operations.addToLibrary(path),
      "LocalVideos.Transcribe": ({ paths }) => operations.transcribe(paths),
      "LocalVideos.SaveTranscript": (request) => operations.saveTranscript(request),
      "LocalVideos.ShowTranscript": ({ downloadId }) => operations.showTranscript(downloadId),
    })
  );
