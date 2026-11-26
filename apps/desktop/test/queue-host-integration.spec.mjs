import { execFileSync, spawn } from 'node:child_process'
import { once } from 'node:events'
import { mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { resolve } from 'node:path'
import { runInThisContext } from 'node:vm'
import { expect, test } from '@effect/vitest'
import { releaseHandle, runtimeForHandle } from '@vidbee/db/legacy'
import { TASK_QUEUE_DDL_V1 } from '@vidbee/db/task-queue'
import { OutputProbe } from '@vidbee/task-queue/OutputProbe.service'
import { ProcessControl } from '@vidbee/task-queue/ProcessControl.service'
import { QueueRandom } from '@vidbee/task-queue/QueueRandom.service'
import { TaskExecutor } from '@vidbee/task-queue/TaskExecutor.service'
import { TaskPersistence } from '@vidbee/task-queue/TaskPersistence.service'
import { MemoryPersistAdapter, SqlitePersistAdapter } from '@vidbee/task-queue-legacy'
import { isPidAlive, killProcessTree, readPidStartTime } from '@vidbee/task-queue-legacy/process'
import { SourceAdmission as LegacyAdmission } from '@vidbee/task-queue-legacy/source-admission'
import Database from 'better-sqlite3'
import * as Effect from 'effect/Effect'
import * as Exit from 'effect/Exit'
import * as Layer from 'effect/Layer'
import * as SqlClient from 'effect/sql/SqlClient'
import { build, transformSync } from 'esbuild'
import {
  makeQueueHost,
  persistenceForHandle,
  queueProcessPorts
} from '../src/main/legacy/queue-host.ts'
import { queueHostPorts } from '../src/main/legacy/queue-host-ports.ts'
import {
  DesktopQueueObservation,
  DesktopQueuePolicy
} from '../src/main/lib/DesktopQueueHost.model.ts'

const scratch = resolve('.cache/9.1-I1')
mkdirSync(scratch, { recursive: true })
let serial = 0
const base = async () => {
  const outfile = resolve(scratch, `base-${serial++}.mjs`)
  await build({
    entryPoints: ['packages/task-queue-legacy/src/api/index.ts'],
    outfile,
    bundle: true,
    platform: 'node',
    format: 'esm',
    packages: 'external',
    plugins: [
      {
        name: 'frozen-base',
        setup(builder) {
          builder.onResolve({ filter: /^@vidbee\/task-queue\// }, (args) => ({
            path: resolve(
              'packages/task-queue',
              JSON.parse(
                execFileSync('git', ['show', 'f28d553c:packages/task-queue/package.json'], {
                  encoding: 'utf8'
                })
              ).exports[`./${args.path.slice('@vidbee/task-queue/'.length)}`]
            )
          }))
          builder.onLoad(
            { filter: /packages\/(task-queue|task-queue-legacy)\/src\/.*\.ts$/ },
            (args) => ({
              contents: execFileSync(
                'git',
                ['show', `f28d553c:${args.path.slice(process.cwd().length + 1)}`],
                { encoding: 'utf8' }
              ),
              loader: 'ts'
            })
          )
          builder.onResolve({ filter: /^node:crypto$/ }, (args) =>
            args.importer.endsWith('/api/index.ts')
              ? { path: 'entropy', namespace: 'io' }
              : undefined
          )
          builder.onLoad({ filter: /.*/, namespace: 'io' }, () => ({
            contents: 'export const randomUUID = () => "attempt"'
          }))
        }
      }
    ]
  })
  return (await import(outfile)).TaskQueueAPI
}

const tick = () => new Promise((resolve) => setImmediate(resolve))
const settle = async () => {
  for (let n = 0; n < 12; n++) {
    await tick()
  }
}
const row = (id) => ({
  id,
  kind: 'video',
  parentId: null,
  input: { kind: 'video', url: 'https://x.com/a' },
  priority: 0,
  groupKey: 'x.com',
  status: 'running',
  prevStatus: 'queued',
  statusReason: null,
  enteredStatusAt: 1,
  attempt: 1,
  maxAttempts: 1,
  nextRetryAt: null,
  progress: {
    bytesDownloaded: null,
    bytesTotal: null,
    speedBps: null,
    etaMs: null,
    percent: null,
    ticks: 0
  },
  output: null,
  lastError: null,
  pid: null,
  pidStartedAt: null,
  createdAt: 1,
  updatedAt: 1
})

