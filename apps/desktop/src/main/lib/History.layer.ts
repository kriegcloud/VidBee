import { isLibraryTaskKind, isMediaTaskKind } from "@vidbee/task-queue/types";
import * as A from "effect/Array";
import * as Effect from "effect/Effect";
import * as HashSet from "effect/HashSet";
import * as Layer from "effect/Layer";
import * as Order from "effect/Order";
import * as Str from "effect/String";
import { DownloadProjection } from "./DownloadProjection.service.js";
import { History } from "./History.service.js";
import type { Task } from "@vidbee/task-queue/Task.model";
import type { DownloadHistoryItem } from "../../shared/Downloads.model.js";
import type { MainFailure } from "./MainFailure.errors.js";

/**
 * Queue observations borrowed from the one desktop queue owner.
 *
 * @category type-level
 * @since 0.0.0
 */
export interface HistoryQueue {
  readonly get: (id: string) => Effect.Effect<Task | undefined, MainFailure>;
  readonly getTaskLog: (id: string) => Effect.Effect<string | undefined, MainFailure>;
  readonly list: (query: {
    readonly limit: number;
    readonly cursor: string | null;
    readonly status?: "completed";
  }) => Effect.Effect<{ readonly tasks: ReadonlyArray<Task>; readonly nextCursor: string | null }, MainFailure>;
  readonly removeFromHistory: (id: string) => Effect.Effect<void, MainFailure>;
}

/**
 * Existing queue, legacy-history SQL and transcript-cleanup observations. The
 * SQL supplier performs only the existing table probe and deletion transaction.
 *
 * @category type-level
 * @since 0.0.0
 */
export interface HistoryHost {
  readonly deleteLegacyRows: (ids: ReadonlyArray<string>) => Effect.Effect<void, MainFailure>;
  readonly deleteTranscripts: (id: string) => Effect.Effect<void, MainFailure>;
  readonly queue: Effect.Effect<HistoryQueue, MainFailure>;
  readonly warn: (message: string, metadata: unknown) => Effect.Effect<void, MainFailure>;
}

const terminal = HashSet.fromIterable<Task["status"]>(["completed", "failed", "cancelled"]);

/**
 * Constructs the shared history algorithm over the caller's projected observation.
 * Compatibility keeps its existing metadata declaration and supplies the same
 * borrowed queue, SQL client and transcript owner as native composition.
 *
 * **Example** (Share a history owner)
 *
 * ```ts
 * import { makeHistory } from "./History.layer.js"
 * void makeHistory
 * ```
 *
 * @category constructors
 * @since 0.0.0
 */
export const makeHistory = <
  HistoryItem extends Pick<DownloadHistoryItem, "id" | "url" | "status" | "completedAt" | "downloadedAt">,
