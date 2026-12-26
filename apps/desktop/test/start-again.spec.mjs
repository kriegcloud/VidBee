import { expect, it } from '@effect/vitest'
import { bootObservations } from '../../../scripts/desktop-foundation/boot-observe.mjs'
import { sourceLoader } from '../../../scripts/desktop-foundation/source-harness.mjs'

it('starts the app again for a launch that arrives while it quits', async () => {
  const [{ running, quitting, prepared }] = await bootObservations('second-launch')
  const again = [['relaunch', { args: ['--from-second', 'vidbee://open'] }]]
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
