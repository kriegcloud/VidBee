import { $DesktopId } from "@vidbee/identity/packages";
import { LiteralKit } from "@vidbee/schema/LiteralKit";
import * as Effect from "effect/Effect";
import * as Result from "effect/Result";
import * as S from "effect/Schema";
import type { AcknowledgementFailure } from "./Downloads.atoms.js";

const $Metadata = $DesktopId.create("renderer/src/store/Metadata.atoms");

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
export const VideoInfoCommandProcedure = LiteralKit(["Downloads.GetVideoInfoWithCommand"]);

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
 * One format row, checked the same way as the media picker.
 *
 * @category models
 * @since 0.0.0
 */
export interface MetadataFormat {
  readonly acodec?: string;
  readonly format_id?: string;
  readonly formatId?: string;
  readonly vcodec?: string;
  readonly video_ext?: string;
  readonly videoExt?: string;
}

/**
 * Video-info command result consumed by the dialog.
 *
 * @category models
 * @since 0.0.0
 */
export interface VideoInfoCommandResult {
  readonly error?: string;
  readonly info?: { readonly formats?: ReadonlyArray<MetadataFormat> };
  readonly ytDlpCommand?: string;
}

/**
 * Dialog fields owned by one metadata session. Empty fields stay null, matching the video-info atoms.
 *
 * @category models
 * @since 0.0.0
 */
export interface MetadataSnapshot {
  readonly command: string | null;
  readonly error: string | null;
  readonly loading: boolean;
  readonly sourceUrl: string | null;
  readonly video: unknown;
}

const presentText = (value: string | undefined): boolean => value !== undefined && value !== "";

/**
 * True when a format can be downloaded as video or audio. This matches the shared picker, including audio-only rows.
 *
 * **Example** (Reject a row without a format id)
 *
 * ```ts
 * import { hasDownloadableFormats } from "./Metadata.atoms.js"
 * export const rejected = hasDownloadableFormats([{ vcodec: "avc1" }]);
 * rejected // => false
 * ```
 *
 * @category predicates
 * @since 0.0.0
 */
export const hasDownloadableFormats = (formats: ReadonlyArray<MetadataFormat> | undefined): boolean => {
  if (formats === undefined) return false;
  for (const format of formats) {
    const formatId = presentText(format.formatId) ? format.formatId : format.format_id;
    if (!presentText(formatId)) continue;
    const videoExt = format.videoExt ?? format.video_ext;
    const hasVideo = presentText(format.vcodec) && format.vcodec !== "none";
    const hasAudio = presentText(format.acodec) && format.acodec !== "none";
    const videoExtAbsent = videoExt === undefined || videoExt === "";
    if (
      (videoExt !== "none" && hasVideo) ||
      (hasAudio && (videoExtAbsent || videoExt === "none" || hasVideo === false))
    ) {
      return true;
    }
  }
  return false;
};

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
  let currentRequestId = 0;
  let video: unknown = null;
  let sourceUrl: string | null = null;
  let loading = false;
  let error: string | null = null;
  let command: string | null = null;
  const isCurrentRequest = (requestId: number): boolean =>
    policy?.acceptStale === true ? true : requestId === currentRequestId;
  const snapshot = (): MetadataSnapshot => ({ video, sourceUrl, loading, error, command });
  const beginLoading = () => {
    loading = true;
    error = null;
    command = null;
    video = null;
    sourceUrl = null;
  };
  const publish = (requestId: number, result: VideoInfoCommandResult, url: string, fallback: string) => {
    if (!isCurrentRequest(requestId)) return snapshot();
    command = result.ytDlpCommand === undefined ? null : result.ytDlpCommand;
    if (result.info !== undefined && hasDownloadableFormats(result.info.formats)) {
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
    beginRequest: () => {
      currentRequestId += 1;
      return currentRequestId;
    },
    invalidate: () => {
      currentRequestId += 1;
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
