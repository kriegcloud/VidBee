const lib = 'apps/desktop/src/main/lib/'
const change = (needle, replacement) => (text) => {
  if (!text.includes(needle)) {
    throw new Error(`Mutation setup needle absent: ${needle}`)
  }
  return text.replace(needle, replacement)
}
const guard = (n) => (text) => {
  const needle = 'if (pending.cancelled) {'
  let position = -1
  for (let i = 0; i < n; i++) {
    position = text.indexOf(needle, position + 1)
  }
  if (position < 0) {
    throw new Error('Mutation setup guard absent')
  }
  return text.slice(0, position) + text.slice(position).replace(needle, 'if (false) {')
}
export const mutations = [
  [
    'C-images/fifth-fetch-deadline',
    'whole-operation thumbnail deadline',
    'thumbnail-download.ts',
    (text) =>
      change(
        'signal: AbortSignal.timeout(options.timeoutMs ?? THUMBNAIL_TIMEOUT_MS)',
        'signal: wholeDeadline'
      )(
        change(
          '  if (activeFetches >= MAX_CONCURRENT_FETCHES) {',
          '  const wholeDeadline = AbortSignal.timeout(options.timeoutMs ?? THUMBNAIL_TIMEOUT_MS)\n  if (activeFetches >= MAX_CONCURRENT_FETCHES) {'
        )(text)
      )
  ],
  [
    'C-facade-turns/control-acknowledgements',
    'await pause acknowledgement',
    'download-facade.ts',
    (text) =>
      change(
        "void this.queue.pause(id, 'user').catch",
        "await this.queue.pause(id, 'user').catch"
      )(
        change(
          'pauseDownload(id: string): boolean {',
          'async pauseDownload(id: string): Promise<boolean> {'
        )(text)
      )
  ],

  [
    'C-start-races/identity-cleanup',
    'old cleanup removes replacement pending identity',
    'download-facade.ts',
    change('if (this.pendingStarts.get(id) === pending) {', 'if (true) {')
  ],
  [
    'C-controls/coalescer',
    'restart timer for every push',
    'ipc-coalescer.ts',
    change('if (timers.has(key)) {', 'if (false) {')
  ],
  [
    'C-images/atomic-publication',
    'omit atomic rename',
    'thumbnail-download.ts',
    change('await rename(temporary, destination)', 'void destination')
  ],
  [
    'C-library-import/grouping-compensation',
    'omit reference compensation',
    'video-library-files.ts',
    change('for (const file of relocated.reverse()) {', 'for (const file of []) {')
  ],

  [
    'C-profiles/selection-and-partial-enqueue',
    'requested ordering replaces saved ordering',
    'download-facade.ts',
    change(
      'items.filter((item) => ids.includes(item.id))',
      'items.filter((item) => ids.includes(item.id)).reverse()'
    )
  ],
  [
    'C-capture/Mermaid-abort-chain',
    'accept foreign-window readiness',
    'share-capture-window.ts',
    change('if (shareWindow?.webContents !== event.sender) {', 'if (false) {')
  ],
  [
    'C-renderer/hydration-overlap',
    'drop terminal history reads',
    '../../renderer/src/hooks/use-download-events.ts',
    change('if (isFinalStatus(data.updates.status)) {', 'if (false) {')
  ],
  [
    'C-history/projection-presence',
    'drop collection presence',
    'projection.ts',
    change('collectionSummary: proj.collectionSummary,', '')
  ],
  [
    'C-renderer/format-identity',
    'clone selected metadata',
    '../../renderer/src/components/download/format-presentation.ts',
    change('original: format', 'original: { ...format }')
  ],
  [
    'C-cookies/preferences',
    'drop retained unlisted source',
    'extension-cookies.ts',
    change('...sources.filter((source) => !sourceIds.includes(source.id))', '...[]')
  ],
  [
    'C-cookies/discovery-health-priority',
    'lose extension health priority',
    '../ipc/services/browser-cookies-service.ts',
    change('if (extension) {', 'if (false) {')
  ],
  ['C-start-races/startup-cancel', 'expansion before cancellation', 'download-facade.ts', guard(1)],
  [
    'C-start-races/expansion-cancel',
    'hydration after cancelled expansion',
    'download-facade.ts',
    guard(2)
  ],
  [
    'C-start-races/hydration-cancel',
    'admission after cancelled hydration',
    'download-facade.ts',
    guard(3)
  ],
  [
    'C-start-races/alternate-id',
    'cancel alternate admitted task',
    'download-facade.ts',
    change('if (result.id !== id) {', 'if (false) {')
  ],
  ['C-start-races/same-id', 'lose same-ID late cancellation', 'download-facade.ts', guard(4)],
  [
    'C-start-races/queued-reentry',
    'pending before Queued',
    'download-facade.ts',
    change(
      "this.emit('download-queued', buildPendingDownloadItem(id, options))\n    const pending = { cancelled: false, identity }\n    this.pendingStarts.set(id, pending)",
      "const pending = { cancelled: false, identity }\n    this.pendingStarts.set(id, pending)\n    this.emit('download-queued', buildPendingDownloadItem(id, options))"
    )
  ],
  [
    'C-facade-turns/control-acknowledgements',
    'change pause control reason',
    'download-facade.ts',
    change(
      "void this.queue.pause(id, 'user').catch",
      "void this.queue.pause(id, 'regression').catch"
    )
  ],
  [
    'C-controls/retry-branches',
    'ordinary completed-social retry',
    'download-facade.ts',
    change(
      "task?.kind === 'social-media' && task.status === 'completed'",
      "task?.kind === 'social-media' && task.status === 'failed'"
    )
  ],
  [
    'C-controls/no-op-and-caps',
    'drop positive cap update',
    'download-facade.ts',
    change("if (typeof max !== 'number' || max <= 0)", "if (typeof max !== 'number' || max <= 1)")
  ],
  [
    'C-metadata/payloads',
    'drop generated estimates',
    'yt-dlp-info.ts',
    change(
      'format.filesize_approx = Math.round(((format.tbr * 1000) / 8) * duration)',
      'format.filesize_approx = 0'
    )
  ],
  [
    'C-metadata/pre-try-identity',
    'wrap pre-try original failure',
    'yt-dlp-info.ts',
    change(
      'const settings = settingsManager.getAll()',
      "const settings = (()=>{try{return settingsManager.getAll()}catch(error){throw new Error('wrapped')}})()"
    )
  ],
  [
    'C-history/partial-removal',
    'drop trimming and deduplication',
    'history-manager.ts',
    change('Array.from(new Set(ids.map((s) => s.trim()).filter((s) => s.length > 0)))', 'ids')
  ],
  [
    'C-history/detail-and-count',
    'filter detail like list',
    'history-manager.ts',
    change(
      'const item = projectTaskForRendererHistory(task) ?? undefined',
      'const item = isLibraryTaskKind(task.kind) ? projectTaskForRendererHistory(task) ?? undefined : undefined'
    )
  ],
  [
    'C-player/stale-attach',
    'reject detached preparation',
    'player-host.ts',
    change(
      'if (generation !== this.attachGeneration) {',
      "if (generation !== this.attachGeneration) { throw new Error('cancelled by detach');"
    )
  ],
  [
    'C-images/FIFO',
    'five limiter slots',
    'concurrency-limiter.ts',
    change('Math.floor(maxConcurrent)', 'Math.floor(maxConcurrent) + 1')
  ],
  [
    'C-facade-turns/services-and-decorators',
    'remove metadata service adoption turn',
    '../ipc/services/download-service.ts',
    change('async getVideoInfo(', 'getVideoInfo(')
  ],
  [
    'C-library-import/iteration',
    'project before transcript finishes',
    'import-local-media.ts',
    change('await enqueueTranscription({', 'void enqueueTranscription({')
  ],
  [
    'C-files/dialogs-notification-delete-clipboard',
    'delay notification construction order',
    '../ipc/services/file-system-service.ts',
    change(
      "notification.on('click', () => {",
      "notification.show()\n    notification.on('click', () => {"
    )
  ],
  [
    'C-images/fifth-fetch-deadline',
    'fifth fetch starts early',
    'thumbnail-download.ts',
    change('MAX_CONCURRENT_FETCHES = 4', 'MAX_CONCURRENT_FETCHES = 5')
  ]
].map(([name, regression, file, apply]) => ({
  name,
  regression,
  file: new URL(file, `file:///${lib}`).pathname.slice(1),
  apply
}))
