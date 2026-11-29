import { lib, mutation } from './continuation-harness.mjs'

const defs = [
  [
    'N01',
    'FIX1/delegation-reads-and-acquisitions',
    `${lib}../ipc/services/history-service.ts`,
    'return historyManager.removeHistoryItems(ids)',
    'return historyManager.removeHistoryByPlaylistId(ids)',
    'route multi-remove to playlist-remove'
  ],
  [
    'N02',
    'R/events-overlap-notification-cookie-remount',
    'apps/desktop/src/renderer/src/hooks/use-download-events.ts',
    "ipcEvents.on('download:progress', handleProgress)",
    "ipcEvents.on('download:progress', handleLog)",
    'wire renderer progress to log handler'
  ],
  [
    'N03',
    'F/player-codecs-conversion-cache',
    `${lib}playable-media.ts`,
    'reject(new Error(detail ||',
    'reject(new TypeError(detail ||',
    'change ffmpeg failure Error to TypeError'
  ],
  [
    'N04',
    'FIX2/native-parser-original-consumer',
    `${lib}legacy/JsonSyntax.compat.ts`,
    '          original,\n',
    '          original: new SyntaxError(original.message, { cause: original }),\n',
    'replace original syntax failure and introduce a cause'
  ],
  [
    'N05',
    'FIX2/native-settings-read-order',
    `${lib}task-queue-host.ts`,
    "const fromSettings = settingsManager.get('downloadPath')",
    "void settingsManager.get('downloadPath'); const fromSettings = settingsManager.get('downloadPath')",
    'duplicate native downloadPath getter read'
  ],
  [
    'N06',
    'C-images/FIFO',
    `${lib}concurrency-limiter.ts`,
    '    await acquire()\n',
    '    await acquire()\n    await Promise.resolve()\n',
    'add adoption turn before limited job'
  ],
  [
    'N07',
    'F/thumbnail-cache-magic-dedup-failures',
    `${lib}thumbnail-cache.ts`,
    "'Failed to cache thumbnail:'",
    "'Changed thumbnail diagnostic:'",
    'rename thumbnail failure log'
  ],
  [
    'N08',
    'FIX2/all-source-native-diagnostics',
    'packages/task-queue/src/TaskStore.layer.ts',
    'Effect.fn("TaskStore.get")',
    'Effect.fn("REGRESSED.TaskStore.get")',
    'rename queue store read span'
  ],
  [
    'N09',
    'FIX2/coalescer-reentrant-rapid-delivery',
    `${lib}ipc-coalescer.ts`,
    '    pending.delete(key)\n    options.emit(key, value)',
    '    options.emit(key, value)\n    pending.delete(key)',
    'delete pending after reentrant emission'
  ],
  [
    'N10',
    'D/complete-projection-field-presence-census',
    `${lib}projection.ts`,
    'item.parentId = task.parentId ?? undefined',
    'item.parentId = task.parentId ?? null',
    'project null instead of own undefined parentId'
  ],
  [
    'N11',
    'F/poster-source-seek-cache',
    `${lib}local-poster.ts`,
    "const dir = path.join(this.userDataPath(), 'thumbnails')",
    "const dir = path.join(this.userDataPath(), 'posters')",
    'change poster cache directory'
  ],
  [
    'N12',
    'FIX1/queue-facade-ipc-progress-delivery',
    'apps/desktop/src/main/index.ts',
    "sendToRenderer('download:progress', { id, progress })",
    "sendToRenderer('download:progress', { taskId: id, progress })",
    'change progress IPC id key'
  ],
  [
    'N13',
    'C-images/fifth-fetch-deadline',
    `${lib}thumbnail-download.ts`,
    'await reader.cancel().catch(() => undefined)',
    'void reader.cancel().catch(() => undefined)',
    'settle fetch and release slot without waiting for reader cancellation'
  ],
  [
    'N14',
    'FIX2/all-source-native-diagnostics',
    'packages/task-queue/src/scheduler/RetryScheduler.layer.ts',
    '"task_queue_retry_tick_threw"',
    '"REGRESSED_retry_tick_threw"',
    'rename native Effect retry failure diagnostic'
  ]
]
export const fix2Mutations = defs.map(([auditId, name, file, needle, replacement, regression]) => ({
  ...mutation(name, file.replace('lib/../ipc/', 'ipc/'), needle, replacement, regression),
  auditId,
  auditRound: 2,
  auditName: `round-2/${auditId}`
}))
fix2Mutations.push(
  mutation(
    'FIX2/all-source-native-diagnostics',
    'packages/task-queue/src/TaskStore.layer.ts',
    'Effect.fn("TaskStore.get")((id) => Effect.sync(() => get(id)))',
    'Effect.fnUntraced(function* (id) { return yield* Effect.sync(() => get(id)) })',
    'remove native TaskStore.get span'
  )
)
