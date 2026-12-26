/**
 * The app waits a random 0 to 3999 ms before it tries a failed download again. A delay shorter than
 * one poll hides the state that the case is about. The case then runs again with a new task and so
 * with a new delay. The missed task is removed, because later cases list and count all tasks.
 *
 * The last run counts as it is. A build that never waits before a retry still fails the comparison.
 */
export async function beforeRetry({ observe, call, stream, runs = 5 }) {
  for (let run = 1; ; run += 1) {
    const observed = await observe()
    const { id, task } = observed
    const retried =
      task.attempt > 1 ||
      stream.values.some(
        (event) =>
          event.type === 'transition' &&
          event.taskId === id &&
          event.from === 'retry-scheduled' &&
          event.to === 'queued'
      )
    if (!retried || run === runs) {
      return observed
    }
    if (task.status !== 'cancelled') {
      await call('manage_task', { id, action: 'cancel' })
    }
    await call('manage_task', { id, action: 'remove' })
  }
}
