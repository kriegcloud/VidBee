import os from 'node:os'
import path from 'node:path'
import { resolvePathWithHome as resolve } from './path-helpers'
export const resolvePathWithHome = (rawPath?: string | null): string | undefined =>
  resolve(rawPath, { home: () => os.homedir(), join: (...parts) => path.join(...parts) })
