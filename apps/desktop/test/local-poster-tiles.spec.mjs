import { execFileSync } from 'node:child_process'
import {
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  utimesSync,
  writeFileSync
} from 'node:fs'
import { open } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from '@effect/vitest'
import { vi } from 'vitest'
import { LocalPosterCache } from '../src/main/lib/local-poster.js'
import { PosterLimit } from '../src/main/lib/local-poster-limit.js'
import { readTileSource } from '../src/main/lib/local-poster-tiles.js'
import { fromPromise } from './LegacyRejectionTest.driver.js'

const ffmpeg = vi.hoisted(() => ({ path: 'ffmpeg', runs: 0 }))
vi.mock('electron', () => ({ app: { getPath: () => '/unused' } }))
vi.mock('../src/main/lib/ffmpeg-manager.js', () => ({
  ffmpegManager: {
    ensureInitialized: async () => {
      ffmpeg.runs += 1
      return ffmpeg.path
    }
  }
}))
vi.mock('../src/main/utils/logger.js', () => ({
  scopedLoggers: { thumbnail: { debug: () => undefined } }
}))

let root
beforeAll(() => {
  root = mkdtempSync(join(tmpdir(), 'vidbee-tiles-'))
})
afterAll(() => rmSync(root, { force: true, recursive: true }))

const run = (args, input) =>
  execFileSync('ffmpeg', ['-loglevel', 'error', ...args], {
    input,
    maxBuffer: 64 * 1024 * 1024
  })
/** A test picture written by ffmpeg. `size` is width x height. */
const picture = (size, codec, filter = 'null') =>
  run([
    ...['-f', 'lavfi', '-i', `testsrc2=size=${size}`, '-frames:v', '1', '-vf', filter],
    ...['-c:v', codec, '-f', 'image2pipe', 'pipe:1']
  ])
const segment = (marker, data) => {
  const head = Buffer.from([0xff, marker, 0, 0])
  head.writeUInt16BE(data.length + 2, 2)
  return Buffer.concat([head, data])
}
const withSegment = (jpeg, marker, data) =>
  Buffer.concat([jpeg.subarray(0, 2), segment(marker, data), jpeg.subarray(2)])
/** EXIF that says: turn the picture a quarter to the right. */
const turned = Buffer.concat([
  Buffer.from('Exif\0\0MM\0*\0\0\0\x08\0\x01', 'latin1'),
  Buffer.from([0x01, 0x12, 0, 3, 0, 0, 0, 1, 0, 6, 0, 0, 0, 0, 0, 0])
])
const save = (name, bytes) => {
  const file = join(root, name)
  writeFileSync(file, bytes)
  return file
}
const cached = (cache, file, width = 480, make = true) =>
  cache.getTilePicture({ make, path: file, width })
/** The saved copy behind an answer. */
const copyOf = (folder, { url }) =>
  join(folder, 'thumbnails', decodeURIComponent(url).split('/').at(-1))
const read = async (file) => {
  const handle = await open(file, 'r')
  try {
    return await readTileSource(handle)
  } finally {
    await handle.close()
  }
}
/** The colour of the pixel in a corner, as red, green, blue and alpha. */
const corner = (file) => [
  ...run(['-i', file, '-vf', 'crop=1:1:0:0,format=rgba', '-f', 'rawvideo', 'pipe:1'])
]

