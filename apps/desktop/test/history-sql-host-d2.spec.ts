import vm from 'node:vm'
import * as NodeServices from '@effect/platform-node/NodeServices'
import { expect, it } from '@effect/vitest'
import { releaseHandle, runtimeForHandle } from '@vidbee/db/legacy'
import Database from 'better-sqlite3'
import * as Cause from 'effect/Cause'
import * as Context from 'effect/Context'
import * as Effect from 'effect/Effect'
import * as Exit from 'effect/Exit'
import * as Layer from 'effect/Layer'
import * as P from 'effect/Predicate'
import * as ChildProcess from 'effect/process/ChildProcess'
import { ChildProcessSpawner } from 'effect/process/ChildProcessSpawner'
import * as SqlClient from 'effect/sql/SqlClient'
import { transformSync } from 'esbuild'
import { downloadProjectionLayer } from '../src/main/lib/DownloadProjection.layer'
import { historyLayer } from '../src/main/lib/History.layer'
import { History } from '../src/main/lib/History.service'
import { deleteLegacyHistoryRows } from '../src/main/lib/HistorySql.program'
import { observeBaseHistory } from './HistoryOracle.driver'

interface BaseHistory {
  removeHistoryItems(ids: string[]): Promise<number>
}

const failureFields = (value: unknown) =>
  P.hasProperty(value, 'message') && P.hasProperty(value, 'code')
    ? { message: value.message, code: value.code }
    : value

