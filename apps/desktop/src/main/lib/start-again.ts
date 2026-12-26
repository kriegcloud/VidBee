import { existsSync } from 'node:fs'
import { resolve } from 'node:path'
import type { RelaunchOptions } from 'electron'

/** Give the files that a launch names their full path, as the app starts again in another folder. */
export const withFullPaths = (argv: readonly string[], folder: string): string[] => {
  const end = argv.indexOf('--')
  return argv.map((argument, index) => {
    const path = resolve(folder, argument)
    // After "--" a dash is the first letter of a name.
    const isOption = argument.startsWith('-') && (end < 0 || index <= end)
    // A file that is gone keeps its folder too. Options and addresses are no names of files.
    const isName = existsSync(path) || !(isOption || argument.includes('://'))
    return argument && isName ? path : argument
  })
}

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
