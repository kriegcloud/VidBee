import { execFile } from 'node:child_process'
import fs from 'node:fs'
import fsPromises from 'node:fs/promises'
import path from 'node:path'
import { promisify } from 'node:util'
import { APP_PROTOCOL_SCHEME } from '@shared/constants'
import * as MutableHashSet from 'effect/MutableHashSet'
import { app } from 'electron'
import { scopedLoggers } from '../utils/logger'
import { createLimiter, type Limiter } from './concurrency-limiter'
import { ffmpegManager } from './ffmpeg-manager'
import {
  buildPosterArgs,
  type LocalPosterRequest,
  type PosterSource,
  posterSeekPlan,
  posterSourceKey,
  resolvePosterSource,
  resolveVideoStill
} from './local-poster-args'
import { PosterLimit } from './local-poster-limit'
import {
  buildTileArgs,
  isWorthCopying,
  makeTileCopy,
  readTileSource,
  type TileWidth
} from './local-poster-tiles'

export type { LocalPosterRequest } from './local-poster-args'

const execFileAsync = promisify(execFile)

/** A still frame should take well under a second; a stuck probe must not pile up. */
const POSTER_TIMEOUT_MS = 20_000
/**
 * ffmpeg renders allowed at once. A history list mounts a screenful of rows
 * plus overscan, each of which may want a poster; this keeps that from
 * becoming dozens of concurrent ffmpeg processes.
 */
const MAX_CONCURRENT_RENDERS = 2

export interface TilePictureRequest {
  /** Make the copy when there is none. Without it the answer only says whether one could be made. */
  readonly make: boolean
  readonly path: string
  readonly width: TileWidth
}

export interface TilePicture {
  /** No copy exists yet, but this picture can have one. */
  readonly missing: boolean
  /** The copy, or null when the original has to be shown. */
  readonly url: string | null
}

const ORIGINAL: TilePicture = { missing: false, url: null }

export class LocalPosterCache {
  private cacheDir?: string
  private readonly pending: Map<string, Promise<string | null>> = new Map()
  private readonly userDataOverride?: string
  private readonly limit: Limiter
  private readonly store: PosterLimit
  // One copy at a time. The tile shows the original meanwhile, so nobody waits for it.
  private readonly tileLimit = createLimiter(1)
  /** Pictures that ffmpeg could not copy in this session. */
  private readonly failedTiles = MutableHashSet.empty<string>()

  constructor(
    userDataOverride?: string,
    maxConcurrentRenders = MAX_CONCURRENT_RENDERS,
    store = new PosterLimit()
  ) {
    this.userDataOverride = userDataOverride
    this.store = store
    this.limit = createLimiter(maxConcurrentRenders)
  }

  private userDataPath(): string {
    return this.userDataOverride ?? app.getPath('userData')
  }

  private ensureCacheDir(): string {
    if (this.cacheDir) {
      return this.cacheDir
    }
    const dir = path.join(this.userDataPath(), 'thumbnails')
    if (!fs.existsSync(dir)) {
      fs.mkdirSync(dir, { recursive: true })
    }
    this.cacheDir = dir
    return dir
  }

  private toAppProtocolUrl(filePath: string): string {
    const relativePath = path.relative(this.userDataPath(), filePath).replace(/\\/g, '/')
    return `${APP_PROTOCOL_SCHEME}${relativePath}`
  }

  /**
   * App-protocol URL of a poster rendered from the task's own saved media, or
   * null when there is nothing on disk to render from.
   */
  async getPosterUrl(request: LocalPosterRequest): Promise<string | null> {
    return this.share(await resolvePosterSource(request))
  }

  /**
   * App-protocol URL of a wider still of one video, or null when the file is
   * gone or holds no picture. It lies next to the posters under its own name.
   */
  async getVideoStillUrl(filePath: string, width: number): Promise<string | null> {
    return this.share(await resolveVideoStill(filePath, width))
  }

  /** Two requests for the same picture wait for one render. */
  private share(source: PosterSource | null): Promise<string | null> | null {
    if (!source) {
      return null
    }
    const pending = this.pending.get(source.key)
    if (pending) {
      return pending
    }
    const task = this.produce(source).finally(() => {
      this.pending.delete(source.key)
    })
    this.pending.set(source.key, task)
    return task
  }

  /** Serve a cached poster immediately; only real renders wait for a slot. */
  private async produce(source: PosterSource): Promise<string | null> {
    const target = path.join(this.ensureCacheDir(), `poster-${source.key}.jpg`)
    this.store.hold(target)
    const existing = await fsPromises.stat(target).catch(() => null)
    if (existing?.isFile() && existing.size > 0) {
      void this.store.touch(target, existing.mtimeMs)
      return this.toAppProtocolUrl(target)
    }
    return this.limit(() => this.render(source, target))
  }

