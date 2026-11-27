import { readFileSync } from 'node:fs'
import { runInNewContext } from 'node:vm'
import { expect, test } from '@effect/vitest'
import { transformSync } from 'esbuild'

const registryPath = 'apps/desktop/src/main/lib/legacy/DownloadsActivationRegistry.ts'
const loadRegistry = () => {
  const module = { exports: {} }
  runInNewContext(
    transformSync(readFileSync(registryPath, 'utf8'), { loader: 'ts', format: 'cjs' }).code,
    { module, exports: module.exports }
  )
  return module.exports
}
const proposal = () => ({
  queue: {
    getDesktopTaskQueue: () => {
      throw new Error('Unexpected acquisition')
    }
  },
  history: {
    detail: () => {
      throw new Error('Unexpected history work')
    }
  },
  localImport: () => {
    throw new Error('Unexpected import work')
  },
  migrate: () => {
    throw new Error('Unexpected migration work')
  },
  library: {
    start: () => {
      throw new Error('Unexpected library work')
    },
    startSlices: {}
  }
})

test('registry import is inert, and a complete installation publishes exact references together', () => {
  const registry = loadRegistry()
  expect(registry.downloadsActivation).toBeUndefined()
  const selected = proposal()
  const result = registry.installDownloadsBindings(
    () => selected,
    () => false,
    () => {
      throw new Error('Unexpected diagnostic')
    }
  )
  expect(result).toBe(selected)
  expect(registry.downloadsActivation).toBe(selected)
  for (const family of Object.keys(selected)) {
    expect(result[family]).toBe(selected[family])
  }
})

for (const family of ['queue', 'history', 'localImport', 'migrate', 'library']) {
  test(`rejects omitted ${family} before any family is published, then permits retry`, () => {
    const registry = loadRegistry()
    const partial = proposal()
    delete partial[family]
    expect(() =>
      registry.installDownloadsBindings(
        () => partial,
        () => false,
        () => {}
      )
    ).toThrow('Incomplete downloads activation')
    expect(registry.downloadsActivation).toBeUndefined()
    const complete = proposal()
    let installed
    expect(() => {
      installed = registry.installDownloadsBindings(
        () => complete,
        () => false,
        () => {}
      )
    }).not.toThrow()
    expect(installed).toBe(complete)
  })
}

test('refuses installation after old acquisition without preparing a replacement', () => {
  const registry = loadRegistry()
  let prepared = false
  expect(() =>
    registry.installDownloadsBindings(
      () => {
        prepared = true
        return proposal()
      },
      () => true,
      () => {}
    )
  ).toThrow('Cannot activate downloads after legacy queue acquisition')
  expect(prepared).toBe(false)
  expect(registry.downloadsActivation).toBeUndefined()
})

test('first installation wins; later factories stay uncalled, diagnostics run once per family despite failure and reentry', () => {
  const registry = loadRegistry()
  const first = proposal()
  registry.installDownloadsBindings(
    () => first,
    () => false,
    () => {}
  )
  let constructions = 0
  const warnings = []
  const ignored = () => {
    constructions += 1
    return proposal()
  }
  const diagnose = (family) => {
    warnings.push(family)
    expect(registry.installDownloadsBindings(ignored, () => true, diagnose)).toBe(first)
    throw new Error('Diagnostic sink failed')
  }
  expect(registry.installDownloadsBindings(ignored, () => true, diagnose)).toBe(first)
  expect(registry.installDownloadsBindings(ignored, () => true, diagnose)).toBe(first)
  expect(warnings).toEqual(['queue', 'history', 'localImport', 'migrate', 'library'])
  expect(constructions).toBe(0)
})

test('preparation reentry cannot publish a second graph, and preparation failure permits retry', () => {
  const registry = loadRegistry()
  expect(() =>
    registry.installDownloadsBindings(
      () =>
        registry.installDownloadsBindings(
          proposal,
          () => false,
          () => {}
        ),
      () => false,
      () => {}
    )
  ).toThrow('Downloads activation is already being prepared')
  expect(registry.downloadsActivation).toBeUndefined()
  const first = proposal()
  expect(
    registry.installDownloadsBindings(
      () => first,
      () => false,
      () => {}
    )
  ).toBe(first)
})

test('acquisition during preparation prevents publication', () => {
  const registry = loadRegistry()
  let acquired = false
  expect(() =>
    registry.installDownloadsBindings(
      () => {
        acquired = true
        return proposal()
      },
      () => acquired,
      () => {}
    )
  ).toThrow('Cannot activate downloads after legacy queue acquisition')
  expect(registry.downloadsActivation).toBeUndefined()
})

test('a duplicated registry is a distinct identity and cannot impersonate the retained installation', () => {
  const retained = loadRegistry()
  const duplicate = loadRegistry()
  const first = proposal()
  retained.installDownloadsBindings(
    () => first,
    () => false,
    () => {}
  )
  expect(duplicate.downloadsRegistryIdentity).not.toBe(retained.downloadsRegistryIdentity)
  expect(duplicate.downloadsActivation).toBeUndefined()
  expect(retained.downloadsActivation).toBe(first)
})
