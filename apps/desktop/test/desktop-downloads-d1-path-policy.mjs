import { strict as assert } from 'node:assert/strict'
import { test } from 'node:test'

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

test('resolveStartupDownloadPath matches f28d553c base', async () => {
  const { resolveStartupDownloadPath } = await import(
    new URL('../src/main/lib/download-path-policy.ts', import.meta.url).href
  )
  const base = await import(
    new URL(
      '../../../scripts/desktop-foundation/fixtures/d1-download-path-policy-f28d553c.ts',
      import.meta.url
    ).href
  )
  for (const fixture of fixtures) {
    assert.equal(resolveStartupDownloadPath(fixture), base.resolveStartupDownloadPath(fixture))
  }
})
