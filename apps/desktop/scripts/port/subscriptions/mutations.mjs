import { roundTwoMutations } from './audit-defects.mjs'
import { hostFile, main, profileFile, renderer, serviceFile, storeFile } from './harness.mjs'

const sessionFile = `${renderer}runtime/Subscription.atoms.ts`
const projectionFile = `${renderer}runtime/SubscriptionProjection.atoms.ts`
const listModel = `${renderer}runtime/SubscriptionList.model.ts`
const rulesModel = 'packages/subscriptions-core/src/SubscriptionRules.model.ts'
const projectionUpdate = `export const updateSubscriptionAtom = atom(
  null,
  (_get, _set, update: { readonly id: string; readonly data: UpdateSubscription }) => {
    const current = bound;
    if (current === undefined) return Promise.resolve(undefined);
    return current.invoke(current.session.update({ id: update.id, updates: update.data })).then(() => undefined);
  }
);`
const sessionLoad = `    const token = registered.success;
    const outcome = yield* acknowledge(Effect.suspend(() => client.list(token))).pipe(
      Effect.tap((completion) => delivery.awaitCuts(completion.cuts)),
      Effect.result
    );
    if (outcome._tag === "Failure") {
      yield* Effect.logError("Failed to load subscriptions:", outcome.failure);
      return false;
    }
    if (outcome.success.exit._tag === "Failure") {
      yield* Effect.logError("Failed to load subscriptions:", outcome.success.exit.error);
      return false;
    }
    publish(outcome.success.exit.value);`
