import fs from 'node:fs'
import path from 'node:path'
import { TASK_QUEUE_DDL_V1 } from '@vidbee/db/legacy/task-queue'
import { TRANSCRIPT_DDL_V1 } from '@vidbee/db/legacy/transcripts'
import * as S from 'effect/Schema'
import { app } from 'electron'
import { scopedLoggers } from '../../utils/logger'
import { getDatabaseFilePath } from '../database-path'
import { MigrationHistoryObservation, MigrationSqlObservation } from '../MigrationTask.model'
import { makeMigrationSourceReader, makeTaskQueueMigrationEntry } from './TaskQueueMigration.entry'

const logger = scopedLoggers.engine
const readSession = makeMigrationSourceReader({
  exists: (file) => fs.existsSync(file),
  read: (file) => fs.readFileSync(file, 'utf-8'),
  warn: (message, original) => logger.warn(message, original)
})

/**
 * Supplies the qualified startup algorithm with the existing filesystem and
 * separately scoped pre-queue SQLite connection. Lane I calls this at the
 * original acquisition point, before constructing the queue owner.
 *
 * **Example** (Run at the startup composition point)
 *
 * ```ts
 * import { runDesktopTaskQueueMigration } from './TaskQueueMigrationHost.entry'
 * export const migrate = () => runDesktopTaskQueueMigration()
 * ```
 *
 * @category entrypoints
 * @since 0.0.0
 */
export const { runDesktopTaskQueueMigration } = makeTaskQueueMigrationEntry({
  userData: () => app.getPath('userData'),
  databasePath: getDatabaseFilePath,
  paths: {
    join: (...parts) => path.join(...parts),
    dirname: (file) => path.dirname(file),
    host: (url) => {
      try {
        return new URL(url).host || 'unknown'
      } catch {
        return 'unknown'
      }
    }
  },
  exists: (file) => fs.existsSync(file),
  mkdir: (file) => fs.mkdirSync(file, { recursive: true }),
  rename: (from, to) => fs.renameSync(from, to),
  now: () => Date.now(),
  open: (file) => {
    const Database: typeof import('better-sqlite3') = require('better-sqlite3')
    const database = new Database(file, { timeout: 5000 })
    return {
      close: () => database.close(),
      exec: (sql) => database.exec(sql),
      pragma: (sql) => {
        database.pragma(sql)
      },
      prepare: (sql) => {
        const statement = database.prepare(sql)
        return {
          get: (...values) =>
            S.decodeUnknownSync(MigrationSqlObservation)(statement.get(...values)),
          all: () => S.decodeUnknownSync(S.Array(MigrationHistoryObservation))(statement.all()),
          run: (...values) => statement.run(...values)
        }
      },
      transaction: (body) => database.transaction(body)
    }
  },
  readSession,
  queueDdl: TASK_QUEUE_DDL_V1,
  transcriptDdl: TRANSCRIPT_DDL_V1,
  stringify: (value) => JSON.stringify(value),
  log: (level, message, original) => {
    if (level === 'info') {
      logger.info(message)
    } else {
      logger[level](message, original)
    }
  }
})
