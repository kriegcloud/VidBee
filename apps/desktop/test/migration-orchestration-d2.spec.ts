import {
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  renameSync,
  rmSync
} from 'node:fs'
import path from 'node:path'
import vm from 'node:vm'
import * as NodeServices from '@effect/platform-node/NodeServices'
import { expect, it } from '@effect/vitest'
import { TASK_QUEUE_DDL_V1 } from '@vidbee/db/task-queue'
import { TRANSCRIPT_DDL_V1 } from '@vidbee/db/transcripts'
import * as QueueTypes from '@vidbee/task-queue/types'
import Database from 'better-sqlite3'
import * as Cause from 'effect/Cause'
import * as Context from 'effect/Context'
import * as Effect from 'effect/Effect'
import * as Exit from 'effect/Exit'
import * as Fiber from 'effect/Fiber'
import * as Layer from 'effect/Layer'
import { Path } from 'effect/Path'
import * as ChildProcess from 'effect/process/ChildProcess'
import { ChildProcessSpawner } from 'effect/process/ChildProcessSpawner'
import * as S from 'effect/Schema'
import * as Tracer from 'effect/Tracer'
import { transformSync } from 'esbuild'
import { makeJsonSyntax } from '../src/main/lib/JsonSyntax.driver'
import { JsonSyntax } from '../src/main/lib/JsonSyntax.service'
import { parseNativeMigrationJson } from '../src/main/lib/legacy/JsonSyntaxHost.entry'
import {
  makeMigrationSourceReader,
  makeTaskQueueMigrationEntry
} from '../src/main/lib/legacy/TaskQueueMigration.entry'
import { unwrapLegacy } from '../src/main/lib/MediaFiles.driver'
import { readMigrationSession } from '../src/main/lib/MigrationSource.driver'
import {
  MigrationHistoryObservation,
  MigrationSession,
  MigrationSqlObservation
} from '../src/main/lib/MigrationTask.model'
import type { MigrationDatabase, MigrationHost } from '../src/main/lib/TaskQueueMigration.layer'
import { taskQueueMigrationLayer } from '../src/main/lib/TaskQueueMigration.layer'
import type { MigrateResult } from '../src/main/lib/TaskQueueMigration.service'
import { TaskQueueMigration } from '../src/main/lib/TaskQueueMigration.service'

interface BaseModule {
  runDesktopTaskQueueMigration: () => MigrateResult
  readSessionFile: (file: string) => readonly MigrationSession[]
  stringify: (value: unknown) => string | undefined
}

const missing = (): never => {
  throw new Error('Immutable migration export missing')
}

const scenarios = [
  'success',
  'no-session',
  'empty-session',
  'partial-session',
  'scalar-session-parts',
  'null-session-fields',
  'null-session-root',
  'array-session-root',
  'number-session-root',
  'string-session-root',
  'string-session-version',
  'null-session-items',
  'object-session-items',
  'numeric-session-id',
  'array-session-id',
  'object-session-id',
  'falsy-session-parts',
  'empty-array-session-parts',
  'numeric-session-parts',
  'unknown-session-status',
  'prototype-session-status',
  'weak-session-metadata',
  'weak-session-option-type',
  'weak-session-url',
  'weak-session-timestamps',
  'weak-session-invalid-path',
  'scalar-session-root',
  'invalid-json',
  'wrong-version',
  'missing-items',
  'session-filter',
  'read-error',
  'read-warning-error',
  'already-migrated',
  'nonempty',
  'nonempty-with-session',
  'migrated-with-session',
  'marker-only',
  'missing-history',
  'no-terminal-history',
  'blob-history-command',
  'blob-history-log',
  'blob-history-format',
  'blob-history-origin',
  'blob-history-sort-key',
  'blob-history-marker',
  'ignored-history-tags',
  'weak-history-duration',
  'ignored-history-duration',
  'weak-history-download_path',
  'ignored-history-download_path',
  'weak-history-saved_file_name',
  'ignored-history-saved_file_name',
  'weak-history-id',
  'ignored-history-id',
  'weak-history-url',
  'ignored-history-url',
  'weak-history-title',
  'ignored-history-title',
  'weak-history-type',
  'ignored-history-type',
  'weak-history-status',
  'ignored-history-status',
  'weak-history-thumbnail',
  'ignored-history-thumbnail',
  'weak-history-error',
  'ignored-history-error',
  'weak-history-description',
  'ignored-history-description',
  'weak-history-channel',
  'ignored-history-channel',
  'weak-history-uploader',
  'ignored-history-uploader',
  'weak-history-subscription_id',
  'ignored-history-subscription_id',
  'weak-history-playlist_id',
  'ignored-history-playlist_id',
  'weak-history-playlist_title',
  'ignored-history-playlist_title',
  'weak-history-file_size',
  'ignored-history-file_size',
  'weak-history-completed_at',
  'ignored-history-completed_at',
  'weak-history-view_count',
  'ignored-history-view_count',
  'weak-history-playlist_index',
  'ignored-history-playlist_index',
  'weak-history-playlist_size',
  'ignored-history-playlist_size',
  'weak-history-downloaded_at',
  'ignored-history-downloaded_at',
  'duplicate',
  'duplicate-session',
  'session-insert-error',
  'history-insert-error',
  'commit-error',
  'standalone-real-copy',
  'standalone-real-duplicate',
  'standalone-real-stale',
  'standalone-real-task-error',
  'standalone-real-attempt-error',
  'standalone-real-session-error',
  'standalone-merge',
  'standalone-stale',
  'standalone-same-path',
  'standalone-exists-error',
  'stale-rename-error',
  'merge-attach-error',
  'merge-copy-error',
  'merge-detach-error',
  'merge-rename-error',
  'merge-info-error',
  'merge-warning-error',
  'session-rename-error',
  'session-already-renamed',
  'session-rename-warning-error',
  'count-error',
  'marker-read-error',
  'marker-start-error',
  'prepare-insert-error',
  'marker-finish-error',
  'marker-clear-error',
  'failure-clear-error',
  'failure-close-error',
  'failure-log-error',
  'success-close-error',
  'early-close-error',
  'setup-pragma-error',
  'setup-ddl-error',
  'open-error',
  'mkdir-error',
  'user-data-error',
  'database-path-error',
  'success-log-error'
]