export const mutations = [
  [
    'create-default-auto',
    'create-update',
    serviceFile,
    'autoDownload: options.autoDownload ?? true',
    'autoDownload: options.autoDownload || true'
  ],
  [
    'create-directory-truthiness',
    'create-update',
    serviceFile,
    'options.downloadDirectory || defaultDownloadDirectory',
    'options.downloadDirectory ?? defaultDownloadDirectory'
  ],
  [
    'create-disabled-refresh',
    'refresh',
    serviceFile,
    'void getDesktopSubscriptions()\n        .refresh',
    'if (created.enabled) void getDesktopSubscriptions()\n        .refresh'
  ],
  [
    'update-missing-null',
    'create-update',
    serviceFile,
    "error.message.startsWith('Subscription not found')",
    "error.message === 'never missing'"
  ],
  [
    'update-undefined-strip',
    'create-update',
    serviceFile,
    'const normalized: SubscriptionUpdatePayload = { ...updates }',
    'const normalized: SubscriptionUpdatePayload = Object.fromEntries(Object.entries(updates).filter(([,v])=>v!==undefined))'
  ],
  [
    'project-link-name',
    'create-update',
    hostFile,
    'projected.downloadId = item.taskId',
    'projected.taskId = item.taskId'
  ],
  [
    'project-null-directory',
    'create-update',
    hostFile,
    'sub.downloadDirectory !== undefined',
    'sub.downloadDirectory != null'
  ],
  [
    'project-minus-zero',
    'create-update',
    hostFile,
    'publishedAt: item.publishedAt',
    'publishedAt: item.publishedAt + 0'
  ],
  ['project-items-missing', 'create-update', hostFile, '    items\n  }', '    items: []\n  }'],
  [
    'project-order',
    'create-update',
    hostFile,
    'id: sub.id,\n    title: sub.title',
    'title: sub.title,\n    id: sub.id'
  ],
  [
    'refresh-await-all',
    'refresh',
    serviceFile,
    'void subscriptions.refreshAll({ force: true })',
    'await subscriptions.refreshAll({ force: true })'
  ],
  [
    'refresh-await-profile',
    'refresh',
    serviceFile,
    'void subscriptions.refresh({ id })',
    'await subscriptions.refresh({ id })'
  ],
  [
    'refresh-detach-feed',
    'refresh',
    serviceFile,
    'await subscriptions.refresh({ id })',
    'void subscriptions.refresh({ id })'
  ],
  ['queue-result', 'invoke', serviceFile, 'return result.queued', 'return result.taskId'],
  [
    'settings-after-hydration',
    'admission',
    hostFile,
    'settings: settingsManager.getAll(),\n    subscription,\n    item: await hydrateDownloadMetadata(item),',
    'item: await hydrateDownloadMetadata(item),\n    subscription,\n    settings: settingsManager.getAll(),'
  ],
  ['admission-priority', 'admission', hostFile, 'priority: 10', 'priority: 0'],
  ['remove-pagination', 'remove-lifecycle', hostFile, 'limit: 200', 'limit: 100'],
  ['remove-paused-status', 'remove-lifecycle', hostFile, "  'paused',", "  'not-paused',"],
  [
    'remove-skip-linked',
    'remove-lifecycle',
    hostFile,
    'for (const taskId of linked)',
    'for (const taskId of [])'
  ],
  [
    'start-serialize',
    'remove-lifecycle',
    hostFile,
    'await subscriptions.start()',
    'started = true; await subscriptions.start()'
  ],
  [
    'renderer-equality',
    'renderer',
    listModel,
    'left._tag === "Success" && right._tag === "Success" && left.value === right.value',
    'false'
  ],
  [
    'renderer-update-append',
    'renderer',
    storeFile,
    'current.map((subscription) => (subscription.id === updated.id ? updated : subscription))',
    '[...current, updated]'
  ],
  ['renderer-normalize', 'renderer', listModel, 'HashSet.has(seen, entry)', 'false'],
  [
    'renderer-create-eager',
    'renderer',
    storeFile,
    'await ipcServices.subscriptions.create({',
    "_set(subscriptionsAtom, [..._get(subscriptionsAtom), {id:'eager'}]); await ipcServices.subscriptions.create({"
  ],
  [
    'profile-category',
    'profile',
    profileFile,
    "'posts-with-media': 'tweets'",
    "'posts-with-media': 'posts-with-media'"
  ],
  ['profile-error-severity', 'profile', profileFile, "error?.startsWith('RateLimited')", 'false'],
  [
    'profile-abort-instagram',
    'profile',
    profileFile,
    "subscription.platform === 'instagram'",
    "subscription.platform === 'instagram' && !signal.aborted"
  ],
  [
    'profile-cap',
    'profile',
    profileFile,
    'queue.setMaxPerGroup(subscription.id, 1)',
    'queue.setMaxPerGroup(subscription.id, 2)'
  ],
  ['profile-metadata', 'profile', profileFile, "batchKind: 'social-media'", "batchKind: 'changed'"],
  [
    'task-tags',
    'task-input',
    `${main}lib/subscription-enqueue.ts`,
    'Array.from(new Set([input.subscription.platform, ...input.subscription.tags]))',
    '[input.subscription.platform, ...input.subscription.tags]'
  ],
  [
    'publication-channel',
    'publication',
    `${main}index.ts`,
    "sendToRenderer('subscriptions:updated', snapshot)",
    "sendToRenderer('subscriptions:wrong', snapshot)"
  ],
  [
    'agent-default-auto',
    'mcp',
    `${main}lib/agent-management-host.ts`,
    'autoDownload: input.autoDownload ?? false',
    'autoDownload: input.autoDownload ?? true'
  ],
  [
    'agent-path-approval',
    'mcp',
    `${main}lib/agent-management-host.ts`,
    '&& !input.approvedPath',
    '&& false'
  ],
  [
    'page-poll-interval',
    'renderer-startup',
    `${renderer}pages/Subscriptions.tsx`,
    'const POLL_INTERVAL_MS = 5000',
    'const POLL_INTERVAL_MS = 5001'
  ],
  [
    'cli-rss-envelope',
    'consumer',
    'apps/cli/src/subcommands/index.ts',
    'NEX-132 owns :rss subcommands',
    'RSS changed'
  ],
  [
    'legacy-null-coercion',
    'legacy-persistence',
    hostFile,
    'projected.downloadDirectory = sub.downloadDirectory',
    'projected.downloadDirectory = String(sub.downloadDirectory)'
  ],
  [
    'http-falsy-coercion',
    'surface',
    `${main}local-api.ts`,
    "String(body.id ?? '')",
    "String(body.id || '')"
  ],
  [
    'http-unknown-status',
    'surface',
    `${main}local-api.ts`,
    'writeJson(res, 404, { error: `Unknown subscriptions op:',
    'writeJson(res, 400, { error: `Unknown subscriptions op:'
  ],
  [
    'dialog-cancel',
    'dialogs',
    `${renderer}components/subscription/SubscriptionFormDialog.tsx`,
    'return null',
    'return undefined'
  ],
  [
    'profile-forward-subset',
    'dialogs',
    `${renderer}components/subscription/useProfileSubscribe.tsx`,
    'autoDownload: data.autoDownload,',
    'autoDownload: data.autoDownload, downloadType: data.downloadType,'
  ],
  [
    'history-eviction',
    'renderer-cache',
    `${renderer}pages/Subscriptions.tsx`,
    'historyRequests.current.set(downloadId, request)',
    'historyRequests.current.set(downloadId, request); request.finally(()=>historyRequests.current.delete(downloadId))'
  ]
].map(([id, probe, file, from, to]) => ({ id, probe, file, from, to }))

