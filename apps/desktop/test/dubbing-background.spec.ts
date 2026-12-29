import { execFileSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from '@effect/vitest'
import {
  backgroundPieces,
  readBackgroundPieceArgs,
  trimBackgroundPieceArgs
} from '../src/main/lib/dubbing-background'
import {
  SPEECH_ARCHIVE_DIGESTS,
  SPEECH_RUNTIME_VERSION,
  speechRuntimeName
} from '../src/main/lib/local-speech-archives'

const RATE = 44_100
/** Two channels of 16 bits. */
const FRAME_BYTES = 4

describe('the archives of the separation runtime', () => {
  for (const [platform, arch] of [
    ['darwin', 'arm64'],
    ['darwin', 'x64'],
    ['linux', 'arm64'],
    ['linux', 'x64'],
    ['win32', 'arm64'],
    ['win32', 'x64']
  ]) {
    it(`has a checksum for ${platform} on ${arch}`, () => {
      const archive = `${speechRuntimeName(platform, arch)}.tar.bz2`
      expect(
        SPEECH_ARCHIVE_DIGESTS[archive],
        `Dubbing cannot separate the background without the SHA-256 of ${archive}. Take it from https://github.com/k2-fsa/sherpa-onnx/releases/tag/v${SPEECH_RUNTIME_VERSION}.`
      ).toMatch(/^[0-9a-f]{64}$/)
    })
  }

  it('names a system without a runtime', () => {
    expect(() => speechRuntimeName('freebsd', 'x64')).toThrow('freebsd/x64')
  })
})

describe('the pieces of a background', () => {
  for (const duration of [0.02, 5, 60, 60.02, 130, 3600.5]) {
    it(`covers ${duration} seconds once, with a margin around every piece`, () => {
      let position = 0
      for (const { seek, lead, window, keep } of backgroundPieces(duration)) {
        // The sample after the first margin is the one that follows the previous piece.
        expect(Math.round(seek * RATE) - lead + RATE).toBe(position)
        expect(window).toBe(RATE + keep + RATE)
        position += keep
      }
      expect(position).toBe(Math.ceil(duration * RATE))
    })
  }
})

describe('a background that was separated in pieces', () => {
  let directory = ''
  beforeAll(() => {
    directory = mkdtempSync(join(tmpdir(), 'dubbing-background-'))
  })
  afterAll(() => rmSync(directory, { force: true, recursive: true }))

  const ffmpeg = (args: readonly string[]) => execFileSync('ffmpeg', [...args])
  const file = (name: string) => join(directory, name)

  /** The sound of a WAV file without its header. */
  const samples = (name: string) => {
    const wav = readFileSync(file(name))
    return wav.subarray(wav.indexOf('data') + 8)
  }

  /** Do to a piece what the real separator does: click at both ends and lose the last samples. */
  const separate = (input: string, output: string) => {
    const wav = Buffer.from(readFileSync(file(input)))
    const start = wav.indexOf('data') + 8
    const frames = Math.floor((wav.length - start) / FRAME_BYTES / 1024) * 1024
    const end = start + frames * FRAME_BYTES
    wav.fill(0x7f, start, start + 60 * FRAME_BYTES)
    wav.fill(0x7f, end - 60 * FRAME_BYTES, end)
    wav.writeUInt32LE(end - start, start - 4)
    writeFileSync(file(output), wav.subarray(0, end))
  }

  /** The background of a source, piece by piece and joined. */
  const background = (source: string, duration: number) =>
    Buffer.concat(
      backgroundPieces(duration).map((piece, index) => {
        const kept = `${source}-${index}.wav`
        ffmpeg(readBackgroundPieceArgs(file(source), piece, file('input.wav')))
        expect(samples('input.wav').length).toBe(piece.window * FRAME_BYTES)
        separate('input.wav', 'separated.wav')
        ffmpeg(trimBackgroundPieceArgs(file('separated.wav'), piece, file(kept)))
        return samples(kept)
      })
    )

  /** Two different channels of noise, so that a shift by one sample shows. */
  const noise = (name: string, seconds: number) => {
    const channel = (seed: number) => `anoisesrc=r=${RATE}:a=0.3:seed=${seed}`
    ffmpeg(
      ['-v', 'error', '-f', 'lavfi', '-i', `${channel(1)}[l];${channel(2)}[r];[l][r]amerge`].concat(
        ['-t', String(seconds), '-c:a', 'pcm_s16le', file(name)]
      )
    )
  }

  it('has every sample of the source at its place and no click', () => {
    noise('whole.wav', 120.02)
    const joined = background('whole.wav', 120.02)
    expect(joined.length).toBe(samples('whole.wav').length)
    expect(joined.equals(samples('whole.wav'))).toBe(true)
  })

  it('is silent after the end of the sound', () => {
    noise('short.wav', 30)
    const joined = background('short.wav', 90)
    const sound = samples('short.wav')
    expect(joined.length).toBe(90 * RATE * FRAME_BYTES)
    expect(joined.subarray(0, sound.length).equals(sound)).toBe(true)
    expect(joined.subarray(sound.length).every((byte) => byte === 0)).toBe(true)
  })
})
