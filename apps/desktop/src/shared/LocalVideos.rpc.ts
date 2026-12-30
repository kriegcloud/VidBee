import * as Rpc from "effect/rpc/Rpc";
import * as RpcGroup from "effect/rpc/RpcGroup";
import * as S from "effect/Schema";
import { DesktopOperationError } from "./DesktopOperation.errors.js";
import {
  LocalVideoAdded,
  LocalVideoFacts,
  LocalVideoList,
  LocalVideoPath,
  LocalVideoRevision,
  LocalVideoSource,
  LocalVideosProbe,
  LocalVideosTrash,
  LocalVideosTrashed,
  maxNamedVideos,
} from "./LocalVideos.model.js";
import { VideoWindowOpen } from "./VideoWindow.model.js";

/**
 * Commands of the video window: list, measure, picture and trash the videos of a folder, open another window, and hand a
 * video to the library.
 *
 * **Example** (Find the command that reads a folder)
 *
 * ```ts
 * import { LocalVideosRpcs } from "./LocalVideos.rpc.js"
 * LocalVideosRpcs.requests.has("LocalVideos.List") // => true
 * ```
 *
 * @category rpc
 * @since 0.0.0
 */
export const LocalVideosRpcs = RpcGroup.make(
  Rpc.make("LocalVideos.List", { payload: LocalVideoSource, success: LocalVideoList, error: DesktopOperationError }),
  Rpc.make("LocalVideos.Probe", {
    payload: LocalVideosProbe,
    success: S.Array(LocalVideoFacts),
    error: DesktopOperationError,
  }),
  Rpc.make("LocalVideos.Poster", {
    payload: S.Struct({ path: LocalVideoPath }),
    success: S.NullOr(S.String),
    error: DesktopOperationError,
  }),
  Rpc.make("LocalVideos.Trash", {
    payload: LocalVideosTrash,
    success: LocalVideosTrashed,
    error: DesktopOperationError,
  }),
  Rpc.make("LocalVideos.Open", { payload: VideoWindowOpen, error: DesktopOperationError }),
  Rpc.make("LocalVideos.AddToLibrary", {
    payload: S.Struct({ path: LocalVideoPath }),
    success: LocalVideoAdded,
    error: DesktopOperationError,
  }),
  Rpc.make("LocalVideos.Transcribe", {
    payload: S.Struct({ paths: S.Array(LocalVideoPath).check(S.isMinLength(1), S.isMaxLength(maxNamedVideos)) }),
    error: DesktopOperationError,
  }),
  Rpc.make("LocalVideos.SaveTranscript", {
    payload: S.Struct({ downloadId: S.NonEmptyString, video: LocalVideoRevision }),
    success: LocalVideoPath,
    error: DesktopOperationError,
  }),
  Rpc.make("LocalVideos.ShowTranscript", {
    payload: S.Struct({ downloadId: S.NonEmptyString }),
    error: DesktopOperationError,
  })
);
