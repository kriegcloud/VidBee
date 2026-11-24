import { $DesktopId } from "@vidbee/identity/packages";
import { LiteralKit } from "@vidbee/schema/LiteralKit";
import * as Effect from "effect/Effect";
import * as S from "effect/Schema";
import { DownloadOptions } from "../../../shared/Downloads.model.js";
import { DownloadsRpcs } from "../../../shared/Downloads.rpc.js";
import { DocumentDelivery } from "../transport/DocumentDelivery.service.js";
import { DesktopRpcClient } from "../transport/ElectronRpcClient.layer.js";
import { makeDownloadLedger } from "./DownloadLedger.model.js";
import type { Cut } from "../transport/DocumentDelivery.model.js";

const $Downloads = $DesktopId.create("renderer/src/store/Downloads.atoms");

/**
 * Names the download command whose boolean acknowledgement must stay false.
 *
 * **Example** (Reject a renamed command)
 *
 * ```ts
 * import { StartDownloadProcedure } from "./Downloads.atoms.js"
 * import * as S from "effect/Schema"
 * import * as Result from "effect/Result"
 * export const decoded = S.decodeUnknownResult(StartDownloadProcedure)("Downloads.Other");
 * Result.isFailure(decoded) // => true
 * ```
 *
 * @category schemas
 * @since 0.0.0
 */
export const StartDownloadProcedure = LiteralKit(["Downloads.StartDownload"]);

/**
 * Names the metadata read the dialog issues for one URL.
 *
 * **Example** (Accept the video-info command)
 *
 * ```ts
 * import { VideoInfoProcedure } from "./Downloads.atoms.js"
 * import * as S from "effect/Schema"
 * import * as Result from "effect/Result"
 * export const decoded = S.decodeResult(VideoInfoProcedure)("Downloads.GetVideoInfoWithCommand");
 * Result.isSuccess(decoded) // => true
 * ```
 *
 * @category schemas
 * @since 0.0.0
 */
export const VideoInfoProcedure = LiteralKit(["Downloads.GetVideoInfoWithCommand"]);

/**
 * A completed RPC reply. Callers await `cuts` before reading `exit`.
 *
 * @category models
 * @since 0.0.0
 */
export interface DownloadCompletion {
  readonly cuts: ReadonlyArray<Cut>;
  readonly exit:
    | { readonly _tag: "Success"; readonly value: unknown }
    | { readonly _tag: "Failure"; readonly error: unknown };
}

/**
 * A command failed after its cuts. The message keeps a string failure, an Error message, or a fixed fallback.
 *
 * **Example** (Reject a non-object failure)
 *
 * ```ts
 * import { AcknowledgementFailure } from "./Downloads.atoms.js"
 * import * as S from "effect/Schema"
 * import * as Result from "effect/Result"
 * export const decoded = S.decodeUnknownResult(AcknowledgementFailure)(Symbol("not-wire-data"));
 * Result.isFailure(decoded) // => true
 * ```
 *
 * @category errors
 * @since 0.0.0
 */
export class AcknowledgementFailure extends S.TaggedError<AcknowledgementFailure, { readonly brand: unique symbol }>()(
  "AcknowledgementFailure",
  { message: S.String },
  $Downloads.annoteError("AcknowledgementFailure", {
    description: "A download or history command failed after its cuts were applied.",
  })
) {}

/**
 * Preserve a string or Error message on the typed acknowledgement failure.
 *
 * **Example** (Keep a string failure)
 *
 * ```ts
 * import { acknowledgementFailure } from "./Downloads.atoms.js"
 * export const failure = acknowledgementFailure("removed");
 * failure.message // => "removed"
 * ```
 *
 * @category errors
 * @since 0.0.0
 */
export const acknowledgementFailure = (error: unknown): AcknowledgementFailure =>
  AcknowledgementFailure.make({
    message: typeof error === "string" ? error : error instanceof Error ? error.message : "acknowledgement failed",
  });

