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
const unavailable = () => {
  throw new Error('Unexpected acquisition')
}
const proposal = () => ({
  queue: {
    resolveDesktopDownloadDir: unavailable,
    getDesktopTaskQueue: unavailable,
    applyDesktopQueueConcurrency: unavailable,
    startDesktopTaskQueue: unavailable,
    isDesktopTaskQueuePersistent: unavailable,
    getDesktopTaskQueueDbPath: unavailable,
    retained: {
      started: unavailable,
      ready: unavailable,
      prepareStop: unavailable,
      stopPrepared: unavailable,
      finishStop: unavailable
    }
  },
  history: {
    getHistory: unavailable,
    getHistoryCount: unavailable,
    hasHistoryForUrl: unavailable,
    addHistoryItem: unavailable,
    detail: unavailable,
    finishDetail: unavailable,
    deleteLegacy: unavailable,
    unique: unavailable,
    terminalTasks: unavailable,
    terminal: unavailable
  },
  localImport: unavailable,
  migrate: unavailable,
  library: {
    start: unavailable,
    agent: unavailable,
    prompt: unavailable,
    startSlices: { queue: unavailable, store: unavailable, afterStore: unavailable }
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

const surfaces = [
  ['queue'],
  ['history'],
  ['library'],
  ['queue', 'resolveDesktopDownloadDir'],
  ['queue', 'getDesktopTaskQueue'],
  ['queue', 'applyDesktopQueueConcurrency'],
  ['queue', 'startDesktopTaskQueue'],
  ['queue', 'isDesktopTaskQueuePersistent'],
  ['queue', 'getDesktopTaskQueueDbPath'],
  ['queue', 'retained', 'started'],
  ['queue', 'retained', 'ready'],
  ['queue', 'retained', 'prepareStop'],
  ['queue', 'retained', 'stopPrepared'],
  ['queue', 'retained', 'finishStop'],
  ['history', 'getHistory'],
  ['history', 'getHistoryCount'],
  ['history', 'hasHistoryForUrl'],
  ['history', 'addHistoryItem'],
  ['history', 'detail'],
  ['history', 'finishDetail'],
  ['history', 'deleteLegacy'],
  ['history', 'unique'],
  ['history', 'terminalTasks'],
  ['history', 'terminal'],
  ['library', 'start'],
  ['library', 'agent'],
  ['library', 'prompt'],
  ['library', 'startSlices', 'queue'],
  ['library', 'startSlices', 'store'],
  ['library', 'startSlices', 'afterStore'],
  ['localImport'],
  ['migrate'],
  ['queue', 'retained'],
  ['library', 'startSlices']
]
for (const surface of surfaces) {
  for (const invalid of [null, undefined]) {
    test(`rejects partial ${surface.join('.')}=${invalid} atomically and permits retry`, () => {
      const registry = loadRegistry()
      const partial = proposal()
      const parent = surface.slice(0, -1).reduce((value, key) => value[key], partial)
      parent[surface.at(-1)] = invalid
      expect(() =>
        registry.installDownloadsBindings(
          () => partial,
          () => false,
          unavailable
        )
      ).toThrow('Incomplete downloads activation')
      expect(registry.downloadsActivation).toBeUndefined()
      const complete = proposal()
      expect(
        registry.installDownloadsBindings(
          () => complete,
          () => false,
          unavailable
        )
      ).toBe(complete)
      expect(
        registry.installDownloadsBindings(
          () => partial,
          () => false,
          () => {}
        )
      ).toBe(complete)
    })
  }
}
