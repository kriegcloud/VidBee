import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFile, realpath } from 'node:fs/promises'
import path from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'

export const toolValue = (reply) => reply.result?.structuredContent?.result
export const sha256 = (bytes) => createHash('sha256').update(bytes).digest('hex')

export async function until(read, ready, label, timeout = 25_000) {
  const deadline = Date.now() + timeout
  while (Date.now() < deadline) {
    const value = await read()
    if (ready(value)) {
      return value
    }
    await delay(25)
  }
  throw new Error(`Timed out: ${label}`)
}

export async function outputBytes(file, runDir) {
  assert.ok(path.isAbsolute(file))
  const actual = await realpath(file)
  assert.ok(actual.startsWith(`${runDir}/`), 'file must be in owned run')
  const bytes = await readFile(actual)
  return { name: path.basename(file), bytes: bytes.length, sha256: sha256(bytes) }
}

// Timing-dependent live progress and log lines remain in raw.json. Lifecycle
// documents retain the task state, transition reason and output identity.
export function taskState(task) {
  assert.ok(task?.id)
  return {
    id: task.id,
    parentId: task.parentId,
    kind: task.kind,
    status: task.status,
    statusReason: task.statusReason,
    attempt: task.attempt,
    output: task.output
  }
}
