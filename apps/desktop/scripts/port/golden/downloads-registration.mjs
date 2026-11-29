import { createHash } from 'node:crypto'
import { buildInputs } from '../../../../../scripts/desktop-foundation/build-inputs.mjs'

// Keep registration independent of both the exercises and the on-disk expectations.
const downloadCaseIds = [
  'extension-api/metadata-loopback-error',
  'http/automation/add/loopback-reply',
  'http/automation/cancel/running',
  'http/automation/events/task-lifecycle',
  'http/automation/pause/running',
  'http/automation/removeFromHistory/completed',
  'http/automation/resume/paused',
  'http/automation/retry/failed',
  'http/extension/chat/events-task-update',
  'http/extension/chat/export/reply-md',
  'http/extension/chat/export/reply-pdf',
  'http/extension/chat/export/reply-png-pages',
  'http/extension/chat/images/fixture-upload',
  'http/extension/chat/import-captions',
  'http/extension/chat/media/artifact',
  'http/extension/chat/media/artifact-poster',
  'http/extension/chat/media/artifact-unknown',
  'http/extension/chat/tasks/referenced-download',
  'http/extension/chat/videos/next-page',
  'http/extension/connect/reconnect',
  'http/extension/cookies/fulfilled',
  'http/extension/cookies/out-of-scope',
  'http/extension/overview/fixture-cancel',
  'http/extension/overview/fixture-start',
  'http/extension/overview/fixture-state',
  'http/extension/transcript/fixture-cancel',
  'http/extension/transcript/fixture-start',
  'http/extension/transcript/fixture-state',
  'http/extension/wait/idle',
  'http/extension/wait/pending-cookie-request',
  'mcp/create_agent_thread/unknown-download',
  'mcp/create_task/convert-clip',
  'mcp/create_task/loopback-admission',
  'mcp/create_task/unknown-parent',
  'mcp/download_batch/invalid-empty',
  'mcp/download_batch/mixed-admission',
  'mcp/download_media/invalid-options',
  'mcp/download_media/loopback-admission',
  'mcp/export_caption_share_image/fixture-pages',
  'mcp/export_caption_share_image/fixture-poster',
  'mcp/export_caption_share_image/unknown-transcript',
  'mcp/export_mermaid_diagram/reply-jpg',
  'mcp/export_mermaid_diagram/reply-mmd',
  'mcp/export_mermaid_diagram/reply-png',
  'mcp/export_mermaid_diagram/reply-svg',
  'mcp/export_mermaid_diagram/unknown-index',
  'mcp/export_skill_result/reply-md',
  'mcp/export_skill_result/reply-pdf',
  'mcp/export_skill_result/reply-png',
  'mcp/export_skill_result/reply-png-pages',
  'mcp/export_skill_result/unknown-reply',
  'mcp/export_subtitled_video/burn-fixture',
  'mcp/export_subtitled_video/missing-source',
  'mcp/export_subtitled_video/soft-fixture',
  'mcp/inspect_media_engine/formats-loopback',
  'mcp/inspect_media_engine/formats-loopback-error',
  'mcp/inspect_media_engine/playlist-loopback',
  'mcp/inspect_media_engine/playlist-offset',
  'mcp/inspect_media_engine/repair-offline',
  'mcp/inspect_media_engine/update-offline',
  'mcp/manage_task/pause-running',
  'mcp/manage_task/remove-completed',
  'mcp/manage_task/rename-file',
  'mcp/manage_task/resume-paused',
  'mcp/manage_task/retry-failed',
  'mcp/resources/settings',
  'mcp/resources/status',
  'mcp/resources/task-detail',
  'mcp/resources/task-unknown',
  'mcp/resources/tasks',
  'mcp/start_ai_prompt/fixture-offline-provider',
  'mcp/start_ai_prompt/missing-transcript',
  'mcp/update_settings/download-preferences',
  'renderer/downloads/metadata-audio-clip',
  'renderer/downloads/selection-file-actions',
  'renderer/downloads/terminal-remount',
  'renderer/share-capture/abort',
  'renderer/share-capture/agent',
  'renderer/share-capture/caption',
  'renderer/share-capture/mermaid',
  'renderer/share-capture/prompt'
]
const registered = new Set(downloadCaseIds)

// SHA-256 of JSON.stringify(buildInputs(build)) for the retained phase-start
// rebuild at 01458e78ec4b5f9b1e20f8b7b8962549d458d9dd.
const phaseStartManifest = '8ed9b173a88771162202e76a5a8ced34c0cbee0b9c5b7b88b558f9577267ee8c'

export function valuedOption(args, name) {
  const index = args.indexOf(name)
  if (index < 0) {
    return undefined
  }
  const value = args[index + 1]
  const flag = value?.startsWith('-') && !(name === '--subset' && value === '-')
  if (!value?.trim() || flag || args.lastIndexOf(name) !== index) {
    throw new Error(`${name} requires one non-empty value`)
  }
  return value
}

export function selectDownloadsCases(subset, update) {
  if (update && !subset) {
    throw new Error('Downloads recording requires an explicit --subset')
  }
  const selected = downloadCaseIds.filter((name) => !subset || name.includes(subset))
  if (selected.length === 0) {
    throw new Error(`No registered Downloads cases match --subset ${subset}`)
  }
  return selected
}

export async function verifyDownloadsRecordingBuild(build) {
  const manifest = await buildInputs(build)
  const digest = createHash('sha256').update(JSON.stringify(manifest)).digest('hex')
  if (digest !== phaseStartManifest) {
    throw new Error(
      `Downloads recording requires the admitted phase-start build (manifest ${digest})`
    )
  }
}

export async function collectDownloadsCases(selected, exercise, record) {
  const documents = new Map()
  await exercise((name, value) => {
    if (!registered.has(name)) {
      throw new Error(`Unregistered Downloads case: ${name}`)
    }
    if (documents.has(name)) {
      throw new Error(`Duplicate Downloads case: ${name}`)
    }
    documents.set(name, value)
  })
  const missing = selected.filter((name) => !documents.has(name))
  if (missing.length) {
    throw new Error(`Missing Downloads cases: ${missing.join(', ')}`)
  }
  // The exercises still run their shared setup and emit unselected documents.
  // No expectation is written until the selected scope has been validated.
  for (const name of selected) {
    await record(name, documents.get(name))
  }
}
