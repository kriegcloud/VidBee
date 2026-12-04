import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { retained, sourceLoader, transformer } from './harness.mjs'
export async function observe(mutation) {
  const helpers = sourceLoader({ $transform: transformer(mutation) })(
    'apps/desktop/scripts/port/subscriptions/packaged-fixtures.mjs'
  )
  const directory = fileURLToPath(new URL('./', import.meta.url)),
    rows = []
  const attempt = (name, body) => {
    try {
      body()
      rows.push([name, 'accepted'])
    } catch (error) {
      rows.push([name, error.name, error.code, error.message.split('\n')[0]])
    }
  }
  const fixtures = helpers.verifyPackagedInputs(directory)
  for (const inherited of [undefined, '', '0', '1', 'true']) {
    const previous = process.env.VIDBEE_SUBSCRIPTIONS_RECORD_EXPANDED
    if (inherited === undefined) {
      delete process.env.VIDBEE_SUBSCRIPTIONS_RECORD_EXPANDED
    } else {
      process.env.VIDBEE_SUBSCRIPTIONS_RECORD_EXPANDED = inherited
    }
    try {
      attempt(`wrong-${inherited}`, () =>
        helpers.comparePackaged(directory, 'packaged-expanded.expected.json', { wrong: true })
      )
      attempt(`valid-${inherited}`, () =>
        helpers.comparePackaged(
          directory,
          'packaged-expanded.expected.json',
          fixtures['packaged-expanded.expected.json']
        )
      )
      rows.push([
        'environment',
        inherited,
        helpers.comparisonEnvironment({ ...process.env }).VIDBEE_SUBSCRIPTIONS_RECORD_EXPANDED
      ])
    } finally {
      if (previous === undefined) {
        delete process.env.VIDBEE_SUBSCRIPTIONS_RECORD_EXPANDED
      } else {
        process.env.VIDBEE_SUBSCRIPTIONS_RECORD_EXPANDED = previous
      }
    }
  }
  for (const name of [
    'packaged.expected.json',
    'packaged-expanded.expected.json',
    'build.expected.json'
  ]) {
    attempt(`corrupt-${name}`, () =>
      helpers.verifyPackagedInputs(directory, (file, ...args) =>
        path.basename(file) === name
          ? Buffer.from('{"tampered":true}')
          : fs.readFileSync(file, ...args)
      )
    )
    attempt(`missing-${name}`, () =>
      helpers.verifyPackagedInputs(directory, (file, ...args) => {
        if (path.basename(file) === name) {
          throw Object.assign(new Error('Unavailable fixture'), { code: 'ENOENT' })
        }
        return fs.readFileSync(file, ...args)
      })
    )
  }
  for (const args of [
    [],
    ['--build', 'candidate'],
    ['--record-expanded'],
    ['--build'],
    ['--unknown'],
    ['--build', 'candidate', '--record-expanded']
  ]) {
    attempt(`arguments-${JSON.stringify(args)}`, () => helpers.packagedArguments(args))
  }
  const mountRows = helpers.packagedInputs.map(
    (name, index) =>
      `${index + 1} 0 0:0 / ${path.join(directory, name)} ro,relatime - tmpfs fixture ro`
  )
  attempt('read-only-inputs', () =>
    helpers.assertPackagedInputsReadOnly(directory, mountRows.join('\n'))
  )
  for (let index = 0; index < mountRows.length; index++) {
    attempt(`writable-input-${index}`, () =>
      helpers.assertPackagedInputsReadOnly(
        directory,
        mountRows
          .map((row, i) => (i === index ? row.replace('ro,relatime', 'rw,relatime') : row))
          .join('\n')
      )
    )
    attempt(`missing-bind-${index}`, () =>
      helpers.assertPackagedInputsReadOnly(
        directory,
        mountRows.filter((_, i) => i !== index).join('\n')
      )
    )
  }
  for (const result of [
    { status: 0 },
    { status: 1 },
    { status: null, signal: 'SIGKILL' },
    { status: null, error: { code: 'ENOENT' } }
  ]) {
    attempt(`package-exit-${JSON.stringify(result)}`, () => helpers.assertPackagedExit(result))
  }
  for (const args of [['--record-expanded'], ['--build', '/tmp/unavailable-subscriptions-build']]) {
    const child = spawnSync(
      process.execPath,
      [path.join(directory, 'packaged-subscriptions.mjs'), ...args],
      {
        encoding: 'utf8',
        timeout: 30_000,
        env: { ...process.env, VIDBEE_SUBSCRIPTIONS_RECORD_EXPANDED: '1' }
      }
    )
    rows.push([
      'actual-wrapper-unavailable',
      args,
      child.status,
      child.signal,
      child.stdout.length,
      /AssertionError/.test(child.stderr),
      /ENOENT/.test(child.stderr)
    ])
  }
  return retained(rows)
}
