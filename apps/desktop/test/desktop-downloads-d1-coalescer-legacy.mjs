import { strict as assert } from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath, pathToFileURL } from 'node:url'

const bundle = () => {
  const source = execFileSync(
    'git',
    ['show', 'f28d553c:apps/desktop/src/main/lib/ipc-coalescer.ts'],
    {
      encoding: 'utf8'
    }
  )
  const dir = mkdtempSync(join(tmpdir(), 'd1-coalescer-legacy-'))
  const target = join(dir, 'ipc-coalescer.ts')
  writeFileSync(target, source)
  return target
}

const installFakeTimers = () => {
  const queue = new Map()
  let now = 0
  let nextId = 1
  const origSetTimeout = globalThis.setTimeout
  const origClearTimeout = globalThis.clearTimeout
  globalThis.setTimeout = (fn, delay) => {
    const id = nextId++
    queue.set(id, { runAt: now + delay, fn })
    return id
  }
  globalThis.clearTimeout = (id) => {
    queue.delete(id)
  }
  return {
    advance(ms) {
      now += ms
      const due = [...queue.entries()].filter(([, entry]) => entry.runAt <= now)
      let earliest = due
      while (earliest.length > 0) {
        let index = 0
        for (let i = 1; i < earliest.length; i += 1) {
          if (earliest[i][1].runAt < earliest[index][1].runAt) {
            index = i
          }
        }
        const [id, entry] = earliest[index]
        earliest = [...earliest.slice(0, index), ...earliest.slice(index + 1)]
        queue.delete(id)
        entry.fn()
      }
    },
    restore() {
      globalThis.setTimeout = origSetTimeout
      globalThis.clearTimeout = origClearTimeout
      queue.clear()
    }
  }
}

/** Golden timeline from legacy `createKeyedCoalescer` at `f28d553c` with fake timers. */
export const goldenKeyedCoalescerTimeline = [
  { at: 300, key: 'a', value: 3 },
  { at: 550, key: 'b', value: 9 },
  { at: 800, key: 'b', value: 10 }
]

/** @param {ReadonlyArray<{ kind: string, key?: string, value?: unknown, millis?: number }>} steps */
export const runLegacyCoalescerTimeline = async (
  steps,
  intervalMs,
  merge = (_pending, next) => next
) => {
  const timers = installFakeTimers()
  try {
    const emissions = []
    let at = 0
    const { createKeyedCoalescer } = await import(pathToFileURL(bundle()).href)
    const coalescer = createKeyedCoalescer({
      intervalMs,
      merge,
      emit: (key, value) => {
        emissions.push({ at, key, value })
      }
    })
    for (const step of steps) {
      if (step.kind === 'advance') {
        at += step.millis
        timers.advance(step.millis)
      } else if (step.kind === 'push') {
        coalescer.push(step.key, step.value)
      } else if (step.kind === 'flush') {
        coalescer.flush(step.key)
      } else if (step.kind === 'clear') {
        coalescer.clear(step.key)
      } else if (step.kind === 'dispose') {
        coalescer.dispose()
      }
    }
    return emissions
  } finally {
    timers.restore()
  }
}

const timeline = [
  { kind: 'push', key: 'a', value: 1 },
  { kind: 'push', key: 'a', value: 2 },
  { kind: 'advance', millis: 100 },
  { kind: 'push', key: 'a', value: 3 },
  { kind: 'advance', millis: 200 },
  { kind: 'flush', key: 'a' },
  { kind: 'push', key: 'b', value: 9 },
  { kind: 'advance', millis: 250 },
  { kind: 'clear', key: 'b' },
  { kind: 'push', key: 'b', value: 10 },
  { kind: 'advance', millis: 250 }
]

const isDirectRun =
  process.argv[1] !== undefined &&
  fileURLToPath(import.meta.url) === fileURLToPath(new URL(process.argv[1], import.meta.url).href)

if (isDirectRun) {
  test('legacy createKeyedCoalescer at f28d553c matches golden timeline', async () => {
    const legacy = await runLegacyCoalescerTimeline(timeline, 250)
    assert.deepEqual(legacy, goldenKeyedCoalescerTimeline)
  })
}
