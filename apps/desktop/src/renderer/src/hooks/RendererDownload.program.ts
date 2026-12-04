import { LiteralKit } from "@vidbee/schema/LiteralKit";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import { dual } from "effect/Function";
import * as S from "effect/Schema";
import * as Str from "effect/String";
import { LocalPosterRequest } from "../../../shared/Downloads.model.js";
import { DownloadsRpcs } from "../../../shared/Downloads.rpc.js";
import { FilesRpcs } from "../../../shared/Files.rpc.js";
import { traceRendererCall } from "../../../shared/RendererTracePolicy.service.js";
import { ThumbnailRpcs } from "../../../shared/Thumbnail.rpc.js";
import { acknowledgeCommand, acknowledgementFailure } from "../store/Downloads.atoms.js";
import { readHistory } from "../store/History.atoms.js";
import { TranscriptRpcs } from "../transport/census/Transcript.rpc.js";
import { DocumentDelivery } from "../transport/DocumentDelivery.service.js";
import { DesktopRpcClient } from "../transport/ElectronRpcClient.layer.js";
import { RpcArray } from "../transport/RpcField.model.js";
import { RpcObserved } from "../transport/RpcObservation.model.js";
import type { Scope } from "effect/Scope";
import type { AcknowledgementFailure } from "../store/Downloads.atoms.js";
import type { Cut, Token } from "../transport/DocumentDelivery.model.js";

type HistoryServices = DesktopRpcClient | Scope;
/** Success channel for `Thumbnail.GetThumbnailPath` (frozen RPC contract). */
const ThumbnailPathSuccess = S.NullOr(S.String).pipe(RpcObserved);

/** Success channel for `Thumbnail.GetLocalPoster`. */
const LocalPosterPathSuccess = S.NullOr(S.String).pipe(RpcObserved);

/** Success channel for `Files.SelectMediaFiles`. */
const SelectMediaFilesSuccess = RpcArray(S.String).pipe(RpcObserved);

const decodeCommandSuccess = <C extends S.Constraint>(schema: C, value: unknown) =>
  S.decodeEffect(schema)(value).pipe(Effect.mapError((error) => acknowledgementFailure(error)));

/**
 * Names the thumbnail read the history rows issue.
 *
 * **Example** (Accept the thumbnail command)
 *
 * ```ts
 * import { ThumbnailPathProcedure } from "./RendererDownload.program.js"
 * import * as S from "effect/Schema"
 * import * as Result from "effect/Result"
 * export const decoded = S.decodeResult(ThumbnailPathProcedure)("Thumbnail.GetThumbnailPath");
 * Result.isSuccess(decoded) // => true
 * ```
 *
 * @category schemas
 * @since 0.0.0
 */
export const ThumbnailPathProcedure = LiteralKit(["Thumbnail.GetThumbnailPath"]);

/**
 * Names the local poster read.
 *
 * **Example** (Accept the poster command)
 *
 * ```ts
 * import { LocalPosterProcedure } from "./RendererDownload.program.js"
 * import * as S from "effect/Schema"
 * import * as Result from "effect/Result"
 * export const decoded = S.decodeResult(LocalPosterProcedure)("Thumbnail.GetLocalPoster");
 * Result.isSuccess(decoded) // => true
 * ```
 *
 * @category schemas
 * @since 0.0.0
 */
export const LocalPosterProcedure = LiteralKit(["Thumbnail.GetLocalPoster"]);

/**
 * Names the native media picker.
 *
 * **Example** (Accept the picker command)
 *
 * ```ts
 * import { SelectMediaProcedure } from "./RendererDownload.program.js"
 * import * as S from "effect/Schema"
 * import * as Result from "effect/Result"
 * export const decoded = S.decodeResult(SelectMediaProcedure)("Files.SelectMediaFiles");
 * Result.isSuccess(decoded) // => true
 * ```
 *
 * @category schemas
 * @since 0.0.0
 */
export const SelectMediaProcedure = LiteralKit(["Files.SelectMediaFiles"]);

