import { $DesktopId } from "@vidbee/identity/packages";
import { LiteralKit } from "@vidbee/schema/LiteralKit";
import * as Arr from "effect/Array";
import * as Effect from "effect/Effect";
import * as Result from "effect/Result";
import * as S from "effect/Schema";
import { createVideoRequestCoordinator } from "./VideoRequestCoordinator.atoms.js";
import type { AcknowledgementFailure } from "./Downloads.atoms.js";

const $Metadata = $DesktopId.create("renderer/src/store/Metadata.atoms");

/**
 * True when a format list contains a video or audio stream the picker can offer.
 * A null codec and the codec `"none"` are not downloadable.
 *
 * **Example** (Reject a video codec of none)
 *
 * ```ts
 * import { hasDownloadableFormats } from "./Metadata.atoms.js"
 * hasDownloadableFormats([{ formatId: "18", vcodec: "none" }]) // => false
 * ```
 *
 * @category predicates
 * @since 0.0.0
 */
export const hasDownloadableFormats = (
  formats:
    | readonly {
        readonly formatId?: string | null;
        readonly format_id?: string | null;
        readonly vcodec?: string | null;
        readonly acodec?: string | null;
        readonly videoExt?: string | null;
        readonly video_ext?: string | null;
      }[]
    | undefined
): boolean => {
  if (formats === undefined) return false;
  return Arr.some(formats, (format) => {
    const camelId = format.formatId;
    const snakeId = format.format_id;
    const formatId = camelId !== undefined && camelId !== null && camelId !== "" ? camelId : snakeId;
    if (formatId === undefined || formatId === null || formatId === "") return false;
    const videoExt = format.videoExt ?? format.video_ext;
    const hasVideo =
      format.vcodec !== undefined && format.vcodec !== null && format.vcodec !== "" && format.vcodec !== "none";
    const hasAudio =
      format.acodec !== undefined && format.acodec !== null && format.acodec !== "" && format.acodec !== "none";
    const missingVideoExt = videoExt === undefined || videoExt === null || videoExt === "";
    return (
      (videoExt !== "none" && hasVideo) || (hasAudio && (missingVideoExt || videoExt === "none" || hasVideo === false))
    );
  });
};

/**
 * Names the command that returns video info and the yt-dlp command line together.
 *
 * **Example** (Accept the metadata command)
 *
 * ```ts
 * import { VideoInfoCommandProcedure } from "./Metadata.atoms.js"
 * import * as S from "effect/Schema"
 * import * as Result from "effect/Result"
 * export const decoded = S.decodeResult(VideoInfoCommandProcedure)("Downloads.GetVideoInfoWithCommand");
 * Result.isSuccess(decoded) // => true
 * ```
 *
 * @category schemas
 * @since 0.0.0
 */
export const VideoInfoCommandProcedure = LiteralKit(["Downloads.GetVideoInfoWithCommand"]).pipe(
  $Metadata.annoteSchema("VideoInfoCommandProcedure", {
    description: "Command that returns video info and the yt-dlp command line together.",
  })
);

/**
 * IR-5 switch. Production leaves it unset so an older request cannot overwrite a newer one.
 *
 * **Example** (Keep the stale-result guard)
 *
 * ```ts
 * import { MetadataPolicy } from "./Metadata.atoms.js"
 * export const faithful = MetadataPolicy.make({});
 * faithful.acceptStale // => undefined
 * ```
 *
 * @category schemas
 * @since 0.0.0
 */
export class MetadataPolicy extends S.Class<MetadataPolicy, { readonly brand: unique symbol }>(
  $Metadata`MetadataPolicy`
)(
  {
    acceptStale: S.Boolean.pipe(S.optional),
  },
  $Metadata.annoteClass("MetadataPolicy", {
    description: "When set, a superseded metadata reply is still published.",
  })
) {}

/**
 * Video-info command result consumed by the dialog. `info: null` is absent, the same way the video atom treats it.
 *
 * **Example** (Keep a null info result absent)
 *
 * ```ts
 * import { VideoInfoCommandResult } from "./Metadata.atoms.js"
 * export const absent: VideoInfoCommandResult = { info: null };
 * absent.info // => null
 * ```
 *
 * @category schemas
 * @since 0.0.0
 */
export const VideoInfoCommandResult = S.Struct({
  error: S.String.pipe(S.optional),
  info: S.Unknown.pipe(S.NullOr, S.optional),
  ytDlpCommand: S.String.pipe(S.optional),
}).pipe(
  $Metadata.annoteSchema("VideoInfoCommandResult", {
    description: "Video info, its command line, and the dialog error.",
  })
);
/**
 * Decoded video-info command result.
 *
 * @category type-level
 * @since 0.0.0
 */
export type VideoInfoCommandResult = typeof VideoInfoCommandResult.Type;

/**
 * Dialog fields owned by one metadata session. `command` stays undefined when the reply omitted it.
 *
 * **Example** (Read an empty dialog)
 *
 * ```ts
 * import type { MetadataSnapshot } from "./Metadata.atoms.js"
 * export const empty: MetadataSnapshot = {
 *   command: null,
 *   error: null,
 *   loading: false,
 *   sourceUrl: null,
 *   video: null,
 * };
 * empty.loading // => false
 * ```
 *
 * @category schemas
 * @since 0.0.0
 */