const OracleSources = S.Struct({
  source: S.String,
  policySource: S.String,
  standaloneTemplate: S.String
})
class ImmutableMigrationSources extends Context.Service<
  ImmutableMigrationSources,
  typeof OracleSources.Type
>()('test/9.1-D2/ImmutableMigrationSources') {}
const immutableMigrationLayer = Layer.effect(ImmutableMigrationSources)(
  Effect.fnUntraced(function* () {
    const spawner = yield* ChildProcessSpawner
    const source = yield* spawner.string(
      ChildProcess.make('git', ['show', '1427e7aa:apps/desktop/src/main/lib/task-queue-migrate.ts'])
    )
    const policySource = yield* spawner.string(
      ChildProcess.make('git', [
        'show',
        '1427e7aa:apps/desktop/src/main/lib/task-queue-migrate-policy.ts'
      ])
    )
    // Construct committed input once in the scoped fixture, before case timing.
    // Each surface receives an independent byte copy, then executes real ATTACH,
    // SQL, triggers and migration transactions against that copied source.
    const directory = yield* Effect.acquireRelease(
      Effect.sync(() => mkdtempSync('.cache/d2-migration-source-')),
      (directory) => Effect.sync(() => rmSync(directory, { recursive: true, force: true }))
    )
    const standaloneTemplate = path.resolve(directory, 'task-queue.db')
    const legacy = new Database(standaloneTemplate)
    try {
      // Seed the disposable source atomically. Migration still runs its
      // original transactions against the committed attached file.
      legacy.transaction(() => {
        legacy.exec(TASK_QUEUE_DDL_V1)
        const seed =
          legacy.prepare(`INSERT INTO tasks (id,kind,status,entered_status_at,priority,group_key,max_attempts,created_at,updated_at,input_json)
        VALUES (?,?,?,?,?,?,?,?,?,?)`)
        seed.run(
          'standalone',
          'video',
          'completed',
          20,
          0,
          'old',
          0,
          20,
          20,
          '{"title":"standalone"}'
        )
        seed.run('duplicate', 'audio', 'failed', 21, 0, 'old', 0, 21, 21, '{"title":"old"}')
        legacy
          .prepare(`INSERT INTO attempts (id,task_id,attempt_number,started_at,raw_args_hash)
        VALUES (?,?,?,?,?)`)
          .run('attempt', 'standalone', 1, 22, 'hash')
      })()
    } finally {
      legacy.close()
    }
    return OracleSources.make({ source, policySource, standaloneTemplate })
  })()
).pipe(Layer.provideMerge(NodeServices.layer))

