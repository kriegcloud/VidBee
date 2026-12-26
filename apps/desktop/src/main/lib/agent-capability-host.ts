import { randomUUID } from 'node:crypto'
import { lstat, mkdir, mkdtemp, rm } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import type { TaskCreationMetadata } from '@vidbee/task-queue-legacy'
import { isMediaTaskKind, removeSignIns, sanitizeOutput } from '@vidbee/task-queue-legacy'
import { agentSettingsSchema, agentTtsModelSchema } from '../../compatibility/shared/agent-settings'
import { AI_PROVIDER_PRESETS } from '../../compatibility/shared/ai-presets'
import { mediaTransformSchema } from '../../compatibility/shared/media-transform'
import type { AiSettingsSnapshot } from '../../shared/ai-types'
import { isProxyAddress } from '../../shared/proxy-address'
import { settingsManager } from '../settings.compatibility'
import { agentAiInputSchema } from './agent-ai-schema'
import { isOutsideDownloadPath } from './agent-tool-approval'
import { ffmpegManager } from './ffmpeg-manager'
import { probeLocalMedia } from './media-probe'
import { broadcastSettingsChanged, updateDesktopSettings } from './settings-host'
import { getDesktopTaskQueue } from './task-queue-host'
import { fetchPlaylistInfo, fetchVideoInfo } from './yt-dlp-info'
import { runKernelCommand } from './ytdlp-kernel-command'
import { getYtDlpKernelService } from './ytdlp-kernel-host'

/** Preserve useful endpoint information while masking credential-bearing URL components. */
function publicEndpoint(value: string): string {
  if (!value) {
    return value
  }
  try {
    const url = new URL(value)
    if (url.username || url.password) {
      url.username = 'REDACTED'
      url.password = 'REDACTED'
    }
    for (const key of [...url.searchParams.keys()]) {
      url.searchParams.set(key, 'REDACTED')
    }
    url.hash = ''
    return url.href
  } catch {
    return '[configured]'
  }
}

/** The saved proxy as yt-dlp reads it: an address without a scheme is an HTTP proxy. */
function savedProxy(): string {
  const { proxy } = settingsManager.getAll()
  return !proxy || proxy.includes('://') ? proxy : `http://${proxy}`
}

/** Mask the saved proxy, also one that an older version saved in a form URL misreads. */
function publicProxy(): string {
  const proxy = savedProxy()
  return !proxy || isProxyAddress(proxy) ? publicEndpoint(proxy) : '[configured]'
}

/** Whether the saved proxy has a sign-in. Agents read its address without it. */
function proxyHasSignIn(): boolean {
  const proxy = URL.parse(savedProxy())
  return Boolean(proxy?.username || proxy?.password)
}

/** Read only declared public settings, masking proxy credentials before model access. */
export function getAgentSettings(): {
  settings: Record<string, unknown>
  proxyHasSignIn: boolean
} {
  const all = settingsManager.getAll()
  const settings = Object.fromEntries(
    Object.keys(agentSettingsSchema.shape).map((key) => [key, all[key as keyof typeof all]])
  )
  settings.proxy = publicProxy()
  return { settings, proxyHasSignIn: proxyHasSignIn() }
}

/** List local TTS capabilities or persist the requested default for future dubbing calls. */
export async function manageAgentTts(
  raw: unknown,
  signal = new AbortController().signal,
  progress: (text: string) => void = () => {}
): Promise<Record<string, unknown>> {
  const input = agentTtsModelSchema.parse(raw)
  const { localSpeechModels, prepareLocalSpeech, synthesizeLocalSpeech } = await import(
    './local-speech-runtime'
  )
  if (input.action === 'prepare') {
    if (!input.modelId) {
      throw new Error('modelId is required to prepare a TTS model')
    }
    const { withAgentMedia } = await import('./agent-media')
    await withAgentMedia(signal, async () => {
      const runtime = await prepareLocalSpeech(signal, false, progress, input.modelId)
      const directory = await mkdtemp(path.join(os.tmpdir(), 'vidbee-tts-inspect-'))
      try {
        await synthesizeLocalSpeech({
          ...runtime,
          directory,
          cues: [],
          voice: 0,
          maxSpeed: 1,
          chineseRules: false,
          signal,
          onProgress: progress
        })
      } finally {
        await rm(directory, { recursive: true, force: true })
      }
    })
  }
  if (input.action === 'select') {
    if (!input.modelId) {
      throw new Error('modelId is required to select a default TTS model')
    }
    await updateAgentSettings({ ttsModelId: input.modelId }, { signal })
  }
  return {
    defaultModelId: settingsManager.get('ttsModelId'),
    downloadOnFirstUse: true,
    ...(await localSpeechModels(signal, input))
  }
}

