import { lib, mutation } from './continuation-harness.mjs'

const service = 'apps/desktop/src/main/ipc/services/'
const defs = [
  [
    'M01',
    'FIX1/delegation-reads-and-acquisitions',
    `${service}player-service.ts`,
    'return getPlayerHost().attach(input)',
    'void getPlayerHost(); return getPlayerHost().attach(input)',
    'extra player host acquisition'
  ],
  [
    'M02',
    'FIX1/delegation-reads-and-acquisitions',
    `${service}download-service.ts`,
    'return downloadEngine.getQueueStatus()',
    'void downloadEngine.getQueueStatus; return downloadEngine.getQueueStatus()',
    'extra owner property read'
  ],
  [
    'M03',
    'FIX1/error-consumer-census',
    `${lib}yt-dlp-metadata-command.ts`,
    'reject(error)',
    'reject({name:error.name,message:error.message,code:error.code})',
    'replace original metadata error with plain record'
  ],
  [
    'M04',
    'FIX1/native-error-identity-and-prototypes',
    `${lib}share-image-split.ts`,
    'throw new Error(',
    'throw new TypeError(',
    'change native image Error to TypeError'
  ],
  [
    'M05',
    'FIX1/poster-empty-before-valid',
    `${lib}local-poster-args.ts`,
    'if (info?.isFile() && info.size > 0) {',
    'if (info?.isFile()) {',
    'admit empty candidate before valid media'
  ],
  [
    'M06',
    'FIX1/hydration-diagnostics',
    `${lib}download-metadata.ts`,
    "'Failed to hydrate download metadata'",
    "'REGRESSED metadata diagnostic'",
    'rename hydration warning'
  ],
  [
    'M07',
    'FIX1/hydration-diagnostics',
    `${lib}download-metadata.ts`,
    "scopedLoggers.download.warn('Failed to hydrate download metadata', error)",
    "scopedLoggers.download.warn('Failed to hydrate download metadata', error);scopedLoggers.download.warn('Failed to hydrate download metadata', error)",
    'duplicate hydration warning'
  ],
  [
    'M08',
    'FIX1/profile-span-names-and-counts',
    'packages/browser-capture/src/BrowserProfiles.layer.ts',
    'Effect.fn("BrowserProfiles.get")',
    'Effect.fn("REGRESSED.get")',
    'rename profile getter span'
  ],
  [
    'M09',
    'FIX1/profile-span-names-and-counts',
    'packages/browser-capture/src/BrowserProfiles.layer.ts',
    'Effect.fn("BrowserProfiles.get")(function*',
    'Effect.fnUntraced(function*',
    'remove profile getter span'
  ],
  [
    'M10',
    'F/files-all-methods-platforms',
    `${service}file-system-service.ts`,
    'if (result.canceled || result.filePaths.length === 0) {\n      return null',
    'if (result.canceled || result.filePaths.length === 0) {\n      return undefined',
    'cancelled picker null becomes undefined'
  ],
  [
    'M11',
    'FIX1/delegation-reads-and-acquisitions',
    `${service}player-service.ts`,
    'return getPlayerHost().detach()',
    'return Promise.resolve().then(()=>getPlayerHost().detach())',
    'defer player service wrapper'
  ],
  [
    'M12',
    'F/files-all-methods-platforms',
    `${service}file-system-service.ts`,
    'const resolvedPath = path.resolve(normalizedPath)',
    "const resolvedPath = path.resolve('/wrong',path.basename(normalizedPath))",
    'change clipboard destination'
  ],
  [
    'M13',
    'C/capture-timeouts-layout-paint-capacity-errors',
    `${lib}share-capture-window.ts`,
    "contents.on('paint', onPaint)",
    "contents.on('paint', onPaint);contents.on('paint', onPaint)",
    'double paint callback registration'
  ],
  [
    'M14',
    'C-files/dialogs-notification-delete-clipboard',
    `${service}file-system-service.ts`,
    "notification.on('click', () => {\n      void this.openNotificationTarget(filePaths, downloadPath)\n    })\n\n    notification.show()",
    "notification.show()\n    notification.on('click', () => {\n      void this.openNotificationTarget(filePaths, downloadPath)\n    })",
    'show notification before click callback registration'
  ],
  [
    'M15',
    'FIX1/delegation-reads-and-acquisitions',
    `${service}download-service.ts`,
    'return downloadEngine.pauseDownload(id)',
    'return downloadEngine.resumeDownload(id)',
    'route Pause to Resume'
  ],
  [
    'M16',
    'FIX1/queue-facade-ipc-progress-delivery',
    `${lib}download-facade.ts`,
    "queue.on('progress', (event) => {",
    "queue.on('never-progress', (event) => {",
    'drop queue progress subscription'
  ],
  [
    'M17',
    'FIX1/native-player-prefix-settlement',
    `${lib}player-host.ts`,
    'async detach(): Promise<void> {\n    this.attachGeneration += 1',
    'async detach(): Promise<void> {\n    await Promise.resolve()\n    this.attachGeneration += 1',
    'delay native detach state update'
  ],
  [
    'M18',
    'FIX1/history-stable-ties',
    `${lib}history-manager.ts`,
    'return bTime - aTime',
    'return bTime - aTime || b.id.localeCompare(a.id)',
    'reverse ID history tie breaker'
  ],
  [
    'M19',
    'FIX1/native-error-identity-and-prototypes',
    `${lib}history-manager.ts`,
    'const log = await queue.getTaskLog(id)',
    'const log = await queue.getTaskLog(id).catch(error=>{throw new Error(error.message)})',
    'wrap original queue log failure'
  ],
  [
    'M20',
    'K/controls-active-acquiring-prefix',
    'packages/task-queue/src/TaskQueue.layer.ts',
    'yield* applyTransition(id, "cancelled", { trigger: "cancel", reason });\n    const run = lookup(active, id);',
    'yield* timing.turn("audit.delayed-cancel");\n    yield* applyTransition(id, "cancelled", { trigger: "cancel", reason });\n    const run = lookup(active, id);',
    'delay active cancellation retaining transition'
  ]
]
export const fixMutations = defs.map(([auditId, name, file, needle, replacement, regression]) => ({
  ...mutation(name, file, needle, replacement, regression),
  auditId,
  auditRound: 1,
  auditName: `round-1/${auditId}`
}))

fixMutations.push(
  mutation(
    'FIX1/logged-error-consumer-census',
    `${lib}yt-dlp-metadata-command.ts`,
    'reject(error)',
    'reject({name:error.name,message:error.message,code:error.code})',
    'collapse metadata error observed at logged/rejection consumers'
  )
)

fixMutations.push(
  mutation(
    'FIX1/rejection-and-logger-error-census',
    `${lib}yt-dlp-metadata-command.ts`,
    'reject(error)',
    'reject({name:error.name,message:error.message,code:error.code})',
    'collapse error at rejection and logger consumers'
  )
)

fixMutations.push(
  mutation(
    'FIX1/diagnostic-line-census',
    `${lib}download-metadata.ts`,
    "'Failed to hydrate download metadata'",
    "'REGRESSED metadata diagnostic'",
    'rename native warning seen by diagnostic-line census'
  )
)