it.layer(immutableMigrationLayer)((it) => {
  it.effect('native source reader preserves the plain reader diagnostic boundary', () =>
    Effect.fnUntraced(function* () {
      const spanNames: string[] = []
      const tracer = Tracer.make({
        span(options) {
          spanNames.push(options.name)
          return new Tracer.NativeSpan(options)
        }
      })
      const rows = yield* readMigrationSession('/session.json', {
        exists: () => true,
        read: () => '{"version":1,"items":[{"id":"one","options":{},"item":{}}]}',
        warn: () => {
          throw new Error('Unexpected reader warning')
        }
      }).pipe(
        Effect.provideService(JsonSyntax, makeJsonSyntax(parseNativeMigrationJson)),
        Effect.provideService(Tracer.Tracer, tracer)
      )
      expect(rows).toEqual([{ id: 'one', options: {}, item: {} }])
      expect(spanNames).toEqual([])
    })()
  )

  // Each immutable-base comparison has the unchanged five-second budget.
  // Separate cases prevent unrelated SQLite scenarios from sharing one budget.
  for (const scenario of scenarios) {
    const cases = [scenario]
    it.effect(
      `startup orchestration ${scenario} matches immutable base SQL, partial commits, markers and failure precedence`,
      Effect.fnUntraced(function* () {
        const paths = yield* Path
        const { source, policySource, standaloneTemplate } = yield* ImmutableMigrationSources
        const policy = { exports: {} }
        vm.runInNewContext(transformSync(policySource, { loader: 'ts', format: 'cjs' }).code, {
          module: policy,
          exports: policy.exports
        })
        for (const scenario of cases) {
          const original = Object.assign(new Error(`migration: ${scenario}`), { code: 'EIO' })
          const secondary = Object.assign(new Error(`cleanup: ${scenario}`), { code: 'ECLEANUP' })
          const disk = scenario.startsWith('standalone-real-')
          const directory = disk ? mkdtempSync('.cache/d2-migration-') : undefined
          const observe = Effect.fnUntraced(function* (
            surface: 'base' | 'native' | 'compatibility' | 'production',
            interruptAt?: string
          ) {
            const trace: unknown[] = []
            const handle = new Database(':memory:')
            const base: { exports: BaseModule } = {
              exports: {
                runDesktopTaskQueueMigration: missing,
                readSessionFile: missing,
                stringify: missing
              }
            }
            let closed = false
            let inserts = 0
            let clears = 0
            let failed = false
            let sqlFailure: unknown
            const userData =
              directory === undefined
                ? "/fixture/owner's-profile"
                : path.resolve(directory, "owner's-profile")
            const sessionPath = paths.join(userData, 'download-session.json')
            const standalone = paths.join(userData, '.vidbee', 'task-queue.db')
            const databasePath =
              scenario === 'standalone-same-path' ? standalone : paths.join(userData, 'vidbee.db')
            const hasSession = !['no-session', 'already-migrated', 'early-close-error'].includes(
              scenario
            )
            const sessions = [
              MigrationSession.make({
                id: 'session',
                options: { url: 'https://fixture.invalid/video', type: 'video' },
                item: {
                  id: 'item',
                  url: 'ignored',
                  type: 'video',
                  status: 'completed',
                  createdAt: 11,
                  savedFileName: 'clip.mp4'
                }
              }),
              MigrationSession.make({
                id: 'second',
                options: { url: 'https://fixture.invalid/audio', type: 'audio' },
                item: {
                  id: 'item2',
                  url: 'ignored',
                  type: 'audio',
                  status: 'downloading',
                  createdAt: 12
                }
              })
            ]
            let payload = JSON.stringify({
              version: 1,
              items:
                scenario === 'duplicate-session' ? [...sessions, ...sessions.slice(0, 1)] : sessions
            })
            if (scenario === 'partial-session') {
              payload = '{"version":1,"items":[{"id":"sparse","options":{},"item":{}}]}'
            }
            if (scenario === 'scalar-session-parts') {
              payload =
                '{"version":1,"items":[{"id":"bool","options":true,"item":true},{"id":"string","options":"x","item":"y"}]}'
            }
            if (scenario === 'null-session-fields') {
              payload =
                '{"version":1,"items":[{"id":"null-fields","options":{"url":null,"type":null},"item":{"status":null,"type":null,"createdAt":null}}]}'
            }
            if (scenario === 'scalar-session-root') {
              payload = 'false'
            }
            const weakPayloads: Record<string, string> = {
              'null-session-root': 'null',
              'array-session-root': '[]',
              'number-session-root': '7',
              'string-session-root': '"session"',
              'string-session-version': '{"version":"1","items":[]}',
              'null-session-items': '{"version":1,"items":null}',
              'object-session-items': '{"version":1,"items":{"id":"not-an-array"}}',
              'numeric-session-id': '{"version":1,"items":[{"id":7,"options":{},"item":{}}]}',
              'array-session-id': '{"version":1,"items":[{"id":[],"options":{},"item":{}}]}',
              'object-session-id': '{"version":1,"items":[{"id":{},"options":{},"item":{}}]}',
              'falsy-session-parts':
                '{"version":1,"items":[null,false,true,1,"x",[],{}, {"id":0,"options":{},"item":{}}, {"id":"false-options","options":false,"item":{}}, {"id":"false-item","options":{},"item":false}, {"id":"empty-options","options":"","item":{}}, {"id":"null-item","options":{},"item":null}]}',
              'empty-array-session-parts':
                '{"version":1,"items":[{"id":"arrays","options":[],"item":[]}]}',
              'numeric-session-parts':
                '{"version":1,"items":[{"id":"numbers","options":1,"item":2}]}',
              'unknown-session-status':
                '{"version":1,"items":[{"id":"unknown","options":{},"item":{"status":"future"}}]}',
              'prototype-session-status':
                '{"version":1,"items":[{"id":"prototype","options":{},"item":{"status":"toString"}}]}',
              'weak-session-metadata':
                '{"version":1,"items":[{"id":"metadata","options":{},"item":{"title":7,"thumbnail":false,"tags":{"legacy":true},"duration":"2","fileSize":"3"}}]}',
              'weak-session-option-type':
                '{"version":1,"items":[{"id":"type","options":{"type":"future","format":false},"item":{"type":null}}]}',
              'weak-session-url':
                '{"version":1,"items":[{"id":"url","options":{"url":7},"item":{}}]}',
              'weak-session-timestamps':
                '{"version":1,"items":[{"id":"times","options":{},"item":{"createdAt":-7,"startedAt":0,"completedAt":-3}}]}',
              'weak-session-invalid-path':
                '{"version":1,"items":[{"id":"path","options":{"customDownloadPath":7},"item":{"savedFileName":"clip.mp4"}}]}'
            }
            const weakPayload = weakPayloads[scenario]
            if (weakPayload !== undefined) {
              payload = weakPayload
            }
            if (scenario === 'empty-session') {
              payload = '{"version":1,"items":[]}'
            }
            if (scenario === 'invalid-json') {
              payload = '{'
            }
            if (scenario === 'wrong-version') {
              payload = '{"version":2,"items":[]}'
            }
            if (scenario === 'missing-items') {
              payload = '{"version":1}'
            }
            if (scenario === 'session-filter') {
              payload = JSON.stringify({ version: 1, items: [null, {}, { id: '' }, ...sessions] })
            }
            if (disk) {
              mkdirSync(paths.dirname(standalone), { recursive: true })
              copyFileSync(standaloneTemplate, standalone)
              if (scenario === 'standalone-real-stale') {
                const marker = new Database(`${standalone}.migrated`)
                marker.close()
              }
            }
            handle.exec(TASK_QUEUE_DDL_V1)
            handle.exec(TRANSCRIPT_DDL_V1)
            const preexisting = [
              'already-migrated',
              'nonempty',
              'nonempty-with-session',
              'migrated-with-session',
              'early-close-error'
            ].includes(scenario)
            if (scenario === 'standalone-real-duplicate') {
              handle.exec(`INSERT INTO tasks (id,kind,status,entered_status_at,priority,group_key,max_attempts,created_at,updated_at,input_json)
              VALUES ('duplicate','video','completed',30,0,'new',0,30,30,'{"title":"new"}')`)
            }
            if (scenario === 'standalone-real-duplicate') {
              handle
                .prepare(`INSERT INTO attempts (id,task_id,attempt_number,started_at,raw_args_hash)
              VALUES (?,?,?,?,?)`)
                .run('attempt', 'duplicate', 2, 31, 'new-hash')
            }
            if (scenario === 'standalone-real-task-error') {
              handle.exec(`CREATE TRIGGER fail_standalone_task BEFORE INSERT ON tasks
              WHEN NEW.id = 'standalone' BEGIN SELECT RAISE(ABORT, 'standalone task failure'); END`)
            }
            if (scenario === 'standalone-real-attempt-error') {
              handle.exec(`CREATE TRIGGER fail_standalone_attempt BEFORE INSERT ON attempts
              BEGIN SELECT RAISE(ABORT, 'standalone attempt failure'); END`)
            }
            if (preexisting) {
              handle.exec(
                `INSERT INTO tasks (id,kind,status,entered_status_at,priority,group_key,max_attempts,created_at,updated_at,input_json) VALUES ('existing','video','completed',0,0,'x',0,0,0,'{}')`
              )
            }
            if (
              [
                'already-migrated',
                'marker-only',
                'migrated-with-session',
                'early-close-error'
              ].includes(scenario)
            ) {
              handle
                .prepare('INSERT INTO schema_meta(key,value) VALUES (?,?)')
                .run('desktop_history_migrated', '1')
            }
            if (scenario !== 'missing-history') {
              handle.exec(`CREATE TABLE download_history (
              id TEXT, url TEXT, title TEXT, thumbnail TEXT, type TEXT, status TEXT,
              download_path TEXT, saved_file_name TEXT, file_size INTEGER, duration REAL,
              downloaded_at INTEGER, completed_at INTEGER, sort_key INTEGER, error TEXT,
              yt_dlp_command TEXT, yt_dlp_log TEXT, description TEXT, channel TEXT, uploader TEXT,
              view_count INTEGER, tags TEXT, origin TEXT, subscription_id TEXT, selected_format TEXT,
              playlist_id TEXT, playlist_title TEXT, playlist_index INTEGER, playlist_size INTEGER
            )`)
              const status = scenario === 'no-terminal-history' ? 'downloading' : 'error'
              const id = scenario === 'duplicate' ? 'session' : 'history'
              handle
                .prepare(
                  'INSERT INTO download_history(id,url,title,type,status,downloaded_at,sort_key) VALUES(?,?,?,?,?,?,?)'
                )
                .run(id, 'https://fixture.invalid/history', 'history', 'audio', status, 13, 2)
              handle
                .prepare(
                  'INSERT INTO download_history(id,url,title,type,status,downloaded_at,sort_key) VALUES(?,?,?,?,?,?,?)'
                )
                .run(
                  'ignored',
                  'https://fixture.invalid/ignored',
                  'ignored',
                  'video',
                  'pending',
                  10,
                  1
                )
            }
            const ignoredColumns: Readonly<Record<string, string>> = {
              'blob-history-command': 'yt_dlp_command',
              'blob-history-log': 'yt_dlp_log',
              'blob-history-format': 'selected_format',
              'blob-history-origin': 'origin',
              'blob-history-sort-key': 'sort_key'
            }
            const ignoredColumn = ignoredColumns[scenario]
            if (ignoredColumn !== undefined) {
              handle
                .prepare(`UPDATE download_history SET ${ignoredColumn} = ? WHERE id = 'history'`)
                .run(Buffer.from('ignored persisted bytes'))
            }
            if (scenario.startsWith('weak-history-') || scenario.startsWith('ignored-history-')) {
              const column = scenario.replace(/^(weak|ignored)-history-/, '')
              const rowId = scenario.startsWith('ignored-') ? 'ignored' : 'history'
              handle
                .prepare(`UPDATE download_history SET ${column} = ? WHERE id = ?`)
                .run(Buffer.from(column === 'status' ? 'completed' : 'stored bytes'), rowId)
            }
            if (scenario === 'blob-history-marker') {
              handle
                .prepare('INSERT INTO schema_meta(key,value) VALUES (?,?)')
                .run('desktop_history_migrated', Buffer.from('1'))
            }
            if (scenario === 'commit-error') {
              handle.exec(`
            PRAGMA foreign_keys = ON;
            CREATE TABLE parent(id TEXT PRIMARY KEY);
            CREATE TABLE child(id TEXT REFERENCES parent(id) DEFERRABLE INITIALLY DEFERRED);
            CREATE TRIGGER fail_commit AFTER INSERT ON tasks WHEN NEW.id = 'history'
            BEGIN INSERT INTO child VALUES ('missing'); END;
          `)
            }
            let requestInterrupt = () => {}
            const record = (label: string, ...args: unknown[]) => {
              trace.push([label, ...args])
              if (label === interruptAt) {
                requestInterrupt()
              }
            }
            const raise = (condition: boolean, error = original) => {
              if (condition) {
                failed = true
                throw error
              }
            }
            const fs = {
              existsSync: (file: string) => {
                record('exists', file)
                raise(scenario === 'standalone-exists-error' && file === standalone)
                if (file === sessionPath) {
                  return hasSession
                }
                if (file === `${sessionPath}.migrated`) {
                  return scenario === 'session-already-renamed'
                }
                if (disk && (file === standalone || file === `${standalone}.migrated`)) {
                  return existsSync(file)
                }
                if (file === standalone) {
                  return (
                    scenario.startsWith('standalone-') ||
                    scenario.startsWith('stale-') ||
                    scenario.startsWith('merge-')
                  )
                }
                if (file === `${standalone}.migrated`) {
                  return scenario === 'standalone-stale' || scenario === 'stale-rename-error'
                }
                return false
              },
              mkdirSync: (file: string, options: { recursive: boolean }) => {
                record('mkdir', file, options)
                raise(scenario === 'mkdir-error')
              },
              readFileSync: (file: string, encoding: string) => {
                record('read', file, encoding)
                raise(scenario === 'read-error' || scenario === 'read-warning-error')
                return payload
              },
              renameSync: (from: string, to: string) => {
                record('rename', from, to)
                if (disk && from === standalone) {
                  renameSync(from, to)
                }
                raise(
                  scenario === 'stale-rename-error' ||
                    scenario === 'merge-rename-error' ||
                    (from === sessionPath &&
                      ['session-rename-error', 'session-rename-warning-error'].includes(scenario))
                )
              }
            }
            const logger = {
              info: (message: string) => {
                record('info', message)
                raise(
                  (scenario === 'merge-info-error' && message.includes('merged standalone')) ||
                    (scenario === 'success-log-error' && message.includes('session imported'))
                )
              },
              warn: (message: string, error: unknown) => {
                record(
                  'warn',
                  message,
                  error,
                  error === original,
                  error === secondary,
                  error === sqlFailure
                )
                raise(
                  [
                    'merge-warning-error',
                    'read-warning-error',
                    'session-rename-warning-error'
                  ].includes(scenario),
                  secondary
                )
              },
              error: (message: string, error: unknown) => {
                record('error', message, error, error === original, error === secondary)
                raise(scenario === 'failure-log-error', secondary)
              }
            }
            const shouldFailSession = [
              'standalone-real-session-error',
              'session-insert-error',
              'failure-clear-error',
              'failure-close-error',
              'failure-log-error'
            ].includes(scenario)
            const prepare = (sql: string) => {
              record('prepare', sql)
              raise(
                (scenario === 'prepare-insert-error' && sql.includes('INSERT INTO tasks')) ||
                  (scenario === 'count-error' && sql.includes('COUNT(*)')) ||
                  (scenario === 'marker-read-error' && sql.includes('SELECT value'))
              )
              const statement = handle.prepare(sql)
              return {
                get: (...values: unknown[]) => {
                  record('get', ...values)
                  return statement.get(...values)
                },
                all: () => {
                  record('all')
                  return statement.all()
                },
                run: (...values: unknown[]) => {
                  record('run', ...values)
                  if (sql.includes('INSERT INTO tasks')) {
                    inserts += 1
                    raise(
                      (shouldFailSession && inserts === 2) ||
                        (scenario === 'history-insert-error' && values[0] === 'history')
                    )
                  }
                  if (sql.includes('DELETE FROM schema_meta')) {
                    clears += 1
                    raise(
                      (scenario === 'marker-clear-error' && clears === 1) ||
                        (scenario === 'failure-clear-error' && clears === 1),
                      secondary
                    )
                  }
                  raise(
                    (scenario === 'marker-start-error' && sql.includes("'desktop-v1'")) ||
                      (scenario === 'marker-finish-error' &&
                        values[0] === 'desktop_history_migrated')
                  )
                  return statement.run(...values)
                }
              }
            }
            const db = {
              pragma: (sql: string) => {
                record('pragma', sql)
                raise(scenario === 'setup-pragma-error')
                if (!sql.includes('journal_mode')) {
                  handle.pragma(sql)
                }
              },
              exec: (sql: string) => {
                record('exec', sql)
                raise(
                  (scenario === 'setup-ddl-error' && sql === TASK_QUEUE_DDL_V1) ||
                    (['merge-attach-error', 'merge-warning-error'].includes(scenario) &&
                      sql.startsWith('ATTACH')) ||
                    (scenario === 'merge-copy-error' && sql.includes('legacy_tq.tasks')) ||
                    (scenario === 'merge-detach-error' && sql.startsWith('DETACH'))
                )
                // An attached-file provider is outside this test; retain the exact
                // calls while exercising both import transactions on real SQLite.
                if (disk || !sql.includes('legacy_tq')) {
                  try {
                    handle.exec(sql)
                  } catch (error) {
                    sqlFailure = error
                    throw error
                  }
                }
              },
              prepare,
              transaction: <A>(body: (rows: readonly A[]) => number) => {
                record('transaction')
                const run = handle.transaction((rows: readonly A[]) => {
                  record('begin')
                  return body(rows)
                })
                return (rows: readonly A[]) => {
                  const value = run(rows)
                  record('commit', value)
                  return value
                }
              },
              close: () => {
                record('close')
                raise(
                  (scenario === 'failure-close-error' && failed) ||
                    scenario === 'success-close-error' ||
                    scenario === 'early-close-error',
                  secondary
                )
                closed = true
              }
            }
            const userPath = () => {
              record('userData', 'userData')
              raise(scenario === 'user-data-error')
              return userData
            }
            const queuePath = () => {
              record('databasePath')
              raise(scenario === 'database-path-error')
              return databasePath
            }
            const now = () => {
              record('now')
              return 123_456
            }
            const open = (file: string, options: { timeout: number }) => {
              record('open', file, options)
              raise(scenario === 'open-error')
              return db
            }
            const requireBase = (id: string): unknown => {
              if (id === 'node:fs') {
                return fs
              }
              if (id === 'node:path') {
                return paths
              }
              if (id === '@vidbee/task-queue-legacy') {
                return QueueTypes
              }
              if (id === 'electron') {
                return { app: { getPath: userPath } }
              }
              if (id === '../utils/logger') {
                return { scopedLoggers: { engine: logger } }
              }
              if (id === './database-path') {
                return { getDatabaseFilePath: queuePath }
              }
              if (id === './task-queue-migrate-policy') {
                return policy.exports
              }
              if (id === '@vidbee/db/legacy/task-queue') {
                return { TASK_QUEUE_DDL_V1 }
              }
              if (id === '@vidbee/db/legacy/transcripts') {
                return { TRANSCRIPT_DDL_V1 }
              }
              if (id === 'better-sqlite3') {
                return function (this: unknown, file: string, options: { timeout: number }) {
                  return open(file, options)
                }
              }
              if (id === 'effect/Schema') {
                return S
              }
              if (id === '../MigrationTask.model') {
                return { MigrationHistoryObservation, MigrationSqlObservation }
              }
              if (id === './TaskQueueMigration.entry') {
                return { makeMigrationSourceReader, makeTaskQueueMigrationEntry }
              }
              if (id === '../database-path') {
                return { getDatabaseFilePath: queuePath }
              }
              if (id === '../../utils/logger') {
                return { scopedLoggers: { engine: logger } }
              }
              throw new Error(`Unexpected immutable dependency: ${id}`)
            }
            const evaluate: (
              module: typeof base,
              exports: BaseModule,
              require: (id: string) => unknown,
              url: typeof URL,
              clock: { now: () => number }
            ) => void = vm.runInThisContext(
              `(function(module, exports, require, URL, Date) {${
                transformSync(
                  `${source}\nexport {readSessionFile}; export const stringify = (value: unknown) => JSON.stringify(value);`,
                  { loader: 'ts', format: 'cjs' }
                ).code
              }\n})`
            )
            evaluate(base, base.exports, requireBase, URL, { now })
            try {
              let result: MigrateResult | undefined
              let error: unknown
              if (surface === 'production') {
                const production = { exports: { runDesktopTaskQueueMigration: missing } }
                const evaluateProduction: (
                  module: typeof production,
                  exports: typeof production.exports,
                  require: (id: string) => unknown,
                  url: typeof URL,
                  clock: { now: () => number }
                ) => void = vm.runInThisContext(
                  `(function(module, exports, require, URL, Date) {${
                    transformSync(
                      readFileSync(
                        new URL(
                          '../src/main/lib/legacy/TaskQueueMigrationHost.entry.ts',
                          import.meta.url
                        ),
                        'utf-8'
                      ),
                      { loader: 'ts', format: 'cjs' }
                    ).code
                  }\n})`,
                  { filename: path.resolve('.cache/d2-production-supplier.cjs') }
                )
                evaluateProduction(production, production.exports, requireBase, URL, { now })
                const exit = yield* Effect.exit(
                  Effect.try({
                    try: production.exports.runDesktopTaskQueueMigration,
                    catch: (failure) => failure
                  })
                )
                if (Exit.isSuccess(exit)) {
                  result = exit.value
                } else {
                  error = Cause.squash(exit.cause)
                }
              } else if (surface === 'base') {
                const exit = yield* Effect.exit(
                  Effect.try({
                    try: base.exports.runDesktopTaskQueueMigration,
                    catch: (failure) => failure
                  })
                )
                if (Exit.isSuccess(exit)) {
                  result = exit.value
                } else {
                  error = Cause.squash(exit.cause)
                }
              } else {
                const database: MigrationDatabase = {
                  ...db,
                  prepare: (sql) => {
                    const statement = prepare(sql)
                    return {
                      ...statement,
                      get: (...values) =>
                        S.decodeUnknownSync(MigrationSqlObservation)(statement.get(...values)),
                      all: () =>
                        S.decodeUnknownSync(S.Array(MigrationHistoryObservation))(statement.all())
                    }
                  }
                }
                const host: MigrationHost = {
                  userData: userPath,
                  databasePath: queuePath,
                  paths: {
                    ...paths,
                    host: (url) => (URL.canParse(url) ? new URL(url).host || 'unknown' : 'unknown')
                  },
                  exists: fs.existsSync,
                  mkdir: (path) => fs.mkdirSync(path, { recursive: true }),
                  rename: fs.renameSync,
                  now,
                  open: (path) => {
                    open(path, { timeout: 5000 })
                    return database
                  },
                  queueDdl: TASK_QUEUE_DDL_V1,
                  transcriptDdl: TRANSCRIPT_DDL_V1,
                  readSession: makeMigrationSourceReader({
                    exists: fs.existsSync,
                    read: (path) => fs.readFileSync(path, 'utf-8'),
                    warn: logger.warn
                  }),
                  stringify: base.exports.stringify,
                  log: (level, message, failure) =>
                    level === 'info' ? logger.info(message) : logger[level](message, failure)
                }
                const entry = makeTaskQueueMigrationEntry(host)
                const migration = Effect.withFiber((fiber) => {
                  requestInterrupt = () => fiber.interruptUnsafe()
                  if (surface === 'compatibility') {
                    return Effect.try({
                      try: entry.runDesktopTaskQueueMigration,
                      catch: (failure) => failure
                    })
                  }
                  return TaskQueueMigration.use((service) => service.migrate).pipe(
                    Effect.provide(taskQueueMigrationLayer(host))
                  )
                })
                const child = yield* Effect.forkChild(
                  interruptAt === 'before-entry'
                    ? Effect.andThen(Effect.interrupt, migration)
                    : migration
                )
                const exit = yield* Fiber.await(child)
                if (interruptAt !== undefined) {
                  expect(Exit.isFailure(exit), interruptAt).toBe(true)
                  if (Exit.isFailure(exit)) {
                    expect(Cause.hasInterrupts(exit.cause), interruptAt).toBe(true)
                  }
                }
                if (Exit.isSuccess(exit)) {
                  result = exit.value
                } else if (interruptAt === undefined) {
                  error = unwrapLegacy(Cause.squash(exit.cause))
                }
              }
              return {
                result,
                error,
                trace,
                closed,
                tasks: handle.prepare('SELECT * FROM tasks ORDER BY rowid').all(),
                attempts: handle.prepare('SELECT * FROM attempts ORDER BY rowid').all(),
                artifacts: disk
                  ? [
                      existsSync(standalone),
                      existsSync(`${standalone}.migrated`),
                      existsSync(`${standalone}.migrated-stale-123456`)
                    ]
                  : [],
                markers: handle.prepare('SELECT * FROM schema_meta ORDER BY rowid').all()
              }
            } finally {
              handle.close()
              if (directory !== undefined) {
                rmSync(path.join(directory, "owner's-profile"), { recursive: true, force: true })
              }
            }
          })
          try {
            const expected = yield* observe('base')
            const spanNames: string[] = []
            const tracer = Tracer.make({
              span(options) {
                spanNames.push(options.name)
                return new Tracer.NativeSpan(options)
              }
            })
            const actual = yield* observe('native').pipe(
              Effect.provideService(Tracer.Tracer, tracer)
            )
            expect(spanNames).toEqual([])
            expect(actual.error, scenario).toBe(expected.error)
            expect(actual, scenario).toEqual(expected)
            const compatibility = yield* observe('compatibility')
            expect(compatibility.error, scenario).toBe(expected.error)
            expect(compatibility, scenario).toEqual(expected)
            const production = yield* observe('production')
            expect(production.error, scenario).toBe(expected.error)
            expect(production, scenario).toEqual(expected)
            if (scenario === 'success') {
              const beforeEntry = yield* observe('native', 'before-entry')
              expect(beforeEntry.trace).toEqual([])
              expect(beforeEntry.closed).toBe(false)
              expect(beforeEntry.tasks).toEqual([])
              expect(beforeEntry.result).toBeUndefined()
              const { result: expectedResult, ...expectedState } = expected
              expect(expectedResult?.rolledBack).toBe(false)
              for (const point of [
                'userData',
                'databasePath',
                'mkdir',
                'open',
                'pragma',
                'exec',
                'exists',
                'prepare',
                'get',
                'run',
                'read',
                'now',
                'transaction',
                'begin',
                'commit',
                'rename',
                'info',
                'close'
              ]) {
                const { result, ...state } = yield* observe('native', point)
                expect(result, point).toBeUndefined()
                expect(state, point).toEqual(expectedState)
              }
            }
          } finally {
            if (directory !== undefined) {
              rmSync(directory, { recursive: true, force: true })
            }
          }
        }
      })
    )
  }
})