const fixture = (overrides = {}) => {
  const trace = [],
    published = [],
    counts = []
  const sqlite = new Database(':memory:')
  const admission = new LegacyAdmission()
  const objects = {
    settings: {
      get(key) {
        trace.push(['get', key])
        return key === 'downloadPath' ? '  /fixture/out ' : 2
      }
    },
    paths: {
      getPath(key) {
        trace.push(['path', key])
        return `/fixture/${key}`
      }
    },
    database: () => ({ sqlite, path: '/fixture/db' }),
    merge: () => ({ merged: false, tasksCopied: 0 }),
    logger: {
      info(message) {
        trace.push(['info', message])
      },
      warn(message) {
        trace.push(['warn', message])
      }
    },
    stopAutoTranscription: () => {
      trace.push(['auto-stop'])
    },
    profiles: {
      onlyFans: Effect.sync(() => {
        trace.push(['onlyfans'])
        return {
          stop: Effect.sync(() => {
            trace.push(['onlyfans-stop'])
          })
        }
      }),
      fansly: Effect.sync(() => {
        trace.push(['fansly'])
        return {
          stop: Effect.sync(() => {
            trace.push(['fansly-stop'])
          })
        }
      }),
      instagram: Effect.sync(() => {
        throw new Error('unused profile')
      })
    },
    blocker: { start: () => 1, stop: () => true, isStarted: () => false },
    admission: admission.state,
    ...overrides
  }
  const runs = []
  let owner
  const executor = Layer.succeed(TaskExecutor, {
    run: (ctx, sink) =>
      Effect.sync(() => {
        runs.push({ ctx, sink })
        return {
          cancel: () =>
            Effect.callback((resume) => {
              queueMicrotask(() => resume(Effect.void))
            }),
          pause: Effect.void
        }
      })
  })
  const ports = queueHostPorts(objects).pipe(Layer.provideMerge(executor))
  // Override only the external timer policy and entropy provider.
  const supplied = Layer.mergeAll(
    ports,
    ...(overrides.kill ? [queueProcessPorts(undefined, overrides.kill)] : []),
    Layer.succeed(DesktopQueuePolicy, { idleQueueKickMs: 0 }),
    Layer.succeed(QueueRandom, { next: Effect.succeed(0), uuid: Effect.succeed('attempt') }),
    Layer.succeed(DesktopQueueObservation, {
      event: (event) => Effect.sync(() => counts.push(event))
    })
  )
  owner = makeQueueHost(
    supplied,
    (queue) => published.push(queue),
    () => 1000
  )
  return {
    owner,
    sqlite,
    admission,
    objects,
    trace,
    published,
    counts,
    runs,
    close: async () => {
      await owner.dispose()
      releaseHandle(sqlite)
      sqlite.close()
    }
  }
}

test('one lazy graph, one attached view and one database owner survives stop', async () => {
  const f = fixture()
  try {
    expect(f.published).toEqual([])
    expect(f.owner.isDesktopTaskQueuePersistent()).toBe(false)
    expect(f.owner.getDesktopTaskQueueDbPath()).toBe(null)
    const history = runtimeForHandle(f.sqlite).runSync(SqlClient.SqlClient)
    const q = f.owner.getDesktopTaskQueue()
    expect(f.owner.getDesktopTaskQueue()).toBe(q)
    expect(f.published).toEqual([q])
    expect(f.sqlite.pragma('synchronous', { simple: true })).toBe(1)
    expect(f.owner.sourceAdmission()).toBe(f.admission.state)
    expect(f.counts.filter((event) => event[0] === 'queue-construct')).toHaveLength(1)
    expect(runtimeForHandle(f.sqlite).runSync(SqlClient.SqlClient)).toBe(history)
    await f.owner.startDesktopTaskQueue()
    expect(f.trace).toContainEqual([
      'info',
      'task-queue-host: started with 0 persisted tasks at /fixture/db'
    ])
    await f.owner.stopDesktopTaskQueue()
    expect(f.owner.getDesktopTaskQueue()).toBe(q)
    expect(f.sqlite.open).toBe(true)
    expect(f.owner.isDesktopTaskQueuePersistent()).toBe(true)
    expect(f.owner.getDesktopTaskQueueDbPath()).toBe('/fixture/db')
    expect(f.owner.resolveDesktopDownloadDir()).toBe('  /fixture/out ')
    await f.owner.dispose()
    expect(f.sqlite.prepare('SELECT COUNT(*) AS n FROM tasks').get()).toEqual({ n: 0 })
    expect(runtimeForHandle(f.sqlite).runSync(SqlClient.SqlClient)).toBe(history)
  } finally {
    await f.close()
  }
})

