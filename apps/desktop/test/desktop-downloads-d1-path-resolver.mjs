import { strict as assert } from 'node:assert/strict'
import { test } from 'node:test'

const fixtures = [
  {
    options: { url: 'https://example/watch', type: 'video', format: 'best' },
    settings: { downloadPath: '/downloads', downloadWithoutChannelSubfolders: false }
  },
  {
    options: {
      url: 'https://example/watch',
      type: 'video',
      format: 'best',
      customDownloadPath: '  /custom  '
    },
    settings: { downloadPath: '/downloads', downloadWithoutChannelSubfolders: false }
  },
  {
    options: {
      url: 'https://example/watch',
      type: 'video',
      format: 'best',
      title: 'Episode',
      uploader: 'Channel'
    },
    settings: { downloadPath: '/downloads', downloadWithoutChannelSubfolders: true }
  }
]

test('applyAutoVideoDownloadPath matches port/9.1-int base', async () => {
  const { applyAutoVideoDownloadPath } = await import(
    new URL('../src/main/lib/path-resolver.ts', import.meta.url).href
  )
  const base = await import(
    new URL('../../../scripts/desktop-foundation/fixtures/d1-path-resolver-int.ts', import.meta.url)
      .href
  )
  for (const fixture of fixtures) {
    assert.deepEqual(
      applyAutoVideoDownloadPath(fixture.options, fixture.settings),
      base.applyAutoVideoDownloadPath(fixture.options, fixture.settings)
    )
  }
})
