import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Str from "effect/String";
import { carry } from "./MediaFiles.driver.js";
import { bindMigrationTask, historyRowToTask, sessionItemToTask } from "./MigrationTask.model.js";
import { MigrateResult, TaskQueueMigration } from "./TaskQueueMigration.service.js";
import { HISTORY_MIGRATED_META_KEY, shouldImportLegacyHistory } from "./task-queue-migrate-policy.js";
import type {
  MigrationHistoryRow,
  MigrationPaths,
  MigrationSession,
  MigrationSqlObservation,
  MigrationWriteResult,
} from "./MigrationTask.model.js";

/**
 * Synchronous borrowed statement observations. The source driver is responsible
 * for decoding persisted rows without changing the legacy interpretation.
 * @category ports
 * @since 0.0.0
 */
export interface MigrationStatement {
  readonly all: () => ReadonlyArray<MigrationHistoryRow>;
  readonly get: (...values: ReadonlyArray<unknown>) => MigrationSqlObservation;
  readonly run: (...values: ReadonlyArray<unknown>) => MigrationWriteResult;
}

/**
 * Startup-only SQLite handle. Transaction callbacks are synchronous, so a batch
 * has the same atomicity and exception precedence as better-sqlite3's callback.
 * @category ports
 * @since 0.0.0
 */
export interface MigrationDatabase {
  readonly close: () => void;
  readonly exec: (sql: string) => void;
  readonly pragma: (sql: string) => void;
  readonly prepare: (sql: string) => MigrationStatement;
  readonly transaction: <A>(body: (rows: ReadonlyArray<A>) => number) => (rows: ReadonlyArray<A>) => number;
}

/**
 * Startup filesystem, clock, logger and database acquisition primitives. The
 * queue database is acquired here before the application's queue is constructed;
 * this is not a second persistent queue owner. Session reading is a source-driver
 * capability, separately qualified from this orchestration.
 * @category ports
 * @since 0.0.0
 */
export interface MigrationHost {
  readonly databasePath: () => string;
  readonly exists: (path: string) => boolean;
  readonly log: (level: "info" | "warn" | "error", message: string, error?: unknown) => void;
  readonly mkdir: (path: string) => void;
  readonly now: () => number;
  readonly open: (path: string) => MigrationDatabase;
  readonly paths: MigrationPaths & { readonly dirname: (path: string) => string };
  readonly queueDdl: string;
  readonly readSession: (path: string) => ReadonlyArray<MigrationSession>;
  readonly rename: (from: string, to: string) => void;
  readonly stringify: (value: unknown) => string | undefined;
  readonly transcriptDdl: string;
  readonly userData: () => string;
}

/**
 * Executes the complete startup ordering, including standalone merge, two
 * independent transactions, marker cleanup and retained partial commits. Setup
 * failures escape without newly invented cleanup. Failures inside the import
 * catch set rolledBack even when the session transaction already committed.
 *
 * **Example** (Supply startup observations)
 *
 * ```ts
 * import { taskQueueMigrationLayer } from "./TaskQueueMigration.layer.js"
 * import type { MigrationHost } from "./TaskQueueMigration.layer.js"
 * export const bind = (host: MigrationHost) => taskQueueMigrationLayer(host)
 * ```
 *
 * @category layers
 * @since 0.0.0
 */