const kernel = 'packages/subscriptions-core/src/Subscriptions.layer.ts'
const scheduler = 'packages/subscriptions-core/src/SubscriptionScheduler.layer.ts'
const supplied = 'packages/subscriptions-core-legacy/src/DrizzleSubscriptions.driver.ts'
mutations.push(
  ...[
    ['scheduler-pending-rerun', 'scheduler', scheduler, 'pending = true;', 'pending = false;'],
    ['scheduler-dedupe-window', 'scheduler', scheduler, 'now - last < dedupeMs', 'now - last < 0'],
    ['scheduler-rerun-after-stop', 'scheduler', scheduler, 'stopped = true;', 'stopped = false;'],
    [
      'forced-leadership',
      'scheduler',
      kernel,
      'options.force === true || (yield* election.isLeader)',
      'false || (yield* election.isLeader)'
    ],
    [
      'per-id-sharing',
      'scheduler',
      kernel,
      'registration.visible = true;',
      'registration.visible = false;'
    ],
    [
      'synchronous-reentry',
      'scheduler',
      kernel,
      '{ completion, visible: false, completed: false }',
      '{ completion, visible: true, completed: false }'
    ],
    [
      'batch-reset',
      'kernel-lifecycle',
      kernel,
      'pendingOrder = [];',
      'pendingOrder = pendingOrder;'
    ],
    [
      'profile-removal-guard',
      'kernel-lifecycle',
      kernel,
      'if (current === null || (yield* token.aborted)) return false;',
      'if (false) return false;'
    ],
    [
      'profile-item-limit',
      'persistence',
      supplied,
      'const LIST_PROFILE_ITEM_LIMIT = Rows.LIST_PROFILE_ITEM_LIMIT',
      'const LIST_PROFILE_ITEM_LIMIT = 301'
    ],
    [
      'sql-transaction',
      'persistence',
      supplied,
      'db.transaction((tx) => {',
      '((body) => body(db))((tx) => {'
    ],
    [
      'sql-reentry-reservation',
      'persistence',
      supplied,
      'activeSegments.some(entry => entry.handle === handle)',
      'false'
    ],
    [
      'sql-write-conditional',
      'persistence',
      supplied,
      'downloadQuality: patch.downloadQuality ?? existing.downloadQuality',
      'downloadQuality: existing.downloadQuality'
    ]
  ].map(([id, probe, file, from, to]) => ({ id, probe, file, from, to }))
)

