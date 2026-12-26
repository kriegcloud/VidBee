import { $DesktopId } from "@vidbee/identity/packages";
import { pipe } from "effect/Function";
import * as O from "effect/Option";
import * as S from "effect/Schema";
import * as Str from "effect/String";
import { LocalVideoPath, LocalVideoSource } from "./LocalVideos.model.js";

const $I = $DesktopId.create("shared/VideoWindow.model");

const route = "/videos";
const parameter = "request";

/**
 * What a video window shows. `play` is the video to start with; without it the window opens on the gallery. The window
 * keeps the request in its address, so a reload shows the same thing.
 *
 * **Example** (Play one file and step through its folder)
 *
 * ```ts
 * import type { VideoWindowRequest } from "./VideoWindow.model.js"
 * export const request: VideoWindowRequest = {
 *   source: { _tag: "Folder", path: "/videos", recursive: false }, play: "/videos/clip.mp4"
 * }
 * ```
 *
 * @category schemas
 * @since 0.0.0
 */
export const VideoWindowRequest = S.Struct({ source: LocalVideoSource, play: S.NullOr(LocalVideoPath) }).pipe(
  $I.annoteSchema("VideoWindowRequest", { description: "The videos of a window and the one to start with." })
);
/**
 * Decoded request. See {@link VideoWindowRequest} for the codec.
 *
 * @category models
 * @since 0.0.0
 */
export type VideoWindowRequest = typeof VideoWindowRequest.Type;

/**
 * Open a video window. Without `newWindow` the last used video window shows the videos.
 *
 * **Example** (Show a folder)
 *
 * ```ts
 * import type { VideoWindowOpen } from "./VideoWindow.model.js"
 * export const open: VideoWindowOpen = {
 *   source: { _tag: "Folder", path: "/videos", recursive: true }, play: null, newWindow: false
 * }
 * ```
 *
 * @category schemas
 * @since 0.0.0
 */
export const VideoWindowOpen = S.Struct({ ...VideoWindowRequest.fields, newWindow: S.Boolean }).pipe(
  $I.annoteSchema("VideoWindowOpen", { description: "The videos to show and whether they get a window of their own." })
);
/**
 * Decoded request. See {@link VideoWindowOpen} for the codec.
 *
 * @category models
 * @since 0.0.0
 */
export type VideoWindowOpen = typeof VideoWindowOpen.Type;

/**
 * Event that asks the main window to show the transcript of a download. Its only argument is the download id.
 *
 * **Example** (Name the event)
 *
 * ```ts
 * import { showTranscriptChannel } from "./VideoWindow.model.js"
 * showTranscriptChannel // => "videos:show-transcript"
 * ```
 *
 * @category constants
 * @since 0.0.0
 */
export const showTranscriptChannel = "videos:show-transcript";

const RequestText = S.fromJsonString(VideoWindowRequest).pipe(
  $I.annoteSchema("RequestText", { description: "A window request as the JSON text in the address." })
);
const encodeRequest = S.encodeOption(RequestText);
const decodeRequest = S.decodeUnknownOption(RequestText);

const parts = (hash: string) => pipe(hash, Str.replace(/^#/, ""), Str.split("?"));

/**
 * True when the address of a document belongs to a video window. Such a document never shows the main window's pages.
 *
 * **Example** (Tell the two kinds of window apart)
 *
 * ```ts
 * import { isVideoWindowHash } from "./VideoWindow.model.js"
 * isVideoWindowHash("#/videos?request=x") // => true
 * isVideoWindowHash("#/") // => false
 * ```
 *
 * @category utilities
 * @since 0.0.0
 */
export const isVideoWindowHash = (hash: string): boolean => parts(hash)[0] === route;

/**
 * Address of a video window, without the leading `#`. A request that breaks a limit of its schema gives an address that
 * {@link videoWindowRequest} rejects.
 *
 * **Example** (Write the address of a folder)
 *
 * ```ts
 * import { isVideoWindowHash, videoWindowHash } from "./VideoWindow.model.js"
 * const hash = videoWindowHash({ source: { _tag: "Folder", path: "/a#b", recursive: true }, play: null })
 * isVideoWindowHash(hash) // => true
 * ```
 *
 * @category utilities
 * @since 0.0.0
 */
export const videoWindowHash = (request: VideoWindowRequest): string =>
  `${route}?${new URLSearchParams([[parameter, O.getOrElse(encodeRequest(request), () => "")]]).toString()}`;

/**
 * Read a request back from the address. An address that was changed by hand gives nothing.
 *
 * **Example** (Reject a damaged address)
 *
 * ```ts
 * import { videoWindowRequest } from "./VideoWindow.model.js"
 * import * as O from "effect/Option"
 * O.isNone(videoWindowRequest("#/videos?request=nothing")) // => true
 * ```
 *
 * @category utilities
 * @since 0.0.0
 */
export const videoWindowRequest = (hash: string): O.Option<VideoWindowRequest> =>
  isVideoWindowHash(hash) ? decodeRequest(new URLSearchParams(parts(hash)[1] ?? "").get(parameter)) : O.none();
