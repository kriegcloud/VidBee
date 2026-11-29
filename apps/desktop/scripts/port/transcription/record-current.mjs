import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { containedLaunch } from '../../../../../scripts/desktop-foundation/containment.mjs'
import { compareCase, readExpected, verifyInventory } from './compare-candidate.mjs'

const script = fileURLToPath(import.meta.url)
const root = fileURLToPath(new URL('../../../../../', import.meta.url))
const cache = path.join(root, '.cache')
const args = process.argv.slice(2)
const additiveStages = {
  '--record-supplement': ['supplement', 'baseline'],
  '--record-review': ['review', 'supplement'],
  '--record-review2': ['review2', 'review'],
  '--record-review3': ['review3', 'review2'],
  '--record-review4': ['review4', 'review3']
}
const allowed = [undefined, '--record', ...Object.keys(additiveStages), '--mutations']
const nsKinds = ['net', 'mnt', 'pid', 'ipc', 'uts']
const namespaces = () =>
  Object.fromEntries(nsKinds.map((kind) => [kind, fs.readlinkSync(`/proc/self/ns/${kind}`)]))
const hash = (bytes) => createHash('sha256').update(bytes).digest('hex')
const json = (value) => `${JSON.stringify(value, null, 2)}\n`
const git = (...command) => {
  const result = spawnSync('git', command, { cwd: root, encoding: 'utf8' })
  assert.equal(result.status, 0, result.stderr)
  return result.stdout
}

