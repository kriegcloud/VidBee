import { createRequire } from 'node:module'

/** The separation runtime has to match the version of the bundled native addon. */
export const SPEECH_RUNTIME_VERSION = createRequire(import.meta.url)(
  'sherpa-onnx-node/package.json'
).version as string

/**
 * SHA-256 of every archive that is not listed in the publisher's model index. An update of
 * `sherpa-onnx-node` needs the six runtime digests of the new release.
 */
export const SPEECH_ARCHIVE_DIGESTS: Record<string, string> = {
  'sherpa-onnx-v2.0.1-osx-arm64-shared.tar.bz2':
    '5e874d3c9b3d6b8c71f7c09e3a9fb9ae846c3009129d302b398d1f7aedb69f84',
  'sherpa-onnx-v2.0.1-osx-x64-shared.tar.bz2':
    '100315fbb174de2d7fec92b67d28c4128499daf3a6f47b4da6350252680d178f',
  'sherpa-onnx-v2.0.1-linux-x64-shared.tar.bz2':
    '2e823376987c3b6960d50726b6560155e2ad92da0b8b3886325773225ec6bdec',
  'sherpa-onnx-v2.0.1-linux-aarch64-shared-cpu.tar.bz2':
    'a8fc9fb3940d1aa3f83136767742b05068f00253f560d53c4f5aeb75ab4cb350',
  'sherpa-onnx-v2.0.1-win-x64-shared-MD-Release.tar.bz2':
    'ce987d5bfca42c74b54f7b3bbaaa8c1febe3c5cd0fea8f94be80ea30e72f1f61',
  'sherpa-onnx-v2.0.1-win-arm64-shared-MD-Release.tar.bz2':
    '1e9b6bfc705545ddd0e979b990ca86bd11c43a925154546197e100b2d0bbbbc5',
  'sherpa-onnx-spleeter-2stems-fp16.tar.bz2':
    'd54561979bd2e08a51e7dbd99ac36bb47564e089eefd403636dbca93e811bba2'
}

const SPEECH_RUNTIME_TARGETS: Record<string, string> = {
  'darwin:arm64': 'osx-arm64-shared',
  'darwin:x64': 'osx-x64-shared',
  'linux:arm64': 'linux-aarch64-shared-cpu',
  'linux:x64': 'linux-x64-shared',
  'win32:arm64': 'win-arm64-shared-MD-Release',
  'win32:x64': 'win-x64-shared-MD-Release'
}

/** Resolve the optional separation CLI matching the bundled native addon's version. */
export function speechRuntimeName(
  platform: string = process.platform,
  arch: string = process.arch
): string {
  const target = SPEECH_RUNTIME_TARGETS[`${platform}:${arch}`]
  if (!target) {
    throw new Error(`Local speech is unavailable on ${platform}/${arch}`)
  }
  return `sherpa-onnx-v${SPEECH_RUNTIME_VERSION}-${target}`
}
