import path from 'node:path'
import { main, retained, rule, sourceLoader, transformer } from './harness.mjs'
export async function observe(mutation) {
  const trace = [],
    rows = []
  let rejectProbe = false
  const api = {
    list: async () => ({ items: Array.from({ length: 23 }, (_, i) => rule({ id: `sub-${i}` })) }),
    resolve: ({ rawUrl }) => ({
      sourceUrl: rawUrl,
      feedUrl: `${rawUrl}/feed`,
      platform: 'custom',
      sourceKind: 'feed'
    }),
    get: async (input) => {
      trace.push(['get', input])
      return rule()
    },
    add: async (input) => {
      trace.push(['add', input])
      return rule(input)
    },
    update: async (input) => {
      trace.push(['update', input])
      return rule(input)
    },
    refresh: async (input) => {
      trace.push(['refresh', input])
      return rule()
    },
    itemsList: async (input) => {
      trace.push(['itemsList', input])
      return { items: [] }
    },
    itemsQueue: async (...args) => {
      trace.push(['itemsQueue', ...args])
      return { queued: true, taskId: 'task' }
    }
  }
  const auto = new Proxy({}, { get: (_t, k) => (k === '__esModule' ? true : () => ({})) })
  const load = sourceLoader({
    $transform: (rawSource, f) => {
      const s = transformer(mutation)(rawSource, f)
      return f === `${main}lib/agent-management-host.ts`
        ? `import { AbortSignal } from 'fixture';\n${s}`
        : s
    },
    fixture: { AbortSignal },
    '@vidbee/subscriptions-core-legacy': {
      normalizeFeedItems: (items) => items,
      RssParserFeedFetcher: class {
        async probe(url) {
          trace.push(['probe', url])
          if (rejectProbe) {
            throw new Error('probe failed')
          }
          return { feedUrl: url, discovered: false, feed: { title: 'Feed', items: [] } }
        }
      }
    },
    './subscriptions-host': {
      getDesktopSubscriptions: () => api,
      removeDesktopSubscription: async (id) => trace.push(['remove', id])
    },
    '../settings.compatibility': {
      settingsManager: { getAll: () => ({ downloadPath: '/library' }) }
    },
    '../download-engine/args-builder': { sanitizeFilenameTemplate: (x) => `safe:${x}` },
    './agent-tool-approval': {
      isOutsideDownloadPath: (candidate, base) => path.relative(base, candidate).startsWith('..')
    },
    $require: (id, file) =>
      file.endsWith('/lib/agent-management-host.ts') && id.startsWith('.') ? auto : undefined
  })
  const agent = load(`${main}lib/agent-management-host.ts`)
  for (const input of [
    { action: 'add' },
    { action: 'unknown', id: 'sub' },
    { action: 'queue_item', id: 'sub' },
    { action: 'update', id: 'sub', downloadDirectory: 'relative' },
    { action: 'update', id: 'sub', downloadDirectory: '/outside' },
    { action: 'update', id: 'sub', downloadDirectory: '/outside', approvedPath: true },
    { action: 'add', url: 'https://fixture.invalid', enabled: false },
    { action: 'add', url: 'https://fixture.invalid', enabled: true },
    { action: 'update', id: 'sub', title: 'edited' },
    { action: 'remove', id: 'sub' },
    { action: 'items', id: 'sub' },
    { action: 'queue_item', id: 'sub', itemId: 'item' }
  ]) {
    const start = trace.length
    try {
      rows.push({
        input,
        value: await agent.manageAgentSubscription(input),
        trace: retained(trace.slice(start))
      })
    } catch (error) {
      rows.push({ input, error: retained(error), trace: retained(trace.slice(start)) })
    }
  }
  rows.push({ list: await agent.listAgentSubscriptions({}) })
  rejectProbe = true
  rows.push({ invalidProbe: await agent.testAgentSubscription('https://fixture.invalid') })
  const tools = sourceLoader({
    $transform: transformer(mutation),
    '../lib/agent-management-host': agent,
    '../lib/subscriptions-host': { getDesktopSubscriptions: () => api }
  })(`${main}mcp/subscription-tools.ts`).createMcpSubscriptionTools()
  for (const tool of tools) {
    for (const input of [
      {},
      { id: 'sub', itemId: 'item', subscriptionId: 'sub', unexpected: true }
    ]) {
      try {
        rows.push({
          tool: tool.definition.name,
          input,
          value: await tool.execute(input, new AbortController().signal)
        })
      } catch (error) {
        rows.push({ tool: tool.definition.name, input, error: retained(error) })
      }
    }
  }
  return retained({ rows, definitions: tools.map((t) => t.definition) })
}
