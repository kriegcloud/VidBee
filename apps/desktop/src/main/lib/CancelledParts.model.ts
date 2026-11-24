import { readdir, rm, stat } from 'node:fs/promises'
import path from 'node:path'

const minStemLength = 8

/**
 * Media basename used to recognize leftover partial files.
 *
 * **Example** (Strip a partial suffix)
 *
 * ```ts
 * import { mediaBasenameFromPath } from "./CancelledParts.model.js"
 * mediaBasenameFromPath("/tmp/clip.mp4.part") === "clip.mp4"
 * ```
 *
 * @category utilities
 * @since 0.0.0
 */
export const mediaBasenameFromPath = (filePath: string): string | null => {
  const base = path.basename(filePath.trim())
  if (!base || base === '.' || base === '..') {
    return null
  }
  const stripped = base.replace(/(?:\.(?:part|ytdl)|-Frag\d+)+$/g, '')
  return stripped || null
}

/**
 * True when a directory entry is a partial for one known output basename.
 *
 * **Example** (A finished file is not a partial)
 *
 * ```ts
 * import { isCancelledDownloadPartFile } from "./CancelledParts.model.js"
 * isCancelledDownloadPartFile("clip.mp4", ["clip.mp4"]) === false
 * ```
 *
 * @category utilities
 * @since 0.0.0
 */
export const isCancelledDownloadPartFile = (
  fileName: string,
  basenames: readonly string[]
): boolean => {
  for (const basename of basenames) {
    if (!basename || fileName === basename) {
      continue
    }
    const stem = basename.includes('.') ? basename.slice(0, basename.lastIndexOf('.')) : basename
    const prefixes = [basename]
    if (stem !== basename && stem.length >= minStemLength) {
      prefixes.push(stem)
    }
    for (const prefix of prefixes) {
      if (!(fileName.startsWith(`${prefix}.`) || fileName.startsWith(`${prefix}-`))) {
        continue
      }
      const rest = fileName.slice(prefix.length)
      if (/\.(?:part|ytdl)(?:$|[.-])/.test(rest) || /\.part-Frag\d+/.test(rest)) {
        return true
      }
    }
  }
  return false
}

const isInsideDirectory = (root: string, directory: string): boolean => {
  const relative = path.relative(root, directory)
  return relative === '' || !(relative.startsWith('..') || path.isAbsolute(relative))
}

const outputPathsFromLog = (log: string): string[] => {
  const found: string[] = []
  for (const line of log.split(/\r?\n/)) {
    const marked = line.indexOf('__VIDBEE_OUTPUT_PATH__:')
    if (marked >= 0) {
      const candidate = line.slice(marked + '__VIDBEE_OUTPUT_PATH__:'.length).trim()
      if (candidate) {
        found.push(candidate)
      }
      continue
    }
    const destination = line.indexOf('Destination:')
    if (destination >= 0) {
      const candidate = line
        .slice(destination + 'Destination:'.length)
        .trim()
        .replace(/^["']|["']$/g, '')
      if (candidate) {
        found.push(candidate)
      }
    }
  }
  return found
}

/**
 * Directories and basenames whose partial files a cancellation may remove.
 * Directory order is first-seen order. Names follow that same order.
 *
 * **Example** (An empty input has no targets)
 *
 * ```ts
 * import { cancelledPartTargets } from "./CancelledParts.model.js"
 * cancelledPartTargets({}).length === 0
 * ```
 *
 * @category utilities
 * @since 0.0.0
 */
export const cancelledPartTargets = (input: {
  readonly downloadDir?: string | null
  readonly filePath?: string | null
  readonly log?: string | null
  readonly outputTemplate?: string | null
}): Array<{ directory: string; basenames: string[] }> => {
  const downloadDir = input.downloadDir?.trim() ?? ''
  const grouped: Array<{ directory: string; basenames: string[] }> = []
  const add = (filePath: string | null | undefined): void => {
    if (!filePath?.trim()) {
      return
    }
    const resolved = path.resolve(filePath.trim())
    const directory = path.dirname(resolved)
    if (downloadDir && !isInsideDirectory(path.resolve(downloadDir), directory)) {
      return
    }
    const basename = mediaBasenameFromPath(resolved)
    if (!basename) {
      return
    }
    const found = grouped.find((group) => group.directory === directory)
    if (found) {
      if (!found.basenames.includes(basename)) {
        found.basenames.push(basename)
      }
      return
    }
    grouped.push({ directory, basenames: [basename] })
  }
  add(input.filePath)
  for (const candidate of outputPathsFromLog(input.log ?? '')) {
    add(candidate)
  }
  const template = input.outputTemplate?.trim() ?? ''
  const concreteTemplate =
    template.length > 0 &&
    !template.includes('%(') &&
    !template.includes('/') &&
    !template.includes('\\')
  if (downloadDir && concreteTemplate) {
    add(path.join(downloadDir, template))
  }
  return grouped
}

/**
 * Disk calls used while removing cancelled partials. The default is `node:fs/promises`.
 *
 * @category models
 * @since 0.0.0
 */
export interface CancelledPartIo {
  readonly readdir: (directory: string) => Promise<readonly string[]>
  readonly rm: (filePath: string) => Promise<void>
  readonly stat: (filePath: string) => Promise<{ readonly isFile: () => boolean }>
}

/**
 * Delete leftover partial files for one cancelled download. Only regular files whose
 * names match `basenames` are removed, in directory order. A stat or rm error is skipped.
 *
 * **Example** (An empty basename list removes nothing)
 *
 * ```ts
 * import { deleteCancelledDownloadParts } from "./CancelledParts.model.js"
 * deleteCancelledDownloadParts("/tmp/downloads", []).then((names) => names.length === 0)
 * ```
 *
 * @category utilities
 * @since 0.0.0
 */
export const deleteCancelledDownloadParts = async (
  directory: string,
  basenames: readonly string[],
  io: CancelledPartIo = {
    readdir,
    stat,
    rm: (filePath) => rm(filePath, { force: true, recursive: false })
  }
): Promise<string[]> => {
  const known = basenames.filter((name) => name.length > 0)
  if (!directory || known.length === 0) {
    return []
  }
  let entries: readonly string[]
  try {
    entries = await io.readdir(directory)
  } catch {
    return []
  }
  const removed: string[] = []
  for (const fileName of entries) {
    if (!isCancelledDownloadPartFile(fileName, known)) {
      continue
    }
    const fullPath = path.join(directory, fileName)
    try {
      const info = await io.stat(fullPath)
      if (!info.isFile()) {
        continue
      }
      await io.rm(fullPath)
      removed.push(fileName)
    } catch {
      // Another owner may have removed the file already.
    }
  }
  return removed
}
