export const SQL_INSERT_TASK = `
INSERT INTO tasks (
  id, kind, parent_id, status, prev_status, status_reason, entered_status_at,
  priority, group_key, attempt, max_attempts, next_retry_at, pid,
  pid_started_at, created_at, updated_at, input_json, progress_json,
  output_json, last_error_json
) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
`;

export const SQL_UPSERT_TASK = `
INSERT INTO tasks (
  id, kind, parent_id, status, prev_status, status_reason, entered_status_at,
  priority, group_key, attempt, max_attempts, next_retry_at, pid,
  pid_started_at, created_at, updated_at, input_json, progress_json,
  output_json, last_error_json
) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
ON CONFLICT(id) DO UPDATE SET
  kind = excluded.kind,
  parent_id = excluded.parent_id,
  status = excluded.status,
  prev_status = excluded.prev_status,
  status_reason = excluded.status_reason,
  entered_status_at = excluded.entered_status_at,
  priority = excluded.priority,
  group_key = excluded.group_key,
  attempt = excluded.attempt,
  max_attempts = excluded.max_attempts,
  next_retry_at = excluded.next_retry_at,
  pid = excluded.pid,
  pid_started_at = excluded.pid_started_at,
  updated_at = excluded.updated_at,
  input_json = excluded.input_json,
  progress_json = excluded.progress_json,
  output_json = excluded.output_json,
  last_error_json = excluded.last_error_json
`;

export const SQL_UPSERT_PROGRESS = `
UPDATE tasks SET progress_json = ?, updated_at = strftime('%s', 'now') * 1000 WHERE id = ?
`;

export const SQL_INSERT_ATTEMPT = `
INSERT INTO attempts (id, task_id, attempt_number, started_at, raw_args_hash)
VALUES (?, ?, ?, ?, ?)
`;

export const SQL_CLOSE_ATTEMPT = `
UPDATE attempts SET
  ended_at = ?,
  exit_code = ?,
  error_category = ?,
  stdout_tail = ?,
  stderr_tail = ?
WHERE id = ?
`;

export const SQL_APPEND_JOURNAL = `
INSERT INTO process_journal (ts, op, task_id, attempt_id, pid, pid_started_at, exit_code, signal)
VALUES (?, ?, ?, ?, ?, ?, ?, ?)
`;

// The key is missing in databases of older builds, which ignore it: then every row counts.
const SQL_RECONCILED_SEQ = `
SELECT IFNULL(MAX(CAST(value AS INTEGER)), 0) FROM schema_meta WHERE key = 'journal_reconciled_seq'
`;

export const SQL_LATEST_JOURNAL_SEQ = `
SELECT IFNULL(MAX(seq), 0) AS n FROM process_journal
`;

export const SQL_MARK_JOURNAL_RECONCILED = `
INSERT INTO schema_meta (key, value) VALUES ('journal_reconciled_seq', ?)
ON CONFLICT(key) DO UPDATE SET value = excluded.value
`;

export const SQL_FIND_OPEN_SPAWNS = `
SELECT s.*
FROM process_journal s
WHERE s.op = 'spawn'
  AND s.seq > (${SQL_RECONCILED_SEQ})
  AND NOT EXISTS (
    SELECT 1 FROM process_journal c
    WHERE c.task_id = s.task_id
      AND IFNULL(c.attempt_id, '') = IFNULL(s.attempt_id, '')
      AND c.pid = s.pid
      AND c.op IN ('close', 'killed')
      AND c.seq > s.seq
  )
ORDER BY s.seq ASC
`;

export const SQL_HAS_TASK = `
SELECT 1 AS present FROM tasks WHERE id = ?
`;

export const SQL_LOAD_ALL_TASKS = `
SELECT tasks.*, (
  SELECT MIN(started_at) FROM attempts WHERE attempts.task_id = tasks.id
) AS first_started_at, (
  SELECT COUNT(*) FROM attempts WHERE attempts.task_id = tasks.id
) AS attempt_count
FROM tasks`;

export const SQL_LOAD_LATEST_ATTEMPT = `
SELECT * FROM attempts
WHERE task_id = ?
ORDER BY attempt_number DESC
LIMIT 1
`;

// The output tails can be large and hold raw logs, so a summary never selects them.
export const SQL_LOAD_RECENT_ATTEMPTS = `
SELECT id, attempt_number, started_at, ended_at, exit_code, error_category FROM attempts
WHERE task_id = ?
ORDER BY attempt_number DESC
LIMIT ?
`;

export const SQL_AGE_JOURNAL = `
DELETE FROM process_journal WHERE ts < ?
`;

export const SQL_JOURNAL_MARK = `
SELECT (${SQL_RECONCILED_SEQ}) AS n
`;

export const SQL_JOURNAL_CLEANED_AT = `
SELECT IFNULL(MAX(CAST(value AS INTEGER)), 0) AS n FROM schema_meta WHERE key = 'journal_cleaned_at'
`;

export const SQL_MARK_JOURNAL_CLEANED = `
INSERT INTO schema_meta (key, value) VALUES ('journal_cleaned_at', ?)
ON CONFLICT(key) DO UPDATE SET value = excluded.value
`;

export const SQL_JOURNAL_BATCH_END = `
SELECT IFNULL(MAX(seq), 0) AS n FROM (
  SELECT seq FROM process_journal WHERE seq > ? AND seq <= ? ORDER BY seq LIMIT ?
)
`;

// Parameters: start and end of the batch, oldest time to keep twice, reconciled mark. An attempt is deleted whole,
// so it stays while one of its rows is young, above the mark or a start without its end.
export const SQL_DELETE_ENDED_JOURNAL = `
WITH batch AS MATERIALIZED (
  SELECT DISTINCT task_id, IFNULL(attempt_id, '') AS attempt
  FROM process_journal
  WHERE seq > ? AND seq <= ? AND ts < ?
), ended AS MATERIALIZED (
  SELECT b.task_id, b.attempt FROM batch b
  WHERE NOT EXISTS (
    SELECT 1 FROM process_journal k
    WHERE k.task_id = b.task_id
      AND IFNULL(k.attempt_id, '') = b.attempt
      AND (
        k.ts >= ?
        OR k.seq > ?
        OR (k.op = 'spawn' AND NOT EXISTS (
          SELECT 1 FROM process_journal c
          WHERE c.task_id = k.task_id
            AND IFNULL(c.attempt_id, '') = b.attempt
            AND c.pid = k.pid
            AND c.op IN ('close', 'killed')
            AND c.seq > k.seq
        ))
      )
  )
)
DELETE FROM process_journal WHERE seq IN (
  SELECT j.seq FROM ended e
  JOIN process_journal j ON j.task_id = e.task_id AND IFNULL(j.attempt_id, '') = e.attempt
)
`;
