import type {
  AsrTierId,
  ModelPrepStatus,
  ModelStatus,
  PipelineSegment,
  SpeakerCount
} from '@vidbee/transcription'
import type { IpcContext } from 'electron-ipc-decorator'
import { registerLegacy } from '../../legacy/registrar'
import { loadCloudTranscriptionModels } from '../../lib/cloud-transcription'
import {
  cancelVideoSubtitleExport,
  exportVideoWithSubtitles,
  type VideoSubtitleExportInput,
  type VideoSubtitleExportResult
} from '../../lib/export-video-subtitles'
import type { ImportLocalMediaResult } from '../../lib/import-local-media'
import { startDesktopTaskQueue } from '../../lib/task-queue-host'
import {
  broadcastTranscript,
  cancelAsrTier,
  cancelTranscription,
  deleteAsrTier,
  deleteTranscriptSegments,
  ensureAsrTier,
  getTranscriptionModelStatus,
  getTranscriptPartials,
  getTranscriptSnapshot,
  getTranscriptStatusMap,
  importCaptionsForFinishedDownload,
  importLocalMediaForTranscription,
  insertTranscriptSegment,
  overlayCaptionSpeakersIfNeeded,
  readTranscriptDetail,
  readTranscriptionModelPrep,
  readTranscriptPlaybackCues,
  readTranscriptSourceCues,
  rediarizeTranscription,
  redownloadTranscriptionModels,
  retryTranscription,
  selectTranscriptSource,
  setActiveAsrTier,
  startTranscriptionForDownload,
  type TranscriptListSnapshot,
  type TranscriptPlaybackCueSnapshot,
  type TranscriptSnapshot,
  updateTranscriptSegment,
  upgradeAndRetranscribe
} from '../../lib/transcript-host'

/** Positional calls retain their original arguments, forwarding and Promise boundaries. */
export const transcriptForwarders = {
  /** Load the signed-in account's authoritative speech models and per-second prices. */
  async getCloudModels(_context: IpcContext) {
    return loadCloudTranscriptionModels()
  },

  async getForDownload(_context: IpcContext, downloadId: string): Promise<TranscriptSnapshot> {
    await startDesktopTaskQueue()
    const snapshot = getTranscriptSnapshot(downloadId)
    if (snapshot.listState !== 'none' || !snapshot.sourceFilePath) {
      if (await overlayCaptionSpeakersIfNeeded(downloadId)) {
        const next = getTranscriptSnapshot(downloadId)
        broadcastTranscript(next)
        return next
      }
      return snapshot
    }
    const imported = await importCaptionsForFinishedDownload(downloadId, snapshot.sourceFilePath)
    const queued = await overlayCaptionSpeakersIfNeeded(downloadId)
    if (!(imported || queued)) {
      return snapshot
    }
    const next = getTranscriptSnapshot(downloadId)
    broadcastTranscript(next)
    return next
  },

  /**
   * Read the current detail without importing sidecars or starting a task.
   */
  getDetail(_context: IpcContext, downloadId: string): TranscriptSnapshot {
    return readTranscriptDetail(downloadId)
  },

  /**
   * Read cue text for the selected source. Word timestamps are not included.
   */
  getPlaybackCues(_context: IpcContext, downloadId: string): TranscriptPlaybackCueSnapshot | null {
    return readTranscriptPlaybackCues(downloadId)
  },

  /** Read a secondary caption language without changing the user's selected source. */
  getSourceCues(_context: IpcContext, input: { downloadId: string; key: string }) {
    return readTranscriptSourceCues(input.downloadId, input.key)
  },

  async getStatusMap(_context: IpcContext): Promise<Record<string, TranscriptListSnapshot>> {
    await startDesktopTaskQueue()
    return getTranscriptStatusMap()
  },

  async importLocal(
    _context: IpcContext,
    input: { paths: string[] }
  ): Promise<ImportLocalMediaResult> {
    await startDesktopTaskQueue()
    return importLocalMediaForTranscription(input.paths)
  },

  async start(
    _context: IpcContext,
    input: { downloadId: string; force?: boolean; speakerCount?: SpeakerCount }
  ): Promise<TranscriptSnapshot> {
    await startDesktopTaskQueue()
    return startTranscriptionForDownload(
      input.downloadId,
      input.force === true,
      undefined,
      input.speakerCount
    )
  },

  /**
   * Re-label speakers on the current captions or ASR transcript with a pinned count.
   */
  async rediarize(
    _context: IpcContext,
    input: { downloadId: string; speakerCount: SpeakerCount }
  ): Promise<TranscriptSnapshot> {
    await startDesktopTaskQueue()
    return rediarizeTranscription(input.downloadId, input.speakerCount)
  },

  /**
   * Switch the visible transcript between caption languages and local ASR.
   */
  async selectSource(
    _context: IpcContext,
    input: { downloadId: string; key: string }
  ): Promise<TranscriptSnapshot> {
    await startDesktopTaskQueue()
    return selectTranscriptSource(input.downloadId, input.key)
  },

  async retry(_context: IpcContext, downloadId: string): Promise<TranscriptSnapshot> {
    await startDesktopTaskQueue()
    return retryTranscription(downloadId)
  },

  async cancel(_context: IpcContext, downloadId: string): Promise<TranscriptSnapshot> {
    await startDesktopTaskQueue()
    return cancelTranscription(downloadId)
  },

  async getModelStatus(_context: IpcContext): Promise<ModelStatus> {
    return getTranscriptionModelStatus()
  },

  /**
   * Boot-set model download progress for the in-app prep banner.
   */
  getModelPrepStatus(_context: IpcContext): ModelPrepStatus {
    return readTranscriptionModelPrep()
  },

  async redownloadModels(_context: IpcContext): Promise<ModelStatus> {
    return redownloadTranscriptionModels()
  },

  getPartials(_context: IpcContext, downloadId: string): PipelineSegment[] {
    return getTranscriptPartials(downloadId)
  },

  async ensureTier(_context: IpcContext, tier: AsrTierId): Promise<ModelStatus> {
    return ensureAsrTier(tier)
  },

  async setTier(_context: IpcContext, tier: AsrTierId): Promise<ModelStatus> {
    return setActiveAsrTier(tier)
  },

  async deleteTier(_context: IpcContext, tier: AsrTierId): Promise<ModelStatus> {
    return deleteAsrTier(tier)
  },

  async cancelTier(_context: IpcContext, tier: AsrTierId): Promise<ModelStatus> {
    return cancelAsrTier(tier)
  },

  async upgrade(
    _context: IpcContext,
    input: { downloadId: string; tier: AsrTierId }
  ): Promise<TranscriptSnapshot> {
    await startDesktopTaskQueue()
    return upgradeAndRetranscribe(input.downloadId, input.tier)
  },

  /**
   * Patch one caption on the transcript the user is viewing.
   */
  updateSegment(
    _context: IpcContext,
    input: {
      downloadId: string
      endMs?: number
      segmentId: string
      speakerId?: string | null
      startMs?: number
      text?: string
    }
  ): TranscriptSnapshot {
    return updateTranscriptSegment(input.downloadId, input.segmentId, {
      endMs: input.endMs,
      speakerId: input.speakerId,
      startMs: input.startMs,
      text: input.text
    })
  },

  /**
   * Delete one or more captions on the transcript the user is viewing.
   */
  deleteSegments(
    _context: IpcContext,
    input: { downloadId: string; segmentIds: string[] }
  ): TranscriptSnapshot {
    return deleteTranscriptSegments(input.downloadId, input.segmentIds)
  },

  /**
   * Insert a caption on the transcript the user is viewing.
   */
  insertSegment(
    _context: IpcContext,
    input: {
      afterId?: string | null
      atMs?: number
      beforeId?: string | null
      downloadId: string
      speakerId?: string | null
      text?: string
    }
  ): { segmentId: string; snapshot: TranscriptSnapshot } {
    return insertTranscriptSegment(input.downloadId, {
      afterId: input.afterId,
      atMs: input.atMs,
      beforeId: input.beforeId,
      speakerId: input.speakerId,
      text: input.text
    })
  },

  /**
   * Mux or burn the current transcript into a new video file.
   */
  exportVideo(
    _context: IpcContext,
    input: VideoSubtitleExportInput
  ): Promise<VideoSubtitleExportResult> {
    return exportVideoWithSubtitles(input)
  },

  /**
   * Stop an in-flight video-and-subtitle export.
   */
  cancelVideoExport(_context: IpcContext): void {
    cancelVideoSubtitleExport()
  }
}