test('shipping primitive ports see real missing, empty, present files and real process identity', async () => {
  const dir = resolve(scratch, 'files')
  mkdirSync(dir, { recursive: true })
  writeFileSync(resolve(dir, 'empty'), '')
  writeFileSync(resolve(dir, 'full'), 'data')
  const child = spawn(process.execPath, ['-e', 'setInterval(()=>{},1000)'], {
    detached: true,
    stdio: 'ignore'
  })
  try {
    const observations = Effect.gen(function* () {
      const files = yield* OutputProbe
      const processes = yield* ProcessControl
      return [
        yield* files.filePresent(resolve(dir, 'missing')),
        yield* files.filePresent(resolve(dir, 'empty')),
        yield* files.filePresent(resolve(dir, 'full')),
        yield* processes.isAlive(child.pid),
        yield* processes.startTime(child.pid)
      ]
    })
    const result = await Effect.runPromise(observations.pipe(Effect.provide(queueProcessPorts())))
    expect(result).toEqual([false, false, true, true, readPidStartTime(child.pid)])
    await Effect.runPromise(
      ProcessControl.use((p) => p.kill(child.pid, 'SIGTERM')).pipe(
        Effect.provide(queueProcessPorts())
      )
    )
    await once(child, 'exit')
    expect(isPidAlive(child.pid)).toBe(false)
  } finally {
    killProcessTree(child.pid, 'SIGKILL')
    rmSync(dir, { recursive: true, force: true })
  }
})

test('queue SQL borrows history client and rolls back without closing its handle', async () => {
  const f = fixture()
  try {
    f.sqlite.exec(TASK_QUEUE_DDL_V1)
    const history = runtimeForHandle(f.sqlite)
    const sql = history.runSync(SqlClient.SqlClient)
    const sentinel = new Error('rollback')
    const queue = persistenceForHandle(f.sqlite)
    const transaction = Effect.gen(function* () {
      const p = yield* TaskPersistence
      yield* p.insertTask({ ...row('sql'), status: 'queued' })
      yield* sql.unsafe('UPDATE tasks SET priority = 7 WHERE id = ?', ['sql']).unprepared
      return yield* Effect.fail(sentinel)
    }).pipe(Effect.provide(queue))
    const exit = await history.runPromiseExit(sql.withTransaction(transaction))
    expect(Exit.isFailure(exit)).toBe(true)
    expect(f.sqlite.prepare('SELECT id FROM tasks').all()).toEqual([])
    expect(history.runSync(SqlClient.SqlClient)).toBe(sql)
    expect(f.sqlite.open).toBe(true)
  } finally {
    await f.close()
  }
})

test('git-loaded base and strict attachment share file completion, getters and admission behaviour', async () => {
  const Base = await base()
  const execute = async (strict) => {
    const f = fixture()
    const runs = [],
      trace = []
    const persist = new MemoryPersistAdapter()
    const executor = {
      run(ctx, sink) {
        runs.push({ ctx, sink })
        return { cancel: async () => {}, pause: async () => {} }
      }
    }
    const q = strict
      ? f.owner.getDesktopTaskQueue()
      : new Base({
          admission: f.admission,
          persist,
          executor,
          maxConcurrency: 2,
          idleQueueKickMs: 0,
          clock: () => 1000,
          rng: () => 0
        })
    const release = q.subscribe((event) => {
      trace.push(event)
    })
    try {
      const profile = await f.admission.acquire('https://www.x.com/profile')
      await q.start()
      await q.add({ id: 'file', input: { kind: 'video', url: 'https://x.com/a' }, maxAttempts: 1 })
      await settle()
      expect(strict ? f.runs : runs).toHaveLength(0)
      expect(q.get('file').status).toBe('queued')
      profile()
      await settle()
      const actualRun = (strict ? f.runs : runs)[0]
      expect(actualRun).toBeDefined()
      expect(f.admission.tryAcquire('https://x.com/profile')).toBe(null)
      if (strict) {
        await Effect.runPromise(
          actualRun.sink.emit({
            ...actualRun.ctx,
            type: 'finish',
            closedAt: 1001,
            stdoutTail: '',
            stderrTail: '',
            result: {
              type: 'success',
              output: {
                filePath: resolve(scratch, 'absent'),
                size: 10,
                durationMs: null,
                sha256: null
              }
            }
          })
        )
      } else {
        actualRun.sink.onFinish({
          ...actualRun.ctx,
          closedAt: 1001,
          stdoutTail: '',
          stderrTail: '',
          result: {
            type: 'success',
            output: {
              filePath: resolve(scratch, 'absent'),
              size: 10,
              durationMs: null,
              sha256: null
            }
          }
        })
      }
      await settle()
      const task = q.get('file')
      const lease = f.admission.tryAcquire('https://x.com/after')
      expect(lease).toBeTypeOf('function')
      lease()
      return {
        trace,
        task,
        list: q.list(),
        stats: q.stats(),
        duplicate: q.findDuplicateDownload(task.input)
      }
    } finally {
      release()
      await q.stop()
      await f.close()
    }
  }
  const expected = await execute(false)
  expect(await execute(true)).toEqual(expected)
})

