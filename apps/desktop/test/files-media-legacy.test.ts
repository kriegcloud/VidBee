import assert from 'node:assert/strict'
import { test } from 'node:test'
import { cancelledPartTargets } from '../src/main/lib/CancelledParts.model'
import { cancelledPartTargets as legacyTargets } from '../src/main/lib/cancelled-download-parts'
import { buildPosterArgs } from '../src/main/lib/local-poster-args'
import { markdownToPrintableHtml } from '../src/main/lib/markdown-pdf'

test('ported cancellation targets match the legacy directory order', () => {
  const input = {
    downloadDir: '/fixture/downloads',
    filePath: '/fixture/downloads/nested/clip.mp4.part',
    log: 'Destination: /fixture/downloads/other.mkv\n'
  }
  assert.deepEqual(cancelledPartTargets(input), legacyTargets(input))
})

test('printable export html keeps the body, attribution and source url', () => {
  const html = markdownToPrintableHtml('Body line', 'Clip', undefined, {
    url: 'https://example.test/watch'
  })
  assert.equal(html.includes('Body line'), true)
  assert.equal(html.includes('Made with'), true)
  assert.equal(html.includes('https://example.test/watch'), true)
})

test('a video poster seek stays in the ffmpeg arguments', () => {
  assert.equal(buildPosterArgs('/fixture/clip.mp4', '/fixture/poster.jpg', 1).includes('-ss'), true)
})