export const taskQueueMigrationLayer = (host: MigrationHost) => {
  const observe = <A>(operation: string, read: () => A) =>
    Effect.try({ try: read, catch: (original) => carry(operation, original) });
  const log = (level: "info" | "warn" | "error", message: string, error?: unknown) =>
    observe("migration.log", () => host.log(level, message, error));
  const migrate = Effect.fn("TaskQueueMigration.migrate")(function* () {
    const result = MigrateResult.make({ sessionImported: 0, historyImported: 0, rolledBack: false });
    const userData = yield* observe("migration.userData", host.userData);
    const databasePath = yield* observe("migration.databasePath", host.databasePath);
    const sessionFile = yield* observe("migration.sessionPath", () =>
      host.paths.join(userData, "download-session.json")
    );
    const standalone = yield* observe("migration.standalonePath", () =>
      host.paths.join(userData, ".vidbee", "task-queue.db")
    );
    yield* observe("migration.mkdir", () => host.mkdir(host.paths.dirname(databasePath)));
    const database = yield* observe("migration.open", () => host.open(databasePath));
    yield* observe("migration.setup", () => {
      database.pragma("journal_mode = WAL");
      database.pragma("foreign_keys = ON");
      database.exec(host.queueDdl);
      database.exec(host.transcriptDdl);
    });
    if ((yield* observe("migration.standaloneExists", () => host.exists(standalone))) && standalone !== databasePath) {
      const migratedPath = `${standalone}.migrated`;
      if (yield* observe("migration.standaloneMigrated", () => host.exists(migratedPath))) {
        yield* observe("migration.stale", () => {
          host.rename(standalone, `${migratedPath}-stale-${host.now()}`);
          host.log("info", "task-queue-migrate: set aside a stale standalone task-queue.db");
        }).pipe(
          Effect.catch((failure) =>
            log("warn", "task-queue-migrate: could not set aside stale task-queue.db:", failure.original)
          )
        );
      } else {
        yield* observe("migration.merge", () => {
          const escaped = Str.replace(/'/g, "''")(standalone);
          database.exec(`ATTACH DATABASE '${escaped}' AS legacy_tq`);
          database.exec(`
          INSERT OR IGNORE INTO tasks SELECT * FROM legacy_tq.tasks;
          INSERT OR IGNORE INTO attempts SELECT * FROM legacy_tq.attempts;
        `);
          database.exec("DETACH DATABASE legacy_tq");
          host.rename(standalone, migratedPath);
          host.log("info", "task-queue-migrate: merged standalone task-queue.db into vidbee.db");
        }).pipe(
          Effect.catch((failure) =>
            log("warn", "task-queue-migrate: could not merge standalone task-queue.db:", failure.original)
          )
        );
      }
    }
    const countRow = yield* observe("migration.count", () => database.prepare("SELECT COUNT(*) AS n FROM tasks").get());
    const tasksCount = Number(countRow?.n ?? 0);
    const hasSessionFile = yield* observe("migration.sessionExists", () => host.exists(sessionFile));
    const marker = yield* observe("migration.marker", () =>
      database.prepare("SELECT value FROM schema_meta WHERE key = ?").get(HISTORY_MIGRATED_META_KEY)
    );
    const historyMigrated = marker?.value === "1";
    const importHistory = shouldImportLegacyHistory({ historyMigrated, tasksCount });
    if (tasksCount > 0 && !hasSessionFile && historyMigrated) {
      yield* observe("migration.close", database.close);
      return result;
    }
    yield* observe("migration.inProgress", () =>
      database
        .prepare(
          `INSERT INTO schema_meta (key, value) VALUES ('migration_in_progress','desktop-v1')
       ON CONFLICT(key) DO UPDATE SET value = excluded.value`
        )
        .run()
    );
    const insert = yield* observe("migration.prepareInsert", () =>
      database.prepare(`
    INSERT INTO tasks (
      id, kind, parent_id, status, prev_status, status_reason, entered_status_at,
      priority, group_key, attempt, max_attempts, next_retry_at, pid,
      pid_started_at, created_at, updated_at, input_json, progress_json,
      output_json, last_error_json
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(id) DO NOTHING
  `)
    );
    const importing = Effect.fnUntraced(function* () {
      const sessions = yield* observe("migration.readSession", () => host.readSession(sessionFile));
      const now = yield* observe("migration.now", host.now);
      result.sessionImported = yield* observe("migration.sessionTransaction", () =>
        database.transaction((items: ReadonlyArray<MigrationSession>) => {
          let imported = 0;
          for (const item of items) {
            const task = sessionItemToTask(item, now, host.paths);
            if (insert.run(...bindMigrationTask(task, host.stringify)).changes > 0) imported += 1;
          }
          return imported;
        })(sessions)
      );
      if (importHistory) {
        const table = yield* observe("migration.historyTable", () =>
          database.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='download_history'").get()
        );
        if (Boolean(table?.name)) {
          const rows = yield* observe("migration.historyRows", () =>
            database.prepare("SELECT * FROM download_history ORDER BY sort_key ASC").all()
          );
          result.historyImported = yield* observe("migration.historyTransaction", () =>
            database.transaction((source: ReadonlyArray<MigrationHistoryRow>) => {
              let imported = 0;
              for (const row of source) {
                const task = historyRowToTask(row, host.paths);
                if (task !== null && insert.run(...bindMigrationTask(task, host.stringify)).changes > 0) imported += 1;
              }
              return imported;
            })(rows)
          );
        }
      }
      yield* observe("migration.markHistory", () =>
        database
          .prepare(
            `INSERT INTO schema_meta (key, value) VALUES (?, '1')
         ON CONFLICT(key) DO UPDATE SET value = excluded.value`
          )
          .run(HISTORY_MIGRATED_META_KEY)
      );
      yield* observe("migration.clearMarker", () =>
        database.prepare("DELETE FROM schema_meta WHERE key = 'migration_in_progress'").run()
      );
      if (hasSessionFile) {
        yield* observe("migration.renameSession", () => {
          const migratedPath = `${sessionFile}.migrated`;
          if (!host.exists(migratedPath)) host.rename(sessionFile, migratedPath);
        }).pipe(
          Effect.catch((failure) => log("warn", "task-queue-migrate: could not rename session file:", failure.original))
        );
      }
      yield* log(
        "info",
        `task-queue-migrate: session imported ${result.sessionImported}, history imported ${result.historyImported}`
      );
    });
    const rolledBack = yield* importing().pipe(
      Effect.matchEffect({
        onFailure: Effect.fnUntraced(function* (failure) {
          result.rolledBack = true;
          yield* observe("migration.clearFailedMarker", () =>
            database.prepare("DELETE FROM schema_meta WHERE key = 'migration_in_progress'").run()
          );
          yield* observe("migration.close", database.close);
          yield* log("error", "task-queue-migrate: failed; legacy data preserved:", failure.original);
          return true;
        }),
        onSuccess: () => Effect.succeed(false),
      })
    );
    if (!rolledBack) yield* observe("migration.close", database.close);
    return result;
  });
  // The original is synchronous: cancellation cannot split a transaction or
  // introduce a new interruption point between a marker write and cleanup.
  return Layer.succeed(TaskQueueMigration)({ migrate: Effect.uninterruptible(migrate()) });
};
