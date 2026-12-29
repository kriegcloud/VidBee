import { resolve } from 'node:path'
import { attempt, capture, projectRemote } from '../../../../scripts/repository.mjs'

// Only an explicit sync can move the preview branch. Ordinary previews stay offline-capable.
export function syncPreview(root, remote = projectRemote(root)) {
  const git = (...args) => capture('git', args, root)
  if (!remote) {
    throw new Error('No VidBee project remote found.')
  }
  const branch = git('branch', '--show-current')
  if (!branch || branch === 'main') {
    throw new Error('Sync requires a preview worktree branch.')
  }
  if (git('status', '--porcelain')) {
    throw new Error('Keep local edits. Sync requires a clean checkout.')
  }
  git('fetch', '--quiet', remote, 'main')
  const target = git('rev-parse', 'FETCH_HEAD')
  if (attempt('git', ['merge-base', '--is-ancestor', 'HEAD', target], root) === undefined) {
    throw new Error('This branch has unmerged commits. Sync left it unchanged.')
  }
  git('merge', '--ff-only', '--no-overwrite-ignore', target)
  return target
}

if (import.meta.main) {
  const root = resolve(import.meta.dirname, '../../../..')
  console.log('Preview checkout aligned with main at', syncPreview(root))
  console.log('Restart the preview to load any server changes.')
}
