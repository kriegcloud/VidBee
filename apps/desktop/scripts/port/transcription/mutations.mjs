import assert from 'node:assert/strict'
import { compareCase } from './compare-candidate.mjs'
import { main, operations, registrarPath, servicePath } from './source-oracle.mjs'

const mutations = operations.map(([method]) => ({
  name: `invoke-census/${method}`,
  file: registrarPath,
  needle: 'return await handler(context, ...args);',
  replacement: `if (channel === "transcript.${method}") await Promise.resolve();\n\t\t\t\treturn await handler(context, ...args);`
}))

mutations.push({
  name: 'invoke-census/start',
  file: servicePath,
  needle: 'input.force === true',
  replacement: 'Boolean(input.force)'
})

const lib = (name) => `${main}lib/${name}.ts`
const originalErrorCase = 'invoke-census/malformed-source-cues-original-error'
const errorIntegrityCase = 'invoke-census/malformed-source-cues-error-integrity'
const registrarLogPrefix = 'console.error(`Error in IPC method'
const registrarLog = `${registrarLogPrefix} \${channel}:\`, error);`
const malformedError =
  "channel === 'transcript.getSourceCues' && error?.name === 'TypeError' && error?.message?.includes('downloadId')"
for (const [name, file, needle, replacement] of [
  [
    originalErrorCase,
    registrarPath,
    registrarLogPrefix,
    `if (${malformedError}) error = new TypeError(error.message); ${registrarLogPrefix}`
  ],
  [
    originalErrorCase,
    registrarPath,
    registrarLog,
    `if (${malformedError}) error = Object.defineProperties(new TypeError(), Object.getOwnPropertyDescriptors(error)); ${registrarLog}`
  ],
  [
    originalErrorCase,
    registrarPath,
    registrarLog,
    `if (${malformedError}) error = new TypeError(error.message, { cause: error }); ${registrarLog}`
  ],
  [
    originalErrorCase,
    registrarPath,
    registrarLog,
    `if (${malformedError}) {
      try { throw new TypeError(error.message); }
      catch (replacement) { error = replacement; ${registrarLog} throw replacement; }
    } ${registrarLog}`
  ],
  [
    originalErrorCase,
    registrarPath,
    registrarLog,
    `if (${malformedError} && (handler.calls = (handler.calls ?? 0) + 1) === 2) {
      error = new TypeError(error.message);
    } ${registrarLog}`
  ],
  [originalErrorCase, registrarPath, registrarLog, `${registrarLog} ${registrarLog}`],
  [
    originalErrorCase,
    registrarPath,
    registrarLog,
    `queueMicrotask(() => ${registrarLog.slice(0, -1)});`
  ],
  [originalErrorCase, registrarPath, 'throw error;', 'await Promise.resolve(); throw error;'],
  [
    errorIntegrityCase,
    registrarPath,
    registrarLog,
    `${registrarLog} if (${malformedError}) setTimeout(() => { ${registrarLog} }, 0);`
  ],
  [
    errorIntegrityCase,
    registrarPath,
    registrarLog,
    `if (${malformedError}) { Object.setPrototypeOf(error, Error.prototype); error.name = 'TypeError'; } ${registrarLog}`
  ],
  [
    errorIntegrityCase,
    registrarPath,
    registrarLog,
    `${registrarLog} if (${malformedError} && args.length === 0)
      queueMicrotask(() => setTimeout(() => queueMicrotask(() => { ${registrarLog} }), 0));`
  ],
  [
    errorIntegrityCase,
    registrarPath,
    'throw error;',
    `if (${malformedError}) { Object.setPrototypeOf(error, Error.prototype); error.name = 'TypeError'; } throw error;`
  ],
  [
    'invoke-census/open-missing-media',
    servicePath,
    "snapshot.listState !== 'none' || !snapshot.sourceFilePath",
    "snapshot.listState !== 'none'"
  ],
  [
    'invoke-census/malformed-source-cues',
    servicePath,
    'readTranscriptSourceCues(input.downloadId, input.key)',
    'readTranscriptSourceCues(input?.downloadId, input?.key)'
  ],
  [
    'invoke-census/malformed-source-cues-error-identity',
    registrarPath,
    'throw error;',
    'throw channel === "transcript.getSourceCues" ? new TypeError(error.message) : error;'
  ],
  [
    'invoke-census/malformed-source-cues-error-identity',
    registrarPath,
    ', error);',
    ', channel === "transcript.getSourceCues" ? new TypeError(error.message) : error);'
  ],
  [
    'invoke-census/open-missing-media-host-reads',
    lib('transcript-host'),
    '? resolveTaskSourceFile(download)\n    : (latestBeforeImport?.sourceFilePath ?? null)',
    '? null\n    : (latestBeforeImport?.sourceFilePath ?? null)'
  ],
  [
    'remote-captions/error-after-timeout',
    lib('remote-captions'),
    '      reject(error)\n    })',
    "      reject(timedOut ? new Error('Caption extract timed out') : error)\n    })"
  ],
  [
    'export/dialog-overloads-and-audio',
    lib('export-video-subtitles'),
    ': await dialog.showSaveDialog(saveOptions)',
    ': await dialog.showSaveDialog(window!, saveOptions)'
  ],
  [
    'export/dialog-overloads-and-audio',
    lib('export-video-subtitles'),
    "probe.audio && COPY_AUDIO_CODECS.has(probe.audio) ? 'copy' : 'aac'",
    "'copy'"
  ],
  [
    'subtitle-publication/validation-at-executor',
    lib('subtitle-download'),
    'language: z\n    .string()',
    'language: z.coerce\n    .string()'
  ],
  [
    'cloud/retry-header',
    lib('cloud-transcription'),
    "Number(response.headers.get('Retry-After')) * 1000",
    "Number(response.headers.get('Retry-After') ?? '1') * 1000"
  ],
  [
    'subtitle-publication/file-and-rollback',
    lib('subtitle-download'),
    'Math.round(segment.start * 1000)',
    'Math.floor(segment.start * 1000)'
  ],
  [
    'export/cleanup-and-ownership',
    lib('export-video-subtitles'),
    "message: activeExport\n        ? 'Another video export is already running'\n        : 'Output file already exists'",
    "message: existsSync(outputPath)\n        ? 'Output file already exists'\n        : 'Another video export is already running'"
  ],
  [
    'remote-captions/admission-lifetime',
    lib('remote-captions'),
    '}, EXTRACT_TIMEOUT_MS)',
    '}, EXTRACT_TIMEOUT_MS).unref()'
  ],
  [
    'remote-captions/admission-lifetime',
    lib('remote-captions'),
    "reject(new Error('Caption extract timed out'))",
    "resolve({ code: 0, stderr: '' })"
  ],
  [
    'export/cleanup-and-ownership',
    lib('export-video-subtitles'),
    "const elapsed = parseFfmpegOutTimeMs(chunk.toString('utf8'))",
    "const text = (child.fixtureProgress ?? '') + chunk.toString('utf8'); child.fixtureProgress = text.slice(text.lastIndexOf('\\n') + 1); const elapsed = parseFfmpegOutTimeMs(text)"
  ],
  [
    'export/cleanup-and-ownership',
    lib('export-video-subtitles'),
    'if (activeExport === abort) {',
    'if (true) {'
  ],
  [
    'export/cleanup-and-ownership',
    lib('export-video-subtitles'),
    '    removeIfExists(subtitlePath)',
    '    activeExport = null\n    removeIfExists(subtitlePath)'
  ],
  ['export/process-and-file-failures', lib('export-video-subtitles'), '64 * 1024', '128 * 1024'],
  [
    'subtitle-publication/cancel-after-rename',
    lib('subtitle-download-executor'),
    'controller.signal.throwIfAborted()',
    'void controller.signal'
  ],
  [
    'remote-captions/sidecar-selection',
    lib('remote-captions'),
    'pickExtensionCaptionTrack(tracks, language) ??',
    'pickExtensionCaptionTrack(tracks, "en") ??'
  ],
  [
    'remote-captions/node-timer-lifetime',
    lib('remote-captions'),
    '}, EXTRACT_TIMEOUT_MS)',
    '}, EXTRACT_TIMEOUT_MS).unref()'
  ],
  [
    'renderer/player-transfer-and-storage',
    'apps/desktop/src/renderer/src/lib/transcript-playback.ts',
    'target !== null && document.contains(target)',
    'target !== null'
  ],
  [
    'renderer/player-transfer-and-storage',
    'apps/desktop/src/renderer/src/store/transcript-playlist.ts',
    '  savePlaybackPlaylist(next);\n  return added;',
    '  return added;'
  ],
  [
    'renderer/reverse-caption-edits',
    'apps/desktop/src/renderer/src/components/transcript/TranscriptCaptionsPane.tsx',
    "speakerId: speakerId === '' ? null : speakerId",
    'speakerId: null'
  ],
  [
    'read-projectors/paging-and-ties',
    lib('transcript-queue-index'),
    'right.createdAt - left.createdAt',
    'right.createdAt - left.createdAt || right.id.localeCompare(left.id)'
  ],
  [
    'read-projectors/sql-restoration',
    'packages/transcription/src/TranscriptStore.layer.ts',
    'resultKind: row.resultKind,\n    sourceFilePath',
    'resultKind: "transcript",\n    sourceFilePath'
  ],
  [
    'selection-lifecycle/empty-asr-view',
    lib('transcript-host'),
    "  rememberTranscriptView(downloadTaskId, key)\n  if (source.kind === 'asr')",
    "  if (source.kind !== 'asr') rememberTranscriptView(downloadTaskId, key)\n  if (source.kind === 'asr')"
  ],
  [
    'model-tasks/reentrant-subscribe',
    lib('asr-model-task'),
    '    unsubscribe = queue.subscribe(check)',
    '    unsubscribe = queue.subscribe(() => queueMicrotask(check))'
  ],
  [
    'model-tasks/executor-outcomes',
    lib('asr-model-executor'),
    'file?.present && file.bytes > 0',
    'file?.present'
  ],
  [
    'auto-fill/pending-and-removal',
    'packages/transcription/src/Coordinator.layer.ts',
    'const ids = ordered;',
    'const ids = [...ordered].sort();'
  ],
  [
    'auto-fill/pending-and-removal',
    'packages/transcription/src/Coordinator.layer.ts',
    'subscription === null || (yield* queue.get(task.id))?.status !== "completed"',
    'subscription === null || ((yield* queue.get(task.id)), false)'
  ],
  [
    'auto-fill/retry-schedule',
    'packages/transcription/src/MinimalModelFill.layer.ts',
    'delays[attempt] ?? 600000',
    'delays[0] ?? 600000'
  ],
  [
    'selection-lifecycle/activated-local-import',
    lib('import-local-media'),
    'await enqueueTranscription(selectedCursor.transcription())',
    'void enqueueTranscription(selectedCursor.transcription())'
  ],
  [
    'renderer/model-picker-reverse-actions',
    'apps/desktop/src/renderer/src/components/settings/AsrModelPicker.tsx',
    '      await onSelectTier(tier)\n      await refresh()',
    '      await refresh()\n      await onSelectTier(tier)'
  ],
  [
    'external/extension-job-lifecycle',
    lib('extension-transcript'),
    '      job.snapshot = snapshot',
    "      if (job.snapshot.error !== 'Cancelled') job.snapshot = snapshot"
  ],
  [
    'model-tasks/admission-and-wait',
    lib('asr-model-task'),
    'created: false }\n  }\n  const next',
    'created: true }\n  }\n  const next'
  ],
  [
    'read-projectors/retained-stage',
    lib('transcript-stage-history'),
    'if (history.length > 0)',
    'if (false)'
  ],
  [
    'read-projectors/host-surfaces',
    lib('transcript-host'),
    '{ importSidecars: false, scanSidecars: true }),\n    true',
    '{ importSidecars: true, scanSidecars: true }),\n    true'
  ],
  [
    'selection-lifecycle/selection-and-actions',
    lib('transcript-host'),
    '    creation,\n    store:',
    '    creation: undefined,\n    store:'
  ],
  [
    'event-reply-trace/queue-and-model-subscribers',
    lib('transcript-host'),
    "    if (task.kind !== 'transcription' && event.type === 'snapshot-changed') {",
    "    if (event.type === 'snapshot-changed') {"
  ],
  [
    'external/library-path-promise',
    lib('library-export'),
    'await mkdir(directory, { recursive: true })',
    'void mkdir(directory, { recursive: true })'
  ],
  [
    'event-reply-trace/edit-and-partial',
    lib('transcript-host'),
    '  partialBroadcasts.flush(snapshot.downloadTaskId)\n  runAutoSkillsForTranscript(snapshot)',
    '  runAutoSkillsForTranscript(snapshot)\n  partialBroadcasts.flush(snapshot.downloadTaskId)'
  ],
  [
    'cloud/http-boundary',
    lib('cloud-transcription'),
    '          refreshCloudCredits()\n          return body',
    '          return body'
  ],
  [
    'subtitle-publication/file-and-rollback',
    lib('subtitle-download'),
    "open(file, 'wx')",
    "open(file, 'w')"
  ],
  [
    'external/mcp-tools',
    'apps/desktop/src/main/mcp/transcript-tools.ts',
    '{ outputPath, signal }',
    'undefined'
  ],
  [
    'auto-fill/stop-in-flight',
    'packages/transcription-legacy/src/init-models.ts',
    'opts.onReady?.()',
    'void opts.onReady'
  ],
  [
    'renderer/transcript-bilingual',
    'apps/desktop/src/renderer/src/hooks/use-bilingual-captions.ts',
    'if (!cancelled) {\n          setState({ key, cues,',
    'if (true) {\n          setState({ key, cues,'
  ],
  [
    'renderer/model-prep-live-wins',
    'apps/desktop/src/renderer/src/store/transcript-models.ts',
    'disposed || receivedLiveStatus',
    'disposed'
  ],
  [
    'auto-fill/completion-coordinator',
    'packages/transcription/src/Coordinator.layer.ts',
    '        if (hooks.importCaptions !== undefined) {',
    "        if (hooks.importCaptions !== undefined && task.id !== 'later-1') {"
  ],
  [
    'cloud/legacy-span-tree',
    'packages/transcription/src/CloudTranscription.layer.ts',
    'Effect.fn("CloudTranscription.pcmPayload")',
    'Effect.fnUntraced'
  ],
  [
    'cloud/checkpoint-on-disk',
    'packages/transcription/src/CloudTranscription.layer.ts',
    'if (details.conflict && restart === 0) continue;',
    'if (false) continue;'
  ],
  [
    'renderer/player-cue-overlap',
    'apps/desktop/src/renderer/src/store/transcript-playback-cues.ts',
    'playbackCueResponseMatches(inflight, current.requestId, snapshot)',
    'playbackCueResponseMatches(inflight, inflight.requestId, snapshot)'
  ],
  [
    'renderer/transcript-detail-freshness',
    'apps/desktop/src/renderer/src/lib/transcript-detail-merge.ts',
    'currentRequest !== responseRequest || !detailResponseMatchesExpect(incoming, expected)',
    '!detailResponseMatchesExpect(incoming, expected)'
  ],
  [
    'renderer/transcript-page-overlap',
    'apps/desktop/src/renderer/src/pages/Transcript.tsx',
    '    void ipcServices.transcript.getPartials(downloadId).then((rows) => {\n      setPartials(toPartialSegmentViews(rows as PartialTranscriptRow[]))\n    })\n  }, [downloadId, snapshot?.listState])',
    '    let active = true\n    void ipcServices.transcript.getPartials(downloadId).then((rows) => {\n      if (active) setPartials(toPartialSegmentViews(rows as PartialTranscriptRow[]))\n    })\n    return () => { active = false }\n  }, [downloadId, snapshot?.listState])'
  ],
  [
    'model-tasks/host-tier-overlap',
    'apps/desktop/src/main/lib/transcript-host.ts',
    "  settingsManager.set('asrTier', tier)\n  settingsManager.set('transcriptionProvider', 'local')\n  broadcastModelPrep()",
    "  settingsManager.set('transcriptionProvider', 'local')\n  settingsManager.set('asrTier', tier)\n  broadcastModelPrep()"
  ],
  [
    'selection-lifecycle/activation-before-failure',
    'apps/desktop/src/main/lib/transcript-host.ts',
    '    getTranscriptStore().activate(downloadTaskId, viewed.id)',
    '    void viewed.id'
  ],
  [
    'subtitle-publication/executor-commit',
    'apps/desktop/src/main/lib/subtitle-download-executor.ts',
    'await queue.rename(context.taskId, result.title.trim().slice(0, 200))',
    'void result.title'
  ],
  [
    'remote-captions/admission-lifetime',
    'apps/desktop/src/main/lib/remote-captions.ts',
    '      timedOut = true\n      child.kill()',
    "      timedOut = true\n      child.kill()\n      reject(new Error('Caption extract timed out'))"
  ]
]) {
  mutations.push({ name, file, needle, replacement })
}

