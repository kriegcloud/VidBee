import { $DesktopId } from "@vidbee/identity/packages";
import * as A from "effect/Array";
import * as Cause from "effect/Cause";
import * as Effect from "effect/Effect";
import * as O from "effect/Option";
import * as S from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import { isSqlError } from "effect/sql/SqlError";
import { carry } from "./MediaFiles.driver.js";

const $I = $DesktopId.create("main/lib/HistorySql.program");
const TableRows = S.Array(S.Struct({ name: S.optional(S.Unknown) })).pipe(
  $I.annoteSchema("TableRows", { description: "SQLite table existence observations before legacy history deletion." })
);

/**
 * Deletes old history rows on the supplied borrowed client so boot migration
 * cannot resurrect removed tasks. The caller retains the existing warning
 * boundary; no handle is opened or closed here. Empty IDs perform no SQL.
 *
 * **Example** (Delete legacy rows before queue removal)
 *
 * ```ts
 * import { deleteLegacyHistoryRows } from "./HistorySql.program.js"
 * export const deletion = deleteLegacyHistoryRows(["download-id"])
 * ```
 *
 * @category commands
 * @since 0.0.0
 */
export const deleteLegacyHistoryRows = Effect.fn("HistorySql.deleteLegacyHistoryRows")(function* (
  ids: ReadonlyArray<string>
) {
  if (ids.length === 0) return;
  const sql = yield* SqlClient.SqlClient;
  const read = sql.unsafe("SELECT name FROM sqlite_master WHERE type='table' AND name='download_history'");
  const rows = yield* read.pipe(
    Effect.mapError((error) => carry("history.legacy.table", error.reason.cause)),
    Effect.flatMap((raw) =>
      S.decodeEffect(TableRows)(raw).pipe(Effect.mapError((error) => carry("history.legacy.decode", error)))
    )
  );
  const table = A.head(rows);
  if (table._tag === "None") return;
  const hasTable = Boolean(table.value.name);
  if (!hasTable) return;
  yield* sql
    .withTransaction(
      Effect.forEach(ids, (id) => sql.unsafe("DELETE FROM download_history WHERE id = ?", [id]), {
        discard: true,
        concurrency: 1,
      })
    )
    .pipe(
      Effect.provideService(SqlClient.BeginTransaction, "BEGIN"),
      // SqlClient promotes failed rollback to a defect. The legacy transaction
      // throws that cleanup error to the same warning boundary as statement errors.
      Effect.catchCause((cause) => {
        const last = A.last(cause.reasons);
        return O.isSome(last) && Cause.isDieReason(last.value) && isSqlError(last.value.defect)
          ? Effect.fail(last.value.defect)
          : Effect.failCause(cause);
      }),
      Effect.mapError((error) => carry("history.legacy.delete", error.reason.cause))
    );
});