mutations.push(
  ...[
    [
      'core-error-message',
      'errors',
      'packages/subscriptions-core-legacy/src/Host.driver.ts',
      'new Error(failure.legacyMessage)',
      'new Error(failure.message)'
    ],
    ['owned-missing-text', 'errors', kernel, 'Subscription not found:', 'Missing subscription:'],
    [
      'contract-presence',
      'contract-input',
      hostFile,
      'sub.profileOwner !== undefined',
      'sub.profileOwner != null'
    ],
    [
      'contract-artwork-string',
      'contract-input',
      hostFile,
      'projected.coverUrl = sub.coverUrl',
      'projected.coverUrl = sub.coverUrl === "123" ? BigInt(sub.coverUrl) : sub.coverUrl'
    ],
    [
      'coalescer-progress-rate',
      'download-publication',
      `${main}lib/ipc-coalescer.ts`,
      'PROGRESS_IPC_INTERVAL_MS = 250',
      'PROGRESS_IPC_INTERVAL_MS = 251'
    ],
    [
      'coalescer-merge',
      'download-publication',
      `${main}lib/ipc-coalescer.ts`,
      'options.merge(pending.has(key) ? pending.get(key) : undefined, value)',
      'options.merge(undefined, value)'
    ],
    [
      'coalescer-flush',
      'download-publication',
      `${main}lib/ipc-coalescer.ts`,
      'options.emit(key, value)',
      'options.emit(key, undefined)'
    ],
    [
      'mcp-null-envelope',
      'mcp-boundary',
      `${main}mcp/server.ts`,
      'result: result ?? null',
      'result: result || null'
    ],
    ['mcp-error-cap', 'mcp-boundary', `${main}mcp/server.ts`, 'slice(0, 4000)', 'slice(0, 4001)'],
    [
      'mcp-error-sanitize',
      'mcp-boundary',
      `${main}mcp/server.ts`,
      'sanitizeOutput(error.message).slice',
      '(error.message).slice'
    ],
    [
      'form-debounce',
      'shared-form',
      'packages/ui/src/components/subscription/subscription-form-dialog.tsx',
      '}, 500)',
      '}, 501)'
    ],
    [
      'form-detection-sharing',
      'shared-form',
      'packages/ui/src/components/subscription/subscription-form-dialog.tsx',
      'feedResolutionRef.current?.url === sourceUrl',
      'false'
    ],
    [
      'form-retained-quality',
      'shared-form',
      'packages/ui/src/components/subscription/subscription-form-dialog.tsx',
      "(mode === 'edit' ? subscription?.downloadQuality : undefined) ?? defaultDownloadQuality",
      'defaultDownloadQuality'
    ],
    [
      'codec-populated-items',
      'contract-codec',
      'apps/desktop/src/renderer/src/transport/census/Subscription.model.ts',
      'items: RpcMutableArray(DesktopSubscriptionItem).pipe(S.mutableKey)',
      'items: S.Array(S.Never).pipe(S.mutableKey)'
    ],
    [
      'edge-timer-reference',
      'edge-expanded',
      'packages/subscriptions-core-legacy/src/Host.driver.ts',
      'const handle=after(()=>{dispatch(command.run)},ms);',
      'const handle=after(()=>{dispatch(command.run)},ms);handle?.unref?.();'
    ],
    [
      'edge-discarded-rejection',
      'edge-expanded',
      'packages/subscriptions-core-legacy/src/scheduler.ts',
      'void runLegacyPromise(this.runtime,operation,legacyError)',
      'void runLegacyPromise(this.runtime,operation,legacyError).catch(()=>{})'
    ],
    [
      'edge-entropy-call',
      'edge-expanded',
      'packages/subscriptions-core-legacy/src/Host.driver.ts',
      'sync(()=>Math.random())',
      'sync(()=>0.25)'
    ],
    [
      'edge-fetch-method',
      'edge-expanded',
      'packages/subscriptions-core-legacy/src/FeedHttp.driver.ts',
      "method: 'GET'",
      "method: 'POST'"
    ],
    [
      'edge-fetch-signal-forwarding',
      'edge-expanded',
      'packages/subscriptions-core-legacy/src/FeedHttp.driver.ts',
      'const signal = caller ? AbortSignal.any([timeoutSignal, caller]) : timeoutSignal',
      'const signal = new AbortController().signal'
    ],
    [
      'react-history-retention',
      'renderer-react-cache',
      `${renderer}pages/Subscriptions.tsx`,
      'historyRequests.current.set(downloadId, request)',
      'historyRequests.current.set(downloadId, request);request.then(()=>historyRequests.current.delete(downloadId))'
    ],
    [
      'react-live-precedence',
      'renderer-react-cache',
      `${renderer}pages/Subscriptions.tsx`,
      'status && !combined.has(id)',
      'status'
    ],
    [
      'react-initial-load',
      'renderer-react',
      `${renderer}app-layout.tsx`,
      'void binding.loadSubscriptions().catch',
      'void Promise.resolve().catch'
    ],
    [
      'react-poll-cleanup',
      'renderer-react',
      `${renderer}pages/Subscriptions.tsx`,
      'return () => {\n      window.clearInterval(timer)',
      'return () => {\n      void timer'
    ],
    [
      'parent-profile-subset',
      'dialog-parents',
      `${renderer}components/subscription/useProfileSubscribe.tsx`,
      'autoDownload: data.autoDownload,',
      'autoDownload: data.autoDownload, downloadQuality: data.downloadQuality,'
    ],
    [
      'parent-picker-cancel',
      'dialog-parents',
      `${renderer}components/subscription/SubscriptionFormDialog.tsx`,
      'return await selectDirectory()',
      'return (await selectDirectory()) || "/wrong"'
    ],
    [
      'parent-docs-link',
      'dialog-parents',
      `${renderer}components/subscription/SubscriptionFormDialog.tsx`,
      'https://vidbee.org/docs/rss/',
      'https://vidbee.org/wrong/'
    ]
  ].map(([id, probe, file, from, to]) => ({ id, probe, file, from, to }))
)
mutations.push(
  ...[
    [
      'profile-complete-state',
      'profile-expanded',
      profileFile,
      "mapped.state !== 'complete'",
      'true'
    ],
    [
      'profile-missing-category',
      'profile-expanded',
      profileFile,
      "result.categoryErrors[category] = 'error'",
      "result.categoryErrors[category] = 'auth-required'"
    ],
    [
      'profile-instagram-unselected',
      'profile-expanded',
      profileFile,
      '!categories.includes(summary.category)',
      'false'
    ],
    [
      'profile-highlight-version',
      'profile-expanded',
      profileFile,
      'item.sourceVersion ?? String(item.assetCount)',
      'String(item.assetCount)'
    ],
    ['profile-retry-delay', 'profile-expanded', profileFile, '15 * 60 * 1000', '16 * 60 * 1000'],
    [
      'profile-thumbnail-omission',
      'profile-expanded',
      profileFile,
      '...(item.thumbnail ? { thumbnail: item.thumbnail } : {})',
      '...({ thumbnail: item.thumbnail })'
    ],
    [
      'grid-gap',
      'grid',
      'packages/ui/src/components/ui/subscription-virtual-grid.tsx',
      'const GRID_GAP = 16',
      'const GRID_GAP = 17'
    ],
    [
      'grid-observer-cleanup',
      'grid',
      'packages/ui/src/components/ui/subscription-virtual-grid.tsx',
      'return () => observer.disconnect()',
      'return () => void observer'
    ],
    [
      'grid-range-clamp',
      'grid',
      'packages/ui/src/components/ui/subscription-virtual-grid.tsx',
      'Math.min(entries.length, ((rows.at(-1)?.index ?? -1) + 1) * columns)',
      '((rows.at(-1)?.index ?? -1) + 1) * columns'
    ],
    [
      'parent-edit-url-subset',
      'dialog-parents',
      `${renderer}pages/Subscriptions.tsx`,
      'platform: resolved.platform',
      'platform: resolved.platform, ...{ title: resolved.profileOwner }'
    ],
    [
      'parent-edit-preferences',
      'dialog-parents',
      `${renderer}pages/Subscriptions.tsx`,
      'downloadQuality: data.downloadQuality,',
      'downloadQuality: undefined,'
    ]
  ].map(([id, probe, file, from, to]) => ({ id, probe, file, from, to }))
)
mutations.push(
  ...[
    [
      'kernel-undefined-interval',
      'kernel-input',
      rulesModel,
      'if (checkIntervalMs !== undefined) update.checkIntervalMs = checkIntervalMs ?? undefined;',
      'update.checkIntervalMs = checkIntervalMs ?? undefined;'
    ],
    [
      'kernel-global-undefined-strip',
      'kernel-input',
      rulesModel,
      'const { checkIntervalMs, ...rest } = patch;',
      'const { checkIntervalMs, ...rest } = Object.fromEntries(Object.entries(patch).filter(([,v])=>v!==undefined));'
    ],
    [
      'kernel-retained-preferences',
      'kernel-input',
      rulesModel,
      'const update: F.StoredSubscriptionPatch = rest;',
      'const update: F.StoredSubscriptionPatch = {...rest, downloadQuality: undefined};'
    ],
    [
      'codec-interval-null',
      'contract-codec',
      'apps/desktop/src/renderer/src/transport/census/Subscription.model.ts',
      'checkIntervalMs: S.NullOr(RpcFinite).pipe(RpcOptional)',
      'checkIntervalMs: RpcFinite.pipe(RpcOptional)'
    ],
    [
      'renderer-update-before-ack',
      'renderer-react',
      sessionFile,
      'if (found) state.writeView(next);',
      'if (false) state.writeView(next);'
    ],
    [
      'renderer-load-failure-recovery',
      'renderer-react',
      sessionFile,
      'yield* Effect.logError("Failed to load subscriptions:", outcome.success.exit.error);',
      'yield* Effect.logError("Changed list failure:", outcome.success.exit.error);'
    ],
    [
      'kernel-feed-check-notification',
      'kernel-lifecycle',
      kernel,
      'const checkSubscription = Effect.fnUntraced(function* (id: string) {',
      'const checkSubscription = Effect.fnUntraced(function* (id: string) { yield* changed;'
    ]
  ].map(([id, probe, file, from, to]) => ({ id, probe, file, from, to }))
)
mutations.push(
  ...[
    [
      'react-cancelled-window',
      'renderer-react-cache',
      `${renderer}pages/Subscriptions.tsx`,
      'if (cancelled) {',
      'if (false) {'
    ],
    [
      'react-copy-toast',
      'renderer-react-cache',
      `${renderer}pages/Subscriptions.tsx`,
      "toast.success(t('notifications.urlCopied'))",
      "toast.error(t('notifications.urlCopied'))"
    ],
    [
      'react-queue-false',
      'renderer-react-cache',
      `${renderer}pages/Subscriptions.tsx`,
      'if (queued) {',
      'if (true) {'
    ],
    [
      'codec-minus-zero',
      'contract-codec',
      'apps/desktop/src/renderer/src/transport/RpcObservation.model.ts',
      'Object.is(value, -0)',
      'false'
    ]
  ].map(([id, probe, file, from, to]) => ({ id, probe, file, from, to }))
)
mutations.push({
  id: 'profile-controller-cleanup',
  probe: 'kernel-lifecycle',
  file: kernel,
  from: 'MutableHashMap.remove(controllers, sub.id);',
  to: 'void controllers;'
})
mutations.push(
  ...[
    [
      'renderer-shared-invocations',
      'renderer-react',
      projectionFile,
      projectionUpdate,
      `let sharedUpdate; ${projectionUpdate.replace('return current.invoke', 'return sharedUpdate ??= current.invoke')}`
    ],
    [
      'renderer-serialized-invocations',
      'renderer-react',
      projectionFile,
      projectionUpdate,
      `let updateTail = Promise.resolve(); ${projectionUpdate.replace(
        'return current.invoke(current.session.update({ id: update.id, updates: update.data })).then(() => undefined);',
        'return updateTail = updateTail.then(() => current.invoke(current.session.update({ id: update.id, updates: update.data }))).then(() => undefined);'
      )}`
    ],
    [
      'renderer-stale-suppression',
      'renderer-react',
      sessionFile,
      sessionLoad,
      sessionLoad
        .replace('    const outcome', '    const atRead = state.readView();\n    const outcome')
        .replace('    publish(', '    if (state.readView() !== atRead) return;\n    publish(')
    ],
    [
      'codec-broad-view',
      'contract-codec',
      'apps/desktop/src/renderer/src/transport/census/Subscription.model.ts',
      'S.Union([DesktopSubscription, DesktopSubscriptionMutation])',
      'S.Union([DesktopSubscription, DesktopSubscriptionMutation,S.Unknown])'
    ],
    [
      'legacy-narrow-null',
      'create-update',
      serviceFile,
      'return projectSubscriptionForRenderer(updated)',
      'const result=projectSubscriptionForRenderer(updated);if(result.downloadDirectory===null)throw new Error("Narrow directory");return result'
    ]
  ].map(([id, probe, file, from, to]) => ({ id, probe, file, from, to }))
)
mutations.push(
  ...[
    [
      'form-failed-resolution-cache',
      'form-races',
      'packages/ui/src/components/subscription/subscription-form-dialog.tsx',
      'feedResolutionRef.current = null\n        }',
      'void 0\n        }'
    ],
    [
      'form-stale-detection',
      'form-races',
      'packages/ui/src/components/subscription/subscription-form-dialog.tsx',
      'if (!cancelled) {',
      'if (true) {'
    ],
    [
      'form-reopen-cache',
      'form-races',
      'packages/ui/src/components/subscription/subscription-form-dialog.tsx',
      'initializedFormRef.current = null',
      'void initializedFormRef.current'
    ]
  ].map(([id, probe, file, from, to]) => ({ id, probe, file, from, to }))
)
mutations.push(
  ...[
    [
      'http-body-limit',
      'surface-body',
      `${main}local-api.ts`,
      'maxBytes = 64 * 1024',
      'maxBytes = 128 * 1024'
    ],
    [
      'http-empty-body',
      'surface-body',
      `${main}local-api.ts`,
      'return resolve({})',
      'return resolve(null)'
    ],
    [
      'http-parser-message',
      'surface-body',
      `${main}local-api.ts`,
      "new Error('Request body too large')",
      "new Error('Changed body limit message')"
    ]
  ].map(([id, probe, file, from, to]) => ({ id, probe, file, from, to }))
)
mutations.push(
  ...[
    [
      'forced-through-scheduler',
      'scheduler',
      kernel,
      '        refreshAll,\n        refreshOne,',
      '        refreshAll: () => scheduler.triggerNow(),\n        refreshOne,'
    ],
    ['second-desktop-owner', 'remove-lifecycle', hostFile, '  if (api) {', '  if (false) {'],
    [
      'update-items-dropped',
      'create-update',
      serviceFile,
      'const normalized: SubscriptionUpdatePayload = { ...updates }',
      'const normalized: SubscriptionUpdatePayload = { ...updates }; delete normalized.items'
    ],
    ['missing-update-null', 'create-update', serviceFile, 'return undefined', 'return null'],
    [
      'kernel-undefined-to-null',
      'kernel-input',
      rulesModel,
      'if (checkIntervalMs !== undefined) update.checkIntervalMs = checkIntervalMs ?? undefined;',
      'update.checkIntervalMs = checkIntervalMs ?? null;'
    ]
  ].map(([id, probe, file, from, to]) => ({ id, probe, file, from, to }))
)
mutations.push(
  ...[
    [
      'codec-closed-list-dto',
      'contract-codec',
      'apps/desktop/src/renderer/src/transport/census/Subscription.rpc.ts',
      'RpcObserved(M.DesktopSubscriptionList)',
      'S.Array(S.Struct({id:S.String}))'
    ],
    [
      'codec-completion-envelope',
      'contract-codec',
      'apps/desktop/src/renderer/src/transport/census/Subscription.rpc.ts',
      'Completion({ success: RpcObserved(M.DesktopSubscriptionList), error: SubscriptionOperationError })',
      'RpcObserved(M.DesktopSubscriptionList)'
    ]
  ].map(([id, probe, file, from, to]) => ({ id, probe, file, from, to }))
)