  /** URL of a finished copy. It then counts as in use, so the size limit leaves it. */
  private async findCached(target: string): Promise<string | null> {
    this.store.hold(target)
    const existing = await fsPromises.stat(target).catch(() => null)
    if (!(existing?.isFile() && existing.size > 0)) {
      return null
    }
    void this.store.touch(target, existing.mtimeMs)
    return this.toAppProtocolUrl(target)
  }

  private async render(source: PosterSource, target: string): Promise<string | null> {
    // Write to a unique temp name so two rows racing on the same file cannot
    // leave a half-written JPEG behind for the next launch to read.
    const temporary = `${target}.${process.pid}.tmp`
    try {
      const ffmpeg = await ffmpegManager.ensureInitialized()
      // A poster without a width of its own keeps the recorded three-argument call.
      const width = source.width === undefined ? [] : ([source.width] as const)
      for (const seek of source.seeks ?? posterSeekPlan(source.path)) {
        try {
          await execFileAsync(ffmpeg, buildPosterArgs(source.path, temporary, seek, ...width), {
            timeout: POSTER_TIMEOUT_MS,
            windowsHide: true
          })
        } catch {
          continue
        }
        const written = await fsPromises.stat(temporary).catch(() => null)
        if (written?.isFile() && written.size > 0) {
          await fsPromises.rename(temporary, target)
          void this.store.added(path.dirname(target), written.size)
          return this.toAppProtocolUrl(target)
        }
      }
      await fsPromises.rm(temporary, { force: true })
      return null
    } catch (error) {
      scopedLoggers.thumbnail.debug('Failed to render local poster:', error)
      await fsPromises.rm(temporary, { force: true }).catch(() => undefined)
      return null
    }
  }

  /**
   * A smaller copy of a saved picture for a gallery tile. The original stays the answer for
   * animations, for pictures that are small already and for every failure.
   */
  async getTilePicture({ make, path: source, width }: TilePictureRequest): Promise<TilePicture> {
    const file = await fsPromises.open(source, 'r').catch(() => null)
    if (!file) {
      return ORIGINAL
    }
    try {
      const info = await file.stat()
      if (!info.isFile()) {
        return ORIGINAL
      }
      const picture = await readTileSource(file)
      if (!(picture && isWorthCopying(picture, width))) {
        return ORIGINAL
      }
      const name = `tile-${width}-${posterSourceKey(source, info)}.${picture.alpha ? 'png' : 'jpg'}`
      const target = path.join(this.ensureCacheDir(), name)
      const found = await this.findCached(target)
      if (found) {
        return { missing: false, url: found }
      }
      if (MutableHashSet.has(this.failedTiles, name)) {
        return ORIGINAL
      }
      if (!make) {
        return { missing: true, url: null }
      }
      return await this.tileLimit(async () => {
        // Another window may have asked for the same copy while this request waited.
        const made = await this.findCached(target)
        if (made) {
          return { missing: false, url: made }
        }
        const temporary = `${target}.${process.pid}.tmp`
        try {
          const ffmpeg = await ffmpegManager.ensureInitialized()
          const done = await makeTileCopy(ffmpeg, file, buildTileArgs(picture, width, temporary))
          const written = done ? await fsPromises.stat(temporary).catch(() => null) : null
          if (written?.isFile() && written.size > 0) {
            await fsPromises.rename(temporary, target)
            void this.store.added(path.dirname(target), written.size)
            return { missing: false, url: this.toAppProtocolUrl(target) }
          }
        } catch (error) {
          scopedLoggers.thumbnail.debug('Failed to make a gallery copy:', error)
        }
        MutableHashSet.add(this.failedTiles, name)
        await fsPromises.rm(temporary, { force: true }).catch(() => undefined)
        return ORIGINAL
      })
    } catch (error) {
      scopedLoggers.thumbnail.debug('Failed to read a picture for the gallery:', error)
      return ORIGINAL
    } finally {
      await file.close().catch(() => undefined)
    }
  }
}

// Both caches write to one folder, so they share the size limit and the list of pictures in use.
const posterLimit = new PosterLimit()
export const localPosterCache = new LocalPosterCache(undefined, MAX_CONCURRENT_RENDERS, posterLimit)
/** Stills of the video window. Renderer slots of its own keep a full wall from delaying the rows. */
export const videoStillCache = new LocalPosterCache(undefined, 4, posterLimit)
