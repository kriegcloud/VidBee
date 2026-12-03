// Golden oracle for the projector at 01458e78, packages/task-queue/src/projection/index.ts.
// Keep it independent of the application so a changed projector cannot also change the oracle.
const publicStatuses = {
  queued: 'pending',
  running: 'downloading',
  paused: 'pending',
  'retry-scheduled': 'pending',
  failed: 'error'
}

function formatBytes(bytes) {
  if (bytes < 1024) {
    return `${bytes}B`
  }
  const units = ['KB', 'MB', 'GB', 'TB']
  let unit = 0
  let value = bytes / 1024
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024
    unit++
  }
  return `${value.toFixed(2)}${units[unit]}`
}

function formatSpeed(bytesPerSecond) {
  return `${formatBytes(bytesPerSecond)}/s`
}

function formatEta(milliseconds) {
  const seconds = Math.max(0, Math.floor(milliseconds / 1000))
  const minutes = Math.floor(seconds / 60)
  const remainder = String(seconds % 60).padStart(2, '0')
  if (minutes >= 60) {
    return `${Math.floor(minutes / 60)}:${String(minutes % 60).padStart(2, '0')}:${remainder}`
  }
  return `${minutes}:${remainder}`
}

function projectProgress({ percent, speedBps, etaMs, bytesDownloaded, bytesTotal }) {
  return {
    percent: percent == null ? 0 : Math.max(0, Math.min(100, percent * 100)),
    indeterminate: percent == null,
    currentSpeed: speedBps == null ? undefined : formatSpeed(speedBps),
    eta: etaMs == null ? undefined : formatEta(etaMs),
    downloaded: bytesDownloaded == null ? undefined : formatBytes(bytesDownloaded),
    total: bytesTotal == null ? undefined : formatBytes(bytesTotal)
  }
}

function lastSeparator(path) {
  return Math.max(path.lastIndexOf('/'), path.lastIndexOf('\\'))
}

function basename(path) {
  const separator = lastSeparator(path)
  return path.slice(separator + 1)
}

function dirname(path) {
  return path.slice(0, Math.max(0, lastSeparator(path)))
}

const metadataKeys = [
  'description',
  'channel',
  'uploader',
  'viewCount',
  'duration',
  'playlistTitle',
  'playlistSize',
  'sourceMediaKind',
  'mediaKind',
  'batchId',
  'batchKind',
  'batchTitle',
  'batchCategory',
  'batchOrder',
  'batchSourceCount',
  'batchAssetCount',
  'fileSize',
  'startedAt',
  'downloadPath'
]

export function phaseStartProjection(task) {
  const { input, progress, output, lastError, kind, status } = task
  const options = input.options ?? {}
  const terminal = ['completed', 'failed', 'cancelled'].includes(status)
  const projection = {
    id: task.id,
    url: input.url,
    title: input.title,
    thumbnail: input.thumbnail,
    type:
      kind === 'audio' || (kind === 'conversion' && options.type === 'audio') ? 'audio' : 'video',
    status: Object.hasOwn(publicStatuses, status) ? publicStatuses[status] : status,
    internalStatus: status,
    statusReason: task.statusReason,
    createdAt: task.createdAt,
    tags: options.tags ? [...options.tags] : undefined,
    playlistId: input.playlistId,
    playlistIndex: input.playlistIndex,
    collectionSummary: output?.collectionSummary ?? progress.collectionSummary,
    completedAt: options.completedAt ?? (terminal ? task.enteredStatusAt : undefined),
    attempt: task.attempt,
    maxAttempts: task.maxAttempts
  }
  for (const key of metadataKeys) {
    projection[key] = options[key]
  }
  const collection = projection.collectionSummary
  if (kind === 'social-media' && collection) {
    const { images, videos, manifestPath } = collection
    if (images > 0 && videos === 0) {
      projection.sourceMediaKind = 'image'
    }
    if (videos > 0 && images === 0) {
      projection.sourceMediaKind = 'video'
    }
    projection.outputDirectory = dirname(dirname(manifestPath))
    projection.downloadPath = projection.outputDirectory
  }
  if (['queued', 'paused', 'retry-scheduled'].includes(status)) {
    projection.subStatus = status
  }
  if (progress.percent != null || progress.bytesDownloaded != null) {
    projection.progress = projectProgress(progress)
    if (progress.speedBps != null) {
      projection.speed = formatSpeed(progress.speedBps)
    }
  }
  if (output) {
    if (output.cookieSources) {
      projection.cookieSources = output.cookieSources.map((source) => ({ ...source }))
    }
    const mediaFilePath =
      output.filePath && !(kind === 'social-media' && output.filePath === collection?.manifestPath)
        ? output.filePath
        : undefined
    projection.filePath = mediaFilePath
    // Base requires a path for non-social output and permits an absent social media file.
    if (kind === 'social-media') {
      projection.savedFileName = mediaFilePath === undefined ? undefined : basename(mediaFilePath)
    } else {
      projection.savedFileName = basename(output.filePath)
    }
    projection.fileSize = output.size
    projection.downloadPath = output.outputDirectory ?? dirname(output.filePath)
    for (const key of [
      'outputDirectory',
      'fileCount',
      'downloadedCount',
      'skippedCount',
      'failedCount',
      'totalSize'
    ]) {
      projection[key] = output[key]
    }
    if (output.durationMs != null) {
      projection.duration = Math.round(output.durationMs / 1000)
    }
    if (output.formatId) {
      projection.resolvedFormatId = output.formatId
    }
    if (output.subtitleStatus) {
      projection.subtitleStatus = output.subtitleStatus
    }
    if (output.subtitleLanguages) {
      projection.subtitleLanguages = [...output.subtitleLanguages]
    }
  }
  if (lastError) {
    projection.errorCategory = lastError.category
    projection.uiMessageKey = lastError.uiMessageKey
    if (projection.status === 'error') {
      projection.error = lastError.rawMessage
    }
  }
  if (status === 'retry-scheduled' && task.nextRetryAt != null) {
    projection.nextRetryAt = task.nextRetryAt
  }
  return projection
}