/**
 * IR-5 switches. Production leaves both unset.
 *
 * **Example** (Build the faithful policy)
 *
 * ```ts
 * import { CompletionPolicy } from "./Downloads.atoms.js"
 * export const policy = CompletionPolicy.make({});
 * policy.collapseFalse // => undefined
 * ```
 *
 * @category models
 * @since 0.0.0
 */
export class CompletionPolicy extends S.Class<CompletionPolicy, { readonly brand: unique symbol }>(
  $Downloads`CompletionPolicy`
)(
  {
    collapseFalse: S.Boolean.pipe(S.optional),
    skipCuts: S.Boolean.pipe(S.optional),
  },
  $Downloads.annoteClass("CompletionPolicy", {
    description: "Switches that must stay off for a faithful download acknowledgement.",
  })
) {}

/**
 * Waits for the reply's cuts, then returns the success value. Boolean false stays false.
 *
 * **Example** (Expose a value that has no cuts)
 *
 * ```ts
 * import { exposeCompletion } from "./Downloads.atoms.js"
 * export const ready = exposeCompletion({ exit: { _tag: "Success", value: false }, cuts: [] });
 * void ready
 * ```
 *
 * @category effects
 * @since 0.0.0
 */
export const exposeCompletion = Effect.fn("Downloads.exposeCompletion")(function* (
  completion: DownloadCompletion,
  policy?: CompletionPolicy
) {
  if (policy?.skipCuts !== true) {
    const gate = yield* DocumentDelivery;
    yield* gate.awaitCuts(completion.cuts).pipe(Effect.mapError((error) => acknowledgementFailure(error)));
  }
  if (completion.exit._tag === "Failure") return yield* acknowledgementFailure(completion.exit.error);
  if (policy?.collapseFalse === true && completion.exit.value === false) return { acknowledged: false };
  return completion.exit.value;
});

/**
 * Runs one injected command and exposes its completion. Tests pass the production client method here.
 *
 * **Example** (Acknowledge one injected reply)
 *
 * ```ts
 * import { acknowledgeCommand } from "./Downloads.atoms.js"
 * import * as Effect from "effect/Effect"
 * export const command = acknowledgeCommand(Effect.succeed({ exit: { _tag: "Success", value: false }, cuts: [] }));
 * void command
 * ```
 *
 * @category effects
 * @since 0.0.0
 */
export const acknowledgeCommand = Effect.fn("Downloads.acknowledgeCommand")(function* (
  reply: Effect.Effect<DownloadCompletion, AcknowledgementFailure>,
  policy?: CompletionPolicy
) {
  const completion = yield* reply;
  return yield* exposeCompletion(completion, policy);
});

/**
 * Starts one download through the document RPC client. The boolean result is the value inside the completion, after cuts.
 *
 * **Example** (Name the start command)
 *
 * ```ts
 * import { startDownload, StartDownloadProcedure } from "./Downloads.atoms.js"
 * export const procedure = StartDownloadProcedure.literals[0];
 * void startDownload
 * procedure // => "Downloads.StartDownload"
 * ```
 *
 * @category effects
 * @since 0.0.0
 */
export const startDownload = Effect.fn("Downloads.startDownload")(function* (
  payload: { readonly id: string; readonly options: { readonly url: string; readonly type: "video" | "audio" } },
  policy?: CompletionPolicy
) {
  const transport = yield* DesktopRpcClient;
  const client = yield* transport.makeClient(DownloadsRpcs);
  const options = yield* S.decodeEffect(DownloadOptions)({
    url: payload.options.url,
    type: payload.options.type,
  }).pipe(Effect.mapError((error) => acknowledgementFailure(error)));
  const completion = yield* client["Downloads.StartDownload"]({ id: payload.id, options }).pipe(
    Effect.mapError((error) => acknowledgementFailure(error))
  );
  return yield* exposeCompletion(completion, policy);
});

export { makeDownloadLedger };
