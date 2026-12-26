import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as S from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import { Count } from "./persist/Rows.model.js";
import * as SQL from "./persist/Sql.js";

const DAY_MS = 24 * 60 * 60 * 1000;
const KEEP_MS = 30 * DAY_MS;
const BATCH_PAUSE_MS = 100;

const readNumber = Effect.fnUntraced(function* (statement: string, params: readonly number[] = []) {
  const sql = yield* SqlClient.SqlClient;
  const rows = yield* sql.unsafe(statement, params);
  const row = yield* S.decodeUnknownEffect(Count)(rows[0]);
  return row.n;
});

/**
 * Delete process journal rows older than 30 days, at most once a day, and return the time until the next run is due.
 * Rows of one process attempt go together, and only once that process has ended. An older build ignores the mark, so
 * a start row must never stay without its end row. The day is stored last: an interrupted run continues next time.
 */
export const cleanJournal = Effect.fnUntraced(function* (batchRows = 500) {
  const sql = yield* SqlClient.SqlClient;
  const now = yield* Clock.currentTimeMillis;
  const last = yield* readNumber(SQL.SQL_JOURNAL_CLEANED_AT);
  // A time in the future comes from a wrong clock and must not stop the clean-up for good.
  if (last <= now && now - last < DAY_MS) return DAY_MS - (now - last);
  const mark = yield* readNumber(SQL.SQL_JOURNAL_MARK);
  let cursor = 0;
  while (cursor < mark) {
    const end = yield* readNumber(SQL.SQL_JOURNAL_BATCH_END, [cursor, mark, batchRows]);
    if (end <= cursor) break;
    yield* sql.unsafe(SQL.SQL_DELETE_ENDED_JOURNAL, [cursor, end, now - KEEP_MS, now - KEEP_MS, mark]);
    cursor = end;
    yield* Effect.sleep(BATCH_PAUSE_MS);
  }
  yield* sql.unsafe(SQL.SQL_MARK_JOURNAL_CLEANED, [String(now)]);
  return DAY_MS;
});
