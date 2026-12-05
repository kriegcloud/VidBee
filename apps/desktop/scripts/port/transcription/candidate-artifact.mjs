import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { createReadStream } from 'node:fs'
import { lstat, readFile } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const sherpaRuntime = 'resources/app.asar.unpacked/node_modules/sherpa-onnx-linux-x64'
const desktopFiles = [
  'vidbee',
  'resources/app.asar',
  'resources/resources/yt-dlp_linux',
  'resources/resources/node/node',
  'resources/resources/ffmpeg/ffmpeg',
  'resources/resources/ffmpeg/ffprobe',
  ...[
    'index.js',
    'libonnxruntime.so',
    'libsherpa-onnx-c-api.so',
    'libsherpa-onnx-cxx-api.so',
    'package.json',
    'sherpa-onnx.node'
  ].map((name) => `${sherpaRuntime}/${name}`)
]

export const sha256 = (bytes) => createHash('sha256').update(bytes).digest('hex')

export async function hashFile(file) {
  assert((await lstat(file)).isFile(), `Expected a regular file at ${file}`)
  const hash = createHash('sha256')
  for await (const chunk of createReadStream(file)) {
    hash.update(chunk)
  }
  return hash.digest('hex')
}

export async function fingerprintCandidate(build, cliEntry) {
  const input = {}
  for (const file of desktopFiles) {
    input[file] = await hashFile(path.join(build, file))
  }
  return { input, cliSha256: await hashFile(cliEntry) }
}

export async function readCandidateArtifact(file, expectedRevision) {
  assert.match(expectedRevision, /^[0-9a-f]{40}$/, 'Supply the expected full candidate commit')
  const bytes = await readFile(file)
  const artifact = JSON.parse(bytes)
  assert.equal(artifact.version, 1, 'Candidate artifact manifest version')
  assert.equal(
    artifact.revision,
    expectedRevision,
    'Manifest revision differs from expected candidate commit'
  )
  const checkout = fileURLToPath(new URL('../../../../../', import.meta.url))
  const harness = execFileSync('git', ['rev-parse', 'HEAD'], {
    cwd: checkout,
    encoding: 'utf8'
  }).trim()
  assert.equal(harness, expectedRevision, 'Replay harness differs from candidate commit')
  const reportBytes = await readFile(`${file}.renderer.json`)
  assert.equal(
    sha256(reportBytes),
    artifact.rendererSha256,
    'Renderer closure differs from candidate manifest'
  )
  assert.equal(artifact.node, process.version, 'Candidate build and replay must use the same Node')
  assert.deepEqual(Object.keys(artifact.input).sort(), [...desktopFiles].sort())
  for (const digest of [...Object.values(artifact.input), artifact.cliSha256]) {
    assert.match(digest, /^[0-9a-f]{64}$/)
  }
  return { artifact, manifestSha256: sha256(bytes) }
}

export async function verifyCandidateArtifact(build, cliEntry, artifact) {
  const { input, cliSha256 } = await fingerprintCandidate(build, cliEntry)
  assert.deepEqual(input, artifact.input, 'Packaged build differs from the candidate manifest')
  assert.equal(cliSha256, artifact.cliSha256, 'CLI bundle differs from the candidate manifest')
}

export async function fingerprintReplaySeed(seed, media) {
  return {
    database: await hashFile(path.join(seed, 'vidbee.db')),
    settings: await hashFile(path.join(seed, 'config.json')),
    media: await hashFile(media)
  }
}