const auditLineReference = ['$', '{line}'].join('')
// Independent audit controls; retained controls above remain unchanged.
mutations.push(
  {
    id: 'audit-extra-owner-getter',
    probe: 'access-prefix',
    file: serviceFile,
    from: 'const subscriptions = getDesktopSubscriptions()',
    to: 'const subscriptions = (getDesktopSubscriptions(), getDesktopSubscriptions())'
  },
  {
    id: 'audit-extra-queue-getter',
    probe: 'access-prefix',
    file: profileFile,
    from: 'const queue = deps.queue()',
    to: 'deps.queue(); const queue = deps.queue()'
  },
  {
    id: 'audit-extra-title-read',
    probe: 'access-prefix',
    file: hostFile,
    from: 'const items: SubscriptionFeedItem[] = sub.items.map',
    to: 'void sub.title; const items: SubscriptionFeedItem[] = sub.items.map'
  },
  {
    id: 'audit-duplicate-native-subclass',
    probe: 'native-errors',
    file: serviceFile,
    from: 'throw new Error(SUBSCRIPTION_DUPLICATE_FEED_ERROR)',
    to: 'throw new (class SubscriptionDuplicateError extends Error {})(SUBSCRIPTION_DUPLICATE_FEED_ERROR)'
  },
  {
    id: 'audit-native-typeerror',
    probe: 'native-errors',
    file: 'packages/subscriptions-core-legacy/src/Host.driver.ts',
    from: 'const error=new Error(failure.legacyMessage)',
    to: 'const error=new TypeError(failure.legacyMessage)'
  },
  {
    id: 'audit-duplicate-removal-callback',
    probe: 'remove-lifecycle',
    file: hostFile,
    from: 'subscriptions.noteTaskRemoved(event.taskId)',
    to: 'subscriptions.noteTaskRemoved(event.taskId); subscriptions.noteTaskRemoved(event.taskId)'
  },
  {
    id: 'audit-reverse-linked-cancellations',
    probe: 'selection-order',
    file: hostFile,
    from: 'for (const taskId of linked)',
    to: 'for (const taskId of [...linked].reverse())'
  },
  {
    id: 'audit-wrong-removal-event',
    probe: 'remove-lifecycle',
    file: hostFile,
    from: ".on('task-removed', (event)",
    to: ".on('task-updated', (event)"
  },
  {
    id: 'audit-wrong-refresh-method',
    probe: 'refresh',
    file: serviceFile,
    from: 'await subscriptions.refresh({ id })',
    to: 'await subscriptions.refreshAll({ force: true })'
  },
  {
    id: 'audit-renamed-mkdir-log',
    probe: 'admission',
    file: hostFile,
    from: 'subscriptions: failed to ensure subscription download directory',
    to: 'AUDIT renamed directory warning'
  },
  {
    id: 'audit-duplicated-mkdir-log',
    probe: 'admission',
    file: hostFile,
    from: "logger.warn('subscriptions: failed to ensure subscription download directory', err)",
    to: "logger.warn('subscriptions: failed to ensure subscription download directory', err); logger.warn('subscriptions: failed to ensure subscription download directory', err)"
  },
  {
    id: 'audit-renamed-forwarded-log',
    probe: 'diagnostics',
    file: hostFile,
    from: `logger.error(\`subscriptions: ${auditLineReference}\`)`,
    to: `logger.error(\`AUDIT: ${auditLineReference}\`)`
  },
  {
    id: 'audit-dropped-forwarded-log',
    probe: 'diagnostics',
    file: hostFile,
    from: `logger.info(\`subscriptions: ${auditLineReference}\`)`,
    to: 'void line'
  },
  {
    id: 'audit-profile-added-promise-turn',
    probe: 'access-prefix',
    file: profileFile,
    from: 'const queue = deps.queue()',
    to: 'await Promise.resolve(); const queue = deps.queue()'
  },
  {
    id: 'audit-invoke-added-promise-turn',
    probe: 'invoke',
    file: serviceFile,
    from: 'return result.queued',
    to: 'await Promise.resolve(); return result.queued'
  },
  {
    id: 'audit-empty-before-valid-task',
    probe: 'selection-order',
    file: profileFile,
    from: 'return result.ids[0] ?? null',
    to: 'return result.ids.find(Boolean) ?? null'
  },
  {
    id: 'audit-empty-before-valid-cover',
    probe: 'selection-order',
    file: 'packages/subscriptions-core/src/feed-items.ts',
    from: 'if (typeof href === "string" && Boolean(Str.trim(href))) return Str.trim(href);',
    to: 'if (typeof href === "string") return Str.trim(href);'
  },
  {
    id: 'audit-equal-key-feed-order',
    probe: 'selection-order',
    file: 'packages/subscriptions-core/src/feed-items.ts',
    from: 'return difference < 0 ? -1 : difference > 0 ? 1 : 0;',
    to: 'return difference < 0 ? -1 : difference > 0 ? 1 : String(right.item.id).localeCompare(String(left.item.id));'
  },
  {
    id: 'audit-thumbnail-null-for-omission',
    probe: 'profile-expanded',
    file: profileFile,
    from: '...(item.thumbnail ? { thumbnail: item.thumbnail } : {})',
    to: '...(item.thumbnail ? { thumbnail: item.thumbnail } : {thumbnail: null})'
  },
  {
    id: 'audit-default-directory-path',
    probe: 'create-update',
    file: serviceFile,
    from: "path.join(settings.downloadPath, 'Subscriptions')",
    to: "path.join(settings.downloadPath, 'LostSubscriptions')"
  },
  {
    id: 'audit-renamed-events-span',
    probe: 'diagnostics',
    file: 'packages/subscriptions-core/src/SubscriptionEvents.layer.ts',
    from: 'Effect.fn("SubscriptionEvents.subscribe")',
    to: 'Effect.fn("AUDIT.subscribe")'
  },
  {
    id: 'audit-removed-events-span',
    probe: 'diagnostics',
    file: 'packages/subscriptions-core/src/SubscriptionEvents.layer.ts',
    from: 'Effect.fn("SubscriptionEvents.subscribe")',
    to: '((body) => body)'
  },
  {
    id: 'audit-packaged-env-bypass',
    probe: 'package-integrity',
    file: 'apps/desktop/scripts/port/subscriptions/packaged-fixtures.mjs',
    from: "assert.deepEqual(actual, expected, 'Frozen packaged observation differs')",
    to: "if (!process.env.VIDBEE_SUBSCRIPTIONS_RECORD_EXPANDED) assert.deepEqual(actual, expected, 'Frozen packaged observation differs')"
  },
  {
    id: 'audit-packaged-digest-bypass',
    probe: 'package-integrity',
    file: 'apps/desktop/scripts/port/subscriptions/packaged-fixtures.mjs',
    from: `assert.equal(\n      createHash('sha256').update(bytes).digest('hex'),\n      provenance[field],\n      \`Immutable packaged input digest differs: \${name}\`\n    )`,
    to: 'void provenance[field]'
  },
  {
    id: 'audit-packaged-inherited-mode',
    probe: 'package-integrity',
    file: 'apps/desktop/scripts/port/subscriptions/packaged-fixtures.mjs',
    from: "VIDBEE_SUBSCRIPTIONS_RECORD_EXPANDED: ''",
    to: 'VIDBEE_SUBSCRIPTIONS_RECORD_EXPANDED: environment.VIDBEE_SUBSCRIPTIONS_RECORD_EXPANDED'
  },
  {
    id: 'audit-packaged-argument-bypass',
    probe: 'package-integrity',
    file: 'apps/desktop/scripts/port/subscriptions/packaged-fixtures.mjs',
    from: 'args.length === 0 ||',
    to: 'true ||'
  }
)