test('real process tree receives TERM before KILL through the supplied control', async () => {
  const child = spawn(
    process.execPath,
    [
      '-e',
      `
    const {spawn} = require('node:child_process');
    const grandchild = spawn(process.execPath, ['-e', 'process.on("SIGTERM",()=>{});console.log("ready");setInterval(()=>{},1000)']);
    process.on('SIGTERM',()=>{});
    grandchild.stdout.once('data',()=>console.log(grandchild.pid));
    setInterval(()=>{},1000);
  `
    ],
    { detached: true, stdio: ['ignore', 'pipe', 'inherit'] }
  )
  try {
    const [data] = await once(child.stdout, 'data')
    const grandchild = Number(data.toString().trim())
    const run = (effect) => Effect.runPromise(effect.pipe(Effect.provide(queueProcessPorts())))
    await run(ProcessControl.use((p) => p.kill(child.pid, 'SIGTERM')))
    await tick()
    expect(isPidAlive(child.pid)).toBe(true)
    expect(isPidAlive(grandchild)).toBe(true)
    await run(ProcessControl.use((p) => p.kill(child.pid, 'SIGKILL')))
    await once(child, 'exit')
    expect(isPidAlive(child.pid)).toBe(false)
    // A grandchild may remain a zombie until init reaps it; signal 0 does not prove it is running.
    const { readFileSync } = await import('node:fs')
    let state = null
    try {
      state = readFileSync(`/proc/${grandchild}/stat`, 'utf8').split(') ')[1].split(' ')[0]
    } catch {}
    expect(state === null || state === 'Z').toBe(true)
  } finally {
    killProcessTree(child.pid, 'SIGKILL')
  }
})

test('git-loaded recovery matches all task rows and events for dead and reused pid identities', async () => {
  const Base = await base()
  const child = spawn(process.execPath, ['-e', 'setInterval(()=>{},1000)'], {
    detached: true,
    stdio: 'ignore'
  })
  try {
    for (const pid of [2_147_483_647, child.pid]) {
      const execute = async (strict) => {
        const f = fixture()
        const persist = new SqlitePersistAdapter({ db: f.sqlite, ownsConnection: false })
        f.sqlite.exec(TASK_QUEUE_DDL_V1)
        const task = {
          ...row('recover'),
          pid,
          pidStartedAt: readPidStartTime(pid) === null ? 1 : readPidStartTime(pid) + 1
        }
        await persist.insertTask(task)
        await persist.appendJournal({
          ts: 1,
          op: 'spawn',
          taskId: task.id,
          attemptId: 'old',
          pid,
          pidStartedAt: task.pidStartedAt,
          exitCode: null,
          signal: null
        })
        const q = strict
          ? f.owner.getDesktopTaskQueue()
          : new Base({
              persist,
              admission: f.admission,
              executor: { run: () => ({ cancel: async () => {}, pause: async () => {} }) },
              maxConcurrency: 2,
              idleQueueKickMs: 0,
              clock: () => 1000,
              rng: () => 0
            })
        const events = []
        const release = q.subscribe((event) => events.push(event))
        try {
          await q.start()
          await settle()
          return {
            events,
            rows: q.list(),
            durable: await persist.loadAllTasks(),
            journal: f.sqlite.prepare('SELECT * FROM process_journal').all()
          }
        } finally {
          release()
          await q.stop()
          await f.close()
        }
      }
      expect(await execute(true)).toEqual(await execute(false))
      expect(isPidAlive(child.pid)).toBe(true)
    }
  } finally {
    killProcessTree(child.pid, 'SIGKILL')
    await once(child, 'exit')
  }
})

test('verified alive identity recovers through TERM then KILL and preserves base rows and events', async () => {
  const Base = await base()
  const child = spawn(
    process.execPath,
    ['-e', 'process.on("SIGTERM",()=>{});console.log("ready");setInterval(()=>{},1000)'],
    { detached: true, stdio: ['ignore', 'pipe', 'inherit'] }
  )
  const fixtures = []
  try {
    await once(child.stdout, 'data')
    const kill = (pid, signal) => {
      if (signal === 'SIGTERM') {
        killProcessTree(pid, signal)
      }
    }
    const prepare = async (strict) => {
      const f = fixture({ kill })
      fixtures.push(f)
      f.sqlite.exec(TASK_QUEUE_DDL_V1)
      const persist = new SqlitePersistAdapter({ db: f.sqlite, ownsConnection: false })
      const task = { ...row('recover'), pid: child.pid, pidStartedAt: readPidStartTime(child.pid) }
      await persist.insertTask(task)
      await persist.appendJournal({
        ts: 1,
        op: 'spawn',
        taskId: task.id,
        attemptId: 'old',
        pid: task.pid,
        pidStartedAt: task.pidStartedAt,
        exitCode: null,
        signal: null
      })
      const q = strict
        ? f.owner.getDesktopTaskQueue()
        : new Base({
            persist,
            killProcess: kill,
            admission: f.admission,
            executor: { run: () => ({ cancel: async () => {}, pause: async () => {} }) },
            maxConcurrency: 2,
            idleQueueKickMs: 0,
            clock: () => 1000,
            rng: () => 0
          })
      const events = []
      const release = q.subscribe((event) => events.push(event))
      return {
        q,
        release,
        report: async () => ({
          events,
          rows: q.list(),
          durable: await persist.loadAllTasks(),
          journal: f.sqlite.prepare('SELECT * FROM process_journal').all()
        })
      }
    }
    const old = await prepare(false),
      current = await prepare(true)
    await Promise.all([old.q.start(), current.q.start()])
    await settle()
    expect(await current.report()).toEqual(await old.report())
    expect((await current.report()).events.some((event) => event.type === 'orphan-killed')).toBe(
      true
    )
    old.release()
    current.release()
    await old.q.stop()
    await current.q.stop()
  } finally {
    killProcessTree(child.pid, 'SIGKILL')
    for (const f of fixtures) {
      await f.close()
    }
  }
}, 30_000)