>(dependencies: {
  readonly host: HistoryHost & {
    readonly removalBoundary?: <Value>(
      action: Effect.Effect<Value, MainFailure>,
      adoption: boolean
    ) => Effect.Effect<Value, MainFailure>;
  };
  readonly projection: { readonly projectHistory: (task: Task) => Effect.Effect<HistoryItem | null, MainFailure> };
}) => {
  const { host, projection } = dependencies;
  const allTerminal = Effect.fn("History.allTerminal")(function* () {
    const queue = yield* host.queue;
    const all: Task[] = [];
    let cursor: string | null = null;
    do {
      const page: { readonly tasks: ReadonlyArray<Task>; readonly nextCursor: string | null } = yield* queue.list({
        limit: 200,
        cursor,
      });
      for (const row of page.tasks) if (HashSet.has(terminal, row.status) && isLibraryTaskKind(row.kind)) all.push(row);
      cursor = page.nextCursor;
    } while (cursor !== null && cursor.length > 0);
    return all;
  });
  const deleteLegacy = Effect.fn("History.deleteLegacy")((ids: ReadonlyArray<string>) =>
    ids.length === 0
      ? Effect.void
      : host.deleteLegacyRows(ids).pipe(
          Effect.catch((error) =>
            host.warn("history-manager: failed to delete legacy download_history rows", {
              ids,
              err: error.original,
            })
          )
        )
  );
  const removeTerminalBody = Effect.fn("History.removeTerminal")(function* (id: string) {
    const queue = yield* host.queue;
    const row = yield* queue.get(id);
    if (row === undefined || !HashSet.has(terminal, row.status)) return false;
    yield* queue.removeFromHistory(id);
    yield* host
      .deleteTranscripts(id)
      .pipe(
        Effect.catch((error) =>
          host.warn("history-manager: failed to delete transcripts", { id, error: error.original })
        )
      );
    return true;
  });
  const removeTerminal = (id: string, adoption = false) => {
    const action = removeTerminalBody(id);
    return host.removalBoundary === undefined ? action : host.removalBoundary(action, adoption);
  };
  const getHistory = Effect.fn("History.getHistory")(function* () {
    const items: HistoryItem[] = [];
    for (const row of yield* allTerminal()) {
      const item = yield* projection.projectHistory(row);
      if (item !== null) items.push(item);
    }
    return A.sort(
      items,
      Order.make<HistoryItem>((a, b) => {
        const difference = Number(b.completedAt ?? b.downloadedAt) - Number(a.completedAt ?? a.downloadedAt);
        return difference < 0 ? -1 : difference > 0 ? 1 : 0;
      })
    );
  });
  const clearHistory = Effect.fn("History.clearHistory")(function* () {
    const rows = yield* allTerminal();
    yield* deleteLegacy(A.map(rows, (row) => row.id));
    for (const row of rows) yield* removeTerminal(row.id);
  });
  const getHistoryCount = Effect.fn("History.getHistoryCount")(function* () {
    const counts = { active: 0, completed: 0, error: 0, cancelled: 0, total: 0 };
    for (const row of yield* allTerminal()) {
      counts.total += 1;
      if (row.status === "completed") counts.completed += 1;
      else if (row.status === "failed") counts.error += 1;
      else if (row.status === "cancelled") counts.cancelled += 1;
      else counts.active += 1;
    }
    return counts;
  });
  return {
    getHistory: getHistory(),
    getHistoryById: Effect.fn("History.getHistoryById")(function* (id: string) {
      const queue = yield* host.queue;
      const row = yield* queue.get(id);
      if (row === undefined || !HashSet.has(terminal, row.status)) return undefined;
      const item = (yield* projection.projectHistory(row)) ?? undefined;
      if (item !== undefined) {
        const log = yield* queue.getTaskLog(id);
        const hasLog = Boolean(log);
        if (hasLog) Object.assign(item, { ytDlpLog: log });
      }
      return item;
    }),
    addHistoryItem: Effect.fn("History.addHistoryItem")((item: HistoryItem) =>
      host.warn("history-manager.addHistoryItem is a no-op after NEX-131", {
        id: item.id,
        url: item.url,
        status: item.status,
      })
    ),
    removeHistoryItem: Effect.fn("History.removeHistoryItem")(function* (id: string) {
      yield* deleteLegacy([id]);
      return yield* removeTerminal(id, true);
    }),
    removeHistoryItems: Effect.fn("History.removeHistoryItems")(function* (ids: ReadonlyArray<string>) {
      let seen = HashSet.empty<string>();
      const unique: string[] = [];
      for (const raw of ids) {
        const id = Str.trim(raw);
        if (id.length > 0 && !HashSet.has(seen, id)) {
          seen = HashSet.add(seen, id);
          unique.push(id);
        }
      }
      yield* deleteLegacy(unique);
      let removed = 0;
      for (const id of unique) if (yield* removeTerminal(id)) removed += 1;
      return removed;
    }),
    removeHistoryByPlaylistId: Effect.fn("History.removeHistoryByPlaylistId")(function* (playlistId: string) {
      const normalized = Str.trim(playlistId);
      if (normalized.length === 0) return 0;
      const all = yield* allTerminal();
      const matching = A.filter(all, (row) => row.input.playlistId === normalized);
      yield* deleteLegacy(A.map(matching, (row) => row.id));
      let removed = 0;
      for (const row of matching) if (yield* removeTerminal(row.id)) removed += 1;
      return removed;
    }),
    clearHistory: clearHistory(),
    getHistoryCount: getHistoryCount(),
    hasHistoryForUrl: Effect.fn("History.hasHistoryForUrl")(function* (url: string) {
      const target = Str.trim(url);
      if (target.length === 0) return false;
      const queue = yield* host.queue;
      let cursor: string | null = null;
      do {
        const page: { readonly tasks: ReadonlyArray<Task>; readonly nextCursor: string | null } = yield* queue.list({
          status: "completed",
          limit: 200,
          cursor,
        });
        for (const row of page.tasks) if (isMediaTaskKind(row.kind) && row.input.url === target) return true;
        cursor = page.nextCursor;
      } while (cursor !== null && cursor.length > 0);
      return false;
    }),
  };
};

const makeNativeHistory = Effect.fn("History.makeNative")(function* (host: HistoryHost) {
  const projection = yield* DownloadProjection;
  return makeHistory({ host, projection });
});

/**
 * Derives history from the shared queue, preserving serial deletion, list/detail
 * kind distinctions and the two independent swallowed cleanup boundaries.
 *
 * **Example** (Bind history to existing owners)
 *
 * ```ts
 * import { historyLayer } from "./History.layer.js"
 * import type { HistoryHost } from "./History.layer.js"
 * export const bind = (host: HistoryHost) => historyLayer(host)
 * ```
 *
 * @category layers
 * @since 0.0.0
 */
export const historyLayer = (host: HistoryHost) => Layer.effect(History)(makeNativeHistory(host));
