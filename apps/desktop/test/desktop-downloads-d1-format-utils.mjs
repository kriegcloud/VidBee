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
  for (const size of [
    undefined,
    '',
    '12 MiB',
    '1 KB',
    '1 KiB',
    '2 MB',
    '2 GB',
    '~ 1,234.5 KiB',
    'invalid'
  ]) {
    assert.equal(current.parseSizeToBytes(size), base.parseSizeToBytes(size))
  }
  assert.deepEqual(
    current.findFormatByIdCandidates(formats, '22+18'),
    base.findFormatByIdCandidates(formats, '22+18')
  )
  for (const type of ['audio', 'video']) {
    for (const preset of ['best', 'good', 'normal', 'bad', 'worst']) {
      const candidates =
        type === 'audio'
          ? [320, 256, 192, 128, 96].map((tbr) => ({
              format_id: String(tbr),
              ext: 'm4a',
              acodec: 'aac',
              video_ext: 'none',
              tbr
            }))
          : formats
      const settings = { oneClickQuality: preset }
      const options = { url: 'https://example.test', type, format: 'best' }
      const expected = base.resolveSelectedFormat(candidates, options, settings)
      assert.deepEqual(current.resolveSelectedFormat(candidates, options, settings), expected)
      assert.deepEqual(current.resolveSelectedFormat(options, settings)(candidates), expected)
    }
  }
  assert.deepEqual(
    current.findFormatByIdCandidates('22+18')(formats),
    base.findFormatByIdCandidates(formats, '22+18')
  )
  const settings = { oneClickQuality: 'normal' }
  const options = { url: 'https://example.test', type: 'video', format: 'best' }
  assert.deepEqual(
    current.resolveSelectedFormat(formats, options, settings),
    base.resolveSelectedFormat(formats, options, settings)
  )
})

test('format-utils selects a direct media file whose codecs are unknown', async () => {
  const { resolveSelectedFormat } = await import(
    new URL('../src/main/download-engine/format-utils.ts', import.meta.url).href
  )
  const video = { format_id: 'mp4', ext: 'mp4', video_ext: 'mp4' }
  const audio = { format_id: 'mp3', ext: 'mp3', video_ext: 'none', vcodec: 'none' }
  const settings = { oneClickQuality: 'best' }
  for (const [type, file] of [
    ['video', video],
    ['audio', audio]
  ]) {
    const options = { url: 'https://example.test/file', type, format: 'best' }
    assert.equal(resolveSelectedFormat([file], options, settings), file)
  }
})
