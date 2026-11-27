import { $DesktopId } from "@vidbee/identity/packages";
import { isDownloadTaskKind } from "@vidbee/task-queue/types";
import * as Effect from "effect/Effect";
import * as HashSet from "effect/HashSet";
import * as Layer from "effect/Layer";
import * as O from "effect/Option";
import * as S from "effect/Schema";
import * as Str from "effect/String";
import { DownloadProjection } from "./DownloadProjection.service.js";
import { LocalImport } from "./LocalImport.service.js";
import { LocalAudioExtension, LocalVideoExtension } from "./LocalMediaDialog.model.js";
import { ImportedTranscriptRequest, TranscriptEnqueue } from "./TranscriptEnqueue.service.js";
import type { Task } from "@vidbee/task-queue/Task.model";
import type { ImportCompletedRequest } from "@vidbee/task-queue/TaskQueue.model";
import type { LocalImportResult } from "./LocalImport.service.js";
import type { MainFailure } from "./MainFailure.errors.js";

const $I = $DesktopId.create("main/lib/LocalImport.layer");

/**
 * Local-import settings are the optional fields of the exact enqueue request.
 *
 * **Example** (Retain an explicitly unset language)
 *
 * ```ts
 * import { LocalImportOptions } from "./LocalImport.layer.js"
 * LocalImportOptions.make({ language: undefined })
 * ```
 *
 * @category schemas
 * @since 0.0.0
 */
export const LocalImportOptions = S.Struct({
  language: ImportedTranscriptRequest.fields.language,
  asrTier: ImportedTranscriptRequest.fields.asrTier,
  provider: ImportedTranscriptRequest.fields.provider,
  cloudModelId: ImportedTranscriptRequest.fields.cloudModelId,
}).pipe(
  $I.annoteSchema("LocalImportOptions", {
    description: "Optional per-import transcript settings without inserted defaults.",
  })
);
/**
 * Decoded settings forwarded unchanged on each iteration.
 * @category type-level
 * @since 0.0.0
 */
export type LocalImportOptions = typeof LocalImportOptions.Type;

/**
 * Borrowed queue operations and host path/filesystem observations. The caller
 * supplies platform path semantics and never allocates another queue owner.
 * @category type-level
 * @since 0.0.0
 */
export interface LocalImportHost {
  readonly basename: (path: string) => string;
  readonly dirname: (path: string) => string;
  readonly exists: (path: string) => Effect.Effect<boolean, MainFailure>;
  readonly get: (id: string) => Effect.Effect<Task | undefined, MainFailure>;
  readonly importCompleted: (
    request: ImportCompletedRequest
  ) => Effect.Effect<{ readonly id: string; readonly created: boolean }, MainFailure>;
  readonly list: (query: { readonly limit: number; readonly cursor: string | null }) => Effect.Effect<
    {
      readonly tasks: ReadonlyArray<Task>;
      readonly nextCursor: string | null;
    },
    MainFailure
  >;
  readonly resolve: (path: string) => string;
  readonly size: (path: string) => Effect.Effect<number, MainFailure>;
  readonly windows: boolean;
}

/**
 * Builds the complete serial import algorithm with a typed history observation.
 * Compatibility retains its original declaration while the native service keeps
 * the broader observation model; neither path revalidates projected metadata.
 *
 * **Example** (Bind the existing history projector)
 *
 * ```ts
 * import { makeLocalImport } from "./LocalImport.layer.js"
 * void makeLocalImport
 * ```
 *
 * @category constructors
 * @since 0.0.0
 */
