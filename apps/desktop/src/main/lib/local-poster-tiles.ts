import { spawn } from 'node:child_process'
import type { FileHandle } from 'node:fs/promises'
import os from 'node:os'

/** Widths of the gallery copies. A wider tile shows the original. */
export type TileWidth = 480 | 800

/** A tile is 16:10, so a tall picture has to fill its width and a wide one its height. */
const TILE_RATIO = 0.625
/** A copy that keeps four fifths of the edge length saves too little to be worth a file. */
const WORTH_COPYING = 0.8
const TIMEOUT_MS = 20_000
/** Metadata comes before the picture. A file with more parts than this is not worth the search. */
const MAX_PARTS = 512

export interface TileSource {
  readonly alpha: boolean
  readonly height: number
  readonly width: number
}

type ReadAt = (offset: number, length: number) => Promise<Buffer>

const readJpeg = async (readAt: ReadAt): Promise<TileSource | null> => {
  let offset = 2
  for (let part = 0; part < MAX_PARTS; part += 1) {
    const head = await readAt(offset, 18)
    if (head.length < 10 || head[0] !== 0xff) {
      return null
    }
    const marker = head[1] ?? 0
    if (marker === 0xff) {
      offset += 1
      continue
    }
    // Baseline, extended and progressive pictures of three colours. The others are rare and stay original.
    if (marker >= 0xc0 && marker <= 0xc2) {
      return head[4] === 8 && head[9] === 3
        ? { alpha: false, height: head.readUInt16BE(5), width: head.readUInt16BE(7) }
        : null
    }
    // Adobe's marker can say that the colours are stored as RGB, which a copy could turn wrong.
    if (marker === 0xee && head.toString('latin1', 4, 9) === 'Adobe' && head[15] !== 1) {
      return null
    }
    if (marker === 0xda || marker === 0xd9) {
      return null
    }
    offset += 2 + head.readUInt16BE(2)
  }
  return null
}

const readPng = async (readAt: ReadAt): Promise<TileSource | null> => {
  const header = await readAt(8, 25)
  if (header.length < 25 || header.toString('latin1', 4, 8) !== 'IHDR') {
    return null
  }
  const size = { height: header.readUInt32BE(12), width: header.readUInt32BE(8) }
  const colour = header[17]
  let alpha = colour === 6
  let profile = false
  let gamma = false
  if (!(colour === 2 || colour === 3 || colour === 6)) {
    return null
  }
  let offset = 33
  for (let part = 0; part < MAX_PARTS; part += 1) {
    const chunk = await readAt(offset, 12)
    if (chunk.length < 12) {
      return null
    }
    const type = chunk.toString('latin1', 4, 8)
    if (type === 'IDAT') {
      return gamma && !profile ? null : { ...size, alpha }
    }
    // An animation, HDR colours or a rotation would be lost in a copy.
    if (type === 'acTL' || type === 'cICP' || type === 'eXIf') {
      return null
    }
    alpha ||= type === 'tRNS'
    profile ||= type === 'iCCP' || type === 'sRGB'
    gamma ||= type === 'gAMA' && chunk.readUInt32BE(8) !== 45_455
    offset += 12 + chunk.readUInt32BE(0)
  }
  return null
}

/** Some bits of a number, counted from its lowest one. */
const bits = (value: number, from: number, count: number): number =>
  Math.floor(value / 2 ** from) % 2 ** count

const readWebp = async (readAt: ReadAt): Promise<TileSource | null> => {
  const head = await readAt(12, 18)
  if (head.length < 18) {
    return null
  }
  const type = head.toString('latin1', 0, 4)
  if (type === 'VP8 ') {
    return {
      alpha: false,
      height: bits(head.readUInt16LE(16), 0, 14),
      width: bits(head.readUInt16LE(14), 0, 14)
    }
  }
  if (type === 'VP8L') {
    const packed = head.readUInt32LE(9)
    return {
      alpha: bits(packed, 28, 1) === 1,
      height: bits(packed, 14, 14) + 1,
      width: bits(packed, 0, 14) + 1
    }
  }
  const flags = head[8] ?? 0
  const [animated, exif, profile] = [1, 3, 5].map((bit) => bits(flags, bit, 1) === 1)
  // ffmpeg does not read a colour profile or a rotation from this format.
  if (type !== 'VP8X' || animated || exif || profile) {
    return null
  }
  return {
    alpha: bits(flags, 4, 1) === 1,
    height: head.readUIntLE(15, 3) + 1,
    width: head.readUIntLE(12, 3) + 1
  }
}

/**
 * Read from the first bytes what a copy has to keep. The content counts, as many saved files carry a
 * wrong extension. Null means that only the original shows the picture as it is.
 */
export const readTileSource = async (
  file: Pick<FileHandle, 'read'>
): Promise<TileSource | null> => {
  const readAt: ReadAt = async (offset, length) => {
    const { buffer, bytesRead } = await file.read(Buffer.alloc(length), 0, length, offset)
    return buffer.subarray(0, bytesRead)
  }
  const head = await readAt(0, 12)
  if (head[0] === 0xff && head[1] === 0xd8) {
    return readJpeg(readAt)
  }
  if (head.toString('latin1', 0, 8) === '\x89PNG\r\n\x1a\n') {
    return readPng(readAt)
  }
  return head.toString('latin1', 0, 4) === 'RIFF' && head.toString('latin1', 8, 12) === 'WEBP'
    ? readWebp(readAt)
    : null
}

/** True when a copy for this tile would be clearly smaller than the picture, whichever way it is turned. */
export const isWorthCopying = ({ height, width }: TileSource, tile: TileWidth): boolean => {
  const short = Math.min(height, width)
  return short > 0 && tile / short < WORTH_COPYING
}

/** ffmpeg arguments that read a picture from standard input and write one copy that fills the tile. */
export const buildTileArgs = (source: TileSource, tile: TileWidth, target: string): string[] => [
  '-hide_banner',
  '-loglevel',
  'error',
  '-y',
  '-threads',
  '1',
  // Without this ffmpeg fills the missing part of a cut-off picture with green and reports success.
  '-err_detect',
  'explode',
  '-i',
  'pipe:0',
  '-an',
  '-sn',
  '-dn',
  '-frames:v',
  '1',
  '-filter_threads',
  '1',
  '-vf',
  // ffmpeg has turned the picture upright by now, so these are the edges that a tile shows.
  `scale='max(${tile},ceil(${tile * TILE_RATIO}*iw/ih))':-1:flags=lanczos${source.alpha ? ',format=rgba' : ''}`,
  ...(source.alpha ? ['-c:v', 'png'] : ['-c:v', 'mjpeg', '-q:v', '3']),
  '-threads',
  '1',
  '-f',
  'image2pipe',
  target
]

/** Make one copy at a low priority. Resolves to false when ffmpeg refuses the picture. */
export const makeTileCopy = (
  ffmpeg: string,
  file: Pick<FileHandle, 'fd'>,
  args: string[]
): Promise<boolean> =>
  new Promise((resolve) => {
    const child = spawn(ffmpeg, args, {
      stdio: [file.fd, 'ignore', 'ignore'],
      timeout: TIMEOUT_MS,
      windowsHide: true
    })
    child.once('error', () => resolve(false))
    child.once('close', (code) => resolve(code === 0))
    if (child.pid !== undefined) {
      try {
        os.setPriority(child.pid, os.constants.priority.PRIORITY_BELOW_NORMAL)
      } catch {
        // It may have ended already, and without the priority the copy is still correct.
      }
    }
  })
