import fs from 'node:fs'
import path from 'node:path'
import { spawnSync } from 'node:child_process'
import { containedLaunch } from './containment.mjs'
import { sourcePolicy } from './source-policy.mjs'
import { scratchIO } from './scratch-io.mjs'

// These files test the boundary itself: they start Bubblewrap and run only harness
// code, never application source. Ubuntu refuses a boundary inside a boundary, so
// they start theirs from the host, like the packaged launchers do.
const boundaryFiles = ['containment.node.ts', 'scratch-io.node.ts', 'teardown.node.ts']
const files = fs.readdirSync('scripts/desktop-foundation').filter(name => name.endsWith('.node.ts'))
const nodeTests = names => [process.execPath, '--import', 'tsx', '--test', ...names.map(name => `scripts/desktop-foundation/${name}`)]
// These cases are synchronous CPU work: each reloads whole source graphs in fresh VM
// state. Vitest's 5 s default measured the load of the host, not a hang.
const caseTimeout = '--testTimeout=30000'
const boundaryCommand = nodeTests(boundaryFiles)
const commands = [boundaryCommand, nodeTests(files.filter(name => !boundaryFiles.includes(name))), ['bun', 'x', '--bun', 'vitest', 'run', caseTimeout, 'scripts/desktop-foundation/foundation.test.mjs']]
const parent = process.env.TMPDIR ?? '/tmp'
const work = fs.mkdtempSync(path.join(parent, 'foundation-source-'))
fs.mkdirSync(path.join(work, 'tmp')); fs.mkdirSync(path.join(work, 'home'))
const bunProbe=spawnSync('bun',['-p','process.execPath'],{encoding:'utf8'})
if(bunProbe.status!==0)throw Error('Bun runtime discovery failed')
const bun=fs.realpathSync(bunProbe.stdout.trim()),runtimes=[path.dirname(bun)]
const runtimePath=[path.dirname(process.execPath),path.dirname(bun),'/usr/bin','/bin'].join(path.delimiter)
// The host's XDG paths may be outside the namespace. Keep caches and Vitest
// state inside this run even when the caller sets all four locations.
const env = {
  ...process.env,
  PATH: runtimePath,
  HOME: path.join(work, 'home'),
  TMPDIR: path.join(work, 'tmp'),
  BUN_TMPDIR: path.join(work, 'tmp'),
  XDG_CONFIG_HOME: path.join(work, 'home', '.config'),
  XDG_CACHE_HOME: path.join(work, 'home', '.cache'),
  XDG_DATA_HOME: path.join(work, 'home', '.local', 'share'),
  XDG_STATE_HOME: path.join(work, 'home', '.local', 'state')
}
const probe = spawnSync('bwrap', containedLaunch(work, ['/usr/bin/true']), { encoding: 'utf8' })
const available = probe.status === 0
const mode = sourcePolicy(available, process.env)
if (mode === 'uncontained') console.error(`UNCONTAINED DIAGNOSTIC: not containment acceptance. ${probe.error?.message ?? probe.stderr.trim()}`)
try {
  for (const command of commands) {
    const result = available && command !== boundaryCommand
      ? spawnSync('bwrap', containedLaunch(work, command, runtimes), { stdio: 'inherit', env })
      : spawnSync(command[0], command.slice(1), { stdio: 'inherit', ...(available ? { env } : {}) })
    if (result.status !== 0) process.exitCode = result.status ?? 1
    if (process.exitCode) break
  }
} finally {
  const trace=path.join(work,'tmp/foundation-import-trace.json')
  // The full import trace is a diagnostic, kept only on request.
  if (process.env.VIDBEE_FOUNDATION_TRACE) {
    try { fs.writeFileSync(process.env.VIDBEE_FOUNDATION_TRACE, await scratchIO(work).readFile(trace)) }
    catch (error) { console.error(`Trace export refused: ${error.message}`); process.exitCode = 1 }
  }
  // Cleanup resolves candidate entries only inside the same boundary. Keep the
  // directory for diagnosis when no boundary is available.
  if (available) {
    const cleanup = spawnSync('bwrap', containedLaunch(work, ['/usr/bin/find', work, '-mindepth', '1', '-delete']), {encoding:'utf8'})
    if (cleanup.status !== 0) { console.error(cleanup.stderr); process.exitCode = 1 }
    else fs.rmdirSync(work)
  } }