mutations.push({
  id: 'audit-packaged-readonly-bind',
  probe: 'package-integrity',
  file: 'apps/desktop/scripts/port/subscriptions/packaged-fixtures.mjs',
  from: "fields[5].split(',').includes('ro')",
  to: 'true'
})

mutations.push({
  id: 'audit-packaged-failed-exit',
  probe: 'package-integrity',
  file: 'apps/desktop/scripts/port/subscriptions/packaged-fixtures.mjs',
  from: "assert.equal(result.status, 0, 'Contained stock subscriptions packaged comparison failed')",
  to: 'void result'
})

mutations.push(
  {
    id: 'profile-completion-extra-read',
    probe: 'access-completion',
    file: profileFile,
    from: 'const queue = deps.queue()',
    to: 'deps.queue(); const queue = deps.queue()'
  },
  {
    id: 'profile-completion-post-admission-turn',
    probe: 'access-completion',
    file: profileFile,
    from: 'return result.id',
    to: 'await Promise.resolve(); return result.id'
  },
  {
    id: 'profile-completion-settings-order',
    probe: 'access-completion',
    file: profileFile,
    from: 'const queue = deps.queue()\n  const settings = deps.settings()',
    to: 'const settings = deps.settings(); const queue = deps.queue()'
  }
)

mutations.push(
  {
    id: 'selected-parser-span-name',
    probe: 'diagnostics',
    file: 'packages/subscriptions-core/src/RssParser.driver.ts',
    from: 'Effect.fn("RssParser.parse")',
    to: 'Effect.fn("Changed.parse")'
  },
  {
    id: 'selected-parser-span-removed',
    probe: 'diagnostics',
    file: 'packages/subscriptions-core/src/RssParser.driver.ts',
    from: 'Effect.fn("RssParser.parse")',
    to: '((body) => body)'
  }
)

mutations.push(...roundTwoMutations)
