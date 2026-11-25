import { strict as assert } from 'node:assert/strict'
import { mock } from 'node:test'

const context = { sender: null, event: null }
const calls = []
const engine = {
  pauseDownload: (id) => {
    calls.push(['pause', id])
    return true
  },
  resumeDownload: (id) => {
    calls.push(['resume', id])
    return false
  },
  getQueueStatus: () => {
    calls.push(['status'])
    return { active: 1 }
  }
}

mock.module(new URL('../src/main/lib/download-facade.ts', import.meta.url).href, {
  namedExports: { downloadEngine: engine }
})

const { DownloadService } = await import(
  new URL('../src/main/ipc/services/download-service.ts', import.meta.url).href
)
const service = Object.create(DownloadService.prototype)
assert.equal(service.pauseDownload(context, 'id-1'), true)
assert.equal(service.resumeDownload(context, 'id-2'), false)
assert.deepEqual(service.getQueueStatus(context), { active: 1 })
assert.deepEqual(calls, [['pause', 'id-1'], ['resume', 'id-2'], ['status']])
