import vm from "node:vm";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { expect, it } from "@effect/vitest";
import { cookieSourcesFromArgs } from "@vidbee/downloader-core/yt-dlp-args";
import * as QueueProjection from "@vidbee/task-queue/projection";
import * as QueueTypes from "@vidbee/task-queue/types";
import * as A from "effect/Array";
import * as Cause from "effect/Cause";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Layer from "effect/Layer";
import * as O from "effect/Option";
import { Path } from "effect/Path";
import * as P from "effect/Predicate";
import * as ChildProcess from "effect/process/ChildProcess";
import { ChildProcessSpawner } from "effect/process/ChildProcessSpawner";
import * as R from "effect/Record";
import * as Reactivity from "effect/reactivity/Reactivity";
import * as Semaphore from "effect/Semaphore";
import * as Stream from "effect/Stream";
import * as Str from "effect/String";
import * as SqlClient from "effect/sql/SqlClient";
import { classifySqliteError, SqlError } from "effect/sql/SqlError";
import * as Statement from "effect/sql/Statement";
import { transformSync } from "esbuild";
import { downloadProjectionLayer } from "../src/main/lib/DownloadProjection.layer.js";
import { historyLayer } from "../src/main/lib/History.layer.js";
import { History } from "../src/main/lib/History.service.js";
import { deleteLegacyHistoryRows } from "../src/main/lib/HistorySql.program.js";
import { carry } from "../src/main/lib/MediaFiles.driver.js";
import { observeBaseHistory } from "./HistoryOracle.driver.js";
import type { Task } from "@vidbee/task-queue/Task.model";
import type { Connection } from "effect/sql/SqlConnection";
import type { HistoryQueue } from "../src/main/lib/History.layer.js";
import type { MainFailure } from "../src/main/lib/MainFailure.errors.js";

interface BaseHistory {
  readonly clearHistory: () => Promise<unknown>;
  readonly getHistory: () => unknown;
  readonly getHistoryById: (id: string) => Promise<unknown>;
  readonly getHistoryCount: () => unknown;
  readonly hasHistoryForUrl: (url: string) => unknown;
  readonly removeHistoryByPlaylistId: (id: string) => Promise<unknown>;
  readonly removeHistoryItem: (id: string) => Promise<unknown>;
  readonly removeHistoryItems: (ids: string[]) => Promise<unknown>;
}

const fixture = (id: string, overrides: Partial<Task> = {}): Task => ({
  id,
  kind: "video",
  parentId: null,
  input: { kind: "video", url: `url:${id}`, playlistId: "playlist" },
  priority: 0,
  groupKey: "fixture",
  status: "completed",
  prevStatus: null,
  statusReason: null,
  enteredStatusAt: 1,
  attempt: 1,
  maxAttempts: 5,
  nextRetryAt: null,
  progress: { ...QueueTypes.EMPTY_PROGRESS },
  output: null,
  lastError: null,
  pid: null,
  pidStartedAt: null,
  createdAt: 1,
  updatedAt: 2,
  ...overrides,
});

const ordered = (value: unknown): unknown => {
  if (value instanceof Error) return value;
  if (A.isArray(value)) {
    const items: unknown[] = [];
    for (const item of value) items.push(ordered(item));
    return ["array", items];
  }
  if (P.isObject(value)) return ["object", A.map(R.toEntries(value), ([key, item]) => [key, ordered(item)])];
  return ["value", value];
};

