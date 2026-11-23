const statusReference = ['$', '{response.status}'].join('')
export const roundTwoMutations = [
  {
    id: 'audit-r2-N01',
    auditRound: 2,
    auditId: 'N01',
    probe: 'audit2-mcp',
    file: 'apps/desktop/src/main/mcp/subscription-tools.ts',
    from: "manageAgentSubscription({ action: 'remove', id }, signal)",
    to: "manageAgentSubscription({ action: 'refresh', id }, signal)"
  },
  {
    id: 'audit-r2-N02',
    auditRound: 2,
    auditId: 'N02',
    probe: 'renderer-startup',
    file: 'apps/desktop/src/renderer/src/app-layout.tsx',
    from: "ipcEvents.removeListener('subscriptions:updated', handleSubscriptions)",
    to: "ipcEvents.removeListener('subscriptions:wrong', handleSubscriptions)"
  },
  {
    id: 'audit-r2-N03',
    auditRound: 2,
    auditId: 'N03',
    probe: 'audit2-edges',
    file: 'packages/subscriptions-core-legacy/src/FeedHttp.driver.ts',
    from: `throw new Error(\`Status code ${statusReference}\`)`,
    to: `throw new (class FeedStatusError extends Error {})(\`Status code ${statusReference}\`)`
  },
  {
    id: 'audit-r2-N04',
    auditRound: 2,
    auditId: 'N04',
    probe: 'audit2-edges',
    file: 'packages/subscriptions-core-legacy/src/FeedHttp.driver.ts',
    from: `throw new Error(\`Status code ${statusReference}\`)`,
    to: `throw new Error(\`Status code ${statusReference}\`, {cause: null})`
  },
  {
    id: 'audit-r2-N05',
    auditRound: 2,
    auditId: 'N05',
    probe: 'audit2-task',
    file: 'apps/desktop/src/main/lib/subscription-enqueue.ts',
    from: 'const downloadDirectory =',
    to: 'void input.item.title;\n  const downloadDirectory ='
  },
  {
    id: 'audit-r2-N06',
    auditRound: 2,
    auditId: 'N06',
    probe: 'audit2-renderer',
    file: 'apps/desktop/src/renderer/src/store/subscriptions.ts',
    from: 'checkIntervalMs: payload.checkIntervalMs\n    })',
    to: 'checkIntervalMs: payload.checkIntervalMs\n    }); await Promise.resolve()'
  },
  {
    id: 'audit-r2-N07',
    auditRound: 2,
    auditId: 'N07',
    probe: 'dialog-parents',
    file: 'apps/desktop/src/renderer/src/components/subscription/useProfileSubscribe.tsx',
    from: 'Failed to create profile subscription:',
    to: 'AUDIT profile failure:'
  },
  {
    id: 'audit-r2-N08',
    auditRound: 2,
    auditId: 'N08',
    probe: 'audit2-edges',
    file: 'packages/subscriptions-core/src/SubscriptionScheduler.layer.ts',
    from: 'triggerNow: Effect.fnUntraced(function* (id)',
    to: 'triggerNow: Effect.fn("AUDIT.triggerNow")(function* (id)'
  },
  {
    id: 'audit-r2-N09',
    auditRound: 2,
    auditId: 'N09',
    probe: 'audit2-edges',
    file: 'apps/desktop/src/main/lib/ipc-coalescer.ts',
    from: 'pending.delete(key)\n    options.emit(key, value)',
    to: 'options.emit(key, value)\n    pending.delete(key)'
  },
  {
    id: 'audit-r2-N10',
    auditRound: 2,
    auditId: 'N10',
    probe: 'audit2-task',
    file: 'apps/desktop/src/main/lib/subscription-enqueue.ts',
    from: 'input.item.thumbnail === undefined ? {} :',
    to: 'input.item.thumbnail === undefined ? {thumbnail: null} :'
  },
  {
    id: 'audit-r2-N11',
    auditRound: 2,
    auditId: 'N11',
    probe: 'mcp',
    file: 'apps/desktop/src/main/lib/agent-management-host.ts',
    from: "input.downloadDirectory ?? path.join(settingsManager.getAll().downloadPath, 'Subscriptions')",
    to: "input.downloadDirectory ?? path.join(settingsManager.getAll().downloadPath, 'AUDIT')"
  },
  {
    id: 'audit-r2-N12',
    auditRound: 2,
    auditId: 'N12',
    probe: 'download-publication',
    file: 'apps/desktop/src/main/index.ts',
    from: "sendToRenderer('download:cancelled', id)",
    to: "sendToRenderer('download:cancelled', { id })"
  },
  {
    id: 'audit-r2-N13',
    auditRound: 2,
    auditId: 'N13',
    probe: 'audit2-mcp',
    file: 'apps/desktop/src/main/mcp/tool.ts',
    from: 'signal.throwIfAborted()',
    to: 'void signal'
  },
  {
    id: 'audit-r2-N14',
    auditRound: 2,
    auditId: 'N14',
    probe: 'audit2-edges',
    file: 'packages/subscriptions-core-legacy/src/FeedCancellation.driver.ts',
    from: "signal.addEventListener('abort', listener, { once: true })",
    to: "signal.addEventListener('not-abort', listener, { once: true })"
  },
  {
    id: 'audit-r2-N15',
    auditRound: 2,
    auditId: 'N15',
    probe: 'audit2-task',
    file: 'packages/subscriptions-core/src/download-options.ts',
    from: 'subscription.downloadType ?? defaults.oneClickDownloadType ?? "video"',
    to: 'subscription.downloadType || defaults.oneClickDownloadType || "video"'
  },
  {
    id: 'audit-r2-N16',
    auditRound: 2,
    auditId: 'N16',
    probe: 'audit2-mcp',
    file: 'apps/desktop/src/main/mcp/tool.ts',
    from: 'signal.throwIfAborted()',
    to: 'if (signal.aborted) return undefined'
  }
]
