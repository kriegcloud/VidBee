import { createRequire } from 'node:module'
import { sourceLoader, transformer } from './harness.mjs'

// Traverse the real compatibility and strict implementation in the same loader.
// Only fixture cloning and foreign host dependencies are injected, never decisions.
export function kernelLoader(mutation, overrides = {}) {
  let load
  const transform = transformer(mutation)
  load = sourceLoader({
    ...overrides,
    'fixture-clone': { structuredClone, AbortSignal, DOMException },
    'fixture-entropy': overrides['fixture-entropy'] ?? {
      fixtureMath: Object.assign(Object.create(Math), { random: () => 0.5 })
    },
    $transform: (source, file) => {
      let changed = transform(
        overrides.$transform ? overrides.$transform(source, file) : source,
        file
      )
      if (changed.includes('DOMException')) {
        changed = `import { DOMException } from 'fixture-clone';\n${changed}`
      }
      if (file.endsWith('/subscriptions-core-legacy/src/FeedHttp.driver.ts')) {
        return `import { AbortSignal } from 'fixture-clone';\n${changed}`
      }
      if (file.endsWith('/test/fixtures/store-scenario.ts')) {
        return changed.replace(
          'void reading.then((rows) => events.push({ reentryRows: rows }))',
          'void reading.then((rows) => events.push({ reentryRows: rows }), error => events.push({ reentryRejected: { name: error.name, message: error.message } }))'
        )
      }
      if (file.endsWith('/subscriptions-core-legacy/src/Host.driver.ts')) {
        return `import { fixtureMath as Math } from 'fixture-entropy';\n${changed}`
      }
      return file.endsWith('/test/fixtures/api-host.ts')
        ? `import { structuredClone } from 'fixture-clone';\n${changed}`
        : changed
    },
    $require: (id, filename) => {
      const injected = overrides.$require?.(id, filename)
      if (injected !== undefined) {
        return injected
      }
      if (id.startsWith('@vidbee/subscriptions-core-legacy')) {
        const target = createRequire(filename).resolve(id)
        return load(target, true)
      }
      return undefined
    }
  })
  return load
}
export function kernelHost(mutation) {
  return kernelLoader(mutation)('packages/subscriptions-core-legacy/test/fixtures/api-host.ts')
}
