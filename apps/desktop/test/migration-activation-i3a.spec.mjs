import { readFileSync } from 'node:fs'
import path from 'node:path'
import vm from 'node:vm'
import * as NodeServices from '@effect/platform-node/NodeServices'
import { expect, it } from '@effect/vitest'
import { TASK_QUEUE_DDL_V1 } from '@vidbee/db/task-queue'
import { TRANSCRIPT_DDL_V1 } from '@vidbee/db/transcripts'
import * as QueueTypes from '@vidbee/task-queue/types'
import * as LegacyRuntime from '@vidbee/task-queue-legacy/runtime'
import Database from 'better-sqlite3'
import * as Cause from 'effect/Cause'
import * as Effect from 'effect/Effect'
import * as Layer from 'effect/Layer'
import * as ManagedRuntime from 'effect/ManagedRuntime'
import * as ChildProcess from 'effect/process/ChildProcess'
import { ChildProcessSpawner } from 'effect/process/ChildProcessSpawner'
import * as S from 'effect/Schema'
import * as Tracer from 'effect/Tracer'
import { transformSync } from 'esbuild'
import * as JsonDriver from '../src/main/lib/JsonSyntax.driver'
import * as JsonService from '../src/main/lib/JsonSyntax.service'
import * as JsonHost from '../src/main/lib/legacy/JsonSyntaxHost.entry'
import * as MediaFiles from '../src/main/lib/MediaFiles.driver'
import * as MigrationSource from '../src/main/lib/MigrationSource.driver'
import * as MigrationModel from '../src/main/lib/MigrationTask.model'
import * as MigrationLayer from '../src/main/lib/TaskQueueMigration.layer'
import * as MigrationService from '../src/main/lib/TaskQueueMigration.service'

const root = 'apps/desktop/src/main/lib/'
const load = (source, require2, clock = Date) => {
  const module = { exports: {} }
  vm.compileFunction(transformSync(source, { loader: 'ts', format: 'cjs' }).code, [
    'module',
    'exports',
    'require',
    'Date',
    'URL'
  ])(module, module.exports, require2, clock, URL)
  return module.exports
}
const text = (name) => readFileSync(`${root}${name}`, 'utf8')
const unavailable = () => {
  throw new Error('Unrelated family must stay inert')
}
const scenarios = [
  'success',
  'empty',
  'already-migrated',
  'read-error',
  'insert-error',
  'marker-error',
  'close-error',
  'warn-error',
  'scalar-throw',
  'thenable-throw',
  'reentry'
]

