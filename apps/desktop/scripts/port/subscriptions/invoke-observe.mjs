import { clock, invokeHarness, retained } from './harness.mjs'
export async function observe(mutation) {
  const rows = []
  for (const method of ['list', 'resolve', 'create', 'update', 'remove', 'refresh', 'queueItem']) {
    for (const failed of [false, true]) {
      const original = Object.assign(new Error('delegated failure'), { code: 'FIXTURE' })
      const h = invokeHarness(mutation, { error: failed ? original : undefined })
      const args = {
        list: [],
        resolve: [' input '],
        create: [{ url: ' input ' }],
        update: ['sub', { title: 'Changed' }],
        remove: ['sub'],
        refresh: ['sub'],
        queueItem: ['sub', 'item']
      }[method]
      const result = await clock(
        () => h.handlers[`subscriptions.${method}`]({ sender: { id: 7 } }, ...args),
        () => h.pending.resolve()
      )
      rows.push({
        method,
        failed,
        registrations: Object.keys(h.handlers),
        args: retained(args),
        clock: result.trace,
        originalError: result.error === original,
        effects: retained(h.trace),
        logs: retained(h.errors)
      })
    }
  }
  return rows
}