test('composition preserves original getters, router count and lifecycle supplier receivers', async () => {
  const { makeDesktopQueueHost } = await import('../src/main/legacy/desktop-queue-host.ts')
  const f = fixture()
  const calls = []
  const onlyFans = {
    stop: async () => {
      calls.push('onlyfans-stop')
    }
  }
  const fansly = {
    stop: async () => {
      calls.push('fansly-stop')
    }
  }
  const instagram = { marker: 'original' }
  let routers = 0
  const nativeInstagram = {
    stop: Effect.sync(() => {
      calls.push('instagram-stop')
    })
  }
  const owner = makeDesktopQueueHost({
    objects: f.objects,
    admission: f.admission,
    onlyFans: () => {
      calls.push('onlyfans')
      return onlyFans
    },
    fansly: () => {
      calls.push('fansly')
      return fansly
    },
    instagram: () => {
      calls.push('instagram')
      return instagram
    },
    instagramService: (original) => {
      expect(original).toBe(instagram)
      return nativeInstagram
    },
    executor: () => {
      routers++
      return { run: () => ({ cancel: async () => {}, pause: async () => {} }) }
    },
    publish: (queue) => f.published.push(queue)
  })
  try {
    expect(routers).toBe(0)
    expect(owner.sourceAdmission).toBe(f.admission)
    const q = owner.getDesktopTaskQueue()
    expect(owner.getDesktopTaskQueue()).toBe(q)
    expect(routers).toBe(1)
    expect(owner.getDesktopOnlyFansProfiles()).toBe(onlyFans)
    expect(owner.getDesktopOnlyFansProfiles()).toBe(onlyFans)
    expect(owner.getDesktopFanslyProfiles()).toBe(fansly)
    expect(owner.getDesktopInstagramProfileInspector()).toBe(instagram)
    expect(owner.getDesktopInstagramProfileInspector()).toBe(instagram)
    const one = owner.startDesktopTaskQueue(),
      two = owner.startDesktopTaskQueue()
    expect(one).toBe(two)
    await one
    expect(await owner.waitForDesktopTaskQueueReady(new AbortController().signal)).toBeUndefined()
    await owner.stopDesktopTaskQueue()
    expect(f.trace.at(-1)).toEqual(['auto-stop'])
    expect(f.sqlite.open).toBe(true)
    expect(routers).toBe(1)
    // Stop maps every original manager through its native wrapper, retaining receiver and order.
    await owner.stopDesktopInstagramProfileMappings()
    expect(calls).toEqual([
      'onlyfans',
      'fansly',
      'instagram',
      'instagram-stop',
      'onlyfans-stop',
      'fansly-stop'
    ])
  } finally {
    await owner.dispose()
    await f.close()
  }
})

const baseHost = (objects) => {
  const source = execFileSync(
    'git',
    ['show', 'f28d553c:apps/desktop/src/main/lib/task-queue-host.ts'],
    { encoding: 'utf8' }
  )
  const code = transformSync(source, { loader: 'ts', format: 'cjs', target: 'node22' }).code
  const nativeRequire = createRequire(import.meta.url)
  const modules = {
    '../settings.compatibility': { settingsManager: objects.settings },
    electron: { app: objects.paths },
    '@vidbee/task-queue-legacy/source-admission': { SourceAdmission: LegacyAdmission }
  }
  const module = { exports: {} }
  runInThisContext(`(function(require,module,exports){${code}\n})`)(
    (id) => (id.startsWith('node:') ? nativeRequire(id) : (modules[id] ?? {})),
    module,
    module.exports
  )
  return module.exports
}

