import { strict as assert } from 'node:assert/strict'
import { test } from 'node:test'
import { importAtCommit } from './d1-git-base.mjs'

const fixtures = [
  {
    currentPath: undefined,
    defaultPath: '/downloads',
    oldDefaultPath: '/old',
    portableMode: false,
    portableRoot: '/root',
    previousPortableRoot: '/prev'
  },
  {
    currentPath: '/old',
    defaultPath: '/downloads',
    oldDefaultPath: '/old',
    portableMode: false,
    portableRoot: '/root',
    previousPortableRoot: '/prev'
  },
  {
    currentPath: '/outside',
    defaultPath: '/downloads',
    oldDefaultPath: '/old',
    portableMode: true,
    portableRoot: '/new-root',
    previousPortableRoot: '/old-root'
  },
  {
    currentPath: '/old-root/videos',
    defaultPath: '/downloads',
    oldDefaultPath: '/old',
    portableMode: true,
    portableRoot: '/new-root',
    previousPortableRoot: '/old-root'
  },
  {
    currentPath: null,
    defaultPath: '/downloads',
    oldDefaultPath: '/old',
    portableMode: false,
    portableRoot: '/root',
    previousPortableRoot: '/prev'
  },
  {
    currentPath: false,
    defaultPath: '/downloads',
    oldDefaultPath: '/old',
    portableMode: false,
    portableRoot: '/root',
    previousPortableRoot: '/prev'
  },
  {
    currentPath: 0,
    defaultPath: '/downloads',
    oldDefaultPath: '/old',
    portableMode: false,
    portableRoot: '/root',
    previousPortableRoot: '/prev'
  }
]

test('resolveStartupDownloadPath matches f28d553c base in-run', async () => {
  const base = await importAtCommit('apps/desktop/src/main/lib/download-path-policy.ts')
  const { resolveStartupDownloadPath } = await import(
    new URL('../src/main/lib/download-path-policy.ts', import.meta.url).href
  )
  for (const fixture of [
    ...fixtures,
    ...[null, false, 0, ''].map((previousPortableRoot) => ({
      ...fixtures[2],
      previousPortableRoot
    })),
    ...[true, 7, Number.NaN].map((currentPath) => ({ ...fixtures[0], currentPath }))
  ]) {
    assert.equal(resolveStartupDownloadPath(fixture), base.resolveStartupDownloadPath(fixture))
  }
  assert.equal(
    resolveStartupDownloadPath({
      currentPath: false,
      defaultPath: '/downloads',
      oldDefaultPath: '/old',
      portableMode: false,
      portableRoot: '/root',
      previousPortableRoot: '/prev'
    }),
    '/downloads'
  )
})
