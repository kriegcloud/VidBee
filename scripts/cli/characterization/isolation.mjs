import { spawnSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, writeFileSync, existsSync, realpathSync, rmSync } from 'node:fs';
import { homedir, tmpdir, userInfo } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { containedLaunch } from '../../desktop-foundation/containment.mjs';
export const repo = fileURLToPath(new URL('../../../', import.meta.url));
// The worker environment has no system PATH, so name both programs in full.
const bubblewrap = '/usr/bin/bwrap';
const namespaces = ['--user', '--map-root-user', '--mount', '--net', '--pid', '--fork', '--kill-child=SIGKILL', '--mount-proc'];
// Bubblewrap is the desktop suites' empty-root boundary. Ubuntu lets it create user
// namespaces through its AppArmor profile, but refuses plain unshare. Hosted CI has no
// Bubblewrap and allows unshare. Without either, nothing runs and the reason names both.
function boundary(scratch) {
  const attempts = [
    [bubblewrap, containedLaunch(scratch, ['/usr/bin/true'])],
    ['/usr/bin/unshare', [...namespaces, '/usr/bin/true']]
  ];
  const refusals = [];
  for (const [command, args] of attempts) {
    const probe = spawnSync(command, args, { encoding: 'utf8', timeout: 10_000 });
    if (probe.status === 0) return command;
    refusals.push(`${command}: ${probe.error?.message ?? (probe.stderr.trim() || `exit ${probe.status}, signal ${probe.signal}`)}`);
  }
  rmSync(scratch, { recursive: true, force: true });
  throw Error(`CLI isolation needs Bubblewrap with permission to create user namespaces, or unprivileged unshare. This host provides neither.\n${refusals.join('\n')}`);
}
// Bubblewrap mounts only system directories, the checkout and this Node. Name every
// other directory the command reads (inputs) or changes in place (writable). Bun keeps
// its node shim at a fixed path below /tmp, so /tmp is private and disposable.
export function isolated(args, timeout = 28_800_000, scratchParent = tmpdir(), { inputs = [], writable = [] } = {}) {
  const scratch = mkdtempSync(join(realpathSync(scratchParent), 'foundation-cli-'));
  const command = boundary(scratch);
  const env = { PATH: join(scratch, 'bin'), TZ: process.env.TZ ?? 'UTC', LANG: 'C.UTF-8', LC_ALL: 'C.UTF-8', VIDBEE_CLI_PORTED: process.env.VIDBEE_CLI_PORTED ?? '0', CLI_ISOLATED:'1', VIDBEE_GOLDEN_REFERENCE: process.env.VIDBEE_GOLDEN_REFERENCE ?? '0' };
  for (const key of ['HOME', 'TMPDIR', 'XDG_CONFIG_HOME', 'XDG_CACHE_HOME', 'XDG_DATA_HOME', 'XDG_STATE_HOME', 'XDG_RUNTIME_DIR', 'APPDATA', 'LOCALAPPDATA', 'PATH']) {
    if (key !== 'PATH') env[key] = join(scratch, key);
    mkdirSync(env[key], { recursive: true });
  }
  for (const key of ['VIDBEE_AUTOMATION_DESCRIPTOR', 'VIDBEE_MCP_CONFIG']) { env[key] = join(scratch, key); writeFileSync(env[key], '{}'); }
  // The worker may rewrite this file in place to test lookups without HOME.
  const account = join(scratch, 'passwd'); env.CLI_ACCOUNT_FILE = account;
  const uid = command === bubblewrap ? process.getuid() : 0;
  writeFileSync(account, `fixture:x:${uid}:0:Fixture:${env.HOME}:/bin/sh\n`);
  const node = realpathSync(process.env.CLI_NODE ?? process.execPath);
  const empty = join(scratch, 'empty'); mkdirSync(empty);
  // Mount before importing any reference/candidate code. Hide alternate home lookups too.
  // A golden child already has synthetic HOME; passwd still identifies the owner.
  const homes = [homedir(), userInfo().homedir];
  const masks = homes.flatMap(home => ['.config', '.local/opt'].map(part => join(home, part)))
    .filter((path, index, paths) => paths.indexOf(path) === index && existsSync(path));
  env.CLI_MASKED_PATHS=JSON.stringify(masks);
  const script = '/usr/bin/mount --make-rprivate /; /usr/bin/mount --bind "$1" /etc/passwd; shift; empty=$1; shift; count=$1; shift; while [ "$count" -gt 0 ]; do /usr/bin/mount --bind "$empty" "$1" || exit; shift; count=$((count-1)); done; /usr/bin/ip link set lo up && exec "$@"';
  const launch = command === bubblewrap
    ? containedLaunch(scratch, [node, ...args], [dirname(node), ...inputs], { privateTmp: true, writable, account })
    : [...namespaces, '/bin/sh', '-ec', script, 'cli-isolation', account, empty, String(masks.length), ...masks, node, ...args];
  const result = spawnSync(command, launch, { cwd: repo, env, encoding: 'utf8', timeout, maxBuffer: 32 * 1024 * 1024 });
  if (result.status === 0) rmSync(scratch, { recursive: true, force: true });
  return result;
}
