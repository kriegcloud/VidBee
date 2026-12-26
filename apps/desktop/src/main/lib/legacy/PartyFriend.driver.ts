import { execFile } from 'node:child_process'
import { createHash } from 'node:crypto'
import { promisify } from 'node:util'
import * as Effect from 'effect/Effect'
import * as Semaphore from 'effect/Semaphore'
import { PartyFailure } from '../../../shared/Parties.model'
import type { FriendPort } from '../parties/PartyConnections'
import { namedStamp, openPhysicalFile, physicalStamp } from '../parties/PartyFilesNode'

const execute = promisify(execFile)
const failed = () => PartyFailure.make({ code: 'unavailable' })
const gate = Semaphore.makeUnsafe(1)
const limit = 128n * 1024n * 1024n

// Hash the bytes we actually decode. A changed original, symbolic link or missing
// verification must never cause an old selection to disclose a replacement file.
async function verifiedBytes(file: Parameters<FriendPort['thumbnail']>[0], signal: AbortSignal) {
  if ((await namedStamp(file.path)) !== file.stamp) {
    throw failed()
  }
  const handle = await openPhysicalFile(file.path)
  try {
    const stat = await handle.stat({ bigint: true })
    if (physicalStamp(stat) !== file.stamp || stat.size > limit || stat.size <= 0n) {
      throw failed()
    }
    const bytes = Buffer.alloc(Number(stat.size))
    const digest = createHash('sha256')
    for (let offset = 0; offset < bytes.length; ) {
      signal.throwIfAborted()
      const { bytesRead } = await handle.read(
        bytes,
        offset,
        Math.min(1024 * 1024, bytes.length - offset),
        offset
      )
      if (!bytesRead) {
        throw failed()
      }
      digest.update(bytes.subarray(offset, offset + bytesRead))
      offset += bytesRead
    }
    if (
      digest.digest('hex') !== file.sha ||
      physicalStamp(await handle.stat({ bigint: true })) !== file.stamp ||
      (await namedStamp(file.path)) !== file.stamp
    ) {
      throw failed()
    }
    return bytes
  } finally {
    await handle.close()
  }
}

export const makeFriendPort = (
  ffmpeg: () => Promise<string>,
  copy: (token: string) => void,
  generation: () => number
): FriendPort => ({
  generation,
  copy: (token) => Effect.try({ try: () => copy(token), catch: failed }),
  thumbnail: (file) =>
    gate.withPermit(
      Effect.tryPromise({
        try: async (signal) => {
          const input = await verifiedBytes(file, signal)
          const executable = await ffmpeg()
          const filters =
            file.kind === 'audio'
              ? [
                  '-filter_complex',
                  'aformat=channel_layouts=mono,showwavespic=s=256x96:colors=white'
                ]
              : [
                  '-vf',
                  'scale=256:256:force_original_aspect_ratio=decrease:force_divisible_by=2,setsar=1'
                ]
          // Input is an immutable byte buffer. FFmpeg may not open playlists, external tracks or URLs.
          const process = execute(
            executable,
            [
              '-hide_banner',
              '-loglevel',
              'error',
              '-xerror',
              '-threads',
              '1',
              '-max_alloc',
              '268435456',
              '-max_pixels',
              '100000000',
              '-protocol_whitelist',
              'pipe',
              '-format_whitelist',
              'image2pipe,jpeg_pipe,png_pipe,webp_pipe,gif,gif_pipe,bmp_pipe,tiff_pipe,mov,matroska,webm,mp3,flac,wav,ogg,aac',
              '-i',
              'pipe:0',
              '-an',
              '-sn',
              '-dn',
              '-map_metadata',
              '-1',
              '-map_chapters',
              '-1',
              '-filter_threads',
              '1',
              '-filter_complex_threads',
              '1',
              ...filters,
              '-flags:v',
              '+bitexact',
              '-fflags',
              '+bitexact',
              '-frames:v',
              '1',
              '-threads',
              '1',
              '-c:v',
              'mjpeg',
              '-q:v',
              '6',
              '-f',
              'image2pipe',
              'pipe:1'
            ],
            { encoding: 'buffer', signal, timeout: 8000, maxBuffer: 48 * 1024, windowsHide: true }
          )
          process.child.stdin?.on('error', () => undefined)
          process.child.stdin?.end(input)
          const { stdout } = await process
          if (
            stdout.length > 48_000 ||
            stdout.readUInt16BE(0) !== 0xff_d8 ||
            stdout.readUInt16BE(stdout.length - 2) !== 0xff_d9 ||
            (await namedStamp(file.path)) !== file.stamp
          ) {
            throw failed()
          }
          return `data:image/jpeg;base64,${stdout.toString('base64')}`
        },
        catch: failed
      })
    )
})