describe('gallery copies', () => {
  it.live('fills the tile with a tall and a wide picture', () =>
    fromPromise(async () => {
      const folder = join(root, 'sizes')
      const cache = new LocalPosterCache(folder)
      const tall = save('tall.jpg', picture('1200x1600', 'mjpeg'))
      const wide = save('wide.jpg', picture('4000x1000', 'mjpeg'))
      expect(await read(copyOf(folder, await cached(cache, tall)))).toEqual({
        alpha: false,
        height: 640,
        width: 480
      })
      // A tile is 16:10, so a wide picture has to be 300 high to fill one of 480.
      expect(await read(copyOf(folder, await cached(cache, wide)))).toMatchObject({ height: 300 })
      expect(await read(copyOf(folder, await cached(cache, tall, 800)))).toMatchObject({
        width: 800
      })
    })
  )

  it.live('keeps orientation, colour profile and transparency', () =>
    fromPromise(async () => {
      const folder = join(root, 'looks')
      const cache = new LocalPosterCache(folder)
      const jpeg = picture('1600x1200', 'mjpeg')
      const upright = await cached(cache, save('turned.jpg', withSegment(jpeg, 0xe1, turned)))
      expect(await read(copyOf(folder, upright))).toEqual({ alpha: false, height: 640, width: 480 })

      const profile = Buffer.alloc(200)
      profile.writeUInt32BE(200, 0)
      profile.write('mntrRGB XYZ ', 12, 'latin1')
      profile.write('acsp', 36, 'latin1')
      const chunk = Buffer.concat([Buffer.from('ICC_PROFILE\0\x01\x01', 'latin1'), profile])
      const wide = await cached(cache, save('profile.jpg', withSegment(jpeg, 0xe2, chunk)))
      expect(readFileSync(copyOf(folder, wide)).includes(profile)).toBe(true)

      const clear = picture('1200x1200', 'png', 'format=rgba,colorchannelmixer=aa=0')
      const alpha = await cached(cache, save('clear.png', clear))
      expect(corner(copyOf(folder, alpha)).at(3)).toBe(0)
    })
  )

  it.live('leaves the original for animations, small pictures and what it cannot read', () =>
    fromPromise(async () => {
      const cache = new LocalPosterCache(join(root, 'originals'))
      const png = picture('1200x1200', 'png')
      const vp8x = (flags) => {
        const head = Buffer.from(
          'RIFF\0\0\0\0WEBPVP8X\x0a\0\0\0\0\0\0\0\xff\x07\0\xff\x07\0',
          'latin1'
        )
        head[20] = flags
        return head
      }
      const actl = Buffer.from('\0\0\0\x08acTL\0\0\0\x02\0\0\0\0\0\0\0\0', 'latin1')
      const files = [
        save('moving.gif', picture('1200x1200', 'gif')),
        save('moving.webp', vp8x(2)),
        save('profile.webp', vp8x(32)),
        save('moving.png', Buffer.concat([png.subarray(0, 33), actl, png.subarray(33)])),
        save('small.jpg', picture('560x900', 'mjpeg')),
        save('text.jpg', 'no picture'),
        save('empty.jpg', ''),
        join(root, 'absent.jpg'),
        root
      ]
      const before = ffmpeg.runs
      for (const file of files) {
        expect(await cached(cache, file), file).toEqual({ missing: false, url: null })
      }
      expect(ffmpeg.runs).toBe(before)
      expect(await read(save('still.webp', vp8x(16)))).toEqual({
        alpha: true,
        height: 2048,
        width: 2048
      })
    })
  )

  it.live('finds a copy again after a restart and makes a new one for a changed picture', () =>
    fromPromise(async () => {
      const folder = join(root, 'restart')
      // ffmpeg would read a percent sign in a name as a pattern.
      const file = save('100%d photo.jpg', picture('1200x1600', 'mjpeg'))
      const first = new LocalPosterCache(folder)
      expect(await cached(first, file, 480, false)).toEqual({ missing: true, url: null })
      const before = ffmpeg.runs
      const [made, twin] = await Promise.all([cached(first, file), cached(first, file)])
      expect(made.url).toMatch(/\/tile-480-[0-9a-f]{40}\.jpg$/)
      expect(twin).toEqual(made)
      expect(await cached(new LocalPosterCache(folder), file, 480, false)).toEqual(made)
      expect(ffmpeg.runs).toBe(before + 1)

      writeFileSync(file, picture('1300x1600', 'mjpeg'))
      const after = new LocalPosterCache(folder)
      expect(await cached(after, file, 480, false)).toEqual({ missing: true, url: null })
      expect((await cached(after, file)).url).not.toBe(made.url)
    })
  )

  it.live('shows the original of a picture that is cut off', () =>
    fromPromise(async () => {
      const folder = join(root, 'cut')
      const cache = new LocalPosterCache(folder)
      const jpeg = picture('1200x1600', 'mjpeg')
      const file = save('cut.jpg', jpeg.subarray(0, Math.round(jpeg.length * 0.6)))
      expect(await cached(cache, file)).toEqual({ missing: false, url: null })
      expect(readdirSync(join(folder, 'thumbnails'))).toEqual([])
    })
  )

  it.live('tries a picture that ffmpeg refuses only once and leaves no file behind', () =>
    fromPromise(async () => {
      const folder = join(root, 'refused')
      const cache = new LocalPosterCache(folder)
      const jpeg = picture('1200x1600', 'mjpeg')
      const file = save('broken.jpg', jpeg.subarray(0, jpeg.indexOf(Buffer.from([0xff, 0xda]))))
      const before = ffmpeg.runs
      for (const make of [true, true, false]) {
        expect(await cached(cache, file, 480, make)).toEqual({ missing: false, url: null })
      }
      expect(ffmpeg.runs).toBe(before + 1)
      expect(readdirSync(join(folder, 'thumbnails'))).toEqual([])
    })
  )
})