it.layer(NodeServices.layer)((it) => {
  it.effect(
    'compares actual borrowed SQLite history deletion, host savepoints and automatic rollback',
    Effect.fnUntraced(function* () {
      const spawner = yield* ChildProcessSpawner
      const source = yield* spawner.string(
        ChildProcess.make('git', ['show', '1427e7aa:apps/desktop/src/main/lib/history-manager.ts'])
      )
      for (const scenario of [
        'success',
        'empty',
        'missing',
        'abort',
        'auto-rollback',
        'commit',
        'nested',
        'nested-abort',
        'nested-commit',
        'outer-rollback'
      ]) {
        const observe = Effect.fnUntraced(function* (native: boolean) {
          const statements: string[] = []
          const trace: unknown[] = []
          const handle = new Database(':memory:', {
            verbose: (sql) => statements.push(String(sql))
          })
          try {
            handle.pragma('foreign_keys = ON')
            if (scenario !== 'missing') {
              handle.exec(
                "CREATE TABLE download_history (id TEXT PRIMARY KEY); INSERT INTO download_history VALUES ('first'), ('second'), ('keep')"
              )
              if (
                scenario === 'abort' ||
                scenario === 'auto-rollback' ||
                scenario === 'nested-abort'
              ) {
                const mode = scenario === 'auto-rollback' ? 'ROLLBACK' : 'ABORT'
                handle.exec(
                  `CREATE TRIGGER fail_delete BEFORE DELETE ON download_history WHEN OLD.id = 'second' BEGIN SELECT RAISE(${mode}, 'history delete failed'); END`
                )
              }
              if (scenario === 'commit' || scenario === 'nested-commit') {
                handle.exec(
                  "CREATE TABLE parent (id TEXT PRIMARY KEY); INSERT INTO parent VALUES ('first'), ('second'); CREATE TABLE child (id TEXT REFERENCES parent(id) DEFERRABLE INITIALLY DEFERRED); INSERT INTO child VALUES ('second'); CREATE TRIGGER fail_commit AFTER DELETE ON download_history BEGIN DELETE FROM parent WHERE id = OLD.id; END"
                )
              }
            }
            const nested =
              scenario === 'nested' ||
              scenario === 'nested-abort' ||
              scenario === 'nested-commit' ||
              scenario === 'outer-rollback'
            if (nested) {
              handle.exec('BEGIN')
            }
            const queue = {
              get: (id: string) => {
                trace.push(['get', id])
                return undefined
              }
            }
            const warning = (message: string, metadata: unknown) => {
              if (!(P.hasProperty(metadata, 'ids') && P.hasProperty(metadata, 'err'))) {
                throw new Error('Unexpected warning')
              }
              trace.push([
                'warn',
                message,
                Array.isArray(metadata.ids) ? Array.from(metadata.ids) : metadata.ids,
                failureFields(metadata.err)
              ])
            }
            const base: { exports: { historyManager: BaseHistory } } = {
              exports: {
                historyManager: {
                  removeHistoryItems: () => {
                    throw new Error('Missing immutable history')
                  }
                }
              }
            }
            vm.runInNewContext(transformSync(source, { loader: 'ts', format: 'cjs' }).code, {
              module: base,
              exports: base.exports,
              require: (id: string) => {
                if (id === '@vidbee/task-queue-legacy') {
                  return {}
                }
                if (id === '../utils/logger') {
                  return { scopedLoggers: { engine: { warn: warning } } }
                }
                if (id === './database') {
                  return { getDatabaseConnection: () => ({ sqlite: handle }) }
                }
                if (id === './task-queue-host') {
                  return {
                    getDesktopTaskQueue: () => {
                      trace.push(['queue'])
                      return queue
                    }
                  }
                }
                if (id === './projection' || id === './transcript-host') {
                  return {}
                }
                throw new Error(`Unexpected base history dependency: ${id}`)
              }
            })
            const ids = scenario === 'empty' ? [] : [' first ', 'first', '', 'second', 'missing']
            statements.length = 0
            let result: unknown
            if (native) {
              const runtime = runtimeForHandle(handle)
              expect(runtimeForHandle(handle)).toBe(runtime)
              const sql = runtime.runSync(SqlClient.SqlClient)
              const context = yield* Layer.build(
                historyLayer({
                  queue: Effect.sync(() => {
                    trace.push(['queue'])
                    return {
                      get: (id) => Effect.sync(() => queue.get(id)),
                      list: () => Effect.die('Unexpected list'),
                      getRecentAttempts: () => Effect.die('Unexpected attempts'),
                      getTaskLog: () => Effect.die('Unexpected log'),
                      removeFromHistory: () => Effect.die('Unexpected removal')
                    }
                  }),
                  deleteLegacyRows: (keys) =>
                    deleteLegacyHistoryRows(keys).pipe(
                      Effect.provideService(SqlClient.SqlClient, sql)
                    ),
                  deleteTranscripts: () => Effect.die('Unexpected transcript deletion'),
                  warn: (message, metadata) => Effect.sync(() => warning(message, metadata))
                }).pipe(
                  Layer.provide(
                    downloadProjectionLayer({
                      basename: (path) => path,
                      social: () => Effect.succeed(null)
                    })
                  )
                )
              )
              const exit = runtime.runSync(
                Effect.exit(Context.get(context, History).removeHistoryItems(ids))
              )
              if (Exit.isFailure(exit)) {
                throw Cause.squash(exit.cause)
              }
              result = exit.value
              releaseHandle(handle)
              expect(handle.open).toBe(true)
            } else {
              result = yield* observeBaseHistory(() =>
                base.exports.historyManager.removeHistoryItems(ids)
              )
            }
            const deletionSql = [...statements]
            const transactionOpen = handle.inTransaction
            const rows =
              scenario === 'missing'
                ? []
                : handle.prepare('SELECT id FROM download_history ORDER BY rowid').all()
            if (nested) {
              handle.exec(
                scenario === 'outer-rollback' || scenario === 'nested-commit'
                  ? 'ROLLBACK'
                  : 'COMMIT'
              )
            }
            const settledRows =
              scenario === 'missing'
                ? []
                : handle.prepare('SELECT id FROM download_history ORDER BY rowid').all()
            return { result, trace, rows, settledRows, transactionOpen, deletionSql }
          } finally {
            releaseHandle(handle)
            handle.close()
          }
        })
        const expected = yield* observe(false)
        const actual = yield* observe(true)
        expect(actual.result, scenario).toStrictEqual(expected.result)
        expect(actual.trace, scenario).toStrictEqual(expected.trace)
        expect(actual.rows, scenario).toStrictEqual(expected.rows)
        expect(actual.settledRows, scenario).toStrictEqual(expected.settledRows)
        expect(actual.transactionOpen, scenario).toBe(expected.transactionOpen)
        // Each driver owns its savepoint names; compare exact SQL where no host transaction exists.
        if (
          scenario !== 'nested' &&
          scenario !== 'nested-abort' &&
          scenario !== 'nested-commit' &&
          scenario !== 'outer-rollback'
        ) {
          expect(actual.deletionSql, scenario).toStrictEqual(expected.deletionSql)
        }
      }
    })
  )
})
