import assert from 'node:assert/strict'
import { test } from 'node:test'
import { TASK_QUEUE_DDL_V1 } from '@vidbee/db/task-queue'
import { TaskQueueAPI } from '@vidbee/task-queue-legacy'
import { virtualError } from '@vidbee/task-queue-legacy/classifier'
import type { ExecutorContext, ExecutorEvents } from '@vidbee/task-queue-legacy/executor'
import { MemoryPersistAdapter, SqlitePersistAdapter, type PersistAdapter } from '@vidbee/task-queue-legacy/persist'
import { EMPTY_PROGRESS, retryWasRefused } from '@vidbee/task-queue-legacy/types'
import Database from 'better-sqlite3'
import { fakeTimers, turn } from './fixtures'

type Run = { ctx: ExecutorContext; events: ExecutorEvents }
const settle = async () => {
  for (let round = 0; round < 30; round += 1) await turn()
}

/** A queue whose attempts end only when the test says so, on storage that outlives it. */
const start = async (persist: PersistAdapter) => {
  const runs: Run[] = []
  const timers = fakeTimers()
  const time = { now: 1000 }
  const queue = new TaskQueueAPI({
    persist,
    ...timers,
    idleQueueKickMs: 0,
    clock: () => time.now,
    rng: () => 0,
    filePresent: () => true,
    executor: {
      run(ctx, events) {
        runs.push({ ctx, events })
        const stop = async () => {
          events.onFinish({ ...ctx, closedAt: time.now, stdoutTail: '', stderrTail: '', result: { type: 'cancelled' } })
        }
        return { cancel: stop, pause: stop }
      }
    }
  })
  await queue.start()
  await settle()
  const last = () => {
    const run = runs.at(-1)
    assert.ok(run)
    return run
  }
  const progress = async (run = last()) => {
    run.events.onProgress({ ...run.ctx, progress: { ...EMPTY_PROGRESS, percent: 0.4, bytesDownloaded: 400, ticks: 3 }, enteredProcessing: false })
    await settle()
  }
  const fail = async (retryable = false) => {
    const { ctx, events } = last()
    time.now += 1
    events.onFinish({
      ...ctx,
      closedAt: time.now,
      stdoutTail: '',
      stderrTail: '',
      result: { type: 'error', error: virtualError(retryable ? 'network-transient' : 'not-found', 'fixture'), exitCode: 1 }
    })
    await settle()
  }
  const retry = async (...rest: Parameters<TaskQueueAPI['retryManual']> extends [string, ...infer R] ? R : never) => {
    const before = queue.get('a')
    assert.ok(before)
    time.now += 1
    await queue.retryManual('a', ...rest)
    const refused = retryWasRefused(before, queue.get('a'))
    await settle()
    return !refused
  }
  const add = async (maxAttempts: number) => {
    await queue.add({ id: 'a', input: { kind: 'video', url: 'https://example.com/a' }, maxAttempts })
    await settle()
  }
  const task = () => {
    const found = queue.get('a')
    assert.ok(found)
    return found
  }
  return { add, fail, progress, queue, retry, runs, task, timers, time }
}

const sqlite = () => {
  const db = new Database(':memory:')
  db.exec(TASK_QUEUE_DDL_V1)
  return { db, persist: () => new SqlitePersistAdapter({ db, ownsConnection: false }) }
}

test('attempts and retry cycles survive user retries and restarts', async (t) => {
  const { db, persist } = sqlite()
  t.after(() => db.close())
  const first = await start(persist())
  await first.add(3)
  assert.equal(first.task().lifetimeAttempts, 1)
  await first.fail()
  assert.equal(await first.retry(undefined, { initiator: 'user' }), true)
  assert.equal(first.task().attempt, 1)
  assert.equal(first.task().lifetimeAttempts, 2)
  await first.fail()
  await first.queue.stop()

  const second = await start(persist())
  assert.equal(second.task().lifetimeAttempts, 2)
  await second.retry(undefined, { initiator: 'mcp' })
  await second.fail()
  await second.retry()
  assert.equal(second.task().attempt, 1)
  assert.equal(second.task().lifetimeAttempts, 4)
  await second.fail()
  await second.queue.stop()

  const third = await start(persist())
  assert.equal(third.task().lifetimeAttempts, 4)
  assert.deepEqual(third.task().retryHistory, second.task().retryHistory)
  assert.equal(third.task().retryHistory?.count, 3)
  assert.deepEqual(
    third.task().retryHistory?.recent.map(({ initiator, attemptsBefore }) => [initiator, attemptsBefore]),
    [['user', 1], ['mcp', 2], ['unknown', 3]]
  )
  assert.equal(Object.hasOwn(third.task().input, 'retryHistory'), false)
  assert.deepEqual(
    db.prepare('SELECT attempt_number AS n FROM attempts ORDER BY attempt_number').all().map((row) => Object(row).n),
    [1, 2, 3, 4]
  )
  await third.queue.stop()
})

test('a migrated task retains earlier starts when its first recorded retry is reloaded', async (t) => {
  const { db, persist } = sqlite()
  t.after(() => db.close())
  const first = await start(persist())
  await first.add(3)
  await first.fail()
  await first.queue.stop()
  db.exec("DELETE FROM attempts; UPDATE tasks SET attempt = 3, input_json = json_remove(input_json, '$.lifetimeAttempts')")
  const second = await start(persist())
  assert.equal(second.task().lifetimeAttempts, 3)
  await second.retry(undefined, { initiator: 'user' })
  await second.fail()
  await second.queue.stop()
  const third = await start(persist())
  assert.equal(third.task().lifetimeAttempts, 4)
  assert.equal(third.task().retryHistory?.recent[0]?.attemptsBefore, 3)
  await third.queue.stop()
})

