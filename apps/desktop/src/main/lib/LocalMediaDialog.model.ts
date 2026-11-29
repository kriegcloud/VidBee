import { $DesktopId } from "@vidbee/identity/packages";
import { LiteralKit } from "@vidbee/schema/LiteralKit";
import * as Option from "effect/Option";
import * as S from "effect/Schema";
import * as Str from "effect/String";

const $I = $DesktopId.create("main/lib/LocalMediaDialog.model");

/**
 * Lowercase audio extensions accepted by the local media dialog.
 *
 * **Example** (Read the audio extension tuple)
 *
 * ```ts
 * import { LocalAudioExtension } from "./LocalMediaDialog.model.js"
 * LocalAudioExtension.literals[0] === "aac"
 * ```
 *
 * @category schemas
 * @since 0.0.0
 */
export const LocalAudioExtension = LiteralKit(["aac", "aiff", "flac", "m4a", "mp3", "ogg", "opus", "wav", "wma"]).pipe(
  $I.annoteSchema("LocalAudioExtension", {
    description: "Lowercase audio extensions accepted by the local media dialog.",
  })
);
/**
 * Lowercase video extensions accepted by the local media dialog.
 *
 * **Example** (Read the video extension tuple)
 *
 * ```ts
 * import { LocalVideoExtension } from "./LocalMediaDialog.model.js"
 * LocalVideoExtension.literals[0] === "3gp"
 * ```
 *
 * @category schemas
 * @since 0.0.0
 */
export const LocalVideoExtension = LiteralKit([
  "3gp",
  "avi",
  "m4v",
  "mkv",
  "mov",
  "mp4",
  "mpeg",
  "mpg",
  "webm",
  "wmv",
]).pipe(
  $I.annoteSchema("LocalVideoExtension", {
    description: "Lowercase video extensions accepted by the local media dialog.",
  })
);
/**
 * Audio or video classification for one local path.
 *
 * **Example** (Read the kind literals)
 *
 * ```ts
 * import * as A from "effect/Array"
 * import { LocalMediaKind } from "./LocalMediaDialog.model.js"
 * A.join(LocalMediaKind.literals, ",") === "audio,video"
 * ```
 *
 * @category schemas
 * @since 0.0.0
 */
export const LocalMediaKind = LiteralKit(["audio", "video"]).pipe(
  $I.annoteSchema("LocalMediaKind", {
    description: "Audio or video classification for one local path.",
  })
);

/**
 * Audio extensions in dialog order. This is the schema tuple, not a second list.
 *
 * **Example** (Count audio extensions)
 *
 * ```ts
 * import { LOCAL_AUDIO_EXTENSIONS } from "./LocalMediaDialog.model.js"
 * LOCAL_AUDIO_EXTENSIONS.length === 9
 * ```
 *
 * @category constants
 * @since 0.0.0
 */
export const LOCAL_AUDIO_EXTENSIONS: typeof LocalAudioExtension.literals = LocalAudioExtension.literals;
/**
 * Video extensions in dialog order. This is the schema tuple, not a second list.
 *
 * **Example** (Count video extensions)
 *
 * ```ts
 * import { LOCAL_VIDEO_EXTENSIONS } from "./LocalMediaDialog.model.js"
 * LOCAL_VIDEO_EXTENSIONS.length === 10
 * ```
 *
 * @category constants
 * @since 0.0.0
 */
export const LOCAL_VIDEO_EXTENSIONS: typeof LocalVideoExtension.literals = LocalVideoExtension.literals;

/**
 * One native file-dialog filter. Each call builds fresh extension arrays.
 *
 * **Example** (Construct one filter)
 *
 * ```ts
 * import { MediaFileDialogFilter } from "./LocalMediaDialog.model.js"
 * MediaFileDialogFilter.make({ extensions: ["mp4"], name: "Video" }).name === "Video"
 * ```
 *
 * @category schemas
 * @since 0.0.0
 */
export class MediaFileDialogFilter extends S.Class<MediaFileDialogFilter, { readonly brand: unique symbol }>(
  $I`MediaFileDialogFilter`
)(
  {
    extensions: S.Array(S.String).pipe(S.mutable),
    name: S.String,
  },
  $I.annoteClass("MediaFileDialogFilter", {
    description: "Native file-dialog name and extensions for local media.",
  })
) {}

const posixBasename = (filePath: string): string => {
  const stripped = Str.replace(/\/+$/, "")(filePath);
  const body = stripped === "" ? (filePath === "" ? "" : "/") : stripped;
  return Option.match(Str.lastIndexOf("/")(body), {
    onNone: () => body,
    onSome: (index) => Str.slice(index + 1)(body),
  });
};

const extensionOf = (filePath: string): string => {
  const name = posixBasename(filePath);
  return Option.match(Str.lastIndexOf(".")(name), {
    onNone: () => "",
    onSome: (dot) => (dot <= 0 || dot === name.length - 1 ? "" : Str.toLowerCase(Str.slice(dot + 1)(name))),
  });
};

/**
 * Classifies a local path as audio or video. A leading dot, a trailing dot, and an unknown extension are unclassified.
 *
 * **Example** (Classify a video path)
 *
 * ```ts
 * import { localMediaKind } from "./LocalMediaDialog.model.js"
 * localMediaKind("clip.MP4") === "video"
 * ```
 *
 * @category utilities
 * @since 0.0.0
 */
export const localMediaKind = (filePath: string): LocalMediaKind | null => {
  const extension = extensionOf(filePath);
  if (S.is(LocalAudioExtension)(extension)) return "audio";
  if (S.is(LocalVideoExtension)(extension)) return "video";
  return null;
};

/**
 * Builds the four native dialog filters, including the unchanged all-files filter.
 *
 * **Example** (Read the last filter name)
 *
 * ```ts
 * import * as A from "effect/Array"
 * import * as Option from "effect/Option"
 * import { mediaFileDialogFilters } from "./LocalMediaDialog.model.js"
 * Option.match(A.last(mediaFileDialogFilters()), {
 *   onNone: () => false,
 *   onSome: (filter) => filter.name === "All Files",
 * })
 * ```
 *
 * @category utilities
 * @since 0.0.0
 */
export const mediaFileDialogFilters = (): ReadonlyArray<MediaFileDialogFilter> => [
  MediaFileDialogFilter.make({
    extensions: [...LOCAL_AUDIO_EXTENSIONS, ...LOCAL_VIDEO_EXTENSIONS],
    name: "Audio and Video",
  }),
  MediaFileDialogFilter.make({ extensions: [...LOCAL_AUDIO_EXTENSIONS], name: "Audio" }),
  MediaFileDialogFilter.make({ extensions: [...LOCAL_VIDEO_EXTENSIONS], name: "Video" }),
  MediaFileDialogFilter.make({ extensions: ["*"], name: "All Files" }),
];

/**
 * Decoded local-media kind.
 *
 * @category type-level
 * @since 0.0.0
 */
export type LocalMediaKind = typeof LocalMediaKind.Type;