it.layer(NodeServices.layer)((it2) => {
  for (const scenario of scenarios) {
    it2.effect(
      `migration retained guard preserves git-base synchronous trace: ${scenario}`,
      Effect.fnUntraced(function* () {
        const spawner = yield* ChildProcessSpawner
        const baseSource = yield* spawner.string(
          ChildProcess.make('git', [
            'show',
            'f28d553c:apps/desktop/src/main/lib/task-queue-migrate.ts'
          ])
        )
        const policySource = yield* spawner.string(
          ChildProcess.make('git', [
            'show',
            'f28d553c:apps/desktop/src/main/lib/task-queue-migrate-policy.ts'
          ])
        )
        const original = new Error(`provider: ${scenario}`)
        const secondary = new Error('warning failed')
        const thenable = Object.defineProperty({}, 'then', {
          value: () => {
            throw new Error('Thrown thenable must not be adopted')
          }
        })
        const thrown =
          scenario === 'scalar-throw'
            ? 'original scalar'
            : scenario === 'thenable-throw'
              ? thenable
              : original
        const observe = (selected) => {
          const trace = []
          const spans = []
          const tracer = Tracer.make({
            span(options) {
              spans.push(options.name)
              return new Tracer.NativeSpan(options)
            }
          })
          const tracedRuntime = {
            ...ManagedRuntime,
            make: (layer) =>
              ManagedRuntime.make(Layer.merge(layer, Layer.succeed(Tracer.Tracer, tracer)))
          }
          Effect.runSync(
            Effect.void.pipe(
              Effect.withSpan('I3a.migration.control'),
              Effect.provideService(Tracer.Tracer, tracer)
            )
          )
          expect(spans).toEqual(['I3a.migration.control'])
          spans.length = 0
          const database = new Database(':memory:')
          database.exec(TASK_QUEUE_DDL_V1)
          database.exec(TRANSCRIPT_DDL_V1)
          if (scenario === 'already-migrated') {
            database.exec("INSERT INTO schema_meta VALUES ('desktop_history_migrated','1')")
            database.exec(`INSERT INTO tasks
              (id,kind,status,entered_status_at,priority,group_key,max_attempts,created_at,updated_at,input_json)
              VALUES ('existing','video','completed',1,0,'fixture',0,1,1,'{}')`)
          }
          let selectedCalls = 0
          let closed = false
          let reentered = false
          let invoke
          const record = (label, ...args) => trace.push([label, ...args])
          const fail = () => {
            throw thrown
          }
          const sqlHost = {
            pragma(sql) {
              record('pragma', sql)
              return void 0
            },
            exec(sql) {
              record('exec', sql)
              database.exec(sql)
            },
            close() {
              record('close')
              if (scenario === 'close-error') {
                fail()
              }
              closed = true
            },
            prepare(sql) {
              record('prepare', sql)
              const statement = database.prepare(sql)
              return {
                get(...args) {
                  record('get', ...args)
                  return statement.get(...args)
                },
                all(...args) {
                  record('all', ...args)
                  return statement.all(...args)
                },
                run(...args) {
                  record('run', ...args)
                  if (scenario === 'insert-error' && sql.includes('INSERT INTO tasks')) {
                    fail()
                  }
                  if (scenario === 'marker-error' && sql.includes("'desktop-v1'")) {
                    fail()
                  }
                  return statement.run(...args)
                }
              }
            },
            transaction(body) {
              record('transaction')
              const transaction = database.transaction(body)
              return (...args) => {
                record('begin', ...args)
                try {
                  const result = transaction(...args)
                  record('commit', result)
                  return result
                } catch (error) {
                  record('rollback', error)
                  throw error
                }
              }
            }
          }
          const fs = {
            mkdirSync(...args) {
              record('mkdir', ...args)
            },
            existsSync(file) {
              record('exists', file)
              return file.endsWith('download-session.json') && scenario !== 'already-migrated'
            },
            readFileSync(...args) {
              record('read', ...args)
              if (scenario === 'read-error' || scenario === 'warn-error') {
                fail()
              }
              return JSON.stringify({
                version: 1,
                items:
                  scenario === 'empty'
                    ? []
                    : [
                        {
                          id: 'session',
                          options: { url: 'https://fixture.invalid/video', type: 'video' },
                          item: {
                            id: 'session',
                            url: 'ignored',
                            type: 'video',
                            status: 'completed',
                            createdAt: 11,
                            savedFileName: 'clip.mp4'
                          }
                        }
                      ]
              })
            },
            renameSync(...args) {
              record('rename', ...args)
            }
          }
          const logger = Object.fromEntries(
            ['info', 'warn', 'error'].map((level) => [
              level,
              (...args) => {
                record(level, ...args)
                if (scenario === 'warn-error' && level === 'warn') {
                  throw secondary
                }
              }
            ])
          )
          const policy = load(policySource, unavailable)
          let migrationEntry
          const registry = load(text('legacy/DownloadsActivationRegistry.ts'), unavailable)
          const require2 = (id) => {
            if (id === 'node:fs') {
              return fs
            }
            if (id === 'node:path') {
              return path
            }
            if (id === '@vidbee/db/legacy/task-queue') {
              return { TASK_QUEUE_DDL_V1 }
            }
            if (id === '@vidbee/db/legacy/transcripts') {
              return { TRANSCRIPT_DDL_V1 }
            }
            if (id === '@vidbee/task-queue-legacy') {
              return QueueTypes
            }
            if (id === 'electron') {
              return {
                app: {
                  getPath(...args) {
                    record('path', ...args)
                    if (scenario === 'scalar-throw' || scenario === 'thenable-throw') {
                      fail()
                    }
                    if (scenario === 'reentry' && !reentered) {
                      reentered = true
                      record('reentry.result', invoke.call({ receiver: true }, 'ignored'))
                    }
                    return '/fixture/profile'
                  }
                }
              }
            }
            if (id === '../utils/logger' || id === '../../utils/logger') {
              return { scopedLoggers: { engine: logger } }
            }
            if (id === './database-path' || id === '../database-path') {
              return {
                getDatabaseFilePath() {
                  record('databasePath')
                  return '/fixture/profile/vidbee.db'
                }
              }
            }
            if (id === './task-queue-migrate-policy') {
              return policy
            }
            if (id === 'better-sqlite3') {
              function FixtureDatabase(...args) {
                record('open', ...args)
                return sqlHost
              }
              return FixtureDatabase
            }
            if (id === './legacy/DownloadsActivationRegistry') {
              return registry
            }
            if (id === './TaskQueueMigration.entry') {
              return migrationEntry
            }
            if (id === '@vidbee/task-queue-legacy/runtime') {
              return LegacyRuntime
            }
            if (id === 'effect/Cause') {
              return Cause
            }
            if (id === 'effect/Effect') {
              return Effect
            }
            if (id === 'effect/Layer') {
              return Layer
            }
            if (id === 'effect/ManagedRuntime') {
              return tracedRuntime
            }
            if (id === 'effect/Schema') {
              return S
            }
            if (id === '../JsonSyntax.driver') {
              return JsonDriver
            }
            if (id === '../JsonSyntax.service') {
              return JsonService
            }
            if (id === './JsonSyntaxHost.entry') {
              return JsonHost
            }
            if (id === '../MediaFiles.driver') {
              return MediaFiles
            }
            if (id === '../MigrationSource.driver') {
              return MigrationSource
            }
            if (id === '../MigrationTask.model') {
              return MigrationModel
            }
            if (id === '../TaskQueueMigration.layer') {
              return MigrationLayer
            }
            if (id === '../TaskQueueMigration.service') {
              return MigrationService
            }
            throw new Error(`Unexpected migration dependency: ${id}`)
          }
          const clock = {
            now() {
              record('now')
              return 123_456
            }
          }
          const base = load(baseSource, require2, clock)
          if (selected) {
            migrationEntry = load(text('legacy/TaskQueueMigration.entry.ts'), require2, clock)
            const host = load(text('legacy/TaskQueueMigrationHost.entry.ts'), require2, clock)
            registry.installDownloadsBindings(
              () => ({
                queue: {
                  resolveDesktopDownloadDir: unavailable,
                  getDesktopTaskQueue: unavailable,
                  applyDesktopQueueConcurrency: unavailable,
                  startDesktopTaskQueue: unavailable,
                  isDesktopTaskQueuePersistent: unavailable,
                  getDesktopTaskQueueDbPath: unavailable,
                  retained: {
                    started: unavailable,
                    ready: unavailable,
                    prepareStop: unavailable,
                    stopPrepared: unavailable,
                    finishStop: unavailable
                  }
                },
                history: {
                  getHistory: unavailable,
                  getHistoryCount: unavailable,
                  hasHistoryForUrl: unavailable,
                  addHistoryItem: unavailable,
                  detail: unavailable,
                  finishDetail: unavailable,
                  deleteLegacy: unavailable,
                  unique: unavailable,
                  terminalTasks: unavailable,
                  terminal: unavailable
                },
                localImport: unavailable,
                migrate: (...args) => {
                  selectedCalls += 1
                  expect(args).toEqual([])
                  return host.runDesktopTaskQueueMigration(...args)
                },
                library: {
                  start: unavailable,
                  agent: unavailable,
                  prompt: unavailable,
                  startSlices: { queue: unavailable, store: unavailable, afterStore: unavailable }
                }
              }),
              () => false,
              unavailable
            )
          }
          const surface = selected ? load(text('task-queue-migrate.ts'), require2, clock) : base
          expect(Object.keys(surface)).toEqual(Object.keys(base))
          invoke = surface.runDesktopTaskQueueMigration
          expect(invoke.name).toBe(base.runDesktopTaskQueueMigration.name)
          expect(invoke.length).toBe(base.runDesktopTaskQueueMigration.length)
          expect(surface.runDesktopTaskQueueMigration).toBe(invoke)
          let result
          let error
          try {
            result = invoke.call({ receiver: true }, 'ignored')
            record('returned', result)
          } catch (failure) {
            error = failure
            record('threw', failure)
          }
          try {
            if (selected) {
              expect(selectedCalls, 'selected migration owner must execute').toBe(
                scenario === 'reentry' ? 2 : 1
              )
            }
            if (error !== undefined) {
              expect(error).toBe(scenario === 'warn-error' ? secondary : thrown)
            }
            return {
              result,
              error,
              trace,
              closed,
              spans,
              tasks: database.prepare('SELECT * FROM tasks ORDER BY rowid').all(),
              markers: database.prepare('SELECT * FROM schema_meta ORDER BY rowid').all()
            }
          } finally {
            database.close()
          }
        }
        const expected = observe(false)
        const actual = observe(true)
        expect(actual.error).toBe(expected.error)
        expect(actual).toStrictEqual(expected)
      })
    )
  }
})