/**
 * Validate the entire patch before persistence and preserve all unspecified preferences.
 *
 * An outside-library downloadPath is rejected unless this call was interactively approved.
 *
 * @param raw Model-supplied settings patch.
 * @param options Path-approval flag from the tool gate.
 */
export async function updateAgentSettings(
  raw: unknown,
  options?: { approvedPath?: boolean; signal?: AbortSignal }
): Promise<Record<string, unknown>> {
  const patch = agentSettingsSchema.parse(raw)
  if (patch.ttsModelId) {
    const { requireSpeechModel } = await import('./local-speech-catalog')
    await requireSpeechModel(patch.ttsModelId, options?.signal ?? new AbortController().signal)
  }
  for (const key of ['downloadPath', 'cookiesPath', 'configPath'] as const) {
    const value = patch[key]
    if (value && !path.isAbsolute(value)) {
      throw new Error(`${key} must be an absolute path`)
    }
    if (value && key !== 'downloadPath' && !(await lstat(value)).isFile()) {
      throw new Error(`${key} must be a regular file`)
    }
  }
  if (patch.proxy && (!isProxyAddress(patch.proxy) || patch.proxy.includes('REDACTED'))) {
    throw new Error('Provide a valid proxy URL, not a redacted value')
  }
  if (patch.downloadPath) {
    const library = settingsManager.getAll().downloadPath
    if (isOutsideDownloadPath(patch.downloadPath, library) && !options?.approvedPath) {
      throw new Error(
        'downloadPath must stay inside the library folder unless the user approved this path.'
      )
    }
    await mkdir(patch.downloadPath, { recursive: true })
  }
  if (patch.asrTier) {
    const { getTranscriptionModelStatus } = await import('./transcript-host')
    const status = await getTranscriptionModelStatus()
    if (!status.tiers.find((tier) => tier.id === patch.asrTier)?.ready) {
      throw new Error(
        'ASR model is not ready. Create a model-download task with asrTier, wait for completion, then update settings. No settings were applied.'
      )
    }
  }
  // An agent that writes back the address it read does not mean to remove the sign-in.
  const keepsProxy =
    patch.proxy && proxyHasSignIn() && new URL(patch.proxy).href === removeSignIns(publicProxy())
  const { proxy: _proxy, ...others } = patch
  const changes = keepsProxy ? others : patch
  updateDesktopSettings(changes)
  const { settings, ...signIn } = getAgentSettings()
  return {
    updated: Object.keys(changes),
    settings: Object.fromEntries(Object.keys(patch).map((key) => [key, settings[key]])),
    ...(patch.proxy === undefined ? {} : signIn)
  }
}

/** Resolve media through its recorded task output, never a model-invented filesystem path. */
export async function requireAgentMediaTask(id: string) {
  const task = getDesktopTaskQueue().get(id)
  const file = task?.output?.filePath
  if (
    task?.status !== 'completed' ||
    !isMediaTaskKind(task.kind) ||
    !file ||
    !(await lstat(file)).isFile()
  ) {
    throw new Error('Choose a completed task with an existing local media file')
  }
  return { task, file }
}

/** Enqueue a persistent conversion child using the same task lifecycle as downloads and ASR. */
export async function createAgentMediaTask(
  raw: unknown,
  creation: TaskCreationMetadata = { origin: 'manual' }
): Promise<Record<string, unknown>> {
  const input = mediaTransformSchema.parse(raw)
  if (input.height && ['mp3', 'm4a', 'wav', 'flac'].includes(input.format)) {
    throw new Error('Audio output does not support height')
  }
  const { task, file } = await requireAgentMediaTask(input.parentId)
  const id = randomUUID()
  await getDesktopTaskQueue().add({
    id,
    parentId: task.id,
    groupKey: 'conversion',
    input: {
      kind: 'conversion',
      url: task.input.url,
      title: input.title ?? `${task.input.title ?? 'Media'} (${input.format})`,
      options: {
        ...creation,
        transform: input,
        type: ['mp3', 'm4a', 'wav', 'flac'].includes(input.format) ? 'audio' : 'video',
        sourceFilePath: file,
        outputDirectory: path.join(settingsManager.get('downloadPath'), 'Conversions'),
        durationSeconds: task.output?.durationMs ? task.output.durationMs / 1000 : undefined
      }
    }
  })
  return {
    id,
    kind: 'conversion',
    parentId: task.id,
    status: getDesktopTaskQueue().get(id)?.status
  }
}

