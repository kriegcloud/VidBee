import { clock, main, retained, rule, sourceLoader, transformer } from './harness.mjs'
import { nativeError } from './native-error.mjs'
export async function observe(mutation) {
  const rows = []
  // Keep the historical matrix, including its rejected 720p update attempts.
  // Explicit valid-update rows supplement it without rewriting recorded inputs.
  const inputs = {
    list_subscriptions: { query: 'Fixture', offset: 2 },
    get_subscription: { id: 'sub' },
    test_subscription: { url: 'https://fixture.invalid/feed' },
    create_subscription: {
      url: 'https://fixture.invalid/feed',
      title: 'Create',
      autoDownload: false
    },
    update_subscription: { id: 'sub', title: 'Update', downloadQuality: '720p' },
    remove_subscription: { id: 'sub' },
    refresh_subscription: { id: 'sub' },
    list_subscription_items: { subscriptionId: 'sub', offset: 1, limit: 2 },
    queue_subscription_item: { subscriptionId: 'sub', itemId: 'item' }
  }
  for (const mode of [
    'success',
    'host-failure',
    'abort-object',
    'abort-error',
    'abort-null',
    'abort-zero',
    'abort-undefined',
    'invalid',
    'aborted-invalid',
    'valid-update',
    'valid-update-failure',
    'valid-update-abort'
  ]) {
    for (const [name, valid] of Object.entries(inputs)) {
      if (mode.startsWith('valid-update') && name !== 'update_subscription') {
        continue
      }
      const trace = [],
        controller = new AbortController(),
        original = new TypeError('host failure', { cause: 'fixture' })
      const reason =
        mode === 'abort-error'
          ? new RangeError('cancelled', { cause: null })
          : mode === 'abort-null'
            ? null
            : mode === 'abort-zero'
              ? 0
              : mode === 'abort-undefined'
                ? undefined
                : { fixture: 'abort reason' }
      if (mode.startsWith('abort') || mode === 'valid-update-abort') {
        controller.abort(reason)
      }
      const record = (method, args, signal) => {
        trace.push({
          method,
          args,
          signalSupplied: signal !== undefined,
          sameSignal: signal === controller.signal,
          aborted: signal?.aborted
        })
        if (mode === 'host-failure' || mode === 'valid-update-failure') {
          return Promise.reject(original)
        }
        return Promise.resolve(method === 'get' ? rule() : { fixture: 'host result', method })
      }
      const load = sourceLoader({
        $transform: transformer(mutation),
        '../lib/agent-management-host': {
          listAgentSubscriptions: (input) => record('list', [input]),
          testAgentSubscription: (url, signal) => record('test', [url], signal),
          manageAgentSubscription: (input, signal) => record('manage', [input], signal)
        },
        '../lib/subscriptions-host': {
          getDesktopSubscriptions: () => {
            trace.push(['owner'])
            return {
              get: (input) => record('get', [input]),
              itemsList: (input) => record('itemsList', [input]),
              itemsQueue: (...args) => record('itemsQueue', args)
            }
          }
        }
      })
      const tool = load(`${main}mcp/subscription-tools.ts`)
        .createMcpSubscriptionTools()
        .find((t) => t.definition.name === name)
      const input =
        mode === 'invalid' || mode === 'aborted-invalid'
          ? { unexpected: true }
          : mode.startsWith('valid-update')
            ? { id: 'sub', title: 'Update' }
            : valid
      let immediate
      const result = await clock(() => {
        const pending = tool.execute(input, controller.signal)
        immediate = trace.slice()
        return pending
      })
      rows.push({
        name,
        mode,
        input,
        immediate,
        completed: trace.slice(),
        clock: result.trace,
        sameAbort: controller.signal.aborted && result.error === controller.signal.reason,
        sameHost: result.error === original,
        error: result.error instanceof Error ? nativeError(result.error) : null
      })
    }
  }
  rows.push({
    case: 'valid-tool-coverage',
    tools: Array.from(
      new Set(
        rows
          .filter(
            (row) =>
              (row.mode === 'success' || row.mode === 'valid-update') &&
              row.clock.some((event) => event[0] === 'fulfilled') &&
              row.completed.length > 0
          )
          .map((row) => row.name)
      )
    )
  })
  return retained(rows)
}