test('git-loaded host and supplied settings and paths preserve values, receiver and order', async () => {
  for (const value of [undefined, null, false, 0, 7, '', '   ', '\t\n', ' /fixture/raw ']) {
    const run = async (strict) => {
      const f = fixture()
      f.objects.settings.get = function (key) {
        expect(this).toBe(f.objects.settings)
        f.trace.push(['get', key])
        return value
      }
      try {
        const host = strict ? f.owner : baseHost(f.objects)
        return {
          persistent: host.isDesktopTaskQueuePersistent(),
          path: host.getDesktopTaskQueueDbPath(),
          dir: host.resolveDesktopDownloadDir(),
          trace: f.trace
        }
      } finally {
        await f.close()
      }
    }
    expect(await run(true)).toEqual(await run(false))
  }
})

test('queue and history use one statement cache and borrowed transactions release before handle close', async () => {
  const f = fixture()
  const prepare = f.sqlite.prepare.bind(f.sqlite)
  const prepared = []
  f.sqlite.prepare = (sql) => {
    prepared.push(sql)
    return prepare(sql)
  }
  try {
    const q = f.owner.getDesktopTaskQueue()
    const history = runtimeForHandle(f.sqlite)
    const sql = history.runSync(SqlClient.SqlClient)
    const query = 'SELECT id FROM tasks WHERE id = ?'
    await q.importCompleted({
      id: 'cached',
      input: { kind: 'video', url: 'https://example.org/cached' },
      output: { filePath: '/fixture/cache', size: 1, durationMs: null, sha256: null }
    })
    expect(await q.hasTask('cached')).toBe(true)
    expect(await history.runPromise(sql.unsafe(query, ['cached']))).toEqual([{ id: 'cached' }])
    expect(prepared.filter((text) => text === query)).toHaveLength(1)
    const sentinel = new Error('history rollback')
    const exit = await history.runPromiseExit(
      sql.withTransaction(
        Effect.gen(function* () {
          yield* sql.unsafe('UPDATE tasks SET priority = 9 WHERE id = ?', ['cached'])
          return yield* Effect.fail(sentinel)
        })
      )
    )
    expect(Exit.isFailure(exit)).toBe(true)
    expect(f.sqlite.prepare('SELECT priority FROM tasks WHERE id = ?').get('cached')).toEqual({
      priority: 0
    })
    await q.rename('cached', 'after rollback')
    expect(q.get('cached').input.title).toBe('after rollback')
    await f.owner.dispose()
    expect(f.sqlite.open).toBe(true)
    expect(history.runSync(SqlClient.SqlClient)).toBe(sql)
    releaseHandle(f.sqlite)
    expect(f.sqlite.prepare('SELECT id FROM tasks').all()).toEqual([{ id: 'cached' }])
  } finally {
    await f.close()
  }
})

test('cancel crosses the attached executor router and matches git base TERM KILL rows and events', async () => {
  const Base = await base()
  const { makeDesktopQueueHost } = await import('../src/main/legacy/desktop-queue-host.ts')
  const run = async (strict) => {
    const f = fixture()
    const signals = [],
      events = []
    const child = spawn(
      process.execPath,
      ['-e', 'process.on("SIGTERM",()=>{});console.log("ready");setInterval(()=>{},1000)'],
      { detached: true, stdio: ['ignore', 'pipe', 'inherit'] }
    )
    let host
    let q
    try {
      await once(child.stdout, 'data')
      const raw = {
        run(context, sink) {
          return {
            cancel: async () => {
              signals.push('SIGTERM')
              killProcessTree(child.pid, 'SIGTERM')
              await new Promise((resolve) => setTimeout(resolve, 20))
              if (isPidAlive(child.pid)) {
                signals.push('SIGKILL')
                killProcessTree(child.pid, 'SIGKILL')
              }
              await once(child, 'exit')
              sink.onFinish({
                ...context,
                closedAt: 1001,
                stdoutTail: '',
                stderrTail: '',
                result: { type: 'cancelled' }
              })
            },
            pause: async () => {}
          }
        }
      }
      if (strict) {
        host = makeDesktopQueueHost({
          objects: f.objects,
          admission: f.admission,
          onlyFans: () => ({ stop: async () => {} }),
          fansly: () => ({ stop: async () => {} }),
          instagram: () => ({}),
          instagramService: () => {
            throw new Error('unused')
          },
          executor: () => raw,
          publish: () => {},
          clock: () => 1000,
          random: { next: Effect.succeed(0), uuid: Effect.succeed('attempt') }
        })
        q = host.getDesktopTaskQueue()
      } else {
        q = new Base({
          persist: new MemoryPersistAdapter(),
          admission: f.admission,
          executor: raw,
          maxConcurrency: 2,
          clock: () => 1000,
          rng: () => 0,
          idleQueueKickMs: 0
        })
      }
      q.subscribe((event) => events.push(event))
      await q.start()
      await q.add({ id: 'cancel', input: { kind: 'video', url: 'https://x.com/cancel' } })
      await settle()
      await q.cancel('cancel')
      await settle()
      expect(signals).toEqual(['SIGTERM', 'SIGKILL'])
      expect(isPidAlive(child.pid)).toBe(false)
      return { signals, events, rows: q.list(), stats: q.stats() }
    } finally {
      killProcessTree(child.pid, 'SIGKILL')
      await q?.stop()
      await host?.dispose()
      await f.close()
    }
  }
  expect(await run(true)).toEqual(await run(false))
})

