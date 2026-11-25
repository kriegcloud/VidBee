import { strict as assert } from 'node:assert/strict'
import { test } from 'node:test'

const settings = {
  downloadPath: '/downloads',
  browserForCookies: 'chrome',
  cookiesPath: '/cookies.txt',
  proxy: '',
  configPath: '',
  downloadSubtitles: true,
  subtitleLanguages: ['en'],
  language: 'en',
  embedSubs: true,
  writeAutoSubs: false,
  embedThumbnail: true,
  embedMetadata: true,
  embedChapters: false,
  filenameStyle: 'default',
  filenameViaVidBee: true,
  shareWatermark: false
}

const options = {
  url: 'https://example/watch?v=1',
  type: 'video',
  format: '137+140',
  customFilenameTemplate: '%(title)s'
}

test('args-builder matches f28d553c base', async () => {
  const legacy = await import(
    new URL(
      '../../../scripts/desktop-foundation/fixtures/d1-args-builder-f28d553c.ts',
      import.meta.url
    ).href
  )
  const current = await import(
    new URL('../src/main/download-engine/args-builder.ts', import.meta.url).href
  )
  assert.deepEqual(current.toSharedSettings(settings), legacy.toSharedSettings(settings))
  assert.equal(
    current.resolveVideoFormatSelector(options),
    legacy.resolveVideoFormatSelector(options)
  )
  assert.equal(
    current.sanitizeFilenameTemplate(' %(title)s '),
    legacy.sanitizeFilenameTemplate(' %(title)s ')
  )
  assert.deepEqual(
    current.buildDownloadArgs(options, '/downloads', settings, ['--js-runtimes', 'node:/bin/node']),
    legacy.buildDownloadArgs(options, '/downloads', settings, ['--js-runtimes', 'node:/bin/node'])
  )
})
