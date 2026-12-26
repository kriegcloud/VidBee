import { basename } from 'node:path'
import { parentPort, workerData } from 'node:worker_threads'
import * as S from 'effect/Schema'
import { discoveryResponseByteLimit, ParticipantData } from '../../../shared/PartyDiscovery.model'
import { readStablePhysicalFile } from '../parties/PartyFilesNode'
import { declaredProfiles } from './PartyDeclarations.driver'
import { parseParticipant } from './PartyParticipant.driver'

const maxBytes = 24 * 1024 * 1024

// Parse outside Electron's main thread. A file picker can return a link, pipe or changing file.
const Page = S.Struct({ body: S.String, url: S.String })
async function parse(file: unknown) {
  if (S.is(Page)(file)) {
    if (Buffer.byteLength(file.body) > discoveryResponseByteLimit || file.url.length > 2048) {
      throw new Error('Oversize page')
    }
    return { links: await declaredProfiles(file.body, file.url) }
  }
  if (typeof file !== 'string') {
    return null
  }
  const bytes = await readStablePhysicalFile(file, { maxBytes })
  if (!bytes) {
    return null
  }
  const result = parseParticipant(basename(file), bytes)
  const data = {
    ...result,
    rows: result.rows.map((row, index) => ({ ...row, position: index + 1 }))
  }
  if (!S.is(ParticipantData)(data) || Buffer.byteLength(JSON.stringify(data)) > maxBytes) {
    return null
  }
  return data
}

void parse(workerData).then(
  (result) => parentPort?.postMessage(result),
  () => parentPort?.postMessage(null)
)