if (args[0] === '--worker') {
  const [, work, mode] = args
  assert(allowed.includes(mode))
  const host = JSON.parse(fs.readFileSync(path.join(work, 'namespaces.json'), 'utf8'))
  const isolated = namespaces()
  for (const kind of nsKinds) {
    assert.notEqual(isolated[kind], host[kind], `Host ${kind} namespace`)
  }
  assert.deepEqual(
    fs
      .readFileSync('/proc/net/dev', 'utf8')
      .trim()
      .split('\n')
      .slice(2)
      .map((line) => line.split(':')[0].trim()),
    ['lo']
  )
  assert.equal(process.env.HOME, path.join(work, 'home'))
  assert.equal(process.env.TMPDIR, path.join(work, 'tmp'))
  const { sourceCases } = await import('./source-oracle.mjs')
  Object.assign(sourceCases, (await import('./renderer-oracle.mjs')).rendererCases)
  const additive = additiveStages[mode]
  const expected = mode === '--record' ? undefined : readExpected(additive?.[1])
  if (additive) {
    const retainedCases = Object.fromEntries(
      Object.entries(sourceCases).filter(([name]) => Object.hasOwn(expected, name))
    )
    verifyInventory(retainedCases, expected)
  } else if (expected) {
    verifyInventory(sourceCases, expected)
  }
  const actual = {}
  for (const [name, run] of Object.entries(sourceCases)) {
    const value = await run()
    if (expected && Object.hasOwn(expected, name)) {
      compareCase(name, value, expected[name])
    } else {
      actual[name] = value
    }
  }
  if (!expected || additive) {
    assert(Object.keys(actual).length > 0, 'No new observations')
    fs.writeFileSync(path.join(work, 'expected.json'), json(actual), { flag: 'wx' })
  }
  console.log(`PASS ${Object.keys(sourceCases).length} contained transcription source cases`)
  if (mode === '--mutations') {
    const { runMutations } = await import('./mutations.mjs')
    await runMutations(sourceCases, expected)
  }
} else {
  assert.equal(process.version, 'v22.23.4')
  assert(
    args.length <= 1 && allowed.includes(args[0]),
    'Expected a recording flag, --mutations, or no argument'
  )
  const mode = args[0]
  const additive = additiveStages[mode]
  const prefix = additive ? `${additive[0]}.` : ''
  const recording = `${prefix}expected.json`
  const expected = new URL(recording, import.meta.url)
  const provenance = new URL(`${prefix}provenance.json`, import.meta.url)
  const revision = '4a112008'
  if (mode === '--record' || additive) {
    assert(
      !(fs.existsSync(expected) || fs.existsSync(provenance)),
      'Baseline recording is immutable'
    )
    if (additive && additive[0] !== 'supplement') {
      git('merge-base', '--is-ancestor', revision, 'HEAD')
    } else {
      assert.equal(git('rev-parse', '--short=8', 'HEAD').trim(), revision)
    }
    assert.equal(
      git(
        'status',
        '--porcelain',
        '--',
        'apps/*/src',
        'packages/*/src',
        'bun.lock',
        'package.json'
      ),
      ''
    )
  }
  if (additive) {
    const baseline = JSON.parse(fs.readFileSync(new URL('./provenance.json', import.meta.url)))
    assert.equal(baseline.node, process.version)
    for (const [file, digest] of Object.entries(baseline.sources)) {
      assert.equal(hash(fs.readFileSync(path.join(root, file))), digest, file)
    }
  }
  fs.mkdirSync(cache, { recursive: true })
  const work = fs.mkdtempSync(path.join(cache, 'foundation-transcription-'))
  try {
    for (const directory of ['home', 'tmp']) {
      fs.mkdirSync(path.join(work, directory))
    }
    fs.writeFileSync(path.join(work, 'namespaces.json'), json(namespaces()), { flag: 'wx' })
    const child = spawnSync(
      'bwrap',
      containedLaunch(work, [
        process.execPath,
        '--experimental-vm-modules',
        '--import',
        'tsx',
        script,
        '--worker',
        work,
        ...args
      ]),
      {
        stdio: 'inherit',
        timeout: 90_000,
        env: {
          PATH: '/usr/bin:/bin',
          HOME: path.join(work, 'home'),
          TMPDIR: path.join(work, 'tmp'),
          XDG_CONFIG_HOME: path.join(work, 'home', 'config'),
          XDG_CACHE_HOME: path.join(work, 'home', 'cache'),
          TZ: 'UTC',
          LANG: 'C.UTF-8'
        }
      }
    )
    assert.equal(child.status, 0, child.error?.message ?? child.signal ?? 'Contained worker failed')
    if (mode === '--record' || additive) {
      const format = spawnSync(
        path.join(root, 'node_modules/.bin/biome'),
        [
          'format',
          '--config-path',
          '../../biome.legacy.jsonc',
          '--stdin-file-path',
          `scripts/port/transcription/${recording}`
        ],
        {
          cwd: path.join(root, 'apps/desktop'),
          input: fs.readFileSync(path.join(work, 'expected.json')),
          maxBuffer: 8 * 1024 * 1024
        }
      )
      assert.equal(format.status, 0, format.stderr.toString())
      const bytes = format.stdout
      const digestOf = (file) => hash(fs.readFileSync(new URL(file, import.meta.url)))
      const sourceReceipt = additive
        ? { baselineSha256: digestOf('./expected.json') }
        : { sources: await sourceDigests() }
      if (mode === '--record-review') {
        sourceReceipt.supplementSha256 = digestOf('./supplement.expected.json')
      }
      if (mode === '--record-review2') {
        sourceReceipt.reviewSha256 = digestOf('./review.expected.json')
      }
      if (mode === '--record-review3') {
        sourceReceipt.review2Sha256 = digestOf('./review2.expected.json')
      }
      if (mode === '--record-review4') {
        sourceReceipt.review3Sha256 = digestOf('./review3.expected.json')
      }
      fs.writeFileSync(expected, bytes, { flag: 'wx' })
      fs.writeFileSync(
        provenance,
        json({
          revision: git('rev-parse', revision).trim(),
          node: process.version,
          expectedSha256: hash(bytes),
          ...sourceReceipt
        }),
        { flag: 'wx' }
      )
    }
  } finally {
    fs.rmSync(work, { recursive: true, force: true })
  }
}

async function sourceDigests() {
  const files = git(
    'ls-files',
    '-z',
    'apps/*/src/**',
    'packages/*/src/**',
    'bun.lock',
    'package.json',
    'apps/desktop/scripts/port/golden/transcription-models.json',
    'scripts/desktop-foundation/source-harness.mjs',
    'scripts/desktop-foundation/containment.mjs'
  )
    .split('\0')
    .filter(Boolean)
  const { registrarPath } = await import('./source-oracle.mjs')
  files.push(registrarPath)
  assert(files.length > 100, 'Source provenance is incomplete')
  return Object.fromEntries(
    files.map((file) => [file, hash(fs.readFileSync(path.join(root, file)))])
  )
}
