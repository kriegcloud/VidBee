import { $DesktopId } from "@vidbee/identity/packages";
import { LiteralKit } from "@vidbee/schema/LiteralKit";
import { DownloadCookieSource } from "@vidbee/task-queue/Task.model";
import * as Effect from "effect/Effect";
import * as P from "effect/Predicate";
import * as S from "effect/Schema";
import * as Str from "effect/String";
import { RemoteCaptionSnapshot } from "../../renderer/src/transport/census/RemoteCaptions.model.js";

const $I = $DesktopId.create("main/lib/SubtitleDownload.model");

const Tracks = S.Struct({ auto: S.Boolean, id: S.String, label: S.String, language: S.String }).pipe(
  S.Array,
  S.mutable
);
const ObservedTime = S.declare(P.isNumber);
const Snapshot = S.Struct({
  ...RemoteCaptionSnapshot.fields,
  status: LiteralKit(["running", "error", "completed"]),
  errorCode: S.NullOr(LiteralKit(["noCaptions", "unavailable", "blocked", "network"])),
  tracks: Tracks,
  segments: S.Struct({ end: ObservedTime, start: ObservedTime, text: S.String }).pipe(S.Array, S.mutable),
  cookieSources: DownloadCookieSource.pipe(S.Array, S.mutable, S.optionalKey),
});
const Format = LiteralKit(["srt", "vtt"]);
const SubtitleLanguage = S.Trim.check(
  S.isMaxLength(64),
  S.isPattern(/^[a-z]{2,3}(?:[-_][a-z0-9]{2,8})*$/i),
  S.makeFilter((tag) => Str.toLowerCase(tag) !== "all" || "Provide one subtitle language tag")
);

/** Options normalized when dispatching a subtitle queue attempt.
 * **Example** (Use the default subtitle format)
 * ```ts
 * import { SubtitleQueueOptions } from "./SubtitleDownload.model.js"
 * import * as S from "effect/Schema"
 * S.decodeUnknownSync(SubtitleQueueOptions)({}).format // => "srt"
 * ```
 * @category schemas
 * @since 0.0.0
 */
export const SubtitleQueueOptions = S.Struct({
  language: S.optional(SubtitleLanguage),
  format: Format.pipe(S.withDecodingDefault(Effect.succeed("srt"))),
  languages: S.String.pipe(S.Array, S.optional),
  customDownloadPath: S.optional(S.String),
}).pipe(
  $I.annoteSchema("SubtitleQueueOptions", { description: "Subtitle language and export format for queue input." })
);

/** Normalized subtitle input with optional title and process callback supplied by the owning attempt.
 *
 * @category models
 * @since 0.0.0
 */
export type SubtitleOptions = typeof SubtitleQueueOptions.Type & {
  readonly title?: string | undefined;
  readonly onProcess?: ((child: { kill: () => void; pid?: number }) => void) | undefined;
};

/** Successful publication includes its still-owned path and the original caption observation.
 * **Example** (Inspect the output fields)
 * ```ts
 * import { SubtitleDownloadResult } from "./SubtitleDownload.model.js"
 * SubtitleDownloadResult.fields.path
 * ```
 * @category schemas
 * @since 0.0.0
 */
export const SubtitleDownloadResult = S.Struct({
  path: S.String,
  bytes: S.Finite,
  format: Format,
  title: S.String,
  language: S.UndefinedOr(S.String),
  tracks: Tracks,
  segmentCount: S.Finite,
  snapshot: Snapshot,
}).pipe($I.annoteSchema("SubtitleDownloadResult", { description: "File publication and caption provenance." }));

/** Result of one caption extraction and file publication.
 *
 * @category models
 * @since 0.0.0
 */
export type SubtitleDownloadResult = typeof SubtitleDownloadResult.Type;
