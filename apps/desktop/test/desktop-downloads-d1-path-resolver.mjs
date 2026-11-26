import { strict as assert } from 'node:assert/strict'
import { test } from 'node:test'
import { importAtCommit } from './d1-git-base.mjs'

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
      customDownloadPath: '/keep/explicit'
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

test('applyAutoVideoDownloadPath matches f28d553c base in-run', async () => {
  const base = await importAtCommit('apps/desktop/src/main/lib/path-resolver.ts')
  const { applyAutoVideoDownloadPath } = await import(
    new URL('../src/main/lib/path-resolver.ts', import.meta.url).href
  )
  fixtures.push({
    options: { ...fixtures[0].options, customDownloadPath: null },
    settings: fixtures[0].settings
  })
  for (const fixture of fixtures) {
    const expected = base.applyAutoVideoDownloadPath(fixture.options, fixture.settings)
    const actual = applyAutoVideoDownloadPath(fixture.options, fixture.settings)
    assert.equal(
      actual === fixture.options,
      expected === fixture.options,
      'preserved input identity'
    )
    assert.deepEqual(applyAutoVideoDownloadPath(fixture.settings)(fixture.options), expected)

    assert.deepEqual(
      applyAutoVideoDownloadPath(fixture.options, fixture.settings),
      base.applyAutoVideoDownloadPath(fixture.options, fixture.settings)
    )
  }
  const explicit = applyAutoVideoDownloadPath(
    {
      url: 'https://example/watch',
      type: 'video',
      format: 'best',
      customDownloadPath: '/keep/explicit'
    },
    { downloadPath: '/downloads', downloadWithoutChannelSubfolders: false }
  )
  assert.equal(explicit.customDownloadPath, '/keep/explicit')
  const trimmedFixture = {
    options: {
      url: 'https://example/watch',
      type: 'video',
      format: 'best',
      customDownloadPath: '  /trimmed  '
    },
    settings: { downloadPath: '/downloads', downloadWithoutChannelSubfolders: false }
  }
  assert.deepEqual(
    applyAutoVideoDownloadPath(trimmedFixture.options, trimmedFixture.settings),
    base.applyAutoVideoDownloadPath(trimmedFixture.options, trimmedFixture.settings)
  )
  assert.notEqual(
    applyAutoVideoDownloadPath(trimmedFixture.options, trimmedFixture.settings).customDownloadPath,
    false
  )
})

test('getter observations and enabled channel folders match live base', async () => {
  const base = await importAtCommit('apps/desktop/src/main/lib/path-resolver.ts')
  const current = await import('../src/main/lib/path-resolver.ts')
  for (const custom of ['/explicit', undefined, '']) {
    const run = (implementation) => {
      const reads = []
      let pathReads = 0
      const options = {
        url: 'u',
        type: 'video',
        format: 'best',
        get customDownloadPath() {
          reads.push('customDownloadPath')
          return ++pathReads === 1 ? custom : undefined
        },
        get title() {
          reads.push('title')
          return 'Title'
        },
        get uploader() {
          reads.push('uploader')
          return 'Channel'
        }
      }
      const result = implementation.applyAutoVideoDownloadPath(options, {
        downloadPath: '/downloads',
        downloadWithoutChannelSubfolders: false
      })
      return { same: result === options, result: { ...result }, reads }
    }
    assert.deepEqual(run(current), run(base), 'getter reads, order, own keys and result')
  }
  const options = { url: 'u', type: 'video', title: 'Episode', uploader: 'Channel' }
  const settings = { downloadPath: '/downloads', downloadWithoutChannelSubfolders: false }
  assert.deepEqual(
    current.applyAutoVideoDownloadPath(options, settings),
    base.applyAutoVideoDownloadPath(options, settings),
    'enabled channel subfolder'
  )
})
