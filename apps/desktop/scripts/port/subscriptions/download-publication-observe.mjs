import assert from 'node:assert/strict'
import { main, retained, sourceLoader, transformer } from './harness.mjs'
export async function observe(mutation) {
  const handlers = {},
    trace = [],
    timers = []
  let active = 'first'
  const load = sourceLoader({
    'publication-fixture': {
      downloadEngine: {
        on: (name, fn) => {
          handlers[name] = fn
        }
      },
      sendToRenderer: (channel, ...args) => {
        if (active) {
          trace.push([active, channel, ...args])
        }
      }
    },
    'coalescer-clock': {
      setTimeout: (fn, ms) => {
        timers.push({ fn, ms, live: true })
        return timers.length
      },
      clearTimeout: (id) => {
        if (timers[id - 1]) {
          timers[id - 1].live = false
        }
      }
    },
    $transform: (source, file) => {
      const text = transformer(mutation)(source, file)
      if (file === `${main}lib/ipc-coalescer.ts`) {
        return `import {setTimeout,clearTimeout} from 'coalescer-clock';\n${text}`
      }
      if (file !== `${main}index.ts`) {
        return text
      }
      const start = text.indexOf('const progressIpc = '),
        end = text.indexOf('\nconst createDownloadId', start)
      assert(start >= 0 && end > start, 'Download publication adapter needs updating')
      return `import {downloadEngine,sendToRenderer} from 'publication-fixture';\nimport {createKeyedCoalescer,PROGRESS_IPC_INTERVAL_MS,LOG_IPC_INTERVAL_MS} from './lib/ipc-coalescer';\n${text.slice(start, end)}\nexport {setupDownloadEvents};`
    }
  })
  load(`${main}index.ts`).setupDownloadEvents()
  const emit = (name, ...args) => handlers[`download-${name}`](...args)
  const snapshots = []
  for (const terminal of ['completed', 'error', 'cancelled', 'removed']) {
    emit('queued', { id: terminal })
    emit('started', terminal)
    emit('updated', terminal, { status: 'running' })
    emit('progress', terminal, { percent: 1 })
    emit('progress', terminal, { percent: 2 })
    emit('log', terminal, 'first\n')
    emit('log', terminal, 'second\n')
    snapshots.push({
      terminal,
      pending: retained(trace),
      intervals: timers.slice(-2).map((t) => t.ms)
    })
    active = 'second'
    emit(terminal, terminal, new Error('download failed'))
    active = 'first'
  }
  emit('progress', 'timer', { percent: 3 })
  emit('log', 'timer', 'timer log')
  const tick = timers.filter((t) => t.live)
  for (const t of tick) {
    t.fn()
  }
  emit('progress', 'stale', { percent: 4 })
  emit('log', 'stale', 'drop')
  emit('queued', { id: 'stale' })
  for (const t of timers.filter((t) => t.live)) {
    t.fn()
  }
  active = null
  emit('updated', 'absent', { status: 'queued' })
  return { snapshots, complete: retained(trace) }
}
