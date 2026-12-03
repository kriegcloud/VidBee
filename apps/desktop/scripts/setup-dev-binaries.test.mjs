import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { once } from 'node:events'
import { chmod, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import path from 'node:path'
import { promisify } from 'node:util'
import { afterEach, beforeEach, expect, it } from '@effect/vitest'
import { downloadFfmpegLinux, PLATFORM_CONFIG } from './setup-dev-binaries.js'

// The admitted Linux pair: the phase-start package and the checked-in goldens were recorded with it.
// The archive is a byte-identical mirror of the pruned upstream autobuild-2026-11-16-23-35 asset.
const ADMITTED = {
  url: 'https://github.com/kriegcloud/VidBee/releases/download/ffmpeg-N-128970-g11337618b2/ffmpeg-N-128970-g11337618b2-linux64-gpl.tar.xz',
  sha256: '49d74477584a7a5d786003d7ef67e1e42304c022239ee1186ade87eefb480687',
  innerPath: 'ffmpeg-N-128970-g11337618b2-linux64-gpl/bin/ffmpeg',
  ffprobeInnerPath: 'ffmpeg-N-128970-g11337618b2-linux64-gpl/bin/ffprobe',
  ffmpegSha256: '96d7075106273038302ee7e099935fda6d67f5d795eb470ab6406aab2a3e3609',
  ffprobeSha256: 'fa6f480c80a1665157696d3c34ad60b606855dfef857e1eea9c6933d60568a63'
}

const digest = (bytes) => createHash('sha256').update(bytes).digest('hex')
const script = (name) => `#!/bin/sh\necho "${name} version fixture"\n`

let root
let server
let requests
let archive

beforeEach(async () => {
  root = await mkdtemp(path.join(process.cwd(), '.ffmpeg-pin-'))
  const tree = path.join(root, 'tree', 'fixture-build', 'bin')
  await mkdir(tree, { recursive: true })
  for (const name of ['ffmpeg', 'ffprobe']) {
    await writeFile(path.join(tree, name), script(name))
    await chmod(path.join(tree, name), 0o755)
  }
  archive = path.join(root, 'fixture.tar.xz')
  execFileSync('tar', ['-cJf', archive, '-C', path.join(root, 'tree'), 'fixture-build'])
  requests = 0
  const bytes = await readFile(archive)
  server = createServer((_request, response) => {
    requests++
    response.writeHead(200, { 'content-length': bytes.length })
    response.end(bytes)
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
})

afterEach(async () => {
  server.closeAllConnections()
  await promisify(server.close.bind(server))()
  await rm(root, { recursive: true, force: true })
})

const fixtureConfig = async (overrides = {}) => ({
  ffmpeg: {
    url: `http://127.0.0.1:${server.address().port}/fixture.tar.xz`,
    sha256: digest(await readFile(archive)),
    innerPath: 'fixture-build/bin/ffmpeg',
    ffprobeInnerPath: 'fixture-build/bin/ffprobe',
    ffmpegSha256: digest(script('ffmpeg')),
    ffprobeSha256: digest(script('ffprobe')),
    output: 'ffmpeg',
    ffprobeOutput: 'ffprobe',
    extract: 'tar',
    ...overrides
  }
})

const directories = () => ({
  resourcesDir: path.join(root, 'resources'),
  ffmpegDir: path.join(root, 'resources', 'ffmpeg')
})

const installed = async () => {
  const { ffmpegDir } = directories()
  return Promise.all(
    ['ffmpeg', 'ffprobe'].map((name) =>
      readFile(path.join(ffmpegDir, name)).then(digest, () => undefined)
    )
  )
}

it('pins the admitted Linux FFmpeg and ffprobe build instead of the latest release', () => {
  const { release, ...pinned } = PLATFORM_CONFIG.linux.ffmpeg
  expect(release).toBeUndefined()
  expect(pinned).toStrictEqual({
    ...ADMITTED,
    output: 'ffmpeg',
    ffprobeOutput: 'ffprobe',
    extract: 'tar'
  })
})

it('installs a pinned archive only after the archive and both binaries verify', async () => {
  await downloadFfmpegLinux(await fixtureConfig(), directories())
  expect(requests).toBe(1)
  expect(await installed()).toStrictEqual([digest(script('ffmpeg')), digest(script('ffprobe'))])
})

it.each([
  ['archive', { sha256: '0'.repeat(64) }, /SHA-256 mismatch for .*fixture\.tar\.xz/],
  ['ffmpeg', { ffmpegSha256: '1'.repeat(64) }, /SHA-256 mismatch for ffmpeg/],
  ['ffprobe', { ffprobeSha256: '2'.repeat(64) }, /SHA-256 mismatch for ffprobe/]
])('rejects a %s digest mismatch and installs nothing', async (_label, overrides, message) => {
  await expect(downloadFfmpegLinux(await fixtureConfig(overrides), directories())).rejects.toThrow(
    message
  )
  expect(await installed()).toStrictEqual([undefined, undefined])
  const { resourcesDir } = directories()
  expect(
    await readFile(path.join(resourcesDir, 'ffmpeg-temp.tar.xz')).then(
      () => 'present',
      () => 'absent'
    )
  ).toBe('absent')
})

it('keeps verified binaries and replaces binaries that differ from the pin', async () => {
  const config = await fixtureConfig()
  await downloadFfmpegLinux(config, directories())
  await downloadFfmpegLinux(config, directories())
  expect(requests).toBe(1)

  const { ffmpegDir } = directories()
  await writeFile(path.join(ffmpegDir, 'ffmpeg'), script('other ffmpeg'))
  await downloadFfmpegLinux(config, directories())
  expect(requests).toBe(2)
  expect(await installed()).toStrictEqual([digest(script('ffmpeg')), digest(script('ffprobe'))])
})
