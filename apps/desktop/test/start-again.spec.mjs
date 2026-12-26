import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it } from '@effect/vitest'
import { bootObservations } from '../../../scripts/desktop-foundation/boot-observe.mjs'
import { sourceLoader } from '../../../scripts/desktop-foundation/source-harness.mjs'

it('starts the app again for a launch that arrives while it quits', async () => {
  const [{ running, quitting, prepared }] = await bootObservations('second-launch')
  const again = [
    ['relaunch', { args: ['--from-second', 'vidbee://open', '<checkout>/package.json'] }]
  ]
  expect(running.length).toBeGreaterThan(0)
  expect(running.map(([event]) => event)).not.toContain('relaunch')
  expect(quitting).toEqual(again)
  expect(prepared).toEqual(again)
})

it('starts the outer file of an AppImage and of a portable build', () => {
  const { startAgainOptions } = sourceLoader({})('apps/desktop/src/main/lib/start-again.ts')
  const argv = ['/anything', 'vidbee://open']
  const args = ['vidbee://open']
  const image = { APPIMAGE: '/home/a/VidBeep.AppImage', APPDIR: '/tmp/.mount_a' }
  expect(startAgainOptions(argv, {}, '/opt/vidbee')).toEqual({ args })
  expect(startAgainOptions(argv, image, '/tmp/.mount_a/vidbee')).toEqual({
    args,
    execPath: '/home/a/VidBeep.AppImage'
  })
  expect(startAgainOptions(argv, image, '/opt/vidbee')).toEqual({ args })
  expect(
    startAgainOptions(argv, { PORTABLE_EXECUTABLE_FILE: 'D:\\VidBeep.exe' }, 'C:\\Temp\\vidbee.exe')
  ).toEqual({ args, execPath: 'D:\\VidBeep.exe' })
})

it('names the files of a launch in full, as the next process starts in another folder', () => {
  const { withFullPaths } = sourceLoader({})('apps/desktop/src/main/lib/start-again.ts')
  const folder = mkdtempSync(join(tmpdir(), 'vidbee-again-'))
  try {
    writeFileSync(join(folder, 'clip.mp4'), '')
    const others = ['--hidden', '', 'vidbee://open', join(folder, 'clip.mp4')]
    expect(withFullPaths(['clip.mp4', 'gone.mp4', ...others], folder)).toEqual([
      join(folder, 'clip.mp4'),
      join(folder, 'gone.mp4'),
      ...others
    ])
    // After "--" a dash is the first letter of a name.
    expect(withFullPaths(['--hidden', '--', '-gone.mp4', 'vidbee://open'], folder)).toEqual([
      '--hidden',
      '--',
      join(folder, '-gone.mp4'),
      'vidbee://open'
    ])
  } finally {
    rmSync(folder, { force: true, recursive: true })
  }
})
