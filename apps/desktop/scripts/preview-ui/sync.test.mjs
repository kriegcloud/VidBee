import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { assert, it } from '@effect/vitest'
import { capture } from '../../../../scripts/repository.mjs'
import { syncPreview } from './sync.mjs'

it('fast-forwards a clean preview only, preserving untracked work and divergent commits', () => {
  const dir = mkdtempSync(join(tmpdir(), 'preview-sync-'))
  const git = (...args) =>
    capture(
      'git',
      [
        '-c',
        'user.name=Fixture',
        '-c',
        'user.email=test@example.invalid',
        '-c',
        'commit.gpgsign=false',
        '-c',
        'core.hooksPath=/dev/null',
        ...args
      ],
      dir
    )
  try {
    git('init', '-q', '-b', 'main')
    git('commit', '--allow-empty', '-m', 'initial')
    git('branch', 'preview')
    git('commit', '--allow-empty', '-m', 'next')
    assert.throws(() => syncPreview(dir, '.'), /preview worktree/)
    git('switch', 'preview')
    const edit = join(dir, 'notes')
    writeFileSync(edit, 'feedback')
    assert.throws(() => syncPreview(dir, '.'), /clean checkout/)
    rmSync(edit)
    assert.equal(syncPreview(dir, '.'), git('rev-parse', 'main'))
    git('commit', '--allow-empty', '-m', 'unpublished')
    const head = git('rev-parse', 'HEAD')
    assert.throws(() => syncPreview(dir, '.'), /unmerged/)
    assert.equal(git('rev-parse', 'HEAD'), head)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})
