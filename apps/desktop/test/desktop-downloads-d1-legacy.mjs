import { execFileSync } from 'node:child_process'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'

const bundle = (relativePath) => {
  const source = execFileSync('git', ['show', `1427e7aa:${relativePath}`], { encoding: 'utf8' })
  const dir = mkdtempSync(join(tmpdir(), 'd1-legacy-'))
  const target = join(dir, relativePath.split('/').at(-1))
  writeFileSync(target, source)
  return target
}

const queueLegacy = await import(
  pathToFileURL(bundle('apps/desktop/src/main/lib/download-queue-events.ts')).href
)
const statuses = [null, 'failed', 'cancelled', 'paused', 'running', 'queued']
console.log(
  JSON.stringify(
    statuses.map((status) => [status, queueLegacy.shouldSurfaceQueuedDownload(status)])
  )
)
