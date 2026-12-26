import { describe, expect, it } from '@effect/vitest'
import { beforeRetry } from './before-retry.mjs'

const failed = (id) => [
  { type: 'transition', taskId: id, from: null, to: 'queued' },
  { type: 'transition', taskId: id, from: 'queued', to: 'running' },
  { type: 'transition', taskId: id, from: 'running', to: 'retry-scheduled' }
]
const retried = (id) => [
  ...failed(id),
  { type: 'transition', taskId: id, from: 'retry-scheduled', to: 'queued' }
]

/** Each entry of `runs` is what one run of the case sees: its task and the events of that task. */
const start = async (runs, limit) => {
  const stream = { values: [] }
  const calls = []
  let count = 0
  const result = await beforeRetry({
    stream,
    ...(limit ? { runs: limit } : {}),
    call: (tool, args) => {
      calls.push([tool, args.id, args.action])
    },
    observe: () => {
      const { events, ...task } = runs[count]
      count += 1
      const id = `task-${count}`
      stream.values.push({ type: 'snapshot-changed', taskId: id }, ...events(id))
      return { id, task, value: count }
    }
  })
  return { value: result.value, calls }
}
const waiting = { status: 'retry-scheduled', attempt: 1 }

describe('cases that stop before the retry', () => {
  it('keeps the first run when the retry has not started', async () => {
    expect(await start([{ ...waiting, events: failed }])).toEqual({ value: 1, calls: [] })
  })

  it('runs again without a trace when the retry was faster than the poll', async () => {
    const missed = { status: 'retry-scheduled', attempt: 2, events: retried }
    expect(await start([missed, { ...waiting, events: failed }])).toEqual({
      value: 2,
      calls: [
        ['manage_task', 'task-1', 'cancel'],
        ['manage_task', 'task-1', 'remove']
      ]
    })
  })

  it('runs again when the retry began after the task was read', async () => {
    const { value, calls } = await start([
      { ...waiting, events: retried },
      { ...waiting, events: failed }
    ])
    expect(value).toBe(2)
    expect(calls).toHaveLength(2)
  })

  it('does not cancel a missed task that the case has cancelled itself', async () => {
    const { calls } = await start([
      { status: 'cancelled', attempt: 1, events: retried },
      { status: 'cancelled', attempt: 1, events: failed }
    ])
    expect(calls).toEqual([['manage_task', 'task-1', 'remove']])
  })

  it('ignores the retry of another task', async () => {
    const { value } = await start([{ ...waiting, events: () => retried('other') }])
    expect(value).toBe(1)
  })

  it('returns the last run as it is, so a build that always retries at once still fails', async () => {
    const missed = { status: 'retry-scheduled', attempt: 2, events: retried }
    const { value, calls } = await start([missed, missed, missed], 3)
    expect(value).toBe(3)
    expect(calls.map(([, id]) => id)).toEqual(['task-1', 'task-1', 'task-2', 'task-2'])
  })
})
