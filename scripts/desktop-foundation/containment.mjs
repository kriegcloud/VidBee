import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const checkout = fileURLToPath(new URL('../../', import.meta.url)).replace(/\/$/, '')
const systemDirectories = ['bin', 'lib', 'lib64']
// Merged-/usr hosts link these names into /usr, but to different places: Arch
// points /lib64 at usr/lib, Ubuntu at usr/lib64, where the ELF loader lives.
// Repeat the host's own link. A host without merged /usr has a real directory.
export function systemMounts(host = '/') {
  return systemDirectories.flatMap(name => {
    const source = path.join(host, name)
    const entry = fs.lstatSync(source, { throwIfNoEntry: false })
    if (!entry) return []
    if (!entry.isSymbolicLink()) return ['--ro-bind', source, `/${name}`]
    // Only /usr is mounted, so a link to anywhere else could not resolve.
    const target = path.relative(path.resolve(host), path.resolve(host, fs.readlinkSync(source)))
    assert(target.startsWith('usr/'), `/${name} must link into /usr, not to ${target}`)
    return ['--symlink', target, `/${name}`]
  })
}
// Empty root: no home, /run, host /tmp, sockets or host procfs are inherited.
// Explicit read-only mounts supply system libraries/tools, configuration and selected inputs.
export function containedLaunch(work, command, inputs = [], { privateTmp = false, writable = [], account } = {}) {
  assert(path.isAbsolute(work) && path.basename(work).startsWith('foundation-'))
  const args = ['--die-with-parent', '--unshare-pid', '--unshare-ipc', '--unshare-uts', '--unshare-net',
    '--ro-bind', '/usr', '/usr', ...systemMounts(),
    '--dir', '/etc', '--dir', '/run', '--dev', '/dev', '--proc', '/proc',
    // Source tests write through TMPDIR inside work. A writable /tmp would
    // also allow a second, private file at the path of a sibling of work.
    // Packaged launchers need a disposable runtime mount for sockets and media.
    privateTmp ? '--tmpfs' : '--dir', '/tmp']
  for (const file of ['/etc/ld.so.cache', '/etc/fonts', '/etc/localtime', '/etc/nsswitch.conf', '/etc/resolv.conf']) {
    if (fs.existsSync(file)) args.push('--ro-bind', file, file)
  }
  for (const input of [checkout, path.dirname(process.execPath), ...inputs]) {
    const real = fs.realpathSync(input)
    args.push('--ro-bind', real, input)
  }
  // Only the CLI boundary uses these: directories it must change in place, and
  // a synthetic passwd file so that account lookups never name the host's owner.
  for (const directory of writable) args.push('--bind', fs.realpathSync(directory), directory)
  if (account) args.push('--ro-bind', account, '/etc/passwd')
  args.push('--bind', work, work, '--remount-ro', '/', '--chdir', checkout, '--', ...command)
  return args
}