/** Install the retained transcript channels with the shared legacy invoke wrapper. */
export const registerTranscriptForwarders = () => {
  registerLegacy('transcript.getCloudModels', transcriptForwarders.getCloudModels)
  registerLegacy('transcript.getForDownload', transcriptForwarders.getForDownload)
  registerLegacy('transcript.getDetail', transcriptForwarders.getDetail)
  registerLegacy('transcript.getPlaybackCues', transcriptForwarders.getPlaybackCues)
  registerLegacy('transcript.getSourceCues', transcriptForwarders.getSourceCues)
  registerLegacy('transcript.getStatusMap', transcriptForwarders.getStatusMap)
  registerLegacy('transcript.importLocal', transcriptForwarders.importLocal)
  registerLegacy('transcript.start', transcriptForwarders.start)
  registerLegacy('transcript.rediarize', transcriptForwarders.rediarize)
  registerLegacy('transcript.selectSource', transcriptForwarders.selectSource)
  registerLegacy('transcript.retry', transcriptForwarders.retry)
  registerLegacy('transcript.cancel', transcriptForwarders.cancel)
  registerLegacy('transcript.getModelStatus', transcriptForwarders.getModelStatus)
  registerLegacy('transcript.getModelPrepStatus', transcriptForwarders.getModelPrepStatus)
  registerLegacy('transcript.redownloadModels', transcriptForwarders.redownloadModels)
  registerLegacy('transcript.getPartials', transcriptForwarders.getPartials)
  registerLegacy('transcript.ensureTier', transcriptForwarders.ensureTier)
  registerLegacy('transcript.setTier', transcriptForwarders.setTier)
  registerLegacy('transcript.deleteTier', transcriptForwarders.deleteTier)
  registerLegacy('transcript.cancelTier', transcriptForwarders.cancelTier)
  registerLegacy('transcript.upgrade', transcriptForwarders.upgrade)
  registerLegacy('transcript.updateSegment', transcriptForwarders.updateSegment)
  registerLegacy('transcript.deleteSegments', transcriptForwarders.deleteSegments)
  registerLegacy('transcript.insertSegment', transcriptForwarders.insertSegment)
  registerLegacy('transcript.exportVideo', transcriptForwarders.exportVideo)
  registerLegacy('transcript.cancelVideoExport', transcriptForwarders.cancelVideoExport)
  return transcriptForwarders
}