/** Inspect actual engine state or bounded, credential-free media metadata. */
export async function inspectAgentEngine(
  input: { action: string; url?: string; taskId?: string; offset?: number },
  signal: AbortSignal
): Promise<Record<string, unknown>> {
  signal.throwIfAborted()
  const offset = input.offset ?? 0
  if (input.action === 'status') {
    let ffmpegVersion: string | null = null
    let ffmpegError: string | null = null
    try {
      const executable = await ffmpegManager.ensureInitialized()
      const result = await runKernelCommand(executable, ['-version'], { signal, timeoutMs: 10_000 })
      ffmpegVersion = result.stdout.split('\n')[0] ?? null
    } catch (error) {
      signal.throwIfAborted()
      ffmpegError = error instanceof Error ? error.message : String(error)
    }
    return {
      ytDlp: getYtDlpKernelService().getStatus(),
      ffmpegReady: Boolean(ffmpegVersion),
      ffmpegVersion,
      ffmpegError,
      conversions: mediaTransformSchema.shape.format.options
    }
  }
  if (input.action === 'update_ytdlp' || input.action === 'repair_ytdlp') {
    const kernel = getYtDlpKernelService()
    if (input.action === 'update_ytdlp') {
      await kernel.checkForUpdates()
    } else {
      await kernel.prepare()
    }
    return { ytDlp: kernel.getStatus() }
  }
  if (input.action === 'probe') {
    const { file } = await requireAgentMediaTask(input.taskId ?? '')
    return { taskId: input.taskId, media: await probeLocalMedia(file, signal) }
  }
  if (!['formats', 'playlist'].includes(input.action)) {
    throw new Error('Unknown engine action')
  }
  const url = new URL(input.url ?? '')
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) {
    throw new Error('Provide an HTTP(S) URL without credentials')
  }
  if (input.action === 'playlist') {
    const info = await fetchPlaylistInfo(url.href, signal)
    signal.throwIfAborted()
    return {
      ...info,
      entries: info.entries.slice(offset, offset + 25),
      nextOffset: offset + 25 < info.entries.length ? offset + 25 : null
    }
  }
  const info = await fetchVideoInfo(url.href, signal)
  signal.throwIfAborted()
  return {
    id: info.id,
    title: info.title,
    duration: info.duration,
    uploader: info.uploader,
    formats: info.formats
      .slice(offset, offset + 40)
      .map((format) =>
        Object.fromEntries(
          [
            'format_id',
            'ext',
            'height',
            'width',
            'fps',
            'vcodec',
            'acodec',
            'filesize',
            'filesize_approx',
            'format_note',
            'language',
            'tbr'
          ]
            .filter((key) => key in format)
            .map((key) => [key, format[key as keyof typeof format]])
        )
      ),
    nextOffset: offset + 40 < info.formats.length ? offset + 40 : null
  }
}

/** Inspect and delete ASR resources; selection belongs to settings and downloads to tasks. */
export async function manageAgentAsr(input: {
  action: string
  tier?: string
}): Promise<Record<string, unknown>> {
  const host = await import('./transcript-host')
  if (input.action === 'status') {
    return { model: await host.getTranscriptionModelStatus() }
  }
  const tier = agentSettingsSchema.shape.asrTier.unwrap().parse(input.tier)
  const actions = {
    delete: host.deleteAsrTier
  }
  const action = actions[input.action as keyof typeof actions]
  if (!action) {
    throw new Error('Unknown ASR action')
  }
  const model = await action(tier)
  broadcastSettingsChanged()
  return { model }
}

/**
 * Reuse saved AI credentials without ever exposing or accepting secrets through chat.
 *
 * Actions that only read return at once. Every change ends in one broadcast and the new state.
 */
