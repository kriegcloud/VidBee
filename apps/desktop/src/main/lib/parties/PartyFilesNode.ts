import type { BigIntStats } from 'node:fs'
import { constants } from 'node:fs'
import { access, lstat, open, stat } from 'node:fs/promises'
import { dirname, isAbsolute, join, normalize, relative, sep } from 'node:path'
import * as MutableHashSet from 'effect/MutableHashSet'
import type { MemberReport } from './GalleryReports'

export const isPhysicalPath = (path: string): boolean => isAbsolute(path) && !path.includes('\0')

export const physicalStamp = (stats: BigIntStats): string | null =>
  stats.isFile()
    ? `1:${stats.dev}:${stats.ino}:${stats.size}:${stats.mtimeNs}:${stats.ctimeNs}`
    : null

export const namedStamp = async (path: string): Promise<string | null> =>
  physicalStamp(await lstat(path, { bigint: true }))

export const deviceFromStamp = (stamp: string | null): bigint | undefined => {
  const device = stamp === null ? undefined : /^1:(\d+):/.exec(stamp)?.[1]
  return device === undefined ? undefined : BigInt(device)
}

export type FilePresence =
  | { readonly state: 'present'; readonly device: bigint; readonly stamp: string }
  | { readonly state: 'missing' | 'unavailable' }

const errno = (error: unknown): unknown =>
  typeof error === 'object' && error !== null && 'code' in error ? error.code : undefined

/**
 * A failed lookup is confirmed only on a reachable directory. To climb past deleted directories
 * we require the former device, or an explicitly trusted local directory for legacy downloads.
 * An unplugged drive can leave an empty mount folder, so another device never confirms a deletion.
 */
export const probePhysicalFile = async (
  path: string,
  formerDevice?: bigint,
  localDirectory?: string
): Promise<FilePresence> => {
  const unavailable: FilePresence = { state: 'unavailable' }
  if (!isPhysicalPath(path)) {
    return unavailable
  }
  try {
    const info = await lstat(path, { bigint: true })
    const stamp = physicalStamp(info)
    // Linux can number the same drive differently after a restart. A file that is here is
    // present. Its stamp tells the caller whether it is still the version it knew.
    return stamp === null ? unavailable : { state: 'present', device: info.dev, stamp }
  } catch (error) {
    if (errno(error) !== 'ENOENT') {
      return unavailable
    }
  }

  const parent = dirname(path)
  let directory = parent
  // Bound pathological paths. Check the first reachable parent, never skip an I/O or access error.
  for (let depth = 0; depth < 32; depth += 1) {
    try {
      const entry = await lstat(directory, { bigint: true })
      const info = entry.isSymbolicLink()
        ? await stat(directory, { bigint: true }).catch(() => undefined)
        : entry
      if (info === undefined || !info.isDirectory()) {
        return unavailable
      }
      await access(directory, constants.R_OK + constants.X_OK)
      if (formerDevice !== undefined) {
        if (formerDevice !== info.dev) {
          return unavailable
        }
      } else if (localDirectory === undefined) {
        return unavailable
      } else {
        const inside = relative(localDirectory, directory)
        const local =
          inside === '' ||
          (!isAbsolute(inside) && inside !== '..' && !inside.startsWith(`..${sep}`))
        if (local) {
          const anchor = await stat(localDirectory, { bigint: true })
          if (info.dev !== anchor.dev) {
            return unavailable
          }
        } else {
          return unavailable
        }
      }
      // The original lookup may have raced a rename or a mount transition.
      try {
        await lstat(path)
        return unavailable
      } catch (error) {
        if (errno(error) !== 'ENOENT') {
          return unavailable
        }
      }
      const current = await stat(directory, { bigint: true })
      return current.dev === info.dev && current.ino === info.ino
        ? { state: 'missing' }
        : unavailable
    } catch (error) {
      if (errno(error) !== 'ENOENT') {
        return unavailable
      }
    }
    const above = dirname(directory)
    if (above === directory) {
      break
    }
    directory = above
  }
  return unavailable
}

// Refuse final symlinks and prevent a swapped FIFO from blocking open on POSIX.
export const openPhysicalFile = (path: string) =>
  open(path, constants.O_RDONLY + (constants.O_NOFOLLOW ?? 0) + (constants.O_NONBLOCK ?? 0))

export const partyWorkerPath = (directory: string, file: string) =>
  join(directory.replace(/([/\\])app\.asar([/\\])/, '$1app.asar.unpacked$2'), file)

// A private input can change or be replaced while it is open. Check both the
// handle and the name, and never pass a partial buffer to a parser or decoder.
export const readStablePhysicalFile = async (
  path: string,
  options: {
    maxBytes: number
    expectedStamp?: string
    signal?: AbortSignal
    onChunk?: (chunk: Buffer) => void
  }
) => {
  const { maxBytes, signal, expectedStamp, onChunk } = options
  signal?.throwIfAborted()
  if (!isPhysicalPath(path)) {
    return null
  }
  const before = await namedStamp(path)
  if (before === null || (expectedStamp !== undefined && expectedStamp !== before)) {
    throw new Error('Not the expected regular file')
  }
  const file = await openPhysicalFile(path)
  try {
    const stat = await file.stat({ bigint: true })
    if (stat.size < 1n || stat.size > BigInt(maxBytes) || physicalStamp(stat) !== before) {
      return null
    }
    signal?.throwIfAborted()
    const data = Buffer.alloc(Number(stat.size))
    for (let offset = 0; offset < data.length; ) {
      signal?.throwIfAborted()
      const length = Math.min(1024 * 1024, data.length - offset)
      const { bytesRead } = await file.read(data, offset, length, offset)
      if (!bytesRead) {
        throw new Error('Short file read')
      }
      onChunk?.(data.subarray(offset, offset + bytesRead))
      offset += bytesRead
    }
    if (
      physicalStamp(await file.stat({ bigint: true })) !== before ||
      (await namedStamp(path)) !== before
    ) {
      throw new Error('File changed during read')
    }
    signal?.throwIfAborted()
    return data
  } finally {
    await file.close()
  }
}

// Record only stat data until the account has been linked.
export const validateGalleryPaths = async (
  paths: readonly string[]
): Promise<MemberReport['members']> => {
  const valid: MemberReport['members'][number][] = []
  const seen = MutableHashSet.empty<string>()
  for (const candidate of paths) {
    if (!isPhysicalPath(candidate)) {
      continue
    }
    const file = normalize(candidate)
    if (MutableHashSet.has(seen, file)) {
      continue
    }
    MutableHashSet.add(seen, file)
    const info = await lstat(file, { bigint: true }).catch(() => undefined)
    const stamp = info && info.size > 0n ? physicalStamp(info) : null
    if (stamp !== null) {
      valid.push({ path: file, stamp })
    }
  }
  return valid
}
