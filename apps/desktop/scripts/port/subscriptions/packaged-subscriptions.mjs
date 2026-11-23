import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { buildInputs } from '../../../../../scripts/desktop-foundation/build-inputs.mjs'
import { containedLaunch } from '../../../../../scripts/desktop-foundation/containment.mjs'
import {
  assertPackagedExit,
  comparisonEnvironment,
  packagedArguments,
  packagedInputs,
  verifyPackagedInputs
} from './packaged-fixtures.mjs'

const root = fileURLToPath(new URL('../../../../../', import.meta.url))
const selectedBuild = packagedArguments(process.argv.slice(2))
const fixtureDirectory = fileURLToPath(new URL('./', import.meta.url))
verifyPackagedInputs(fixtureDirectory)
assert.equal(process.version, 'v22.23.4')
const build = fs.realpathSync(selectedBuild ?? path.join(root, 'apps/desktop/dist/linux-unpacked'))
assert(
  fs.existsSync(path.join(build, 'vidbee')) &&
    fs.existsSync(path.join(build, 'resources/app.asar')),
  'Packaged build is unavailable'
)
const manifest = await buildInputs(build)
const scratch = path.join(root, '.cache/goldens')
fs.mkdirSync(scratch, { recursive: true })
const work = fs.mkdtempSync(path.join(scratch, 'foundation-subscriptions-package-'))
const staged = path.join(work, 'checkout')
fs.mkdirSync(staged)
// Stage only read-only observer/fixture inputs, before candidate execution. The
// stock harness needs its short output alias under its own checkout. That copy
// is writable only inside this fresh owned boundary; application source and
// selected build remain read-only in the original checkout.
for (const relative of [
  'apps/desktop/scripts/port',
  'apps/desktop/test/golden',
  'apps/desktop/src',
  'apps/desktop/drizzle',
  'packages/db',
  'apps/cli',
  'apps/cli-legacy',
  'scripts',
  'package.json'
]) {
  const source = path.join(root, relative)
  if (fs.existsSync(source)) {
    fs.mkdirSync(path.dirname(path.join(staged, relative)), { recursive: true })
    fs.cpSync(source, path.join(staged, relative), {
      recursive: true,
      filter: (src) => !src.includes('/node_modules')
    })
  }
}
const stagedRun = path.join(staged, 'apps/desktop/scripts/port/golden/run.mjs')
fs.writeFileSync(
  stagedRun,
  fs
    .readFileSync(stagedRun, 'utf8')
    .replace(
      '    } catch {\n      /* readiness',
      "    } catch (error) { console.error('Readiness probe:',error.message);\n      /* readiness"
    )
)
// Use the owned Xvfb surface for real native chooser/clipboard observations.
// Only the disposable launcher changes; the archive and application stay read-only.
const stagedOffline = path.join(staged, 'apps/desktop/scripts/port/offline-launch.sh')
fs.writeFileSync(
  stagedOffline,
  fs
    .readFileSync(stagedOffline, 'utf8')
    .replace('--ozone-platform=headless', '--ozone-platform=x11')
    .replace(
      '--remote-debugging-port=9230',
      '--remote-debugging-port=9230 --inspect=127.0.0.1:9231'
    )
)
const stagedWorker = path.join(staged, 'apps/desktop/scripts/port/golden/worker.mjs')
fs.writeFileSync(
  stagedWorker,
  `import {observePackage} from '../subscriptions/packaged-observe.mjs'; import {observeExpandedPackage} from '../subscriptions/packaged-expanded.mjs';\n${fs.readFileSync(stagedWorker, 'utf8').replace('await runSubscriptionsCases({ client, runDir, build, record, roots, command })', 'await runSubscriptionsCases({ client, runDir, build, record, roots, command }); await observePackage(runDir); await observeExpandedPackage(runDir)')}`
)
fs.symlinkSync(path.join(root, 'node_modules'), path.join(staged, 'node_modules'))
fs.mkdirSync(path.join(work, 'home'))
fs.mkdirSync(path.join(work, 'tmp'))
fs.writeFileSync(path.join(work, 'hosts'), '127.0.0.1 localhost www.tiktok.com\n::1 localhost\n')
fs.writeFileSync(path.join(work, 'baseline-build.json'), `${JSON.stringify(manifest, null, 2)}\n`)
const command = [
  process.execPath,
  '/tmp/checkout/apps/desktop/scripts/port/golden/run.mjs',
  '--build',
  build,
  '--scratch',
  path.join(work, 'runs'),
  '--subscriptions-only',
  '--subset',
  'loopback-subscriptions'
]
const launch = containedLaunch(work, command)
// The stock launcher needs a files-only localhost mapping, not host sockets.
launch.splice(
  launch.indexOf('--remount-ro'),
  0,
  '--bind',
  staged,
  '/tmp/checkout',
  '--ro-bind',
  path.join(work, 'hosts'),
  '/etc/hosts'
)
for (const name of packagedInputs) {
  launch.splice(
    launch.indexOf('--remount-ro'),
    0,
    '--ro-bind',
    path.join(fixtureDirectory, name),
    `/tmp/checkout/apps/desktop/scripts/port/subscriptions/${name}`
  )
}
verifyPackagedInputs(fixtureDirectory)
const hostNamespaces = Object.fromEntries(
  ['pid', 'net', 'mnt'].map((name) => [name, fs.readlinkSync(`/proc/self/ns/${name}`)])
)
const result = spawnSync('bwrap', launch, {
  cwd: root,
  stdio: 'inherit',
  env: {
    ...comparisonEnvironment(process.env),
    HOME: path.join(work, 'home'),
    TMPDIR: path.join(work, 'tmp'),
    TZ: 'UTC',
    VIDBEE_SUBSCRIPTIONS_HOST_NAMESPACES: JSON.stringify(hostNamespaces)
  },
  timeout: 600_000
})
// Remove the disposable observer copy inside containment after its namespace
// has ended. Keeping copied *.test files would contaminate root test discovery.
const cleanup = spawnSync(
  'bwrap',
  containedLaunch(work, ['/usr/bin/find', staged, '-depth', '-delete']),
  { encoding: 'utf8' }
)
assert.equal(cleanup.status, 0, `Contained observer-copy cleanup failed: ${cleanup.stderr}`)
// Candidate files in work are intentionally not read by this host process.
assert.deepEqual(
  await buildInputs(build),
  manifest,
  'Packaged build changed during characterization'
)
console.log(
  JSON.stringify({
    work,
    exit: result.status,
    signal: result.signal,
    asar: manifest['resources/app.asar']
  })
)
assertPackagedExit(result)
