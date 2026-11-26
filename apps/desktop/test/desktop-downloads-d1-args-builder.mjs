import { strict as assert } from 'node:assert/strict'
import { test } from 'node:test'
import { importAtCommit } from './d1-git-base.mjs'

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

test('args-builder matches f28d553c base in-run', async () => {
  const base = await importAtCommit('apps/desktop/src/main/download-engine/args-builder.ts')
  const current = await import(
    new URL('../src/main/download-engine/args-builder.ts', import.meta.url).href
  )
  const entry = await import(
    new URL('../src/main/download-engine/args-builder.entry.ts', import.meta.url).href
  )
  assert.deepEqual(current.toSharedSettings(settings), base.toSharedSettings(settings))
  assert.equal(
    current.resolveVideoFormatSelector(options),
    base.resolveVideoFormatSelector(options)
  )
  assert.equal(
    current.sanitizeFilenameTemplate(' %(title)s '),
    base.sanitizeFilenameTemplate(' %(title)s ')
  )
  const built = entry.buildDownloadArgs(options, '/downloads', settings, [
    '--js-runtimes',
    'node:/bin/node'
  ])
  const builtBase = base.buildDownloadArgs(options, '/downloads', settings, [
    '--js-runtimes',
    'node:/bin/node'
  ])
  assert.deepEqual(built, builtBase)
  for (const type of ['video', 'audio']) {
    const input = { ...options, type }
    for (const tail of [[], [undefined], [[]], [['--js-runtimes', 'node:/bin/node']]]) {
      assert.deepEqual(
        entry.buildDownloadArgs(input, '/downloads', settings, ...tail),
        base.buildDownloadArgs(input, '/downloads', settings, ...tail)
      )
      assert.deepEqual(
        entry.buildDownloadArgs('/downloads', settings, ...tail)(input),
        base.buildDownloadArgs(input, '/downloads', settings, ...tail)
      )
    }
    assert.equal(current.resolveAudioFormatSelector(input), base.resolveAudioFormatSelector(input))
  }
})
