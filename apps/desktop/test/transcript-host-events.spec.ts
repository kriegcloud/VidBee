import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { ModelStatus } from '@vidbee/transcription-legacy'
import * as Effect from 'effect/Effect'
import * as Layer from 'effect/Layer'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'

const host = vi.hoisted(() => ({
  settings: {} as Record<string, unknown>,
  record: vi.fn(),
  broadcastSettingsChanged: vi.fn(),
  log: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() }
}))
vi.mock('electron', () => ({
  app: { getPath: () => '/fixture', getVersion: () => '0.0.0', on: vi.fn() },
  BrowserWindow: { getAllWindows: () => [] },
  ipcMain: { handle: vi.fn(), on: vi.fn() }
}))
vi.mock('../src/main/settings.compatibility', () => ({
  settingsManager: {
    get: (key: string) => host.settings[key],
    set: (key: string, value: unknown) => {
      host.settings[key] = value
    }
  }
}))
vi.mock('../src/main/utils/logger', () => ({
  scopedLoggers: { system: host.log, engine: host.log, download: host.log }
}))
vi.mock('../src/main/lib/settings-host', () => ({
  broadcastSettingsChanged: host.broadcastSettingsChanged
}))
vi.mock('../src/main/lib/legacy/DesktopEventLog.entry', () => ({
  recordDesktopEvent: host.record
}))
vi.mock('../src/main/lib/asr-model-task', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../src/main/lib/asr-model-task')>()),
  listAsrModelTasks: () => []
}))
vi.mock('../src/main/lib/ai-prompt-runner', () => ({ stopPromptRunsForDownload: vi.fn() }))
vi.mock('../src/main/lib/ai-prompt-store', () => ({
  deletePersistedPromptRunsForDownload: vi.fn()
}))
vi.mock('../src/main/lib/ai-skill-auto-run', () => ({ runAutoSkillsForTranscript: vi.fn() }))

import { transcriptHostLayer } from '../src/main/lib/legacy/TranscriptHost.entry'
import {
  announceModels,
  deleteAsrTier,
  getModelManager,
  setActiveAsrTier,
  upgradeAndRetranscribe
} from '../src/main/lib/legacy/transcript-host'

describe('events of the transcript host', () => {
  const models = mkdtempSync(join(tmpdir(), 'vidbee-models-'))
  beforeAll(() => {
    vi.stubEnv('VIDBEE_TRANSCRIPTION_MODELS_DIR', models)
  })
  afterAll(() => {
    vi.unstubAllEnvs()
    rmSync(models, { recursive: true, force: true })
  })
  beforeEach(() => {
    host.settings = { transcriptionProvider: 'local', asrTier: 'minimal' }
    host.record.mockClear()
    host.broadcastSettingsChanged.mockReset()
  })

  const tier = (id: ModelStatus['tiers'][number]['id'], ready: boolean) => ({
    id,
    ready,
    family: 'sense-voice' as const,
    bytes: 1,
    qualityRank: 1
  })
  const fixture = (): ModelStatus => ({
    ready: true,
    version: 'fixture',
    bytes: 1,
    files: [],
    tiers: [tier('minimal', true), tier('balanced', true)],
    downloading: null,
    downloads: []
  })
  const modelsChanged = [[{ kind: 'modelsChanged' }]]

  it('reports every model and download, but no percentages', () => {
    const status = fixture()
    const events = () => {
      host.record.mockClear()
      announceModels(status)
      return host.record.mock.calls
    }
    const download = (received: number) => [
      { url: 'https://models.example/balanced', tier: 'balanced' as const, received, total: 100 }
    ]
    announceModels(status)
    expect(events()).toEqual([])
    // Someone deletes a model that is not the default.
    status.tiers = [tier('minimal', true), tier('balanced', false)]
    expect(events()).toEqual(modelsChanged)
    status.downloads = download(1)
    expect(events()).toEqual(modelsChanged)
    status.downloads = download(60)
    expect(events()).toEqual([])
    // A second download runs next to the first one.
    status.downloads = [
      ...download(60),
      { url: 'https://models.example/speaker', received: 0, total: null }
    ]
    expect(events()).toEqual(modelsChanged)
    status.downloads = []
    status.tiers = [tier('minimal', true), tier('balanced', true)]
    expect(events()).toEqual(modelsChanged)
    expect(events()).toEqual([])
  })

  it('announces a deleted model and a new default model', async () => {
    const status = fixture()
    const manager = getModelManager()
    const spies = [
      vi.spyOn(manager, 'status').mockImplementation(() => status),
      vi.spyOn(manager, 'removeTier').mockImplementation((id) => {
        status.tiers = status.tiers.map((entry) => (entry.id === id ? tier(id, false) : entry))
      })
    ]
    try {
      announceModels(status)
      host.record.mockClear()
      await deleteAsrTier('balanced')
      expect(host.record.mock.calls).toEqual(modelsChanged)
      await expect(deleteAsrTier('minimal')).rejects.toThrow('cannot delete the active')
      expect(host.record).toHaveBeenCalledTimes(1)

      expect(host.broadcastSettingsChanged).not.toHaveBeenCalled()
      host.settings.transcriptionProvider = 'cloud'
      await setActiveAsrTier('minimal')
      await vi.waitFor(() => expect(host.broadcastSettingsChanged).toHaveBeenCalledTimes(1))
      expect(host.settings).toMatchObject({ transcriptionProvider: 'local', asrTier: 'minimal' })
    } finally {
      for (const spy of spies) {
        spy.mockRestore()
      }
    }
  })

  const upgrade = async () => {
    host.settings.transcriptionProvider = 'cloud'
    const seen: unknown[] = []
    host.broadcastSettingsChanged.mockImplementation(() => seen.push({ ...host.settings }))
    // Nothing is queued here. The new default is saved before the queue is asked.
    await expect(upgradeAndRetranscribe('missing', 'balanced')).rejects.toThrow('queue')
    await vi.waitFor(() =>
      expect(seen).toEqual([{ transcriptionProvider: 'local', asrTier: 'balanced' }])
    )
  }

  it('announces the new default model when a transcript is upgraded', upgrade)

  it('announces it through the installed transcript host too', () =>
    Effect.runPromise(
      Effect.scoped(
        Effect.andThen(
          Layer.build(transcriptHostLayer),
          Effect.promise(() => upgrade())
        )
      )
    ))
})