test('an unreadable history does not hide its task', async (t) => {
  const { db, persist } = sqlite()
  t.after(() => db.close())
  const first = await start(persist())
  await first.add(3)
  await first.fail()
  await first.retry(undefined, { initiator: 'user' })
  await first.fail()
  await first.queue.stop()
  db.prepare("UPDATE tasks SET input_json = json_set(input_json, '$.retryHistory.recent[0].initiator', 'of-a-later-build')").run()
  const second = await start(persist())
  assert.equal(second.task().status, 'failed')
  assert.equal(second.task().retryHistory, undefined)
  assert.equal(second.task().lifetimeAttempts, 2)
  await second.queue.stop()
})

for (const storage of ['memory', 'sqlite'] as const) {
  test(`${storage}: an automatic retry spends what is left and then stops, also after a restart; a user goes on`, async (t) => {
    const { db, persist } = sqlite()
    t.after(() => db.close())
    const memory = new MemoryPersistAdapter()
    const adapter = () => (storage === 'memory' ? memory : persist())
    const automatic = { initiator: 'browser-readmission', budget: 'keep' } as const
    const first = await start(adapter())
    await first.add(3)
    await first.fail()
    assert.equal(await first.retry(undefined, automatic), true)
    assert.equal(first.task().attempt, 2)
    await first.fail()
    assert.equal(await first.retry(undefined, automatic), true)
    assert.equal(first.task().attempt, 3)
    await first.fail()
    const exhausted = first.task()
    assert.equal(await first.retry(undefined, automatic), false)
    assert.deepEqual(first.task(), exhausted)
    await first.queue.stop()

    const second = await start(adapter())
    for (let map = 0; map < 5; map += 1) assert.equal(await second.retry(undefined, automatic), false)
    assert.equal(second.runs.length, 0)
    assert.equal(second.task().retryHistory?.count, 2)

    assert.equal(await second.retry(undefined, { initiator: 'user' }), true)
    assert.equal(second.task().attempt, 1)
    assert.equal(second.task().lifetimeAttempts, 4)
    await second.fail()
    assert.equal(await second.retry(undefined, automatic), true)
    assert.equal(second.task().attempt, 2)
    await second.queue.stop()
  })
}

test('only an unasked retry is marked as a re-admission, and the history keeps the latest 20 cycles', async () => {
  const kit = await start(new MemoryPersistAdapter())
  const reasons: (string | null)[] = []
  kit.queue.subscribe((event) => {
    if (event.type === 'transition' && event.to === 'queued') reasons.push(event.reason)
  })
  await kit.add(3)
  reasons.length = 0
  await kit.fail()
  await kit.retry(undefined, { initiator: 'browser-readmission', budget: 'keep' })
  await kit.fail()
  await kit.retry(undefined, { initiator: 'user' })
  assert.deepEqual(reasons, ['readmission', 'manual'])
  for (let cycle = 0; cycle < 23; cycle += 1) {
    await kit.fail()
    await kit.retry(undefined, { initiator: 'agent' })
  }
  const history = kit.task().retryHistory
  assert.equal(history?.count, 25)
  assert.equal(history?.recent.length, 20)
  assert.equal(history?.recent.at(-1)?.attemptsBefore, 25)
  assert.equal(kit.task().lifetimeAttempts, 26)
  await kit.queue.stop()
})

test('a new attempt starts without the progress of the one before', async () => {
  const kit = await start(new MemoryPersistAdapter())
  await kit.add(3)
  await kit.progress()
  assert.equal(kit.task().progress.percent, 0.4)
  await kit.fail(true)
  assert.equal(kit.task().status, 'retry-scheduled')
  // A run that was stopped can still report. It must not fill the bar of a task that waits.
  const late = kit.runs[0]
  const waiting = kit.task().progress
  await kit.progress(late)
  assert.deepEqual(kit.task().progress, waiting)
  kit.time.now += 10_000_000
  for (let fired = 0; kit.runs.length < 2 && kit.timers.pending.size > 0 && fired < 10; fired += 1) {
    kit.timers.fire()
    await settle()
  }
  assert.equal(kit.task().status, 'running')
  assert.equal(kit.task().attempt, 2)
  assert.deepEqual(kit.task().progress, EMPTY_PROGRESS)

  await kit.progress()
  await kit.fail()
  assert.equal(kit.task().progress.percent, 0.4)
  await kit.retry(undefined, { initiator: 'user' })
  assert.deepEqual(kit.task().progress, EMPTY_PROGRESS)

  await kit.progress()
  await kit.queue.cancel('a')
  await settle()
  await kit.retry(undefined, { initiator: 'user' })
  assert.deepEqual(kit.task().progress, EMPTY_PROGRESS)
  await kit.queue.stop()
})

test('a pause keeps the progress and the attempt budget; a pause between attempts drops the old progress', async () => {
  const kit = await start(new MemoryPersistAdapter())
  await kit.add(3)
  await kit.progress()
  await kit.queue.pause('a')
  await settle()
  assert.equal(kit.task().status, 'paused')
  assert.equal(kit.task().progress.percent, 0.4)
  await kit.queue.resume('a')
  assert.equal(kit.task().progress.percent, 0.4)
  await settle()
  assert.equal(kit.task().attempt, 1)
  assert.equal(kit.task().retryHistory, undefined)

  await kit.fail(true)
  await kit.queue.pause('a')
  assert.equal(kit.task().status, 'paused')
  await kit.queue.resume('a')
  assert.deepEqual(kit.task().progress, EMPTY_PROGRESS)
  await kit.queue.stop()
})
