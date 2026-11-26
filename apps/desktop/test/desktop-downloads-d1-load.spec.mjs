import assert from 'node:assert/strict'
import { existsSync, readFileSync, statSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { it } from '@effect/vitest'
import { transformSync } from 'esbuild'
import { facade } from './desktop-downloads-characterization/observe.mjs'

const root = fileURLToPath(new URL('../../../', import.meta.url))
const sourceRoot = path.join(root, 'apps/desktop/src')
const entry = 'apps/desktop/src/main/lib/download-facade.ts'

// Strip type-only imports with the same TS parser as the source harness, while
// retaining even unused value imports. CJS also exposes value reexports as requires.
function valueImports(file) {
  const { code } = transformSync(readFileSync(file, 'utf8'), {
    loader: file.endsWith('.tsx') ? 'tsx' : 'ts',
    format: 'cjs',
    tsconfigRaw: { compilerOptions: { verbatimModuleSyntax: true } }
  })
  return [...code.matchAll(/\brequire\("([^"\n]+)"\)/g)].map((match) => match[1])
}

function resolveSource(id, importer) {
  const aliases = {
    '@main/': 'main/',
    '@shared/': 'shared/',
    '@renderer/': 'renderer/src/'
  }
  const alias = Object.keys(aliases).find((prefix) => id.startsWith(prefix))
  const base = id.startsWith('.')
    ? path.resolve(path.dirname(importer), id)
    : alias && path.join(sourceRoot, aliases[alias], id.slice(alias.length))
  if (!base) {
    return undefined
  }
  const resolved = [
    base.replace(/\.js$/, '.ts'),
    base.replace(/\.js$/, '.tsx'),
    base,
    `${base}.ts`,
    `${base}.tsx`,
    `${base}.js`,
    path.join(base, 'index.ts'),
    path.join(base, 'index.tsx'),
    path.join(base, 'index.js')
  ].find((candidate) => existsSync(candidate) && statSync(candidate).isFile())
  assert.ok(resolved, `Unresolved source value import ${id} from ${importer}`)
  return resolved
}

function valueClosure() {
  const visited = []
  const pending = [path.join(root, entry)]
  while (pending.length) {
    const file = pending.pop()
    if (visited.includes(file)) {
      continue
    }
    visited.push(file)
    for (const id of valueImports(file)) {
      const resolved = resolveSource(id, file)
      if (resolved?.startsWith(`${sourceRoot}${path.sep}`)) {
        pending.push(resolved)
      }
    }
  }
  return visited.map((file) => path.relative(root, file))
}

it('D1 facade static value closure excludes the downloads wire model and adds no renderer transport', () => {
  const closure = valueClosure()
  assert.ok(!closure.includes('apps/desktop/src/main/lib/DownloadsControl.driver.ts'))
  assert.ok(
    !closure.includes('apps/desktop/src/shared/Downloads.model.ts'),
    'Facade value closure must not load shared/Downloads.model.ts'
  )
  // The settings and foundation runtime reached these five transport models before lane D1.
  // The facade must not add another one.
  assert.deepEqual(
    closure.filter((file) => file.startsWith('apps/desktop/src/renderer/src/transport/')).sort(),
    [
      'apps/desktop/src/renderer/src/transport/DocumentDelivery.errors.ts',
      'apps/desktop/src/renderer/src/transport/DocumentDelivery.model.ts',
      'apps/desktop/src/renderer/src/transport/ElectronRpc.model.ts',
      'apps/desktop/src/renderer/src/transport/RpcField.model.ts',
      'apps/desktop/src/renderer/src/transport/RpcObservation.model.ts'
    ],
    'Facade value closure must not load further renderer transport modules'
  )
})

it('D1 facade loads with the frozen resolveSocialSource-only provider', () => {
  // This factory uses the source harness with observe.mjs's exact minimal
  // social-media stub and host fixtures; no application or real profile is opened.
  assert.doesNotThrow(() => {
    const fixture = facade()
    assert.equal(typeof fixture.engine.startDownload, 'function')
    assert.equal(typeof fixture.engine.cancelDownload, 'function')
  })
})