export const makeLocalImport = <HistoryItem>(dependencies: {
  readonly host: LocalImportHost;
  readonly options: LocalImportOptions;
  readonly projection: { readonly projectHistory: (task: Task) => Effect.Effect<HistoryItem | null, MainFailure> };
  readonly transcript: {
    readonly enqueueImported: (request: ImportedTranscriptRequest) => Effect.Effect<void, MainFailure>;
  };
}) => {
  const { host, options, projection, transcript } = dependencies;
  const normalize = (path: string) => {
    const resolved = host.resolve(path);
    return host.windows ? Str.toLowerCase(resolved) : resolved;
  };
  const findExisting = Effect.fnUntraced(function* (path: string) {
    const needle = normalize(path);
    let cursor: string | null = null;
    do {
      const page: { readonly tasks: ReadonlyArray<Task>; readonly nextCursor: string | null } = yield* host.list({
        limit: 200,
        cursor,
      });
      for (const task of page.tasks) {
        if (!isDownloadTaskKind(task.kind) || (task.parentId !== null && task.parentId.length > 0)) continue;
        const output = task.output?.filePath;
        const source =
          output !== undefined && output.length > 0
            ? output
            : Str.startsWith("file://")(task.input.url)
              ? Str.slice(7)(task.input.url)
              : null;
        if (source !== null && source.length > 0 && normalize(source) === needle) return task;
      }
      cursor = page.nextCursor;
    } while (cursor !== null && cursor.length > 0);
    return undefined;
  });
  const cursor = (paths: ReadonlyArray<string>) => {
    const imported: Array<{
      path: string;
      downloadId: string;
      created: boolean;
      reused: boolean;
      historyItem: HistoryItem;
    }> = [];
    const rejected: Array<LocalImportResult["rejected"][number]> = [];
    let seen = HashSet.empty<string>();
    const iterator = paths[Symbol.iterator]();
    let current: { filePath: string; title: string; downloadId: string | undefined; created: boolean } | undefined;
    const next = Effect.fnUntraced(function* () {
      for (let step = iterator.next(); step.done !== true; step = iterator.next()) {
        const filePath = host.resolve(step.value);
        const key = normalize(filePath);
        if (HashSet.has(seen, key)) continue;
        seen = HashSet.add(seen, key);
        const name = host.basename(filePath);
        const dot = O.getOrElse(Str.lastIndexOf(".")(name), () => -1);
        const extension = dot <= 0 || dot === name.length - 1 ? "" : Str.toLowerCase(Str.slice(dot + 1)(name));
        const kind = S.is(LocalAudioExtension)(extension)
          ? "audio"
          : S.is(LocalVideoExtension)(extension)
            ? "video"
            : null;
        if (kind === null) {
          rejected.push({ path: filePath, reason: "not-media" });
          continue;
        }
        if (!(yield* host.exists(filePath)) || (yield* host.size(filePath)) <= 0) {
          rejected.push({ path: filePath, reason: "missing" });
          continue;
        }
        const size = yield* host.size(filePath);
        const title = host.basename(filePath);
        const existing = yield* findExisting(filePath);
        current = { filePath, title, downloadId: existing?.id, created: false };
        let request: ImportCompletedRequest | undefined;
        if (existing !== undefined && existing.status === "completed") {
          current.downloadId = existing.id;
        } else {
          request = {
            input: {
              url: `file://${filePath}`,
              kind,
              title,
              options: {
                type: kind,
                origin: "manual",
                downloadPath: host.dirname(filePath),
                savedFileName: title,
                source: "local-import",
              },
            },
            output: { filePath, size, durationMs: null, sha256: null },
          };
        }
        return { request };
      }
      return undefined;
    });
    const reuse = () => {
      if (current === undefined) throw new Error("Local import cursor has no current item");
      const valid = Boolean(current.downloadId);
      if (!valid) rejected.push({ path: current.filePath, reason: "missing" });
      return valid;
    };
    const accept = (added: { readonly id: string; readonly created: boolean }) => {
      if (current === undefined) throw new Error("Local import cursor has no current item");
      current.downloadId = added.id;
      current.created = added.created;
      return reuse();
    };
    const transcription = (): ImportedTranscriptRequest => {
      if (current === undefined || current.downloadId === undefined)
        throw new Error("Local import cursor has no accepted item");
      return {
        downloadTaskId: current.downloadId,
        sourceFilePath: current.filePath,
        title: current.title,
        trigger: "manual",
        language: options.language,
        asrTier: options.asrTier,
        provider: options.provider,
        cloudModelId: options.cloudModelId,
      };
    };
    const project = Effect.fnUntraced(function* () {
      if (current === undefined || current.downloadId === undefined)
        throw new Error("Local import cursor has no accepted item");
      const { filePath, downloadId, created } = current;
      const task = yield* host.get(downloadId);
      const historyItem = task === undefined ? null : yield* projection.projectHistory(task);
      if (historyItem === null) {
        rejected.push({ path: filePath, reason: "missing" });
        return;
      }
      imported.push({ path: filePath, downloadId, created, reused: !created, historyItem });
    });
    return { next: next(), accept, reuse, transcription, project: project(), finish: () => ({ imported, rejected }) };
  };
  return {
    cursor,
    importPaths: Effect.fnUntraced(function* (paths: ReadonlyArray<string>) {
      const selected = cursor(paths);
      for (let step = yield* selected.next; step !== undefined; step = yield* selected.next) {
        let accepted: boolean;
        if (step.request === undefined) {
          accepted = selected.reuse();
        } else {
          const added = yield* host.importCompleted(step.request);
          accepted = selected.accept(added);
        }
        if (!accepted) continue;
        yield* transcript.enqueueImported(selected.transcription());
        yield* selected.project;
      }
      return selected.finish();
    }),
  };
};

const makeNativeLocalImport = Effect.fn("LocalImport.makeNative")(function* (
  host: LocalImportHost & { readonly options?: LocalImportOptions }
) {
  const projection = yield* DownloadProjection;
  const transcript = yield* TranscriptEnqueue;
  return makeLocalImport({ host, options: host.options ?? {}, projection, transcript });
});

/**
 * Imports serially through the existing queue, injected transcript enqueue and
 * history projector. Enqueue completes before get/projection or the next path.
 * File probes retain the two separate legacy stat observations.
 *
 * **Example** (Bind the local import service)
 *
 * ```ts
 * import { localImportLayer } from "./LocalImport.layer.js"
 * import type { LocalImportHost } from "./LocalImport.layer.js"
 * export const bind = (host: LocalImportHost) => localImportLayer(host)
 * ```
 *
 * @category layers
 * @since 0.0.0
 */
export const localImportLayer = (host: LocalImportHost & { readonly options?: LocalImportOptions }) =>
  Layer.effect(LocalImport)(makeNativeLocalImport(host));