test('attachment preserves queue error classes and original non-error identity through host failures', async () => {
  const Base = await base()
  const f = fixture()
  const old = new Base({
    persist: new MemoryPersistAdapter(),
    executor: {
      run: () => {
        throw new Error('unused')
      }
    },
    idleQueueKickMs: 0
  })
  try {
    const q = f.owner.getDesktopTaskQueue()
    let expected, actual
    try {
      await old.rename('missing', 'name')
    } catch (error) {
      expected = error
    }
    try {
      await q.rename('missing', 'name')
    } catch (error) {
      actual = error
    }
    expect(actual.constructor).toBe(expected.constructor)
    expect(actual.message).toBe(expected.message)
    const sentinel = { original: new Error('must remain nested'), code: 'sentinel' }
    let direct
    try {
      f.owner.runSync(Effect.fail(sentinel))
    } catch (error) {
      direct = error
    }
    expect(direct).toBe(sentinel)
    f.objects.settings.get = () => {
      throw sentinel
    }
    let forwarded
    try {
      f.owner.resolveDesktopDownloadDir()
    } catch (error) {
      forwarded = error
    }
    expect(forwarded).toBe(sentinel)
  } finally {
    await old.stop()
    await f.close()
  }
})

test('git-loaded queue and attachment preserve complete event and Promise-turn traces', async () => {
  const Base = await base()
  const run = async (strict) => {
    const f = fixture()
    const q = strict
      ? f.owner.getDesktopTaskQueue()
      : new Base({
          persist: new MemoryPersistAdapter(),
          admission: f.admission,
          executor: { run: () => ({ cancel: async () => {}, pause: async () => {} }) },
          maxConcurrency: 2,
          clock: () => 1000,
          rng: () => 0,
          idleQueueKickMs: 0
        })
    const trace = []
    const release = q.subscribe((event) => trace.push(event))
    const observe = async (label, operation) => {
      const promise = operation()
      promise.then(
        (value) => trace.push(['ok', label, value]),
        (error) => trace.push(['error', label, error.name, error.message])
      )
      for (let turn = 0; turn < 100; turn++) {
        trace.push(['turn', label, turn])
        await Promise.resolve()
      }
      await promise
    }
    try {
      await settle()
      await observe('start', () => q.start())
      await observe('add', () =>
        q.add({ id: 'turns', input: { kind: 'video', url: 'https://x.com/turns' } })
      )
      await observe('rename', () => q.rename('turns', 'renamed'))
      await observe('cancel', () => q.cancel('turns'))
      await observe('stop', () => q.stop())
      return trace
    } finally {
      release()
      await q.stop()
      await f.close()
    }
  }
  expect(await run(true)).toEqual(await run(false))
})

test('interleaved queue and history SQL preserve git base transaction order and rollback', async () => {
  const Base = await base()
  const run = async (strict) => {
    const f = fixture()
    f.sqlite.exec(TASK_QUEUE_DDL_V1)
    const persist = new SqlitePersistAdapter({ db: f.sqlite, ownsConnection: false })
    const q = strict
      ? f.owner.getDesktopTaskQueue()
      : new Base({
          persist,
          admission: f.admission,
          executor: { run: () => ({ cancel: async () => {}, pause: async () => {} }) },
          maxConcurrency: 2,
          clock: () => 1000,
          rng: () => 0,
          idleQueueKickMs: 0
        })
    const history = runtimeForHandle(f.sqlite)
    const sql = history.runSync(SqlClient.SqlClient)
    const statements = [],
      events = []
    const prepare = f.sqlite.prepare.bind(f.sqlite),
      exec = f.sqlite.exec.bind(f.sqlite)
    f.sqlite.prepare = (statement) => {
      statements.push(['prepare', statement])
      return prepare(statement)
    }
    f.sqlite.exec = (statement) => {
      statements.push(['exec', statement])
      return exec(statement)
    }
    const release = q.subscribe((event) => events.push(event))
    try {
      await settle()
      await q.start()
      await q.importCompleted({
        id: 'interleaved',
        input: { kind: 'video', url: 'https://x.com/interleaved' },
        output: { filePath: '/fixture/interleaved', size: 1, durationMs: null, sha256: null }
      })
      const sentinel = new Error('rollback')
      const exit = await history.runPromiseExit(
        sql.withTransaction(
          Effect.gen(function* () {
            yield* sql.unsafe('UPDATE tasks SET priority = 19 WHERE id = ?', ['interleaved'])
            return yield* Effect.fail(sentinel)
          })
        )
      )
      expect(Exit.isFailure(exit)).toBe(true)
      await q.rename('interleaved', 'committed')
      const rows = await persist.loadAllTasks()
      return { statements, events, rows, snapshot: q.list() }
    } finally {
      release()
      await q.stop()
      await f.close()
    }
  }
  expect(await run(true)).toEqual(await run(false))
})

