import fsPromises from 'node:fs/promises'
import path from 'node:path'
import * as MutableHashSet from 'effect/MutableHashSet'

/** A normal library needs less than half of this for its gallery copies. */
const MAX_BYTES = 1.5 * 1024 ** 3
/** Clean up to a little below the limit, or every new picture would start the next cleaning. */
const TARGET = 0.9
const DAY_MS = 24 * 60 * 60 * 1000

/** Only names that the poster cache gives. Downloaded thumbnails share the folder and must stay. */
const OWN_NAME =
  /^(?:poster-[0-9a-f]{40}(?:-\d+)?\.jpg|tile-(?:480|800)-[0-9a-f]{40}\.(?:jpg|png))$/
/** The same names while a picture is written. A quit or crash leaves such a file behind. */
const OWN_UNFINISHED = /^(?:poster|tile-(?:480|800))-[0-9a-f]{40}(?:-\d+)?\.(?:jpg|png)\.\d+\.tmp$/

/**
 * Keeps the pictures that the poster cache made below a size. The one that was not used for longest
 * leaves first. A picture that this session showed or is making never leaves, as it may be on screen.
 */
export class PosterLimit {
  private readonly maxBytes: number
  private readonly inUse = MutableHashSet.empty<string>()
  private total: number | undefined
  /** The size that starts the next cleaning. It is above the limit while everything is in use. */
  private cleanAbove = 0
  private cleaning: Promise<void> | undefined

  constructor(maxBytes = MAX_BYTES) {
    this.maxBytes = maxBytes
  }

  /** Mark a picture as in use. Call it before looking for the file, so that a cleaning that runs meanwhile leaves it. */
  hold(file: string): void {
    MutableHashSet.add(this.inUse, path.basename(file))
  }

  /** The time of the last use has to outlive this session. Once a day is exact enough. */
  async touch(file: string, usedAt: number): Promise<void> {
    if (Date.now() - usedAt > DAY_MS) {
      const now = new Date()
      await fsPromises.utimes(file, now, now).catch(() => undefined)
    }
  }

  /** Count a new picture. Never rejects, and the caller does not have to wait for a cleaning. */
  async added(directory: string, bytes: number): Promise<void> {
    if (this.total !== undefined) {
      this.total += bytes
    }
    if (this.total === undefined || this.total > this.cleanAbove) {
      this.cleaning ??= this.clean(directory)
        .catch(() => undefined)
        .finally(() => {
          this.cleaning = undefined
        })
      await this.cleaning
    }
  }

  private async clean(directory: string): Promise<void> {
    const files: Array<{ name: string; size: number; used: number }> = []
    for (const name of await fsPromises.readdir(directory)) {
      const unfinished = OWN_UNFINISHED.test(name)
      if (!(unfinished || OWN_NAME.test(name))) {
        continue
      }
      const info = await fsPromises.lstat(path.join(directory, name)).catch(() => null)
      if (!info?.isFile()) {
        continue
      }
      if (!unfinished) {
        files.push({ name, size: info.size, used: info.mtimeMs })
      } else if (Date.now() - info.mtimeMs > DAY_MS) {
        await fsPromises.rm(path.join(directory, name), { force: true })
      }
    }
    let total = files.reduce((sum, { size }) => sum + size, 0)
    if (total > this.maxBytes) {
      for (const { name, size } of files.sort((left, right) => left.used - right.used)) {
        if (total <= this.maxBytes * TARGET) {
          break
        }
        if (!MutableHashSet.has(this.inUse, name)) {
          await fsPromises.rm(path.join(directory, name), { force: true })
          total -= size
        }
      }
    }
    this.total = total
    this.cleanAbove = Math.max(this.maxBytes, total * 1.1)
  }
}