/**
 * Names the local import command.
 *
 * **Example** (Accept the import command)
 *
 * ```ts
 * import { ImportLocalProcedure } from "./RendererDownload.program.js"
 * import * as S from "effect/Schema"
 * import * as Result from "effect/Result"
 * export const decoded = S.decodeResult(ImportLocalProcedure)("Transcript.ImportLocal");
 * Result.isSuccess(decoded) // => true
 * ```
 *
 * @category schemas
 * @since 0.0.0
 */
export const ImportLocalProcedure = LiteralKit(["Transcript.ImportLocal"]);

/**
 * How a thumbnail URL is shown. Remote URLs are the only ones fetched.
 *
 * **Example** (A blob URL is not fetched)
 *
 * ```ts
 * import { ThumbnailUrlClass } from "./RendererDownload.program.js"
 * import * as S from "effect/Schema"
 * import * as Result from "effect/Result"
 * export const decoded = S.decodeResult(ThumbnailUrlClass)("blob");
 * Result.isSuccess(decoded) // => true
 * ```
 *
 * @category schemas
 * @since 0.0.0
 */
export const ThumbnailUrlClass = LiteralKit(["empty", "blob", "local", "remote"]);

/**
 * Classify a thumbnail URL. `scheme` is the app protocol prefix, for example `vidbee://`.
 *
 * **Example** (An empty URL does not fetch)
 *
 * ```ts
 * import { classifyThumbnailUrl } from "./RendererDownload.program.js"
 * classifyThumbnailUrl(null, "vidbee://") // => "empty"
 * ```
 *
 * @category utilities
 * @since 0.0.0
 */
const classifyThumbnailUrlBody = (url: string | null | undefined, scheme: string): typeof ThumbnailUrlClass.Type => {
  if (url === null || url === undefined || url === "") return "empty";
  if (Str.startsWith("blob:")(url)) return "blob";
  if (Str.startsWith(scheme)(url) || Str.startsWith("file://")(url) || Str.startsWith("data:")(url)) return "local";
  return "remote";
};

/** Classify a thumbnail URL. The scheme-first form is the pipeable overload.
 *
 * **Example** (An empty URL is empty)
 *
 * ```ts
 * import { classifyThumbnailUrl } from "./RendererDownload.program.js"
 * classifyThumbnailUrl(null, "vidbee://") // => "empty"
 * ```
 *
 * @category utilities
 * @since 0.0.0
 */
export const classifyThumbnailUrl: {
  (scheme: string): (url: string | null | undefined) => typeof ThumbnailUrlClass.Type;
  (url: string | null | undefined, scheme: string): typeof ThumbnailUrlClass.Type;
} = dual(2, classifyThumbnailUrlBody);

/**
 * Names the steps that follow a local-media import.
 *
 * **Example** (Accept a history insert)
 *
 * ```ts
 * import { ImportApplicationStepKind } from "./RendererDownload.program.js"
 * import * as S from "effect/Schema"
 * import * as Result from "effect/Result"
 * export const decoded = S.decodeResult(ImportApplicationStepKind)("add-history");
 * Result.isSuccess(decoded) // => true
 * ```
 *
 * @category schemas
 * @since 0.0.0
 */
export const ImportApplicationStepKind = LiteralKit([
  "add-history",
  "load-transcripts",
  "navigate",
  "toast-success",
  "toast-unsupported",
]);

/**
 * One ordered consequence of an import result.
 *
 * **Example** (Navigate to the first imported id)
 *
 * ```ts
 * import type { ImportApplicationStep } from "./RendererDownload.program.js"
 * const step: ImportApplicationStep = { _tag: "navigate", downloadId: "a" };
 * step._tag // => "navigate"
 * ```
 *
 * @category models
 * @since 0.0.0
 */
export type ImportApplicationStep =
  | { readonly _tag: "add-history"; readonly index: number }
  | { readonly _tag: "load-transcripts" }
  | { readonly _tag: "navigate"; readonly downloadId: string }
  | { readonly _tag: "toast-success"; readonly count: number }
  | { readonly _tag: "toast-unsupported" };

