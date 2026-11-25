import { strict as assert } from 'node:assert/strict'
import { test } from 'node:test'
import { importAtCommit } from './d1-git-base.mjs'

const formats = [
  { format_id: '22', ext: 'mp4', height: 720, fps: 30, tbr: 800, vcodec: 'avc', video_ext: 'mp4' },
  { format_id: '18', ext: 'mp4', height: 360, fps: 30, tbr: 400, vcodec: 'avc', video_ext: 'mp4' }
]

test('format-utils matches f28d553c base in-run', async () => {
  const base = await importAtCommit('apps/desktop/src/main/download-engine/format-utils.ts')
  const current = await import(
    new URL('../src/main/download-engine/format-utils.ts', import.meta.url).href
  )
  assert.equal(current.parseSizeToBytes('12 MiB'), base.parseSizeToBytes('12 MiB'))
  assert.deepEqual(
    current.findFormatByIdCandidates(formats, '22+18'),
    base.findFormatByIdCandidates(formats, '22+18')
  )
  const settings = { oneClickQuality: 'normal' }
  const options = { url: 'https://example.test', type: 'video', format: 'best' }
  assert.deepEqual(
    current.resolveSelectedFormat(formats, options, settings),
    base.resolveSelectedFormat(formats, options, settings)
  )
})