export const MetadataSnapshot = S.Struct({
  command: S.UndefinedOr(S.String).pipe(S.NullOr),
  error: S.String.pipe(S.NullOr),
  loading: S.Boolean,
  sourceUrl: S.String.pipe(S.NullOr),
  video: S.Unknown.pipe(S.NullOr),
}).pipe(
  $Metadata.annoteSchema("MetadataSnapshot", {
    description: "Video dialog fields projected from one metadata session.",
  })
);
/**
 * Decoded metadata dialog snapshot.
 *
 * @category type-level
 * @since 0.0.0
 */
export type MetadataSnapshot = typeof MetadataSnapshot.Type;

/**
 * Owns the single-video request generation. A newer begin or an invalidate makes older replies stale.
 *
 * **Example** (Ignore the first request after a second begin)
 *
 * ```ts
 * import { makeMetadataSession } from "./Metadata.atoms.js"
 * export const session = makeMetadataSession();
 * export const first = session.beginRequest();
 * session.beginRequest();
 * session.isCurrentRequest(first) // => false
 * ```
 *
 * @category models
 * @since 0.0.0
 */
export const makeMetadataSession = (policy?: MetadataPolicy) => {
  const requests = createVideoRequestCoordinator();
  let video: unknown = null;
  let sourceUrl: string | null = null;
  let loading = false;
  let error: string | null = null;
  let command: string | null | undefined = null;
  const isCurrentRequest = (requestId: number): boolean =>
    policy?.acceptStale === true ? true : requests.isCurrentRequest(requestId);
  const snapshot = (): MetadataSnapshot => ({ video, sourceUrl, loading, error, command });
  const beginLoading = () => {
    loading = true;
    error = null;
    command = null;
    video = null;
    sourceUrl = null;
  };
  const pickerFormats = (
    value: unknown
  ):
    | ReadonlyArray<{
        readonly formatId?: string;
        readonly format_id?: string;
        readonly vcodec?: string;
        readonly acodec?: string;
        readonly videoExt?: string;
        readonly video_ext?: string;
      }>
    | undefined => {
    if (Arr.isArray(value) === false) return undefined;
    const formats: Array<{
      formatId?: string;
      format_id?: string;
      vcodec?: string;
      acodec?: string;
      videoExt?: string;
      video_ext?: string;
    }> = [];
    for (const item of value) {
      if (typeof item !== "object" || item === null) return undefined;
      const format: {
        formatId?: string;
        format_id?: string;
        vcodec?: string;
        acodec?: string;
        videoExt?: string;
        video_ext?: string;
      } = {};
      if ("formatId" in item && typeof item.formatId === "string") format.formatId = item.formatId;
      if ("format_id" in item && typeof item.format_id === "string") format.format_id = item.format_id;
      if ("vcodec" in item && typeof item.vcodec === "string") format.vcodec = item.vcodec;
      if ("acodec" in item && typeof item.acodec === "string") format.acodec = item.acodec;
      if ("videoExt" in item && typeof item.videoExt === "string") format.videoExt = item.videoExt;
      if ("video_ext" in item && typeof item.video_ext === "string") format.video_ext = item.video_ext;
      formats.push(format);
    }
    return formats;
  };
  const formatsOf = (info: unknown): unknown => {
    if (info == null || typeof info !== "object" || !("formats" in info)) return undefined;
    return info.formats;
  };
  const publish = (requestId: number, result: VideoInfoCommandResult, url: string, fallback: string) => {
    if (!isCurrentRequest(requestId)) return snapshot();
    command = result.ytDlpCommand;
    const formats = pickerFormats(formatsOf(result.info));
    if (result.info != null && formats !== undefined && hasDownloadableFormats(formats)) {
      video = result.info;
      sourceUrl = url;
      return snapshot();
    }
    error = result.error || fallback;
    return snapshot();
  };
  const fail = (requestId: number, message: string) => {
    if (!isCurrentRequest(requestId)) return snapshot();
    error = message;
    return snapshot();
  };
  const finish = (requestId: number) => {
    if (isCurrentRequest(requestId)) loading = false;
    return snapshot();
  };
  return {
    beginRequest: () => requests.beginRequest(),
    invalidate: () => {
      requests.invalidate();
    },
    clear: () => {
      requests.invalidate();
      video = null;
      sourceUrl = null;
      loading = false;
      error = null;
      command = null;
      return snapshot();
    },
    isCurrentRequest,
    snapshot,
    beginLoading,
    publish,
    fail,
    finish,
  };
};

/**
 * One metadata session.
 *
 * @category models
 * @since 0.0.0
 */
export type MetadataSession = ReturnType<typeof makeMetadataSession>;

/**
 * Fetches video info. Loading flags are set before the read is awaited. A stale reply does not publish.
 *
 * **Example** (Fetch with an injected read)
 *
 * ```ts
 * import { fetchVideoInfo, makeMetadataSession } from "./Metadata.atoms.js"
 * import * as Effect from "effect/Effect"
 * export const session = makeMetadataSession();
 * export const fetch = fetchVideoInfo(session, "https://example.test", Effect.succeed({}), "failed");
 * void fetch
 * ```
 *
 * @category effects
 * @since 0.0.0
 */
export const fetchVideoInfo = Effect.fn("Metadata.fetchVideoInfo")(function* (
  session: MetadataSession,
  url: string,
  read: Effect.Effect<VideoInfoCommandResult, AcknowledgementFailure>,
  fallback: string
) {
  const requestId = session.beginRequest();
  session.beginLoading();
  const completed = yield* Effect.result(read);
  if (Result.isFailure(completed)) {
    const reason: unknown = completed.failure;
    const message = reason instanceof Error ? reason.message : "Failed to fetch video info";
    session.fail(requestId, message);
  } else session.publish(requestId, completed.success, url, fallback);
  return session.finish(requestId);
});