/**
 * Order the history inserts, transcript reload, navigation, and toasts for one import result.
 * An empty download id does not navigate. `navigate === false` suppresses the route change.
 *
 * **Example** (Rejected-only results toast the unsupported message)
 *
 * ```ts
 * import { importApplicationSteps } from "./RendererDownload.program.js"
 * importApplicationSteps({ imported: [], rejected: [{}] }, undefined)[0]?._tag // => "toast-unsupported"
 * ```
 *
 * @category utilities
 * @since 0.0.0
 */
const importApplicationStepsBody = (
  result: {
    readonly imported: ReadonlyArray<{ readonly downloadId: string }>;
    readonly rejected: ReadonlyArray<unknown>;
  },
  navigate: boolean | undefined
): ReadonlyArray<ImportApplicationStep> => {
  const steps: Array<ImportApplicationStep> = [];
  for (let index = 0; index < result.imported.length; index += 1) steps.push({ _tag: "add-history", index });
  if (result.imported.length > 0) {
    steps.push({ _tag: "load-transcripts" });
    const firstId = result.imported[0]?.downloadId;
    if (navigate !== false && firstId !== undefined && firstId !== "") {
      steps.push({ _tag: "navigate", downloadId: firstId });
    }
    steps.push({ _tag: "toast-success", count: result.imported.length });
  }
  if (result.rejected.length > 0 && result.imported.length === 0) steps.push({ _tag: "toast-unsupported" });
  return steps;
};

/** Order import consequences. The navigate-first form is the pipeable overload.
 *
 * **Example** (A rejected-only result toasts unsupported)
 *
 * ```ts
 * import { importApplicationSteps } from "./RendererDownload.program.js"
 * importApplicationSteps({ imported: [], rejected: ["bad"] }, true).length // => 1
 * ```
 *
 * @category utilities
 * @since 0.0.0
 */
export const importApplicationSteps: {
  (
    navigate: boolean | undefined
  ): (result: {
    readonly imported: ReadonlyArray<{ readonly downloadId: string }>;
    readonly rejected: ReadonlyArray<unknown>;
  }) => ReadonlyArray<ImportApplicationStep>;
  (
    result: {
      readonly imported: ReadonlyArray<{ readonly downloadId: string }>;
      readonly rejected: ReadonlyArray<unknown>;
    },
    navigate: boolean | undefined
  ): ReadonlyArray<ImportApplicationStep>;
} = dual(2, importApplicationStepsBody);

/**
 * Empty path lists do not call the import client.
 *
 * **Example** (An empty list is not requested)
 *
 * ```ts
 * import { shouldRequestImport } from "./RendererDownload.program.js"
 * shouldRequestImport([]) // => false
 * ```
 *
 * @category utilities
 * @since 0.0.0
 */
export const shouldRequestImport = (paths: ReadonlyArray<string>): boolean => paths.length > 0;

/**
 * Context rows for one origin. The `all` filter publishes nothing.
 *
 * **Example** (All origins publish no context rows)
 *
 * ```ts
 * import { originContextRecords } from "./RendererDownload.program.js"
 * originContextRecords({
 *   records: [{ id: "a", url: "https://example.test" }],
 *   originFilter: "all",
 *   matchesPlatform: () => true,
 *   originOf: () => "browser",
 * }).length // => 0
 * ```
 *
 * @category utilities
 * @since 0.0.0
 */
export const originContextRecords = <R extends { readonly id: string; readonly url: string }>(input: {
  readonly records: ReadonlyArray<R>;
  readonly originFilter: string;
  readonly matchesPlatform: (url: string) => boolean;
  readonly originOf: (id: string) => string | undefined;
}): ReadonlyArray<R> => {
  if (input.originFilter === "all") return [];
  const next: Array<R> = [];
  for (const record of input.records) {
    if (input.matchesPlatform(record.url) && input.originOf(record.id) === input.originFilter) next.push(record);
  }
  return next;
};

/**
 * True when both lists hold the same record objects in order.
 *
 * **Example** (A replaced object is a different list)
 *
 * ```ts
 * import { sameContextRecords } from "./RendererDownload.program.js"
 * sameContextRecords([{}], [{}]) // => false
 * ```
 *
 * @category utilities
 * @since 0.0.0
 */
