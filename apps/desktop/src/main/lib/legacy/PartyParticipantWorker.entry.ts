import { basename } from 'node:path'
import { parentPort, workerData } from 'node:worker_threads'
import * as S from 'effect/Schema'
import { ParticipantData } from '../../../shared/PartyDiscovery.model'
import { isPhysicalPath, openPhysicalFile, physicalStamp } from '../parties/PartyFilesNode'
import { declaredProfiles } from './PartyDeclarations.driver'
import { parseParticipant } from './PartyParticipant.driver'

const maxBytes = 24 * 1024 * 1024

// Parse outside Electron's main thread. A file picker can return a link, pipe or changing file.
const Page = S.Struct({ body: S.String, url: S.String })
async function parse(file: unknown) {
  if (S.is(Page)(file)) {
    if (Buffer.byteLength(file.body) > 512 * 1024 || file.url.length > 2048) {
      throw new Error('Oversize page')
    }
    return { links: await declaredProfiles(file.body, file.url) }
  }
  if (typeof file !== 'string' || !isPhysicalPath(file)) {
    return null
  }
  const handle = await openPhysicalFile(file)
  try {
    const stat = await handle.stat({ bigint: true })
    const stamp = physicalStamp(stat)
    if (!stamp || stat.size < 1n || stat.size > BigInt(maxBytes)) {
      return null
    }
    const bytes = Buffer.alloc(Number(stat.size))
    for (let offset = 0; offset < bytes.length; ) {
      const result = await handle.read(bytes, offset, bytes.length - offset, offset)
      if (!result.bytesRead) {
        return null
      }
      offset += result.bytesRead
    }
    if (physicalStamp(await handle.stat({ bigint: true })) !== stamp) {
      return null
    }
    const result = await parseParticipant(basename(file), bytes)
    const data = {
      ...result,
      rows: result.rows.map((row, index) => ({ ...row, position: index + 1 }))
    }
    if (!S.is(ParticipantData)(data) || Buffer.byteLength(JSON.stringify(data)) > maxBytes) {
      return null
    }
    return data
  } finally {
    await handle.close()
  }
}

void parse(workerData).then(
  (result) => parentPort?.postMessage(result),
  () => parentPort?.postMessage(null)
)
