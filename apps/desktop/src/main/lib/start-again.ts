import type { RelaunchOptions } from 'electron'

/**
 * How to start the app again for a launch that arrived while this process quits.
 * An AppImage and a portable build run from a folder that goes away with the process, so
 * their outer file is started instead.
 */
export const startAgainOptions = (
  argv: readonly string[],
  env: Readonly<Record<string, string | undefined>>,
  executable: string
): RelaunchOptions => {
  const args = argv.slice(1)
  // A program that was itself started by another AppImage inherits that one's variables.
  const mounted = env.APPIMAGE && env.APPDIR && executable.startsWith(`${env.APPDIR}/`)
  const execPath = mounted ? env.APPIMAGE : env.PORTABLE_EXECUTABLE_FILE
  return execPath ? { args, execPath } : { args }
}