describe('poster cache limit', () => {
  const name = (index, kind = 'tile-480') => `${kind}-${String(index).padStart(40, '0')}.jpg`
  const fill = (folder, names) => {
    mkdirSync(folder)
    names.forEach((file, index) => {
      writeFileSync(join(folder, file), Buffer.alloc(100))
      const used = new Date(Date.now() - (100 - index) * 86_400_000)
      utimesSync(join(folder, file), used, used)
    })
    return folder
  }

  it.live('removes its own pictures that were not used for longest, and nothing else', () =>
    fromPromise(async () => {
      const strangers = [
        `${'a'.repeat(40)}.jpg`,
        'poster-1.jpg',
        `${name(1)}.bak`,
        `tile-640-${'0'.repeat(40)}.jpg`,
        `my-${name(1)}`
      ]
      const videoStill = name(3, 'poster').replace('.jpg', '-640.jpg')
      const own = [name(1), name(2, 'poster'), videoStill, name(4), name(5), name(6)]
      const leftOver = [`${name(1)}.12.tmp`, `${name(2, 'poster')}.345.tmp`, `${videoStill}.9.tmp`]
      const folder = fill(join(root, 'limit'), [...strangers, ...leftOver, ...own])
      mkdirSync(join(folder, name(7)))
      // This one is being written.
      const unfinished = `${name(8)}.12.tmp`
      writeFileSync(join(folder, unfinished), '')
      const limit = new PosterLimit(400)
      // This one is on screen.
      limit.hold(join(folder, name(1)))
      await limit.added(folder, 100)
      expect(readdirSync(folder).sort()).toEqual(
        [...strangers, name(1), name(5), name(6), name(7), unfinished].sort()
      )
    })
  )

  it.live('counts a picture as used when it is shown again', () =>
    fromPromise(async () => {
      const folder = fill(join(root, 'used'), [name(1), name(2), name(3)])
      await new PosterLimit().touch(join(folder, name(1)), Date.now() - 2 * 86_400_000)
      await new PosterLimit(250).added(folder, 100)
      expect(readdirSync(folder).sort()).toEqual([name(1), name(3)])
    })
  )

  it.live('stays quiet below the limit and when every picture is in use', () =>
    fromPromise(async () => {
      const names = [name(1), name(2), name(3)]
      const folder = fill(join(root, 'quiet'), names)
      await new PosterLimit(300).added(folder, 100)
      const full = new PosterLimit(100)
      for (const file of names) {
        full.hold(join(folder, file))
      }
      await full.added(folder, 100)
      expect(readdirSync(folder).sort()).toEqual(names)
      await full.added(join(root, 'absent'), 100)
    })
  )
})
