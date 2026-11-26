import { mkdirSync, rmSync } from 'node:fs'
import { DatabaseSync } from 'node:sqlite'
import { TASK_QUEUE_DDL_V1 } from '@vidbee/db/task-queue'
import { layerSql } from '@vidbee/task-queue/TaskPersistence.layer'
import { TaskPersistence } from '@vidbee/task-queue/TaskPersistence.service'
import { EMPTY_PROGRESS } from '@vidbee/task-queue/types'
import { Effect, Layer } from 'effect'
import * as Str from 'effect/String'
import * as Client from 'effect/sql/SqlClient'

const root = '.cache/9.1-I1w/H-tmp'
mkdirSync(root, { recursive: true })
const statements = []
const seen = new WeakSet()
let nodeHandles = 0
const note = (db, sql) => {
  if (!seen.has(db)) {
    seen.add(db)
    nodeHandles += 1
  }
  statements.push(String(sql))
}
const originalExec = DatabaseSync.prototype.exec
DatabaseSync.prototype.exec = function (sql, ...args) {
  note(this, sql)
  return originalExec.call(this, sql, ...args)
}
const originalPrepare = DatabaseSync.prototype.prepare
DatabaseSync.prototype.prepare = function (sql, ...args) {
  note(this, sql)
  return originalPrepare.call(this, sql, ...args)
}

const client = process.env.QUEUE_SQL_CLIENT === 'node' ? 'node' : 'borrowed'
const filename = `${root}/queue-${client}.sqlite`
rmSync(filename, { force: true })

const task = {
  id: 'task-1',
  kind: 'video',
  parentId: null,
  input: { kind: 'video', url: 'https://example.com/video' },
  priority: 0,
  groupKey: 'example.com',
  status: 'queued',
  prevStatus: null,
  statusReason: null,
  enteredStatusAt: 1,
  attempt: 0,
  maxAttempts: 1,
  nextRetryAt: null,
  progress: { ...EMPTY_PROGRESS },
  output: null,
  lastError: null,
  pid: null,
  pidStartedAt: null,
  createdAt: 1,
  updatedAt: 1
}

const open = async () => {
  if (client === 'node') {
    const { layer } = await import('@vidbee/db/node')
    return { layer: layerSql.pipe(Layer.provideMerge(layer(filename))), closed: () => true }
  }
  const { default: Database } = await import('better-sqlite3')
  const { borrowedSqlLayer } = await import('../src/main/lib/DesktopQueueHost.driver.ts')
  const { runtimeForHandle, releaseHandle } = await import('@vidbee/db/legacy')
  let released = false
  let closed = false
  const Tracking = class extends Database {
    close() {
      if (!released) {
        throw new Error('borrowed runtime released after the handle')
      }
      closed = true
      super.close()
    }
  }
  const handle = new Tracking(filename)
  const original = handle.prepare.bind(handle)
  handle.prepare = (sql, ...args) => {
    statements.push(String(sql))
    return original(sql, ...args)
  }
  return {
    closed: () => closed,
    layer: Layer.unwrap(
      Effect.gen(function* () {
        yield* Effect.addFinalizer(() =>
          Effect.sync(() => {
            handle.close()
          })
        )
        yield* Effect.addFinalizer(() =>
          Effect.sync(() => {
            releaseHandle(handle)
            released = true
          })
        )
        return layerSql.pipe(
          Layer.provideMerge(borrowedSqlLayer(runtimeForHandle(handle).runSync(Client.SqlClient)))
        )
      })
    )
  }
}

const opened = await open()
const program = Effect.scoped(
  Effect.gen(function* () {
    const sql = yield* Client.SqlClient
    for (const statement of Str.split(TASK_QUEUE_DDL_V1, ';')) {
      if (Str.trim(statement).length > 0) {
        yield* sql.unsafe(statement).unprepared
      }
    }
    const store = yield* TaskPersistence
    yield* store.insertTask(task)
    const loaded = yield* store.loadAllTasks
    if (loaded.length !== 1) {
      return yield* Effect.die('insert did not persist')
    }
  }).pipe(Effect.provide(opened.layer))
)
await Effect.runPromise(program)
if (!opened.closed()) {
  throw new Error('handle did not close')
}
const handles = client === 'borrowed' ? 1 : nodeHandles
process.stdout.write(
  JSON.stringify({
    client,
    handles,
    beginImmediate: statements.some((sql) => sql === 'BEGIN IMMEDIATE'),
    plainBegin: statements.some((sql) => sql === 'BEGIN')
  })
)