test('composition observes git base acquisition and cap settings reads in their original order', async () => {
  const { hostHarness } = await import('./desktop-downloads-characterization/continuation-h.mjs')
  const { makeDesktopQueueHost } = await import('../src/main/legacy/desktop-queue-host.ts')
  const read = (trace) => {
    let downloads = 1
    return (key) => {
      const value =
        key === 'downloadPath' ? '/fixture/out' : key === 'maxConcurrentDownloads' ? ++downloads : 2
      trace.push([key, value])
      return value
    }
  }
  const expected = []
  const old = hostHarness(
    {
      file: 'apps/desktop/src/main/lib/task-queue-host.ts',
      apply: () =>
        execFileSync('git', ['show', 'f28d553c:apps/desktop/src/main/lib/task-queue-host.ts'], {
          encoding: 'utf8'
        })
    },
    'persistent',
    read(expected)
  )
  old.api.getDesktopTaskQueue()
  const observed = []
  const f = fixture({ settings: { get: read(observed) } })
  let owner
  owner = makeDesktopQueueHost({
    objects: f.objects,
    admission: f.admission,
    onlyFans: () => ({ stop: async () => {} }),
    fansly: () => ({ stop: async () => {} }),
    instagram: () => ({}),
    instagramService: () => {
      throw new Error('unused')
    },
    executor: () => {
      // The three raw executor providers take their existing directory values at construction.
      owner.resolveDesktopDownloadDir()
      owner.resolveDesktopDownloadDir()
      owner.resolveDesktopDownloadDir()
      return { run: () => ({ cancel: async () => {}, pause: async () => {} }) }
    },
    publish: () => {}
  })
  try {
    owner.getDesktopTaskQueue()
    expect(observed).toEqual(expected)
  } finally {
    await owner.dispose()
    await f.close()
  }
})

test('a cap supplier failure retains the already constructed owner like git base', async () => {
  const { hostHarness } = await import('./desktop-downloads-characterization/continuation-h.mjs')
  const { makeDesktopQueueHost } = await import('../src/main/legacy/desktop-queue-host.ts')
  const sentinel = { code: 'CAP_SETTINGS', original: new Error('nested') }
  const get = (key) => {
    if (key === 'maxConcurrentTranscriptions') {
      throw sentinel
    }
    return key === 'downloadPath' ? '/fixture/out' : 2
  }
  const old = hostHarness(
    {
      file: 'apps/desktop/src/main/lib/task-queue-host.ts',
      apply: () =>
        execFileSync('git', ['show', 'f28d553c:apps/desktop/src/main/lib/task-queue-host.ts'], {
          encoding: 'utf8'
        })
    },
    'persistent',
    get
  )
  let oldError
  try {
    old.api.getDesktopTaskQueue()
  } catch (error) {
    oldError = error
  }
  const oldQueue = old.api.getDesktopTaskQueue()
  expect(old.api.getDesktopTaskQueue()).toBe(oldQueue)
  const f = fixture({ settings: { get } })
  let routers = 0,
    runs = 0
  const owner = makeDesktopQueueHost({
    objects: f.objects,
    admission: f.admission,
    onlyFans: () => ({ stop: async () => {} }),
    fansly: () => ({ stop: async () => {} }),
    instagram: () => ({}),
    instagramService: () => {
      throw new Error('unused')
    },
    executor: () => {
      routers++
      return {
        run: () => {
          runs++
          return { cancel: async () => {}, pause: async () => {} }
        }
      }
    },
    publish: (queue) => f.published.push(queue)
  })
  let q
  try {
    let actualError
    try {
      owner.getDesktopTaskQueue()
    } catch (error) {
      actualError = error
    }
    expect(actualError).toBe(oldError)
    expect(actualError).toBe(sentinel)
    q = owner.getDesktopTaskQueue()
    expect(owner.getDesktopTaskQueue()).toBe(q)
    expect(routers).toBe(1)
    expect(f.published).toEqual([])
    await q.start()
    await q.add({ id: 'retained', input: { kind: 'video', url: 'https://x.com/retained' } })
    await settle()
    expect(runs).toBe(1)
  } finally {
    await q?.stop()
    await owner.dispose()
    await f.close()
  }
})
