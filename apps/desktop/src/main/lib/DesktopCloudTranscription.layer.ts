import { CloudTranscription } from "@vidbee/transcription/CloudTranscription.service";
import { HostFailure } from "@vidbee/transcription/Transcription.errors";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { readCloudCatalog, readCloudClip, readCloudRetryFailure } from "./DesktopCloudTranscription.driver.js";
import { DesktopCloudTranscription } from "./DesktopTranscript.service.js";
import { messageOf } from "./MediaFiles.driver.js";
import { originalFailure } from "./OriginalFailure.errors.js";
import type { TranscriptionError } from "@vidbee/transcription/Transcription.errors";
import type { MainFailure } from "./DesktopTranscript.errors.js";

type Operation<A> = Effect.Effect<A, MainFailure>;
type Session = { readonly accountId: string; readonly cookie: string; readonly baseUrl: string };
type CatalogSession = Pick<Session, "cookie" | "baseUrl">;
type Upload = {
  readonly session: Session;
  readonly requestId: string;
  readonly modelId: string;
  readonly audio: Uint8Array;
  readonly signal: AbortSignal;
};

/** Desktop authentication, HTTP and publication boundaries for the existing cloud runner.
 * @category type-level
 * @since 0.0.0
 */
export interface DesktopCloudHost {
  readonly attachCancellation: (
    request: Pick<Upload, "session" | "requestId" | "signal">
  ) => Operation<Effect.Effect<void>>;
  readonly catalogResponse: (session: CatalogSession) => Operation<Response>;
  readonly catalogSession: Operation<CatalogSession>;
  readonly ffmpegPath: Operation<string>;
  readonly json: (response: Response) => Operation<unknown>;
  readonly refreshCredits: Operation<void>;
  readonly session: Operation<Session | null>;
  readonly upload: (request: Upload) => Operation<Response>;
  readonly workRoot: Operation<string>;
}

const cloudError = (operation: string, original: unknown) =>
  originalFailure({ operation, original, legacyMessage: messageOf(original) });
const clipFailure = (error: MainFailure) =>
  HostFailure.make({ operation: error.operation, legacyMessage: error.legacyMessage, cause: error.original });

const packageFailure = (error: TranscriptionError) =>
  originalFailure({
    operation: "CloudTranscribe",
    original:
      error._tag === "HostFailure"
        ? error.cause
        : new Error(
            error._tag === "BoundaryDecodeError"
              ? `Invalid transcription data at ${error.operation}.`
              : error.legacyMessage
          ),
    legacyMessage: error.legacyMessage,
  });

const finish = <A, E, E2>(operation: Effect.Effect<A, E>, cleanup: Effect.Effect<void, E2>) =>
  Effect.uninterruptibleMask((restore) =>
    Effect.gen(function* () {
      const exit = yield* Effect.exit(restore(operation));
      yield* cleanup;
      return yield* exit;
    })
  );

/** Validate catalog and paid responses before composing the acquired checkpoint runner.
 * **Example** (Supply the cloud host)
 * ```ts
 * import { desktopCloudTranscriptionLayer } from "./DesktopCloudTranscription.layer.js"
 * void desktopCloudTranscriptionLayer
 * ```
 * @category layers
 * @since 0.0.0
 */
export const desktopCloudTranscriptionLayer = (host: DesktopCloudHost) =>
  Layer.effect(DesktopCloudTranscription)(
    Effect.gen(function* () {
      const cloud = yield* CloudTranscription;
      const loadCloudTranscriptionModels = Effect.gen(function* () {
        const operation = "GetCloudModels";
        const session = yield* host.catalogSession;
        const response = yield* host.catalogResponse(session);
        if (response.status === 401)
          return yield* cloudError(operation, new Error("Sign in to use Cloud transcription"));
        if (!response.ok) return yield* cloudError(operation, new Error("Cloud transcription models are unavailable"));
        const catalog = yield* host.json(response);
        return yield* Effect.try({
          try: () => readCloudCatalog(catalog),
          catch: (error) => cloudError(operation, error),
        });
      });

      const transcribe = Effect.fnUntraced(function* (request: Upload) {
        const operation = "CloudTranscribe";
        const cleanup = yield* host.attachCancellation(request);
        return yield* finish(
          Effect.gen(function* () {
            const response = yield* host.upload(request);
            const body = yield* host.json(response);
            const accepted = yield* Effect.try({
              try: () => readCloudClip({ requestId: request.requestId, modelId: request.modelId, response, raw: body }),
              catch: (error) => cloudError(operation, error),
            });
            yield* host.refreshCredits;
            return accepted;
          }),
          cleanup
        );
      });

      const runDesktopCloudTranscription: DesktopCloudTranscription["Service"]["runDesktopCloudTranscription"] =
        Effect.fnUntraced(function* (input, sink) {
          const operation = "CloudTranscribe";
          const session = yield* host.session;
          if (session === null) return yield* cloudError(operation, new Error("Sign in to use Cloud transcription"));
          const result = yield* finish(
            Effect.gen(function* () {
              const ffmpegPath = yield* host.ffmpegPath;
              const workRoot = yield* host.workRoot;
              return yield* cloud
                .run(
                  { ...input, ffmpegPath, workRoot, accountId: session.accountId },
                  {
                    checkAbort: Effect.try({
                      try: () => input.signal.throwIfAborted(),
                      catch: (original) => clipFailure(cloudError(operation, original)),
                    }),
                    failureInfo: (error) =>
                      Effect.try({
                        try: () => readCloudRetryFailure(error),
                        catch: (original) => clipFailure(cloudError(operation, original)),
                      }),
                    partial: sink.partial,
                    progress: sink.progress,
                    transcribe: (audio, requestId, signal) =>
                      transcribe({ session, audio, requestId, signal, modelId: input.modelId }).pipe(
                        Effect.mapError(clipFailure)
                      ),
                  }
                )
                .pipe(Effect.mapError(packageFailure));
            }),
            host.refreshCredits
          );
          return { _tag: "CloudObserved", ...result };
        });

      return { loadCloudTranscriptionModels, runDesktopCloudTranscription };
    })
  );