export async function manageAgentAi(raw: unknown): Promise<Record<string, unknown>> {
  const input = agentAiInputSchema.parse(raw)
  const { aiStore } = await import('./ai-store')
  const agentProviders = await import('./agent-ai-providers')
  const { prompts } = aiStore.getSnapshot()
  /** What a change did, beside the new state. */
  let outcome: Record<string, unknown> = {}
  switch (input.action) {
    case 'list':
      return publicAiSettings(aiStore.getSnapshot())
    case 'catalog': {
      const { loadCloudModels } = await import('./cloud-models')
      try {
        return { presets: AI_PROVIDER_PRESETS, cloud: await loadCloudModels() }
      } catch (error) {
        // The presets are built in, so a missing Cloud answer must not hide them.
        const cloudError = error instanceof Error ? sanitizeOutput(error.message) : 'Unavailable'
        return { presets: AI_PROVIDER_PRESETS, cloud: null, cloudError }
      }
    }
    case 'list_catalog_models': {
      const { listCatalogModelOptions } = await import('./ai-model')
      const { id } = agentProviders.requirePreset(input.presetId)
      return { presetId: id, models: listCatalogModelOptions(id) }
    }
    case 'get_model_capabilities': {
      const { lookupCatalogModelCapabilities } = await import('./ai-model')
      const { id } = agentProviders.requirePreset(input.presetId)
      if (!input.modelId) {
        throw new Error('modelId is required. Take one from list_catalog_models.')
      }
      return {
        presetId: id,
        modelId: input.modelId,
        capabilities: lookupCatalogModelCapabilities({ presetId: id, modelId: input.modelId })
      }
    }
    case 'list_remote_models':
      return await agentProviders.listAgentRemoteModels(input)
    case 'test_provider':
      return await agentProviders.testAgentProvider(input)
    case 'tubealfred_status': {
      const { checkTubeAlfredKey } = await import('./legacy/tubealfred-key')
      return { tubeAlfred: await checkTubeAlfredKey() }
    }
    case 'remove_tubealfred_key': {
      if (!input.confirm) {
        throw new Error(
          'Only a person can enter the TubeAlfred key again. Ask the user, then repeat with confirm=true.'
        )
      }
      const { saveTubeAlfredKey } = await import('./legacy/tubealfred-key')
      saveTubeAlfredKey('')
      aiStore.notifySettingsChanged()
      return { tubeAlfred: { status: 'missing' } }
    }
    case 'select_cloud_model': {
      const { loadCloudModels } = await import('./cloud-models')
      const catalog = await loadCloudModels()
      if (!(input.modelId && catalog.models.some((model) => model.id === input.modelId))) {
        throw new Error('Cloud model is unavailable')
      }
      aiStore.setCloudModel(input.modelId)
      break
    }
    case 'select_provider':
      if (input.id === undefined) {
        throw new Error('id is required; null selects Cloud')
      }
      aiStore.setActiveProvider(input.id)
      break
    case 'save_provider':
    case 'update_provider':
      outcome = { savedProviderId: agentProviders.saveAgentProvider(input) }
      break
    case 'add_model':
      outcome = { savedProviderId: agentProviders.addAgentProviderModel(input) }
      break
    case 'delete_provider':
      outcome = { deletedProviderIds: agentProviders.deleteAgentProvider(input) }
      break
    case 'save_prompt': {
      const existing = prompts.find((prompt) => prompt.name === input.name)
      const content = input.content ?? existing?.content
      if (!(input.name?.trim() && content?.trim())) {
        throw new Error('Skill name and instructions are required')
      }
      // The store keeps autoRun of a personal skill and leaves it off for a copy of a built-in one.
      const saved = aiStore.upsertPrompt({
        name: input.name,
        description: input.description ?? existing?.description,
        content,
        autoRun: input.autoRun
      })
      outcome = { savedPromptName: saved.name }
      break
    }
    case 'delete_prompt':
      if (!(input.name && prompts.some((prompt) => prompt.name === input.name))) {
        throw new Error('Prompt not found')
      }
      if (!input.confirm) {
        throw new Error(
          'Deleting a skill also deletes its folder for good. Ask the user, then repeat with confirm=true.'
        )
      }
      aiStore.deletePrompt(input.name)
      break
    case 'restore_prompts':
      aiStore.restoreDefaultPrompts()
      break
    default:
      throw new Error('Unknown AI settings action')
  }
  broadcastSettingsChanged()
  return { ...outcome, ...publicAiSettings(aiStore.getSnapshot()) }
}

/** The AI settings with the credential parts of every address masked. */
function publicAiSettings(snapshot: AiSettingsSnapshot): Record<string, unknown> {
  return {
    ...snapshot,
    providers: snapshot.providers.map((provider) => ({
      ...provider,
      baseUrl: publicEndpoint(provider.baseUrl)
    }))
  }
}