const sameContextRecordsBody = <R>(left: ReadonlyArray<R>, right: ReadonlyArray<R>): boolean => {
  if (left.length !== right.length) return false;
  for (let index = 0; index < left.length; index += 1) {
    if (left[index] !== right[index]) return false;
  }
  return true;
};

/** Compare context rows by object identity. The right-first form is the pipeable overload.
 *
 * **Example** (The same object matches)
 *
 * ```ts
 * import { sameContextRecords } from "./RendererDownload.program.js"
 * const row = { id: "a" }
 * sameContextRecords([row], [row]) // => true
 * ```
 *
 * @category utilities
 * @since 0.0.0
 */
export const sameContextRecords: {
  <R>(right: ReadonlyArray<R>): (left: ReadonlyArray<R>) => boolean;
  <R>(left: ReadonlyArray<R>, right: ReadonlyArray<R>): boolean;
} = dual(2, sameContextRecordsBody);

const applyWatchCut = (
  apply: (cut: Cut) => void,
  event: { readonly _tag: string; readonly token: Token; readonly epoch: string; readonly sequence?: number }
): void => {
  if (event._tag === "Registered") {
    apply({ token: event.token, epoch: event.epoch, through: 0 });
    return;
  }
  apply({ token: event.token, epoch: event.epoch, through: event.sequence ?? 0 });
};

/**
 * Keep a downloads-family watch open, then read history with the registered token.
 * Observations are acknowledged so the watch buffer can move. Download events themselves
 * stay with the download-events hook.
 *
 * **Example** (Name the effect)
 *
 * ```ts
 * import { loadHistoryFromClients } from "./RendererDownload.program.js"
 * void loadHistoryFromClients
 * ```
 *
 * @category effects
 * @since 0.0.0
 */
export const loadHistoryFromClients = Effect.fnUntraced(function* (input: {
  readonly consume: (
    use: (event: {
      readonly _tag: string;
      readonly token: Token;
      readonly epoch: string;
      readonly sequence?: number;
    }) => Effect.Effect<void, AcknowledgementFailure, HistoryServices>
  ) => Effect.Effect<void, AcknowledgementFailure, HistoryServices>;
  readonly read: (token: Token) => Effect.Effect<unknown, AcknowledgementFailure, HistoryServices>;
  readonly apply: (cut: Cut) => void;
}) {
  const ready = yield* Deferred.make<Token, AcknowledgementFailure>();
  return yield* Effect.scoped(
    Effect.gen(function* () {
      const scope = yield* Effect.scope;
      yield* Effect.forkIn(
        input
          .consume((event) =>
            Effect.sync(() => {
              applyWatchCut(input.apply, event);
              if (event._tag === "Registered" && !Deferred.isDoneUnsafe(ready)) {
                Deferred.doneUnsafe(ready, Effect.succeed(event.token));
              }
            })
          )
          .pipe(Effect.tapError((error) => (Deferred.isDoneUnsafe(ready) ? Effect.void : Deferred.fail(ready, error)))),
        scope
      );
      const token = yield* Deferred.await(ready);
      return yield* input.read(token);
    })
  );
}, traceRendererCall("HistorySync.loadFromClients"));

/**
 * Read history through the document client. The watch stays open until the read's cuts settle.
 *
 * **Example** (Name the effect)
 *
 * ```ts
 * import { loadHistoryFromDocument } from "./RendererDownload.program.js"
 * void loadHistoryFromDocument
 * ```
 *
 * @category effects
 * @since 0.0.0
 */
export const loadHistoryFromDocument = Effect.fnUntraced(function* () {
  const transport = yield* DesktopRpcClient;
  const downloads = yield* transport.makeClient(DownloadsRpcs);
  return yield* loadHistoryFromClients({
    consume: (use) =>
      transport
        .consume(downloads["Downloads.Watch"](), use)
        .pipe(Effect.mapError((error) => acknowledgementFailure(error))),
    read: (token) => Effect.provideService(readHistory(token), DocumentDelivery, transport.delivery),
    apply: (cut) => {
      transport.delivery.applied(cut);
    },
  });
}, traceRendererCall("HistorySync.load"));

