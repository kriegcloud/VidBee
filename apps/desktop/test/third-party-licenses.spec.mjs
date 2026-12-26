import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { assert, it, onTestFinished } from '@effect/vitest'
import { isLicenseComment, packageLicenses } from '../third-party-licenses.ts'

/** A folder of packages. Returns the path of one module in each. */
const install = (packages) => {
  const root = mkdtempSync(join(tmpdir(), 'vidbee-licenses-'))
  onTestFinished(() => rmSync(root, { recursive: true, force: true }))
  return Object.entries(packages).map(([name, files]) => {
    const folder = join(root, 'node_modules', name)
    for (const [file, text] of Object.entries(files)) {
      mkdirSync(join(folder, file, '..'), { recursive: true })
      writeFileSync(join(folder, file), text)
    }
    return join(folder, 'dist/index.js')
  })
}

const manifest = (more = {}) => JSON.stringify({ version: '1.2.3', ...more })

it('names every bundled package with its licence, and shares equal texts', () => {
  const modules = install({
    first: { 'package.json': manifest(), LICENSE: 'MIT text' },
    '@scope/second': { 'package.json': manifest(), 'license.md': 'MIT text\n' },
    third: {
      'package.json': manifest(),
      'LICENSES/Apache-2.0.txt': 'Apache text',
      'THIRD_PARTY_NOTICES.md': 'Notices'
    },
    bare: {
      'package.json': manifest({ license: 'ISC', repository: { url: 'https://example.com' } })
    }
  })
  const text = packageLicenses([...modules, ...modules, '/app/src/main.ts', '\0virtual']).join(
    '\n---\n'
  )
  assert.strictEqual(
    text,
    [
      '@scope/second 1.2.3\nfirst 1.2.3\n\nMIT text',
      'bare 1.2.3\n\nlicense: ISC\nrepository: https://example.com',
      'third 1.2.3\n\nApache text',
      'third 1.2.3\n\nNotices'
    ].join('\n---\n')
  )
})

it('refuses a package that states no licence', () => {
  const modules = install({ silent: { 'package.json': manifest() } })
  assert.throws(() => packageLicenses(modules), /silent is bundled/)
})

it('tells licence comments from code comments', () => {
  for (const comment of [
    '! (c) 2020 Someone',
    '(C) Someone',
    '@license MIT',
    ' Copyright Someone'
  ]) {
    assert.isTrue(isLicenseComment(comment), comment)
  }
  for (const comment of ['map((c) => c.id)', 'fn(c) returns']) {
    assert.isFalse(isLicenseComment(comment), comment)
  }
})
