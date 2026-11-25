import { strict as assert } from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'

const indexPath = fileURLToPath(new URL('../src/main/index.ts', import.meta.url))
const source = readFileSync(indexPath, 'utf8')

const extractBlock = (name) => {
  const start = source.indexOf(`const ${name}`)
  assert.ok(start >= 0, name)
  const end = source.indexOf('\nconst ', start + 1)
  return source.slice(start, end > start ? end : start + 1200)
}

test('deliverDeepLink sends download:deeplink before publishDownloadDeeplink', () => {
  const block = extractBlock('deliverDeepLink')
  const send = block.indexOf("sendToRenderer('download:deeplink'")
  const publish = block.indexOf('publishDownloadDeeplink(data)')
  assert.ok(send >= 0)
  assert.ok(publish > send)
})

test('flushPendingDeepLinks keeps send then publish per pending row', () => {
  const block = extractBlock('flushPendingDeepLinks')
  const send = block.indexOf("sendToRenderer('download:deeplink'")
  const publish = block.indexOf('publishDownloadDeeplink(data)')
  assert.ok(send >= 0)
  assert.ok(publish > send)
  assert.equal((block.match(/sendToRenderer\('download:deeplink'/g) ?? []).length, 1)
})
