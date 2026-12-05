import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { fingerprintCandidate } from './candidate-artifact.mjs'

const args = process.argv.slice(2)
assert.equal(
  args.length,
  2,
  'Usage: node build-candidate.mjs <expected commit> <new manifest path>'
)
const [expectedRevision, manifestPath] = args
assert.match(expectedRevision, /^[0-9a-f]{40}$/)

const root = fileURLToPath(new URL('../../../../../', import.meta.url))
const git = (...args) => execFileSync('git', args, { cwd: root, encoding: 'utf8' }).trim()
const desktop = path.join(root, 'apps/desktop')
const build = path.join(desktop, 'dist/linux-unpacked')
const cliRelative = 'apps/cli/dist/index.mjs'
const output = path.resolve(manifestPath)

assert.equal(
  git('rev-parse', 'HEAD'),
  expectedRevision,
  'Build checkout differs from expected candidate commit'
)
assert.equal(
  git('status', '--porcelain=v1', '--untracked-files=all'),
  '',
  'Build from a clean checkout'
)
assert.equal(process.version, `v${readFileSync(path.join(root, '.node-version'), 'utf8').trim()}`)
const { packageManager } = JSON.parse(readFileSync(path.join(root, 'package.json'), 'utf8'))
const bunVersion = execFileSync('bun', ['--version'], { cwd: root, encoding: 'utf8' }).trim()
assert.equal(`bun@${bunVersion}`, packageManager, 'Use the pinned Bun for the candidate build')
for (const directory of ['dist', 'out']) {
  assert(
    !existsSync(path.join(desktop, directory)),
    `Use a fresh checkout without desktop ${directory}`
  )
}
assert(!existsSync(output), `Manifest already exists at ${output}`)

const bun = (...args) => execFileSync('bun', args, { cwd: root, stdio: 'inherit' })
bun('install', '--frozen-lockfile')
const bundleReport = `${output}.renderer.json`
execFileSync('bun', ['run', 'build:linux'], {
  cwd: root,
  stdio: 'inherit',
  env: { ...process.env, VIDBEE_TRANSCRIPT_BUNDLE_REPORT: bundleReport }
})
assert(
  JSON.parse(readFileSync(bundleReport, 'utf8')).roots.length > 0,
  'Missing strict renderer bundle evidence'
)
bun('run', '--cwd', 'apps/cli', 'build')

assert.equal(git('rev-parse', 'HEAD'), expectedRevision, 'Build checkout changed during the build')
assert.equal(
  git(
    'status',
    '--porcelain=v1',
    '--untracked-files=all',
    '--',
    '.',
    `:(exclude)${cliRelative}`,
    ':(exclude)apps/cli/dist/bin/vidbee.mjs'
  ),
  '',
  'Tracked source or untracked inputs changed during the build'
)
const rendererSha256 = createHash('sha256').update(readFileSync(bundleReport)).digest('hex')
const fingerprints = await fingerprintCandidate(build, path.join(root, cliRelative))
writeFileSync(
  output,
  `${JSON.stringify({ version: 1, revision: expectedRevision, node: process.version, rendererSha256, ...fingerprints }, null, 2)}\n`,
  { flag: 'wx' }
)
console.log(`Candidate build manifest written to ${output}`)