it.layer(Layer.merge(NodeServices.layer, Reactivity.layer))((it) => {
  it.effect(
    "compares immutable history reads, serial removals, swallowed cleanup failures and stopping failures",
    Effect.fnUntraced(function* () {
      const spawner = yield* ChildProcessSpawner;
      const paths = yield* Path;
      const source = yield* spawner.string(
        ChildProcess.make("git", ["show", "1427e7aa:apps/desktop/src/main/lib/history-manager.ts"])
      );
      const projectionSource = yield* spawner.string(
        ChildProcess.make("git", ["show", "1427e7aa:apps/desktop/src/main/lib/projection.ts"])
      );
      const original = new Error("history I/O failure");
      const rollbackFailure = new Error("history rollback failure");
      const trace: unknown[] = [];
      let failure = "";
      const io = (name: string, ...args: unknown[]) => {
        trace.push([name, ...args]);
        if (failure === "rollback" && name === "rollback") throw rollbackFailure;
        if (failure === "rollback" && name === "deleteLegacy") throw original;
        if (failure === name || (failure === "delete-second" && name === "deleteLegacy" && args[0] === "failed"))
          throw original;
      };
      const rows = [
        fixture("completed", { createdAt: 9, enteredStatusAt: 9 }),
        fixture("failed", { status: "failed", createdAt: 8, enteredStatusAt: 8 }),
        fixture("cancelled", { status: "cancelled", createdAt: 7, enteredStatusAt: 7 }),
        fixture("running", { status: "running" }),
        fixture("transcription", { kind: "transcription" }),
        fixture("subtitle", { kind: "subtitles" }),
        fixture("conversion", { kind: "conversion" }),
      ];
      const queue = {
        get: (id: string) => {
          io("get", id);
          return O.getOrUndefined(A.findFirst(rows, (row) => row.id === id));
        },
        list: (query: { readonly limit: number; readonly cursor: string | null; readonly status?: "completed" }) => {
          io("list", query);
          const offset = query.cursor === null ? 0 : Number(query.cursor);
          const matching = A.filter(rows, (row) => query.status === undefined || row.status === query.status);
          return {
            tasks: matching.slice(offset, offset + 2),
            nextCursor: offset + 2 < matching.length ? String(offset + 2) : null,
          };
        },
        getTaskLog: (id: string) => {
          io("log", id);
          return id === "subtitle" ? "" : "persisted log";
        },
        removeFromHistory: (id: string) => {
          io("remove", id);
        },
      };
      const warning = (message: string, metadata: unknown) => io("warn", message, metadata);
      const cleanup = (id: string) => io("cleanup", id);
      let tablePresent = true;
      const table = () => {
        io("table");
        return tablePresent ? { name: "download_history" } : undefined;
      };
      const deletion = (id: unknown) => io("deleteLegacy", id);
      const database = {
        prepare: (sql: string) => ({
          get: () => {
            expect(sql).toBe("SELECT name FROM sqlite_master WHERE type='table' AND name='download_history'");
            return table();
          },
          run: (id: string) => {
            expect(sql).toBe("DELETE FROM download_history WHERE id = ?");
            deletion(id);
          },
        }),
        transaction: (run: (ids: ReadonlyArray<string>) => void) => (ids: ReadonlyArray<string>) => {
          io("begin");
          try {
            run(ids);
            io("commit");
          } catch (error) {
            io("rollback");
            throw error;
          }
        },
      };
      let inTransaction = false;
      const execute = (sql: string, params: ReadonlyArray<unknown>) =>
        Effect.try({
          try: (): ReadonlyArray<{ readonly name: string }> => {
            if (Str.startsWith("SELECT name")(sql)) {
              expect(sql).toBe("SELECT name FROM sqlite_master WHERE type='table' AND name='download_history'");
              const row = table();
              return row === undefined ? [] : [row];
            }
            if (sql === "BEGIN") {
              io("begin");
              inTransaction = true;
            } else if (sql === "COMMIT") {
              io("commit");
              inTransaction = false;
            } else if (sql === "ROLLBACK") {
              io("rollback");
              inTransaction = false;
            } else {
              expect(sql).toBe("DELETE FROM download_history WHERE id = ?");
              deletion(params[0]);
            }
            return [];
          },
          catch: (cause) => SqlError.make({ reason: classifySqliteError(cause, { operation: "execute" }) }),
        });
      const connection: Connection = {
        execute,
        executeRaw: execute,
        executeUnprepared: execute,
        executeValues: (sql, params) => Effect.as(execute(sql, params), []),
        executeValuesUnprepared: (sql, params) => Effect.as(execute(sql, params), []),
        executeStream: () => Stream.die("Streaming is outside this history operation"),
      };
      const semaphore = yield* Semaphore.make(1);
      const client = yield* SqlClient.make({
        ...SqlClient.makeSqliteAcquirers({
          connection: Effect.succeed(connection),
          semaphore,
          isTransaction: () => inTransaction,
        }),
        compiler: Statement.makeCompilerSqlite(),
        driver: "history-differential",
        spanAttributes: [],
      });
      const project: { exports: { readonly projectTaskForRendererHistory: (task: Task) => unknown } } = {
        exports: {
          projectTaskForRendererHistory: () => {
            throw new Error("Missing immutable projector");
          },
        },
      };
      vm.runInNewContext(transformSync(projectionSource, { loader: "ts", format: "cjs" }).code, {
        module: project,
        exports: project.exports,
        require: (id: string) => {
          if (id === "node:path") return { basename: paths.basename };
          if (id === "@vidbee/task-queue-legacy") return QueueProjection;
          if (id === "@vidbee/downloader-core/yt-dlp-args") return { cookieSourcesFromArgs };
          if (id === "./social-media-file") return { resolveLegacySocialMediaFile: () => null };
          throw new Error(`Unexpected base projector dependency: ${id}`);
        },
      });
      const missing = () => {
        throw new Error("Missing immutable history export");
      };
      const base: { exports: { readonly historyManager: BaseHistory } } = {
        exports: {
          historyManager: {
            getHistory: missing,
            getHistoryById: missing,
            getHistoryCount: missing,
            hasHistoryForUrl: missing,
            removeHistoryItem: missing,
            removeHistoryItems: missing,
            removeHistoryByPlaylistId: missing,
            clearHistory: missing,
          },
        },
      };
      vm.runInNewContext(transformSync(source, { loader: "ts", format: "cjs" }).code, {
        module: base,
        exports: base.exports,
        require: (id: string) => {
          if (id === "@vidbee/task-queue-legacy") return QueueTypes;
          if (id === "../utils/logger") return { scopedLoggers: { engine: { warn: warning } } };
          if (id === "./projection") return project.exports;
          if (id === "./task-queue-host")
            return {
              getDesktopTaskQueue: () => {
                io("queue");
                return queue;
              },
            };
          if (id === "./transcript-host") return { deleteTranscriptsForDownload: cleanup };
          if (id === "./database") return { getDatabaseConnection: () => ({ sqlite: database }) };
          throw new Error(`Unexpected immutable history dependency: ${id}`);
        },
      });
      const sync = <A>(run: () => A) => Effect.try({ try: run, catch: (error) => carry("history.io", error) });
      const nativeQueue: HistoryQueue = {
        get: (id) => sync(() => queue.get(id)),
        list: (query) => sync(() => queue.list(query)),
        // Only a failed row reads attempts, and the immutable detail reads below select none.
        getRecentAttempts: () => Effect.die("Unexpected attempts"),
        getTaskLog: (id) =>
          sync(() => {
            io("log", id);
            return id === "subtitle" ? "" : "persisted log";
          }),
        removeFromHistory: (id) => sync(() => io("remove", id)),
      };
      const context = yield* Layer.build(
        historyLayer({
          queue: sync(() => {
            io("queue");
            return nativeQueue;
          }),
          deleteLegacyRows: (ids) =>
            deleteLegacyHistoryRows(ids).pipe(Effect.provideService(SqlClient.SqlClient, client)),
          deleteTranscripts: (id) => sync(() => cleanup(id)),
          warn: (message, metadata) => sync(() => warning(message, metadata)),
        }).pipe(
          Layer.provide(downloadProjectionLayer({ basename: paths.basename, social: () => Effect.succeed(null) }))
        )
      );
      const native = Context.get(context, History);
      const methods: ReadonlyArray<
        readonly [() => Effect.Effect<unknown, MainFailure>, Effect.Effect<unknown, MainFailure>]
      > = [
        [() => sync(base.exports.historyManager.getHistory), native.getHistory],
        [() => sync(base.exports.historyManager.getHistoryCount), native.getHistoryCount],
        ...A.map(
          ["completed", "running", "missing", "transcription", "subtitle"],
          (id): readonly [() => Effect.Effect<unknown, MainFailure>, Effect.Effect<unknown, MainFailure>] => [
            () => observeBaseHistory(() => base.exports.historyManager.getHistoryById(id)),
            native.getHistoryById(id),
          ]
        ),
        [
          () => sync(() => base.exports.historyManager.hasHistoryForUrl(" url:conversion ")),
          native.hasHistoryForUrl(" url:conversion "),
        ],
        [() => sync(() => base.exports.historyManager.hasHistoryForUrl(" ")), native.hasHistoryForUrl(" ")],
        [
          () => observeBaseHistory(() => base.exports.historyManager.removeHistoryItem("completed")),
          native.removeHistoryItem("completed"),
        ],
        [
          () =>
            observeBaseHistory(() =>
              base.exports.historyManager.removeHistoryItems([
                " failed ",
                "failed",
                "",
                "missing",
                "completed",
                "running",
              ])
            ),
          native.removeHistoryItems([" failed ", "failed", "", "missing", "completed", "running"]),
        ],
        [
          () => observeBaseHistory(() => base.exports.historyManager.removeHistoryByPlaylistId(" playlist ")),
          native.removeHistoryByPlaylistId(" playlist "),
        ],
        [
          () => observeBaseHistory(() => base.exports.historyManager.removeHistoryByPlaylistId(" ")),
          native.removeHistoryByPlaylistId(" "),
        ],
        [() => observeBaseHistory(() => base.exports.historyManager.clearHistory()), native.clearHistory],
      ];
      for (const scenario of [
        { stage: "", table: true },
        { stage: "", table: false },
        ...A.map(
          [
            "queue",
            "list",
            "get",
            "log",
            "remove",
            "cleanup",
            "table",
            "begin",
            "deleteLegacy",
            "delete-second",
            "rollback",
            "commit",
            "warn",
          ],
          (stage) => ({ stage, table: true })
        ),
      ]) {
        const stage = scenario.stage;
        tablePresent = scenario.table;
        failure = stage;
        for (const [runBase, runNative] of methods) {
          trace.length = 0;
          const expected = yield* Effect.exit(runBase());
          const expectedTrace = [...trace];
          trace.length = 0;
          const actual = yield* Effect.exit(runNative);
          expect(ordered(trace)).toStrictEqual(ordered(expectedTrace));
          expect(Exit.isSuccess(actual)).toBe(Exit.isSuccess(expected));
          if (Exit.isSuccess(actual) && Exit.isSuccess(expected))
            expect(ordered(actual.value)).toStrictEqual(ordered(expected.value));
          else if (Exit.isFailure(actual) && Exit.isFailure(expected)) {
            const baseFailure = Cause.findError(expected.cause);
            const nativeFailure = Cause.findError(actual.cause);
            expect(baseFailure._tag).toBe("Success");
            expect(nativeFailure._tag).toBe("Success");
            if (baseFailure._tag === "Success" && nativeFailure._tag === "Success")
              expect(nativeFailure.success.original).toBe(baseFailure.success.original);
          }
        }
      }
    })
  );
});
