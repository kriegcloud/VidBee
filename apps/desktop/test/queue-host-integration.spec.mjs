import { execFileSync, spawn } from 'node:child_process'
import { once } from 'node:events'
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { resolve } from 'node:path'
import { runInThisContext } from 'node:vm'
import { expect, test } from '@effect/vitest'
import * as ManagedRuntime from 'effect/ManagedRuntime'
import { vi } from 'vitest'
import * as BetterDriver from '../../../packages/db/src/BetterSqlite.driver.ts'

vi.mock('effect/ManagedRuntime', { spy: true })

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
const base = async (all = false, revision = 'f28d553c') => {
  const outfile = resolve(scratch, `base-${serial++}.mjs`)
  await build({
    entryPoints: [
      all
        ? 'packages/task-queue-legacy/src/index.ts'
        : 'packages/task-queue-legacy/src/api/index.ts'
    ],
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
                execFileSync('git', ['show', `${revision}:packages/task-queue/package.json`], {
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
                ['show', `${revision}:${args.path.slice(process.cwd().length + 1)}`],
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
  const loaded = await import(outfile)
  return all ? loaded : loaded.TaskQueueAPI
}

const expectExited = async (pid) => {
  let state = null
  for (let attempt = 0; attempt < 100; attempt++) {
    state = null
    try {
      state = readFileSync(`/proc/${pid}/stat`, 'utf8').split(') ')[1].split(' ')[0]
    } catch {}
    if (state === null || state === 'Z') {
      return
    }
    await new Promise((resolve) => setTimeout(resolve, 10))
  }
  expect(state === null || state === 'Z').toBe(true)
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
  const nativeClock = new Database(':memory:')
  sqlite.function('strftime', { varargs: true }, (...args) => {
    if (args.length === 2 && args[0] === '%s' && args[1] === 'now') {
      return '1'
    }
    const placeholders = args.map(() => '?').join(', ')
    return nativeClock.prepare(`SELECT strftime(${placeholders}) AS value`).get(...args).value
  })
  const admission = new LegacyAdmission()
  const rawProfiles = {}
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
      rawStops: {
        instagram: () => rawProfiles.instagram,
        onlyFans: () => rawProfiles.onlyFans,
        fansly: () => rawProfiles.fansly
      },
      onlyFans: Effect.sync(() => {
        trace.push(['onlyfans'])
        rawProfiles.onlyFans = { stop: () => trace.push(['onlyfans-stop']) }
        return {
          stop: Effect.sync(() => {
            trace.push(['onlyfans-stop'])
          })
        }
      }),
      fansly: Effect.sync(() => {
        trace.push(['fansly'])
        rawProfiles.fansly = { stop: () => trace.push(['fansly-stop']) }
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
      nativeClock.close()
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
        expect(f.sqlite.prepare("SELECT strftime('%s','now') AS clock").get()).toEqual({
          clock: '1'
        })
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
    [
      '-e',
      `const {spawn}=require('node:child_process');
      const child=spawn(process.execPath,['-e','process.on("SIGTERM",()=>{});console.log("ready");setInterval(()=>{},1000)']);
      process.on('SIGTERM',()=>{});child.stdout.once('data',()=>console.log(child.pid));setInterval(()=>{},1000)`
    ],
    { detached: true, stdio: ['ignore', 'pipe', 'inherit'] }
  )
  const exited = once(child, 'exit')
  const fixtures = []
  try {
    const [ready] = await once(child.stdout, 'data')
    const grandchild = Number(ready.toString().trim())
    let killRequests = 0
    const kill = (pid, signal) => {
      if (signal === 'SIGTERM') {
        killProcessTree(pid, signal)
      } else {
        // Both owners must observe the same live PID before either real KILL can remove it.
        // Release both OS requests at the second KILL boundary, within this end-to-end run.
        killRequests++
        if (killRequests === 2) {
          killProcessTree(pid, signal)
          killProcessTree(pid, signal)
        }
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
    await exited
    await settle()
    expect(killRequests).toBe(2)
    expect(isPidAlive(child.pid)).toBe(false)
    await expectExited(grandchild)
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
  const instagram = {
    marker: 'original',
    stop: async () => {
      calls.push('instagram-stop')
    }
  }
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
    // Compatibility awaits the original manager methods, retaining receiver and order.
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

test('the process journal is cleaned some minutes after the start, and not after a stop', async () => {
  const { makeDesktopQueueHost } = await import('../src/main/legacy/desktop-queue-host.ts')
  const f = fixture()
  f.sqlite.exec(TASK_QUEUE_DDL_V1)
  const unused = { stop: async () => undefined }
  const owner = makeDesktopQueueHost({
    objects: f.objects,
    admission: f.admission,
    onlyFans: () => unused,
    fansly: () => unused,
    instagram: () => unused,
    instagramService: () => ({}),
    executor: () => ({ run: () => ({ cancel: async () => {}, pause: async () => {} }) }),
    publish: () => undefined
  })
  const add = f.sqlite.prepare(
    "INSERT INTO process_journal (ts, op, task_id, attempt_id, pid) VALUES (1, ?, 'old', ?, 7)"
  )
  const rows = () => f.sqlite.prepare('SELECT COUNT(*) AS n FROM process_journal').get().n
  const minutes = (count) => vi.advanceTimersByTimeAsync(count * 60_000)
  try {
    owner.getDesktopTaskQueue()
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    add.run('spawn', 'one')
    add.run('close', 'one')
    await owner.startDesktopTaskQueue()
    await minutes(4)
    expect(rows()).toBe(2)
    await minutes(2)
    expect(rows()).toBe(0)
    await owner.stopDesktopTaskQueue()
    f.sqlite.prepare("DELETE FROM schema_meta WHERE key = 'journal_cleaned_at'").run()
    add.run('spawn', 'two')
    add.run('close', 'two')
    await owner.startDesktopTaskQueue()
    owner.retained.sealStart()
    await minutes(60 * 25)
    expect(rows()).toBe(2)
    expect(f.trace.filter(([kind]) => kind === 'warn')).toEqual([])
  } finally {
    vi.useRealTimers()
    await owner.dispose()
    await f.close()
  }
})

const baseHost = (objects, supplied = {}, revision = 'f28d553c') => {
  const source = execFileSync(
    'git',
    ['show', `${revision}:apps/desktop/src/main/lib/task-queue-host.ts`],
    { encoding: 'utf8' }
  )
  const code = transformSync(source, { loader: 'ts', format: 'cjs', target: 'node22' }).code
  const nativeRequire = createRequire(import.meta.url)
  const modules = {
    '../settings.compatibility': { settingsManager: objects.settings },
    electron: { app: objects.paths },
    '@vidbee/task-queue-legacy/source-admission': { SourceAdmission: LegacyAdmission },
    ...supplied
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
  const adapter = vi.spyOn(BetterDriver, 'layerFromHandle')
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
    const query = '\nSELECT 1 AS present FROM tasks WHERE id = ?\n'
    await q.importCompleted({
      id: 'cached',
      input: { kind: 'video', url: 'https://example.org/cached' },
      output: { filePath: '/fixture/cache', size: 1, durationMs: null, sha256: null }
    })
    expect(await q.hasTask('cached')).toBe(true)
    expect(await history.runPromise(sql.unsafe(query, ['cached']))).toEqual([{ present: 1 }])
    expect(prepared.filter((text) => text === query)).toHaveLength(1)
    expect(adapter.mock.calls.filter(([handle]) => handle === f.sqlite)).toHaveLength(1)
    let resume
    const held = history.runPromiseExit(
      sql.withTransaction(
        Effect.callback((r) => {
          resume = r
        })
      )
    )
    await settle()
    const blocked = await q.hasTask('cached').then(
      (value) => ({ value }),
      (error) => ({ error })
    )
    expect(String(blocked.error)).toContain('Database access suspended while holding a permit')
    resume(Effect.void)
    await held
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
    adapter.mockRestore()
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
      [
        '-e',
        `const {spawn}=require('node:child_process');
      const child=spawn(process.execPath,['-e','process.on("SIGTERM",()=>{});console.log("ready");setInterval(()=>{},1000)']);
      process.on('SIGTERM',()=>{});child.stdout.once('data',()=>console.log(child.pid));setInterval(()=>{},1000)`
      ],
      { detached: true, stdio: ['ignore', 'pipe', 'inherit'] }
    )
    let host
    let q
    try {
      const [ready] = await once(child.stdout, 'data')
      const grandchild = Number(ready.toString().trim())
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
      await expectExited(grandchild)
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
  const { statements, ...current } = await run(true)
  const { statements: before, ...old } = await run(false)
  // The start now also reads and stores up to which journal row it compared; the rest keeps its order.
  const isMark = ([, statement]) =>
    /MAX\(seq\), 0\) AS n FROM process_journal|VALUES \('journal_reconciled_seq'/.test(statement)
  expect(before.some(isMark)).toBe(false)
  expect(statements.filter(isMark)).toHaveLength(2)
  expect(statements.filter((entry) => !isMark(entry))).toEqual(before)
  expect(current).toEqual(old)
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

// Constructors are provider boundaries. Proxy construction returns the supplied owner unchanged.
const constructorFor = (acquire) => new Proxy(class Provider {}, { construct: acquire })

const capture = (action) => {
  try {
    return { value: action() }
  } catch (error) {
    return { error }
  }
}
const turns = async (action, trace) => {
  const p = action()
  p.then(
    () => trace.push('settled'),
    (error) => trace.push(['rejected', error])
  )
  for (let i = 0; i < 500; i++) {
    trace.push(i)
    await Promise.resolve()
  }
  await p.catch(() => {})
  return trace
}
const compositionFixture = async (overrides = {}) => {
  const { makeDesktopQueueHost } = await import('../src/main/legacy/desktop-queue-host.ts')
  const f = overrides.fixture ?? fixture()
  const profile = { stop: async () => {} }
  overrides.configure?.(f.objects)
  const host = makeDesktopQueueHost({
    objects: f.objects,
    admission: f.admission,
    onlyFans: () => profile,
    fansly: () => profile,
    instagram: () => profile,
    instagramService: (original) => ({
      stop: Effect.tryPromise({ try: () => original.stop(), catch: (original) => original })
    }),
    executor: () => ({ run: () => ({ cancel: async () => {}, pause: async () => {} }) }),
    publish: (q) => f.published.push(q),
    clock: () => 1000,
    random: { next: Effect.succeed(0), uuid: Effect.succeed('attempt') },
    ...overrides
  })
  return {
    ...f,
    host,
    close: async () => {
      await host.dispose()
      await f.close()
    }
  }
}

test('F1 synchronous concurrency suppliers and acquisition preserve identity', async () => {
  const { hostHarness } = await import('./desktop-downloads-characterization/continuation-h.mjs')
  for (const key of ['maxConcurrentDownloads', 'maxConcurrentTranscriptions']) {
    for (const acquired of [false, true]) {
      let broken = false
      const sentinel = Object.create(null)
      const get = (k) => {
        if (broken && k === key) {
          throw sentinel
        }
        return 2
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
      const f = fixture({ settings: { get } })
      try {
        if (acquired) {
          old.api.getDesktopTaskQueue()
          f.owner.getDesktopTaskQueue()
        }
        broken = true
        expect(capture(() => old.api.applyDesktopQueueConcurrency()).error).toBe(sentinel)
        expect(capture(() => f.owner.applyDesktopQueueConcurrency()).error).toBe(sentinel)
      } finally {
        await f.close()
      }
    }
  }
})

test('F2 every supplier retains hostile thrown values without reading them', async () => {
  const hostile = Object.create(null)
  for (const key of ['message', '_tag', 'legacyMessage', 'original', 'cause', 'toString']) {
    Object.defineProperty(hostile, key, {
      get() {
        throw new Error(`read ${key}`)
      }
    })
  }
  const coercion = {
    toString() {
      throw new Error('toString')
    },
    [Symbol.toPrimitive]() {
      throw new Error('primitive')
    }
  }
  for (const sentinel of [Object.create(null), hostile, coercion, Symbol('failure'), undefined]) {
    for (const boundary of [
      'settings',
      'paths',
      'database',
      'merge',
      'info',
      'warn',
      'lifecycle'
    ]) {
      const fail = () => {
        throw sentinel
      }
      const f = await compositionFixture({
        configure: (objects) => {
          if (boundary === 'settings') {
            objects.settings.get = fail
          }
          if (boundary === 'paths') {
            objects.settings.get = () => undefined
            objects.paths.getPath = fail
          }
          if (boundary === 'database') {
            objects.database = fail
            objects.logger.warn = (_message, error) => {
              expect(error).toBe(sentinel)
              throw error
            }
          }
          if (boundary === 'merge') {
            objects.merge = fail
            objects.logger.warn = (_message, error) => {
              expect(error).toBe(sentinel)
              throw error
            }
          }
          if (boundary === 'info') {
            objects.merge = () => ({ merged: true, tasksCopied: 1 })
            objects.logger.info = fail
            objects.logger.warn = (_message, error) => {
              expect(error).toBe(sentinel)
              throw error
            }
          }
          if (boundary === 'warn') {
            objects.database = () => {
              throw new Error('db')
            }
            objects.logger.warn = fail
          }
          if (boundary === 'lifecycle') {
            objects.stopAutoTranscription = fail
          }
        }
      })
      try {
        if (boundary === 'lifecycle') {
          await f.host.startDesktopTaskQueue()
        }
        const operation =
          boundary === 'lifecycle'
            ? () => f.host.stopDesktopTaskQueue()
            : () =>
                boundary === 'settings' || boundary === 'paths'
                  ? f.host.resolveDesktopDownloadDir()
                  : f.host.getDesktopTaskQueue()
        if (boundary === 'lifecycle') {
          const result = await operation().then(
            () => ({ success: true }),
            (error) => ({ error })
          )
          expect('error' in result).toBe(true)
          expect(result.error).toBe(sentinel)
        } else {
          const result = capture(operation)
          expect('error' in result).toBe(true)
          expect(result.error).toBe(sentinel)
        }
      } finally {
        await f.close()
      }
    }
    for (const key of ['onlyFans', 'fansly', 'instagram', 'executor', 'publish']) {
      const f = await compositionFixture({
        [key]: () => {
          throw sentinel
        }
      })
      try {
        const op =
          key === 'onlyFans'
            ? () => f.host.getDesktopOnlyFansProfiles()
            : key === 'fansly'
              ? () => f.host.getDesktopFanslyProfiles()
              : key === 'instagram'
                ? () => f.host.getDesktopInstagramProfileInspector()
                : () => f.host.getDesktopTaskQueue()
        const result = capture(op)
        expect('error' in result).toBe(true)
        expect(result.error).toBe(sentinel)
      } finally {
        await f.close()
      }
    }
  }
})

test('F3 complete profile teardown turns match git base for optional and failing managers', async () => {
  for (const mask of [0, 1, 2, 3, 4, 7]) {
    for (const failure of [-1, 0, 1, 2]) {
      for (const mode of ['promise', 'thenable', 'throw']) {
        const sentinel = Object.create(null)
        const run = async (strict) => {
          const trace = []
          const profiles = ['instagram', 'onlyfans', 'fansly'].map((name, index) => ({
            stop() {
              trace.push(['stop', name, this === profiles[index]])
              if (failure === index && mode === 'throw') {
                throw sentinel
              }
              if (mode === 'thenable') {
                return Object.defineProperty({}, 'then', {
                  value(resolve, reject) {
                    trace.push(['then', name])
                    if (failure === index) {
                      reject(sentinel)
                    } else {
                      resolve()
                    }
                  }
                })
              }
              return failure === index ? Promise.reject(sentinel) : Promise.resolve()
            }
          }))
          const f = await compositionFixture({
            onlyFans: () => profiles[1],
            fansly: () => profiles[2],
            instagram: () => profiles[0]
          })
          const old = baseHost(f.objects, {
            '@vidbee/browser-capture-legacy/onlyfans-profile': {
              OnlyFansProfiles: constructorFor(() => profiles[1])
            },
            '@vidbee/browser-capture-legacy/fansly-profile': {
              FanslyProfiles: constructorFor(() => profiles[2])
            },
            '@vidbee/downloader-core-legacy': {
              InstagramProfileInspector: constructorFor(() => profiles[0])
            }
          })
          const host = strict ? f.host : old
          try {
            if ([1, 3, 7].includes(mask)) {
              host.getDesktopInstagramProfileInspector()
            }
            if ([2, 3, 7].includes(mask)) {
              host.getDesktopOnlyFansProfiles()
            }
            if ([4, 7].includes(mask)) {
              host.getDesktopFanslyProfiles()
            }
            return await turns(() => host.stopDesktopInstagramProfileMappings(), trace)
          } finally {
            await f.close()
          }
        }
        expect(await run(true)).toEqual(await run(false))
      }
    }
  }
}, 30_000)

test('F4 waiting AbortError preserves reason and pre-abort throws the original reason', async () => {
  for (const reason of [{ reason: true }, new Error('abort'), undefined, 'primitive', 3]) {
    const f = fixture(),
      old = baseHost(f.objects)
    try {
      for (const pre of [false, true]) {
        const ac = new AbortController(),
          bc = new AbortController()
        if (pre) {
          ac.abort(reason)
          bc.abort(reason)
        }
        const expected = old.waitForDesktopTaskQueueReady(ac.signal).catch((error) => error)
        const actual = f.owner.waitForDesktopTaskQueueReady(bc.signal).catch((error) => error)
        if (!pre) {
          ac.abort(reason)
          bc.abort(reason)
        }
        const a = await actual,
          b = await expected
        if (pre) {
          expect(a).toBe(bc.signal.reason)
          expect(b).toBe(ac.signal.reason)
        } else {
          expect(a.cause).toBe(bc.signal.reason)
          expect(b.cause).toBe(ac.signal.reason)
          expect(Object.getOwnPropertyDescriptor(a, 'cause').enumerable).toBe(
            Object.getOwnPropertyDescriptor(b, 'cause').enumerable
          )
          expect([a.name, a.code, a.message]).toEqual([b.name, b.code, b.message])
        }
      }
    } finally {
      await f.close()
    }
  }
})

const frozenCapabilities = async (revision = 'f28d553c') => {
  const outfile = resolve(scratch, `host-capabilities-${serial++}.mjs`)
  const nativeRequire = createRequire(import.meta.url)
  await build({
    stdin: {
      contents: `export { restoreInstagramProfileGroupCaps } from './packages/downloader-core-legacy/src/instagram-enqueue.ts';
      export { restoreSocialMediaGroupCaps } from './packages/downloader-core-legacy/src/social-media-service.ts';
      export { restoreBrowserCaptureGroupCap } from './packages/downloader-core-legacy/src/playlist-plan.ts';
      export { applyTranscriptionConcurrency } from './packages/transcription-legacy/src/concurrency.ts';
      export { startDownloadPowerSaveGuard } from './apps/desktop/src/main/lib/download-power-save.ts';`,
      resolveDir: process.cwd()
    },
    outfile,
    bundle: true,
    platform: 'node',
    format: 'esm',
    packages: 'external',
    plugins: [
      {
        name: 'git-host-capabilities',
        setup(builder) {
          builder.onResolve({ filter: /^@vidbee\// }, (args) => ({
            path: nativeRequire.resolve(args.path)
          }))
          builder.onLoad({ filter: /\/(packages|apps)\/.*\.ts$/ }, (args) => ({
            contents: execFileSync(
              'git',
              ['show', `${revision}:${args.path.slice(process.cwd().length + 1)}`],
              { encoding: 'utf8' }
            ),
            loader: 'ts'
          }))
        }
      }
    ]
  })
  return import(outfile)
}

const fullHostPair = async (
  strict,
  capabilities,
  Base,
  configure = () => {},
  revision = 'f28d553c'
) => {
  const trace = []
  const f = fixture()
  const profiles = Object.fromEntries(
    ['onlyfans', 'fansly', 'instagram'].map((name) => [
      name,
      {
        stop: async () => {
          trace.push(['profile-stop', name])
        }
      }
    ])
  )
  const provider = (name) => {
    f.objects.paths.getPath('userData')
    trace.push(['profile', name])
    return profiles[name]
  }
  const raw = {
    run: (context, sink) => ({
      cancel: async () => {
        sink.onFinish({
          ...context,
          closedAt: 1001,
          stdoutTail: '',
          stderrTail: '',
          result: { type: 'cancelled' }
        })
      },
      pause: async () => {}
    })
  }
  f.objects.settings.get = (key) => {
    trace.push(['get', key])
    return key === 'downloadPath' ? '/fixture/out' : 3
  }
  f.objects.paths.getPath = (key) => {
    trace.push(['path', key])
    return `/fixture/${key}`
  }
  f.objects.logger.info = function (...args) {
    trace.push(['info', this === f.objects.logger, args])
  }
  f.objects.logger.warn = function (...args) {
    trace.push(['warn', this === f.objects.logger, args])
  }
  f.objects.stopAutoTranscription = () => trace.push(['auto-stop'])
  const published = []
  configure(f, trace)
  let host
  if (strict) {
    const merge = f.objects.merge
    f.objects.merge = (sqlite) => {
      f.objects.paths.getPath('userData')
      return merge(sqlite)
    }
    const { makeDesktopQueueHost } = await import('../src/main/legacy/desktop-queue-host.ts')
    host = makeDesktopQueueHost({
      objects: f.objects,
      admission: f.admission,
      onlyFans: () => provider('onlyfans'),
      fansly: () => provider('fansly'),
      instagram: () => provider('instagram'),
      instagramService: (original) => ({
        stop: Effect.tryPromise({ try: () => original.stop(), catch: (original) => original })
      }),
      executor: () => {
        host.resolveDesktopDownloadDir()
        host.resolveDesktopDownloadDir()
        host.resolveDesktopDownloadDir()
        host.getDesktopOnlyFansProfiles()
        host.getDesktopFanslyProfiles()
        f.objects.paths.getPath('userData')
        return raw
      },
      publish: (q) => published.push(q),
      clock: () => 1000,
      random: { next: Effect.succeed(0), uuid: Effect.succeed('attempt') }
    })
  } else {
    class EmptyExecutor {}
    host = baseHost(
      f.objects,
      {
        electron: { app: f.objects.paths, powerSaveBlocker: f.objects.blocker },
        '../utils/logger': { scopedLoggers: { engine: f.objects.logger } },
        './database': { getDatabaseConnection: f.objects.database },
        './queue-ref': { setDesktopTaskQueueRef: (q) => published.push(q) },
        '@vidbee/db/legacy/task-queue': { TASK_QUEUE_DDL_V1 },
        '@vidbee/db/legacy/transcripts': {
          TRANSCRIPT_DDL_V1: (await import('@vidbee/db/transcripts')).TRANSCRIPT_DDL_V1
        },
        '@vidbee/task-queue-legacy': {
          MemoryPersistAdapter,
          SqlitePersistAdapter,
          TaskQueueAPI: class extends Base {
            constructor(options) {
              super({ ...options, clock: () => 1000, rng: () => 0 })
            }
          },
          ExecutorRouter: constructorFor(() => raw)
        },
        '@vidbee/browser-capture-legacy': {
          BrowserCaptureExecutor: EmptyExecutor,
          DrmFallbackExecutor: EmptyExecutor
        },
        '@vidbee/browser-capture-legacy/onlyfans-profile': {
          OnlyFansBrowserExecutor: EmptyExecutor,
          OnlyFansProfiles: constructorFor(() => {
            trace.push(['profile', 'onlyfans'])
            return profiles.onlyfans
          })
        },
        '@vidbee/browser-capture-legacy/fansly-profile': {
          FanslyProfiles: constructorFor(() => {
            trace.push(['profile', 'fansly'])
            return profiles.fansly
          })
        },
        '@vidbee/downloader-core-legacy': {
          ...capabilities,
          YtDlpExecutor: EmptyExecutor,
          GalleryDlExecutor: EmptyExecutor,
          HostRoutingExecutor: EmptyExecutor,
          InstagramProfileInspector: constructorFor(() => {
            trace.push(['profile', 'instagram'])
            return profiles.instagram
          })
        },
        '@vidbee/downloader-core-legacy/social-media-service': capabilities,
        '@vidbee/transcription-legacy': {
          ...capabilities,
          mergeLegacyTaskQueueDb: () => f.objects.merge(f.sqlite),
          nodeBinaryName: () => 'node',
          resolveBundledNodePath: () => '/fixture/node',
          TranscriptionExecutor: EmptyExecutor
        },
        './bundled-resources-path': { resolveBundledResourcesPath: () => '/fixture/resources' },
        './transcript-host': {
          getTranscriptStore: () => ({}),
          getModelManager: () => ({ modelsDir: '/fixture/models' }),
          resolveTranscriptionWorkerScript: () => '/fixture/worker',
          resolveTranscriptionBackend: () => 'local',
          stopAutoTranscription: () => f.objects.stopAutoTranscription()
        },
        './media-transform-executor': { MediaTransformExecutor: EmptyExecutor },
        './subtitle-download-executor': { SubtitleDownloadExecutor: EmptyExecutor },
        './asr-model-executor': { AsrModelExecutor: EmptyExecutor },
        './download-power-save': capabilities
      },
      revision
    )
  }
  return {
    ...f,
    host,
    trace,
    profiles,
    published,
    close: async () => {
      await host.stopDesktopTaskQueue().catch(() => {})
      await host.dispose?.()
      await f.close()
    }
  }
}

test('F5 complete host acquisition start retry stop caps and getter traces match git base', async () => {
  const capabilities = await frozenCapabilities(),
    Base = await base()
  for (const failLoad of [false, true]) {
    const run = async (strict) => {
      const f = await fullHostPair(strict, capabilities, Base)
      try {
        const h = f.host
        f.trace.push(['initial', h.isDesktopTaskQueuePersistent(), h.getDesktopTaskQueueDbPath()])
        const q = h.getDesktopTaskQueue()
        expect(h.getDesktopTaskQueue()).toBe(q)
        expect(f.published).toEqual([q])
        expect(h.getDesktopOnlyFansProfiles()).toBe(f.profiles.onlyfans)
        expect(h.getDesktopFanslyProfiles()).toBe(f.profiles.fansly)
        expect(h.getDesktopInstagramProfileInspector()).toBe(f.profiles.instagram)
        f.trace.push([
          'getters',
          h.isDesktopTaskQueuePersistent(),
          h.getDesktopTaskQueueDbPath(),
          h.resolveDesktopDownloadDir()
        ])
        h.applyDesktopQueueConcurrency()
        for (const name of ['setMaxPerGroup']) {
          const method = q[name]
          q[name] = function (...args) {
            f.trace.push(['cap', ...args])
            return method.apply(this, args)
          }
        }
        const prepare = f.sqlite.prepare.bind(f.sqlite)
        const failure = new Error('load')
        let broken = failLoad
        f.sqlite.prepare = (sql) => {
          if (broken && sql.includes('SELECT tasks.*')) {
            throw failure
          }
          return prepare(sql)
        }
        await turns(() => h.startDesktopTaskQueue(), f.trace)
        broken = false
        await turns(() => h.startDesktopTaskQueue(), f.trace)
        await turns(() => h.stopDesktopTaskQueue(), f.trace)
        expect(h.getDesktopTaskQueue()).toBe(q)
        await turns(() => h.stopDesktopInstagramProfileMappings(), f.trace)
        return f.trace
      } finally {
        await f.close()
      }
    }
    const actual = await run(true),
      expected = await run(false)
    writeFileSync(
      resolve(scratch, 'host-traces.txt'),
      (await import('node:util')).inspect({ actual, expected }, { depth: 10, maxArrayLength: null })
    )
    expect(actual).toEqual(expected)
  }
}, 30_000)

test('F5 runtime is lazy and warms once across all host consumers', async () => {
  const make = vi.mocked(ManagedRuntime.make)
  const original = fixture()
  make.mockClear()
  const f = await compositionFixture({ fixture: original })
  try {
    expect(make.mock.calls).toHaveLength(0)
    f.host.isDesktopTaskQueuePersistent()
    f.host.getDesktopTaskQueueDbPath()
    expect(make.mock.calls).toHaveLength(0)
    f.host.resolveDesktopDownloadDir()
    const warmed = make.mock.calls.length
    expect(warmed).toBe(1)
    const q = f.host.getDesktopTaskQueue()
    const acquired = make.mock.calls.length
    expect(acquired).toBe(2) // queue host, and the database owner's borrowed client
    f.host.getDesktopOnlyFansProfiles()
    f.host.getDesktopFanslyProfiles()
    expect(f.host.getDesktopTaskQueue()).toBe(q)
    await f.host.startDesktopTaskQueue()
    await f.host.stopDesktopTaskQueue()
    expect(make.mock.calls).toHaveLength(acquired)
  } finally {
    await f.close()
    make.mockClear()
  }
})

test('F5 pragma order retains the one swallowed boundary under every pragma failure', async () => {
  const FrozenAdapter = (await base(true)).SqlitePersistAdapter
  for (const failed of [-1, 0, 1, 2]) {
    const run = async (strict) => {
      const trace = [],
        f = fixture()
      const pragma = f.sqlite.pragma.bind(f.sqlite)
      f.sqlite.pragma = (value) => {
        trace.push(value)
        if (trace.length - 1 === failed) {
          throw Object.create(null)
        }
        return pragma(value)
      }
      try {
        if (strict) {
          f.owner.getDesktopTaskQueue()
        } else {
          f.sqlite.exec(TASK_QUEUE_DDL_V1)
          const adapter = new FrozenAdapter({ db: f.sqlite, ownsConnection: false })
          expect(adapter.loadAllTasks).toBeTypeOf('function')
        }
        expect(f.sqlite.open).toBe(true)
        return trace
      } finally {
        await f.close()
      }
    }
    expect(await run(true)).toEqual(await run(false))
  }
})

test('F5 warning forwards full arguments receiver and original acquisition error', async () => {
  const capabilities = await frozenCapabilities(),
    Base = await base()
  const sentinel = Object.create(null)
  const run = async (strict) => {
    const f = await fullHostPair(strict, capabilities, Base, (f) => {
      f.objects.database = () => {
        throw sentinel
      }
    })
    try {
      f.host.getDesktopTaskQueue()
      expect(f.trace.find((e) => e[0] === 'warn')[2][1]).toBe(sentinel)
      return f.trace
    } finally {
      await f.close()
    }
  }
  expect(await run(true)).toEqual(await run(false))
})

test('F5 conversion cap admits one held conversion and releases in base order', async () => {
  const Base = await base(),
    capabilities = await frozenCapabilities()
  const run = async (strict) => {
    const f = await fullHostPair(strict, capabilities, Base)
    const calls = []
    try {
      const q = f.host.getDesktopTaskQueue()
      await q.start()
      // The conversion executor is an external provider; hold both attempts until cancellation.
      const starts = []
      const subscription = q.on('transition', (e) => {
        calls.push([e.taskId, e.to])
        if (e.to === 'running') {
          starts.push(e.taskId)
        }
      })
      await q.add({
        id: 'one',
        kind: 'conversion',
        groupKey: 'conversion',
        input: { kind: 'conversion', url: '/fixture/one' }
      })
      await q.add({
        id: 'two',
        kind: 'conversion',
        groupKey: 'conversion',
        input: { kind: 'conversion', url: '/fixture/two' }
      })
      await settle()
      expect(starts).toEqual(['one'])
      await q.cancel('one')
      await settle()
      expect(starts).toEqual(['one', 'two'])
      subscription()
      return { calls, rows: q.list() }
    } finally {
      await f.close()
    }
  }
  expect(await run(true)).toEqual(await run(false))
})

test('F5 default timer policy arms unreferenced 15000ms idle timer and cancels it on stop', async () => {
  const Base = await base(),
    capabilities = await frozenCapabilities()
  const run = async (strict) => {
    const armed = [],
      cancelled = []
    const realSet = globalThis.setTimeout,
      realClear = globalThis.clearTimeout
    globalThis.setTimeout = (callback, delay, ...args) => {
      const timer = realSet(callback, delay, ...args)
      if (delay === 15_000 || delay === 30_000) {
        const item = { delay, unref: false }
        armed.push(item)
        const unref = timer.unref.bind(timer)
        timer.unref = () => {
          item.unref = true
          return unref()
        }
        timer.__idleObservation = item
      }
      return timer
    }
    globalThis.clearTimeout = (timer) => {
      if (timer?.__idleObservation) {
        cancelled.push(timer.__idleObservation)
      }
      return realClear(timer)
    }
    const f = await fullHostPair(strict, capabilities, Base)
    try {
      await f.host.startDesktopTaskQueue()
      await f.host.stopDesktopTaskQueue()
      expect(armed).toEqual([{ delay: 15_000, unref: true }])
      expect(cancelled).toEqual(armed)
      return { armed, cancelled }
    } finally {
      await f.close()
      globalThis.setTimeout = realSet
      globalThis.clearTimeout = realClear
    }
  }
  expect(await run(true)).toEqual(await run(false))
})

test('F1 every cap call keeps synchronous errors and leaves rejected Promises detached', async () => {
  const Base = await base(),
    capabilities = await frozenCapabilities()
  const sentinel = new Error('cap call')
  for (const failing of [0, 1, 2, 3, 4]) {
    for (const detached of [false, true]) {
      const run = async (strict) => {
        const f = await fullHostPair(strict, capabilities, Base)
        const calls = [],
          adopted = []
        try {
          const q = f.host.getDesktopTaskQueue()
          let position = 0
          for (const method of [
            'setMaxPerGroup',
            'setMaxConcurrency',
            'setMaxConcurrentDownloads'
          ]) {
            q[method] = (...args) => {
              const index = position++
              calls.push([method, args])
              if (index === failing) {
                if (!detached) {
                  throw sentinel
                }
                const p = Promise.reject(sentinel)
                Promise.prototype.then.call(p, undefined, () => {})
                Object.defineProperty(p, 'then', {
                  value: (...args) => {
                    adopted.push(index)
                    return Promise.prototype.then.apply(p, args)
                  }
                })
                return p
              }
              return Promise.resolve()
            }
          }
          const outcome = capture(() => f.host.applyDesktopQueueConcurrency())
          await Promise.resolve()
          if (detached) {
            expect(outcome).toEqual({ value: undefined })
            expect(adopted).toEqual([])
          } else {
            expect(outcome.error).toBe(sentinel)
          }
          return { outcome, calls, adopted }
        } finally {
          await f.close()
        }
      }
      expect(await run(true)).toEqual(await run(false))
    }
  }
})

test('F2 profile rejection and every executor and process boundary keep hostile originals', async () => {
  const { queueExecutorRouter } = await import('../src/main/legacy/queue-host-ports.ts')
  const { DesktopQueueRouter } = await import('../src/main/lib/DesktopQueueHost.model.ts')
  const getters = Object.create(null)
  for (const key of ['message', '_tag', 'legacyMessage', 'original', 'cause']) {
    Object.defineProperty(getters, key, {
      get() {
        throw new Error(`read ${key}`)
      }
    })
  }
  const sentinels = [
    Object.create(null),
    getters,
    {
      toString() {
        throw new Error('coercion')
      },
      [Symbol.toPrimitive]() {
        throw new Error('primitive')
      }
    },
    Symbol('executor'),
    undefined
  ]
  for (const sentinel of sentinels) {
    for (const boundary of ['run', 'cancel', 'pause', 'kill']) {
      const ports = queueExecutorRouter(
        () => ({
          run() {
            if (boundary === 'run') {
              throw sentinel
            }
            return {
              cancel: () => Promise.reject(sentinel),
              pause: () => {
                throw sentinel
              }
            }
          }
        }),
        Effect.runSync
      )
      const effect = DesktopQueueRouter.use((router) =>
        Effect.gen(function* () {
          const executor = yield* router.acquire
          const execution = yield* executor.run(
            { taskId: 'task', attemptId: 'attempt', input: { kind: 'video', url: 'x' } },
            { emit: () => Effect.void }
          )
          if (boundary === 'cancel') {
            yield* execution.cancel(37)
          }
          if (boundary === 'pause') {
            yield* execution.pause
          }
        })
      )
      const exit =
        boundary === 'kill'
          ? await Effect.runPromiseExit(
              ProcessControl.use((control) => control.kill(1, 'SIGKILL')).pipe(
                Effect.provide(
                  queueProcessPorts(undefined, () => {
                    throw sentinel
                  })
                )
              )
            )
          : await Effect.runPromiseExit(effect.pipe(Effect.provide(ports)))
      expect(Exit.isFailure(exit)).toBe(true)
      expect(exit.cause.reasons[0].error.original).toBe(sentinel)
    }
    for (const name of ['onlyFans', 'fansly', 'instagram']) {
      const original = { stop: () => Promise.reject(sentinel) }
      const f = await compositionFixture({ [name]: () => original })
      try {
        const getter =
          name === 'onlyFans'
            ? 'getDesktopOnlyFansProfiles'
            : name === 'fansly'
              ? 'getDesktopFanslyProfiles'
              : 'getDesktopInstagramProfileInspector'
        f.host[getter]()
        const result = await f.host.stopDesktopInstagramProfileMappings().then(
          () => ({ success: true }),
          (error) => ({ error })
        )
        expect('error' in result).toBe(true)
        expect(result.error).toBe(sentinel)
      } finally {
        await f.close()
      }
    }
  }
})

test('F5 host acquisition retry and lifecycle and logger failures preserve complete traces', async () => {
  const Base = await base(),
    capabilities = await frozenCapabilities()
  const sentinel = Object.create(null)
  for (const boundary of ['acquire', 'info', 'fallback-info', 'stop']) {
    const run = async (strict) => {
      let broken = true
      const f = await fullHostPair(strict, capabilities, Base, (f, trace) => {
        const get = f.objects.settings.get
        f.objects.settings.get = (key) => {
          if (broken && boundary === 'acquire' && key === 'maxConcurrentDownloads') {
            throw sentinel
          }
          return get(key)
        }
        const info = f.objects.logger.info
        f.objects.logger.info = function (...args) {
          if (boundary === 'info' || boundary === 'fallback-info') {
            trace.push(['info-attempt', args])
            if (args[0].includes('persisted tasks') || boundary === 'fallback-info') {
              throw sentinel
            }
          }
          return info.apply(this, args)
        }
        f.objects.stopAutoTranscription = () => {
          trace.push(['auto-stop'])
          if (boundary === 'stop') {
            throw sentinel
          }
        }
      })
      try {
        await turns(() => f.host.startDesktopTaskQueue(), f.trace)
        broken = false
        if (boundary === 'acquire') {
          await turns(() => f.host.startDesktopTaskQueue(), f.trace)
        }
        await turns(() => f.host.stopDesktopTaskQueue(), f.trace)
        return f.trace
      } finally {
        await f.close()
      }
    }
    expect(await run(true)).toEqual(await run(false))
  }
})

test('F6 SQLite clock is fixed at I/O for complete progress rows on both owners', async () => {
  const FrozenAdapter = (await base(true)).SqlitePersistAdapter
  const run = async (strict) => {
    const f = fixture()
    f.sqlite.exec(TASK_QUEUE_DDL_V1)
    const legacy = new FrozenAdapter({ db: f.sqlite, ownsConnection: false })
    try {
      await legacy.insertTask(row('clock'))
      const progress = { ...row('clock').progress, ticks: 2 }
      if (strict) {
        await Effect.runPromise(
          TaskPersistence.use((p) => p.upsertProgress('clock', progress)).pipe(
            Effect.provide(persistenceForHandle(f.sqlite))
          )
        )
      } else {
        await legacy.upsertProgress('clock', progress)
      }
      const rows = await legacy.loadAllTasks()
      expect(rows[0].updatedAt).toBe(1000)
      return rows
    } finally {
      await f.close()
    }
  }
  expect(await run(true)).toEqual(await run(false))
})

test('F5 acquisition callbacks and startup logger reenter the same published owner', async () => {
  const Base = await base(),
    capabilities = await frozenCapabilities()
  const run = async (strict) => {
    let host, queue, starting, reentered
    let reads = 0
    const f = await fullHostPair(strict, capabilities, Base, (f, trace) => {
      const get = f.objects.settings.get
      f.objects.settings.get = (key) => {
        const value = get(key)
        if (key === 'maxConcurrentDownloads' && ++reads === 2) {
          reentered = host.getDesktopTaskQueue()
          trace.push([
            'cap-reentry',
            host.isDesktopTaskQueuePersistent(),
            host.getDesktopTaskQueueDbPath()
          ])
        }
        return value
      }
      const info = f.objects.logger.info
      f.objects.logger.info = function (...args) {
        trace.push([
          'start-reentry',
          host.getDesktopTaskQueue() === queue,
          host.startDesktopTaskQueue() === starting
        ])
        return info.apply(this, args)
      }
    })
    host = f.host
    try {
      queue = host.getDesktopTaskQueue()
      expect(reentered).toBe(queue)
      starting = host.startDesktopTaskQueue()
      await turns(() => starting, f.trace)
      await turns(() => host.stopDesktopTaskQueue(), f.trace)
      expect(f.published).toEqual([queue])
      return f.trace
    } finally {
      await f.close()
    }
  }
  expect(await run(true)).toEqual(await run(false))
})

test('F2 all synchronous getter failures match the git host by identity', async () => {
  const sentinel = Object.create(null)
  const fail = () => {
    throw sentinel
  }
  for (const name of [
    'getDesktopOnlyFansProfiles',
    'getDesktopFanslyProfiles',
    'getDesktopInstagramProfileInspector',
    'resolveDesktopDownloadDir'
  ]) {
    const f = await compositionFixture({
      onlyFans: fail,
      fansly: fail,
      instagram: fail,
      configure: (objects) => {
        objects.settings.get = fail
      }
    })
    const old = baseHost(f.objects, {
      '@vidbee/browser-capture-legacy/onlyfans-profile': { OnlyFansProfiles: constructorFor(fail) },
      '@vidbee/browser-capture-legacy/fansly-profile': { FanslyProfiles: constructorFor(fail) },
      '@vidbee/downloader-core-legacy': { InstagramProfileInspector: constructorFor(fail) }
    })
    try {
      expect(capture(() => old[name]()).error).toBe(sentinel)
      expect(capture(() => f.host[name]()).error).toBe(sentinel)
    } finally {
      await f.close()
    }
  }
})

test('F3 low-level compatibility host retains all three absent profile awaits', async () => {
  const run = async (strict) => {
    const f = fixture()
    try {
      return await turns(
        () => (strict ? f.owner : baseHost(f.objects)).stopDesktopInstagramProfileMappings(),
        []
      )
    } finally {
      await f.close()
    }
  }
  expect(await run(true)).toEqual(await run(false))
})

test('I1x failed power cleanup retains the guard for stop retry like base', async () => {
  const Base = await base(),
    capabilities = await frozenCapabilities(),
    sentinel = { code: 'BLOCKER_STOP' }
  const run = async (strict) => {
    let held = false,
      fail = true
    const f = await fullHostPair(strict, capabilities, Base, (f, trace) => {
      f.objects.blocker.start = (type) => {
        held = true
        trace.push(['blocker-start', type])
        return 7
      }
      f.objects.blocker.isStarted = (id) => {
        trace.push(['blocker-is-started', id])
        return held
      }
      f.objects.blocker.stop = (id) => {
        trace.push(['blocker-stop', id])
        if (fail) {
          fail = false
          throw sentinel
        }
        held = false
        return true
      }
    })
    try {
      await f.host.startDesktopTaskQueue()
      const q = f.host.getDesktopTaskQueue()
      await q.add({ id: 'held-blocker', input: { kind: 'video', url: 'https://x.com/a' } })
      await settle()
      expect(held).toBe(true)
      const first = await f.host.stopDesktopTaskQueue().then(
        () => ({ value: true }),
        (error) => ({ error })
      )
      expect(first.error).toBe(sentinel)
      await f.host.stopDesktopTaskQueue()
      expect(held).toBe(false)
      expect(f.trace.filter((event) => event[0] === 'blocker-stop')).toHaveLength(2)
      return { held, trace: f.trace }
    } finally {
      await f.close()
    }
  }
  const actual = await run(true),
    expected = await run(false)
  expect(actual).toEqual(expected)
})

test('I1x awaited restoration phases through final settlement match base', async () => {
  const Base = await base(),
    capabilities = await frozenCapabilities()
  const run = async (strict) => {
    const f = await fullHostPair(strict, capabilities, Base),
      trace = []
    let settled = false
    const observations = []
    const seed = (label, final = false) => {
      observations.push(
        new Promise((resolve) => {
          let turn = 0
          const mark = () => {
            trace.push([label, turn++])
            // The final phase continues until the host actually settles. Earlier
            // phases get fresh markers, independent of time spent acquiring I/O.
            if (turn < 30 || (final && !settled)) {
              queueMicrotask(mark)
            } else {
              resolve()
            }
          }
          queueMicrotask(mark)
        })
      )
    }
    try {
      const q = f.host.getDesktopTaskQueue(),
        set = q.setMaxPerGroup
      q.setMaxPerGroup = function (group, n) {
        seed(group, group === 'fansly-browser')
        return set.call(this, group, n)
      }
      const p = f.host.startDesktopTaskQueue()
      p.then(
        () => {
          settled = true
          trace.push('settled')
        },
        (error) => {
          settled = true
          trace.push(['rejected', error])
        }
      )
      await p
      await Promise.all(observations)
      expect(trace).toContain('settled')
      expect(trace.some((event) => event[0] === 'fansly-browser')).toBe(true)
      return trace
    } finally {
      await f.close()
    }
  }
  expect(await run(true)).toEqual(await run(false))
})

test('I1x low-level optional profile stops preserve each base await and rejection identity', async () => {
  const { MainFailure } = await import('../src/main/lib/MainFailure.errors.ts')
  for (const mask of [0, 1, 2, 3, 4, 5, 6, 7]) {
    const present = [mask % 2 === 1, Math.floor(mask / 2) % 2 === 1, mask >= 4]
    for (const mode of ['sync', 'promise', 'thenable', 'reject', 'throw']) {
      for (const failure of [0, 1, 2]) {
        const sentinel = Object.create(null)
        const run = async (strict) => {
          const trace = []
          const profiles = ['instagram', 'onlyfans', 'fansly'].map((name, index) => ({
            stop() {
              trace.push(['stop', name, this === profiles[index]])
              if (mode === 'throw' && failure === index) {
                throw sentinel
              }
              if (mode === 'sync') {
                return undefined
              }
              if (mode === 'thenable') {
                return Object.defineProperty({}, 'then', {
                  value(resolve) {
                    trace.push(['then', name])
                    resolve()
                  }
                })
              }
              return mode === 'reject' && failure === index
                ? Promise.reject(sentinel)
                : Promise.resolve()
            }
          }))
          const adapt = (index) => ({
            stop: Effect.suspend(() => {
              let result
              try {
                result = profiles[index].stop()
              } catch (original) {
                return Effect.fail(
                  MainFailure.make({
                    operation: 'profile.stop',
                    original,
                    legacyMessage: 'profile stop failed'
                  })
                )
              }
              return result === undefined
                ? Effect.void
                : Effect.tryPromise({
                    try: () => Promise.resolve(result),
                    catch: (original) =>
                      MainFailure.make({
                        operation: 'profile.stop',
                        original,
                        legacyMessage: 'profile stop failed'
                      })
                  })
            })
          })
          const f = fixture({
            profiles: {
              rawStops: {
                instagram: () => (present[0] ? profiles[0] : undefined),
                onlyFans: () => (present[1] ? profiles[1] : undefined),
                fansly: () => (present[2] ? profiles[2] : undefined)
              },
              instagram: Effect.sync(() => adapt(0)),
              onlyFans: Effect.sync(() => adapt(1)),
              fansly: Effect.sync(() => adapt(2))
            }
          })
          const old = baseHost(f.objects, {
            '@vidbee/browser-capture-legacy/onlyfans-profile': {
              OnlyFansProfiles: constructorFor(() => profiles[1])
            },
            '@vidbee/browser-capture-legacy/fansly-profile': {
              FanslyProfiles: constructorFor(() => profiles[2])
            },
            '@vidbee/downloader-core-legacy': {
              InstagramProfileInspector: constructorFor(() => profiles[0])
            }
          })
          const host = strict ? f.owner : old
          try {
            if (present[0]) {
              host.getDesktopInstagramProfileInspector()
            }
            if (present[1]) {
              host.getDesktopOnlyFansProfiles()
            }
            if (present[2]) {
              host.getDesktopFanslyProfiles()
            }
            const result = await turns(() => host.stopDesktopInstagramProfileMappings(), trace)
            const rejection = trace.find((entry) => Array.isArray(entry) && entry[0] === 'rejected')
            if ((mode === 'throw' || mode === 'reject') && present[failure]) {
              expect(rejection?.[1]).toBe(sentinel)
            }
            return result
          } finally {
            await f.close()
          }
        }
        expect(await run(true), `mask=${mask}, mode=${mode}, failure=${failure}`).toEqual(
          await run(false)
        )
      }
    }
  }
}, 30_000)

test('I1y compatibility executed spans are inherited from git shipping 055ec782', async () => {
  const revision = '055ec782'
  const capabilities = await frozenCapabilities(revision),
    Base = await base(false, revision)
  const Tracer = await import('effect/Tracer')
  const nativeSpan = Tracer.nativeTracer.span
  const run = async (strict) => {
    const spans = []
    let f
    Tracer.nativeTracer.span = function (options) {
      spans.push(options.name)
      return nativeSpan.call(this, options)
    }
    try {
      f = await fullHostPair(strict, capabilities, Base, () => {}, revision)
      await f.host.startDesktopTaskQueue()
      await f.host
        .getDesktopTaskQueue()
        .add({ id: 'traced-active', input: { kind: 'video', url: 'https://x.com/a' } })
      await settle()
      expect(
        f.host
          .getDesktopTaskQueue()
          .list({})
          .tasks.some((task) => task.id === 'traced-active' && task.status === 'running')
      ).toBe(true)
      await f.host.stopDesktopTaskQueue()
      await f.close()
      f = undefined
      return spans
    } finally {
      if (f) {
        await f.close()
      }
      Tracer.nativeTracer.span = nativeSpan
    }
  }
  const shipping = await run(false)
  const compatibility = await run(true)
  expect(shipping.length).toBeGreaterThan(0)
  expect(compatibility.length).toBeGreaterThan(0)
  for (const name of compatibility) {
    expect(shipping).toContain(name)
  }
  const positiveControl = []
  Tracer.nativeTracer.span = function (options) {
    positiveControl.push(options.name)
    return nativeSpan.call(this, options)
  }
  try {
    await Effect.runPromise(Effect.fn('I1y.newSpan')(() => Effect.void)())
    expect(positiveControl).toEqual(['I1y.newSpan'])
    expect(shipping).not.toContain(positiveControl[0])
  } finally {
    Tracer.nativeTracer.span = nativeSpan
  }
})

test('I1x SQLite clock replaces only the original two-argument seconds expression', async () => {
  const f = fixture(),
    native = new Database(':memory:')
  try {
    expect(f.sqlite.prepare("SELECT strftime('%s', 'now') AS value").get()).toEqual({ value: '1' })
    for (const expression of [
      "strftime('%Y', 'now')",
      "strftime('%s', '2000-01-01')",
      "strftime('%s', 'now', 'start of year')",
      "strftime('%Y')"
    ]) {
      expect(f.sqlite.prepare(`SELECT ${expression} AS value`).get()).toEqual(
        native.prepare(`SELECT ${expression} AS value`).get()
      )
    }
  } finally {
    native.close()
    await f.close()
  }
})

test('I1y 96 direct PromiseLike adapter shapes', async () => {
  const { MainFailure } = await import('../src/main/lib/MainFailure.errors.ts')
  const results = [],
    mismatches = []
  for (const mask of [0, 1, 2, 3, 4, 5, 6, 7]) {
    const present = [mask % 2 === 1, Math.floor(mask / 2) % 2 === 1, mask >= 4]
    for (const mode of ['thenable', 'thenThrow', 'getterThrow', 'nestedThenable']) {
      for (const failure of [0, 1, 2]) {
        const sentinel = Object.create(null)
        const run = async (strict) => {
          const trace = []
          const profiles = ['instagram', 'onlyfans', 'fansly'].map((name, index) => ({
            stop() {
              trace.push(['stop', name, this === profiles[index]])
              if (mode === 'throw' && failure === index) {
                throw sentinel
              }
              if (mode === 'syncValue') {
                return 17
              }
              if (mode === 'syncNull') {
                return null
              }
              if (mode === 'pending' || mode === 'pendingReject') {
                return new Promise((resolve, reject) => {
                  let n = 0
                  const next = () => {
                    trace.push(['pending', name, n])
                    if (n++ < 7) {
                      queueMicrotask(next)
                    } else if (mode === 'pendingReject' && failure === index) {
                      reject(sentinel)
                    } else {
                      resolve()
                    }
                  }
                  queueMicrotask(next)
                })
              }
              if (mode === 'getterThrow') {
                return Object.defineProperty({}, 'then', {
                  get() {
                    trace.push(['getter', name])
                    if (failure === index) {
                      throw sentinel
                    }
                    return (resolve) => resolve()
                  }
                })
              }
              if (mode === 'noncallableThen') {
                return Object.defineProperty({}, 'then', { value: 17 })
              }
              if (mode === 'nestedThenable') {
                return Object.defineProperty({}, 'then', {
                  value(resolve) {
                    trace.push(['outer', name])
                    resolve(
                      Object.defineProperty({}, 'then', {
                        value(resolve) {
                          trace.push(['inner', name])
                          queueMicrotask(resolve)
                        }
                      })
                    )
                  }
                })
              }
              if (mode === 'thenThrow') {
                return Object.defineProperty({}, 'then', {
                  value(resolve) {
                    trace.push(['then', name])
                    if (failure === index) {
                      throw sentinel
                    }
                    resolve()
                  }
                })
              }
              if (mode === 'resolveThenThrow') {
                return Object.defineProperty({}, 'then', {
                  value(resolve) {
                    trace.push(['then', name])
                    resolve()
                    throw sentinel
                  }
                })
              }
              if (mode === 'promiseSubclass') {
                class P extends Promise {}
                return P.resolve()
              }
              if (mode === 'sync') {
                return undefined
              }
              if (mode === 'thenable') {
                return Object.defineProperty({}, 'then', {
                  value(resolve) {
                    trace.push(['then', name])
                    resolve()
                  }
                })
              }
              return mode === 'reject' && failure === index
                ? Promise.reject(sentinel)
                : Promise.resolve()
            }
          }))
          const adapt = (index) => ({
            stop: Effect.suspend(() => {
              let result
              try {
                result = profiles[index].stop()
              } catch (original) {
                return Effect.fail(
                  MainFailure.make({
                    operation: 'profile.stop',
                    original,
                    legacyMessage: 'profile stop failed'
                  })
                )
              }
              return result === undefined
                ? Effect.void
                : Effect.tryPromise({
                    try: () => result,
                    catch: (original) =>
                      MainFailure.make({
                        operation: 'profile.stop',
                        original,
                        legacyMessage: 'profile stop failed'
                      })
                  })
            })
          })
          const f = fixture({
            profiles: {
              rawStops: {
                instagram: () => (present[0] ? profiles[0] : undefined),
                onlyFans: () => (present[1] ? profiles[1] : undefined),
                fansly: () => (present[2] ? profiles[2] : undefined)
              },
              instagram: Effect.sync(() => adapt(0)),
              onlyFans: Effect.sync(() => adapt(1)),
              fansly: Effect.sync(() => adapt(2))
            }
          })
          const old = baseHost(f.objects, {
            '@vidbee/browser-capture-legacy/onlyfans-profile': {
              OnlyFansProfiles: constructorFor(() => profiles[1])
            },
            '@vidbee/browser-capture-legacy/fansly-profile': {
              FanslyProfiles: constructorFor(() => profiles[2])
            },
            '@vidbee/downloader-core-legacy': {
              InstagramProfileInspector: constructorFor(() => profiles[0])
            }
          })
          const host = strict ? f.owner : old
          try {
            if (present[0]) {
              host.getDesktopInstagramProfileInspector()
            }
            if (present[1]) {
              host.getDesktopOnlyFansProfiles()
            }
            if (present[2]) {
              host.getDesktopFanslyProfiles()
            }
            const result = await turns(() => host.stopDesktopInstagramProfileMappings(), trace)
            const rejection = trace.find((entry) => Array.isArray(entry) && entry[0] === 'rejected')
            if (
              ['throw', 'reject', 'pendingReject', 'getterThrow', 'thenThrow'].includes(mode) &&
              present[failure]
            ) {
              expect(rejection?.[1]).toBe(sentinel)
            }
            return result
          } finally {
            await f.close()
          }
        }
        const actual = await run(true),
          expected = await run(false)
        results.push({ mask, mode, failure, actual, expected })
        try {
          expect(actual).toEqual(expected)
        } catch {
          mismatches.push({ mask, mode, failure, actual, expected })
        }
      }
    }
  }
  writeFileSync(
    resolve(scratch, 'review3-direct-promiselike.json'),
    JSON.stringify({ results, mismatches })
  )
  expect(mismatches).toEqual([])
}, 30_000)

test('I1y 360 normalized raw stop shapes', async () => {
  const { MainFailure } = await import('../src/main/lib/MainFailure.errors.ts')
  const results = [],
    mismatches = []
  for (const mask of [0, 1, 2, 3, 4, 5, 6, 7]) {
    const present = [mask % 2 === 1, Math.floor(mask / 2) % 2 === 1, mask >= 4]
    for (const mode of [
      'syncValue',
      'syncNull',
      'pending',
      'pendingReject',
      'getterThrow',
      'nestedThenable',
      'thenThrow',
      'resolveThenThrow',
      'noncallableThen',
      'promiseSubclass',
      'sync',
      'promise',
      'thenable',
      'reject',
      'throw'
    ]) {
      for (const failure of [0, 1, 2]) {
        const sentinel = Object.create(null)
        const run = async (strict) => {
          const trace = []
          const profiles = ['instagram', 'onlyfans', 'fansly'].map((name, index) => ({
            stop() {
              trace.push(['stop', name, this === profiles[index]])
              if (mode === 'throw' && failure === index) {
                throw sentinel
              }
              if (mode === 'syncValue') {
                return 17
              }
              if (mode === 'syncNull') {
                return null
              }
              if (mode === 'pending' || mode === 'pendingReject') {
                return new Promise((resolve, reject) => {
                  let n = 0
                  const next = () => {
                    trace.push(['pending', name, n])
                    if (n++ < 7) {
                      queueMicrotask(next)
                    } else if (mode === 'pendingReject' && failure === index) {
                      reject(sentinel)
                    } else {
                      resolve()
                    }
                  }
                  queueMicrotask(next)
                })
              }
              if (mode === 'getterThrow') {
                return Object.defineProperty({}, 'then', {
                  get() {
                    trace.push(['getter', name])
                    if (failure === index) {
                      throw sentinel
                    }
                    return undefined
                  }
                })
              }
              if (mode === 'noncallableThen') {
                return Object.defineProperty({}, 'then', { value: 17 })
              }
              if (mode === 'nestedThenable') {
                return Object.defineProperty({}, 'then', {
                  value(resolve) {
                    trace.push(['outer', name])
                    resolve(
                      Object.defineProperty({}, 'then', {
                        value(resolve) {
                          trace.push(['inner', name])
                          queueMicrotask(resolve)
                        }
                      })
                    )
                  }
                })
              }
              if (mode === 'thenThrow') {
                return Object.defineProperty({}, 'then', {
                  value(resolve) {
                    trace.push(['then', name])
                    if (failure === index) {
                      throw sentinel
                    }
                    resolve()
                  }
                })
              }
              if (mode === 'resolveThenThrow') {
                return Object.defineProperty({}, 'then', {
                  value(resolve) {
                    trace.push(['then', name])
                    resolve()
                    throw sentinel
                  }
                })
              }
              if (mode === 'promiseSubclass') {
                class P extends Promise {}
                return P.resolve()
              }
              if (mode === 'sync') {
                return undefined
              }
              if (mode === 'thenable') {
                return Object.defineProperty({}, 'then', {
                  value(resolve) {
                    trace.push(['then', name])
                    resolve()
                  }
                })
              }
              return mode === 'reject' && failure === index
                ? Promise.reject(sentinel)
                : Promise.resolve()
            }
          }))
          const adapt = (index) => ({
            stop: Effect.suspend(() => {
              let result
              try {
                result = profiles[index].stop()
              } catch (original) {
                return Effect.fail(
                  MainFailure.make({
                    operation: 'profile.stop',
                    original,
                    legacyMessage: 'profile stop failed'
                  })
                )
              }
              return result === undefined
                ? Effect.void
                : Effect.tryPromise({
                    try: () => Promise.resolve(result),
                    catch: (original) =>
                      MainFailure.make({
                        operation: 'profile.stop',
                        original,
                        legacyMessage: 'profile stop failed'
                      })
                  })
            })
          })
          const f = fixture({
            profiles: {
              rawStops: {
                instagram: () => (present[0] ? profiles[0] : undefined),
                onlyFans: () => (present[1] ? profiles[1] : undefined),
                fansly: () => (present[2] ? profiles[2] : undefined)
              },
              instagram: Effect.sync(() => adapt(0)),
              onlyFans: Effect.sync(() => adapt(1)),
              fansly: Effect.sync(() => adapt(2))
            }
          })
          const old = baseHost(f.objects, {
            '@vidbee/browser-capture-legacy/onlyfans-profile': {
              OnlyFansProfiles: constructorFor(() => profiles[1])
            },
            '@vidbee/browser-capture-legacy/fansly-profile': {
              FanslyProfiles: constructorFor(() => profiles[2])
            },
            '@vidbee/downloader-core-legacy': {
              InstagramProfileInspector: constructorFor(() => profiles[0])
            }
          })
          const host = strict ? f.owner : old
          try {
            if (present[0]) {
              host.getDesktopInstagramProfileInspector()
            }
            if (present[1]) {
              host.getDesktopOnlyFansProfiles()
            }
            if (present[2]) {
              host.getDesktopFanslyProfiles()
            }
            const result = await turns(() => host.stopDesktopInstagramProfileMappings(), trace)
            const rejection = trace.find((entry) => Array.isArray(entry) && entry[0] === 'rejected')
            if (
              ['throw', 'reject', 'pendingReject', 'getterThrow', 'thenThrow'].includes(mode) &&
              present[failure]
            ) {
              expect(rejection?.[1]).toBe(sentinel)
            }
            return result
          } finally {
            await f.close()
          }
        }
        const actual = await run(true),
          expected = await run(false)
        results.push({ mask, mode, failure, actual, expected })
        try {
          expect(actual).toEqual(expected)
        } catch {
          mismatches.push({ mask, mode, failure, actual, expected })
        }
      }
    }
  }
  writeFileSync(resolve(scratch, 'review3-expanded.json'), JSON.stringify({ results, mismatches }))
  expect(mismatches).toEqual([])
}, 30_000)

test('I1y named and untraced power core versus git a69c2c43', async () => {
  const Context = await import('effect/Context'),
    HashSet = await import('effect/HashSet')
  const service = await import('../src/main/lib/DesktopPowerSave.service.ts')
  const modules = {
    '@vidbee/identity/packages': await import('@vidbee/identity/packages'),
    '@vidbee/schema/LiteralKit': await import('@vidbee/schema/LiteralKit'),
    'effect/Effect': Effect,
    'effect/HashSet': HashSet,
    'effect/Layer': Layer,
    'effect/MutableHashSet': await import('effect/MutableHashSet'),
    'effect/Schema': await import('effect/Schema'),
    './DesktopPowerSave.entry.js': await import('../src/main/lib/DesktopPowerSave.entry.ts'),
    './DesktopPowerSave.service.js': service
  }
  const src = execFileSync(
    'git',
    ['show', 'a69c2c43:apps/desktop/src/main/lib/DesktopPowerSave.layer.ts'],
    { encoding: 'utf8' }
  )
  const old = { exports: {} }
  runInThisContext(
    `(function(require,module,exports){${transformSync(src, { loader: 'ts', format: 'cjs' }).code}\n})`
  )(
    (id) => {
      if (!(id in modules)) {
        throw new Error(id)
      }
      return modules[id]
    },
    old,
    old.exports
  )
  const current = await import('../src/main/lib/DesktopPowerSave.layer.ts'),
    Tracer = await import('effect/Tracer')
  const all = []
  for (const mode of ['normal', 'scan-fail', 'start-fail', 'stop-fail']) {
    const sentinel = { mode }
    const run = async (layer) => {
      const trace = [],
        spans = []
      let listener,
        held = false,
        fail = true
      const span = Tracer.nativeTracer.span
      Tracer.nativeTracer.span = function (options) {
        spans.push(options.name)
        return span.call(this, options)
      }
      try {
        const guard = await Effect.runPromise(
          Effect.scoped(
            Effect.map(Layer.build(layer), (ctx) => Context.get(ctx, service.DesktopPowerSave))
          )
        )
        const attempt = async (effect) => {
          const exit = await Effect.runPromise(Effect.exit(effect))
          if (Exit.isFailure(exit)) {
            const Cause = await import('effect/Cause')
            const error = Cause.squash(exit.cause)
            expect(error).toBe(sentinel)
            return 'failed'
          }
          return exit.value
        }
        const q = {
          list: ({ cursor, limit }) =>
            Effect.suspend(() => {
              trace.push(['list', cursor, limit])
              if (mode === 'scan-fail') {
                return Effect.fail(sentinel)
              }
              return Effect.succeed({
                tasks: cursor
                  ? [{ id: 'b', status: 'processing' }]
                  : [
                      { id: 'a', status: 'running' },
                      { id: 'z', status: 'paused' }
                    ],
                nextCursor: cursor ? null : 'next'
              })
            }),
          on: (event, fn) =>
            Effect.sync(() => {
              trace.push(['on', event])
              listener = fn
              return () => trace.push('unsubscribe')
            })
        }
        const blocker = {
          isStarted: (id) =>
            Effect.sync(() => {
              trace.push(['held', id])
              return held
            }),
          start: (type) =>
            Effect.suspend(() => {
              trace.push(['start', type])
              if (mode === 'start-fail') {
                return Effect.fail(sentinel)
              }
              held = true
              return Effect.succeed(7)
            }),
          stop: (id) =>
            Effect.suspend(() => {
              trace.push(['stop', id])
              if (mode === 'stop-fail' && fail) {
                fail = false
                return Effect.fail(sentinel)
              }
              held = false
              return Effect.succeed(true)
            })
        }
        const ids = await attempt(guard.readActive(q))
        if (ids !== 'failed') {
          expect(HashSet.size(ids)).toBe(2)
          expect(HashSet.has(ids, 'a')).toBe(true)
          expect(HashSet.has(ids, 'b')).toBe(true)
        }
        const stop = await attempt(guard.startGuard(q, blocker))
        if (typeof stop === 'function') {
          for (const [taskId, to] of [
            ['a', 'completed'],
            ['b', 'paused'],
            ['c', 'running'],
            ['c', 'running'],
            ['c', 'processing'],
            ['c', 'completed']
          ]) {
            try {
              listener({ taskId, to })
            } catch (error) {
              expect(error).toBe(sentinel)
              trace.push('caught')
            }
          }
          stop()
          stop()
        }
        return { trace, spans, held }
      } finally {
        Tracer.nativeTracer.span = span
      }
    }
    const expected = await run(old.exports.layer),
      named = await run(current.layer),
      untraced = await run(current.layerUntraced)
    expect(named).toEqual(expected)
    expect(untraced).toEqual({ ...expected, spans: [] })
    all.push({ mode, expected, named, untraced })
  }
  writeFileSync(resolve(scratch, 'review3-power.json'), JSON.stringify(all, null, 2))
})
