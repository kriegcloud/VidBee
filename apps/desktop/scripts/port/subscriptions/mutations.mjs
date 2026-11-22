import { hostFile, main, profileFile, renderer, serviceFile, storeFile } from './harness.mjs'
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
    'settings: settingsManager.getAll(),\n        subscription,\n        item: await hydrateDownloadMetadata(item),',
    'item: await hydrateDownloadMetadata(item),\n        subscription,\n        settings: settingsManager.getAll(),'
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
    storeFile,
    'JSON.stringify(current) === JSON.stringify(next)',
    'false'
  ],
  [
    'renderer-update-append',
    'renderer',
    storeFile,
    'current.map((subscription) => (subscription.id === updated.id ? updated : subscription))',
    '[...current, updated]'
  ],
  ['renderer-normalize', 'renderer', storeFile, 'array.indexOf(entry) === index', 'true'],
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