/**
 * Read a cached thumbnail path through the document client.
 *
 * **Example** (Name the command)
 *
 * ```ts
 * import { ThumbnailPathProcedure, loadThumbnailPath } from "./RendererDownload.program.js"
 * ThumbnailPathProcedure.literals[0] // => "Thumbnail.GetThumbnailPath"
 * void loadThumbnailPath
 * ```
 *
 * @category effects
 * @since 0.0.0
 */
export const loadThumbnailPath = Effect.fnUntraced(function* (url: string) {
  const transport = yield* DesktopRpcClient;
  const client = yield* transport.makeClient(ThumbnailRpcs);
  const raw = yield* Effect.provideService(
    acknowledgeCommand(
      client["Thumbnail.GetThumbnailPath"]({ url }).pipe(Effect.mapError((error) => acknowledgementFailure(error)))
    ),
    DocumentDelivery,
    transport.delivery
  );
  return yield* decodeCommandSuccess(ThumbnailPathSuccess, raw);
}, traceRendererCall("Thumbnail.loadPath"));

/**
 * Read a local poster through the document client.
 *
 * **Example** (Name the command)
 *
 * ```ts
 * import { LocalPosterProcedure, loadLocalPoster } from "./RendererDownload.program.js"
 * LocalPosterProcedure.literals[0] // => "Thumbnail.GetLocalPoster"
 * void loadLocalPoster
 * ```
 *
 * @category effects
 * @since 0.0.0
 */
export const loadLocalPoster = Effect.fnUntraced(function* (input: {
  readonly filePath: string | null;
  readonly directory: string | null;
}) {
  const transport = yield* DesktopRpcClient;
  const client = yield* transport.makeClient(ThumbnailRpcs);
  const request = yield* S.decodeEffect(LocalPosterRequest)({
    filePath: { _tag: "RpcValue", value: input.filePath },
    directory: { _tag: "RpcValue", value: input.directory },
  }).pipe(Effect.mapError((error) => acknowledgementFailure(error)));
  const raw = yield* Effect.provideService(
    acknowledgeCommand(
      client["Thumbnail.GetLocalPoster"]({ request }).pipe(Effect.mapError((error) => acknowledgementFailure(error)))
    ),
    DocumentDelivery,
    transport.delivery
  );
  return yield* decodeCommandSuccess(LocalPosterPathSuccess, raw);
}, traceRendererCall("Thumbnail.loadPoster"));

/**
 * Open the native media picker through the document client.
 *
 * **Example** (Name the command)
 *
 * ```ts
 * import { SelectMediaProcedure, selectMediaFiles } from "./RendererDownload.program.js"
 * SelectMediaProcedure.literals[0] // => "Files.SelectMediaFiles"
 * void selectMediaFiles
 * ```
 *
 * @category effects
 * @since 0.0.0
 */
export const selectMediaFiles = Effect.fnUntraced(function* () {
  const transport = yield* DesktopRpcClient;
  const client = yield* transport.makeClient(FilesRpcs);
  const raw = yield* Effect.provideService(
    acknowledgeCommand(
      client["Files.SelectMediaFiles"]().pipe(Effect.mapError((error) => acknowledgementFailure(error)))
    ),
    DocumentDelivery,
    transport.delivery
  );
  return yield* decodeCommandSuccess(SelectMediaFilesSuccess, raw);
}, traceRendererCall("Files.selectMedia"));

/**
 * Import local media paths through the document client.
 *
 * **Example** (Name the command)
 *
 * ```ts
 * import { ImportLocalProcedure, importLocalMedia } from "./RendererDownload.program.js"
 * ImportLocalProcedure.literals[0] // => "Transcript.ImportLocal"
 * void importLocalMedia
 * ```
 *
 * @category effects
 * @since 0.0.0
 */
export const importLocalMedia = Effect.fn("Transcript.importLocal")(function* (paths: ReadonlyArray<string>) {
  const transport = yield* DesktopRpcClient;
  const client = yield* transport.makeClient(TranscriptRpcs);
  return yield* Effect.provideService(
    acknowledgeCommand(
      client["Transcript.ImportLocal"]({ dependencies: {}, paths: [...paths] }).pipe(
        Effect.mapError((error) => acknowledgementFailure(error))
      )
    ),
    DocumentDelivery,
    transport.delivery
  );
});