mutations.push({
  name: 'selection-lifecycle/serial-local-import',
  file: lib('import-local-media'),
  needle: 'await enqueueTranscription({',
  replacement: 'enqueue after loop',
  edit(source) {
    return source
      .replace(
        '  const seen = new Set<string>()',
        '  const pendingEnqueue: Array<() => Promise<unknown>> = []\n  const seen = new Set<string>()'
      )
      .replace(
        '    await enqueueTranscription({',
        '    pendingEnqueue.push(() => enqueueTranscription({'
      )
      .replace(
        'cloudModelId: input.cloudModelId\n    })',
        'cloudModelId: input.cloudModelId\n    }))'
      )
      .replace(
        '  return { imported, rejected }',
        '  for (const enqueue of pendingEnqueue) await enqueue()\n  return { imported, rejected }'
      )
  }
})

export async function runMutations(cases, expected) {
  assert.deepEqual(
    [...new Set(mutations.map(({ name }) => name))].sort(),
    Object.keys(cases).sort()
  )
  for (const { name, file, needle, replacement, edit } of mutations) {
    let applied = 0
    const actual = await cases[name]((source, relative) => {
      if (relative !== file) {
        return source
      }
      assert.equal(source.split(needle).length, 2, `Unique mutation target in ${file}`)
      applied += 1
      return edit ? edit(source) : source.replace(needle, replacement)
    })
    assert(applied > 0, `Mutation never executed in ${name}`)
    assert.throws(
      () => compareCase(name, actual, expected[name]),
      { code: 'ERR_ASSERTION' },
      `Mutation survived ${name}: ${needle}`
    )
    console.log(`REJECTED ${name}: ${needle} → ${replacement.replaceAll(/\s+/g, ' ')}`)
  }
  console.log(`PASS ${mutations.length} rejected transcription mutations`)
}
