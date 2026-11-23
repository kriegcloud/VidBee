import os from 'node:os'
import path from 'node:path'
import { resolvePathWithHome as resolve } from './HomePath.service'
export const resolvePathWithHome = (rawPath?: string | null): string | undefined => {
  const trimmed = rawPath?.trim()
  if (!trimmed) {
    return undefined
  }
  return resolve(trimmed, { home: () => os.homedir(), join: (...parts) => path.join(...parts) })
}
