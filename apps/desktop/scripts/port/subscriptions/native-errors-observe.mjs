import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import * as Cause from 'effect/Cause'
import { invokeHarness, observingNativeErrors, retained } from './harness.mjs'
import { kernelHost, kernelLoader } from './kernel-harness.mjs'
import { nativeError } from './native-error.mjs'
export async function observe(mutation) {
  const rows = []
  // Supplement all retained error observations without rewriting their old values.
  for (const name of [
    'invoke',
    'create-update',
    'admission',
    'refresh',
    'publication',
    'remove-lifecycle',
    'renderer',
    'renderer-cache',
    'dialogs',
    'surface',
    'profile',
    'task-input',
    'drizzle',
    'legacy-persistence',
    'mcp',
    'scheduler',
    'persistence',
    'kernel-lifecycle',
    'errors',
    'contract-input',
    'download-publication',
    'mcp-boundary',
    'shared-form',
    'profile-expanded',
    'kernel-input',
    'surface-body',
    'renderer-startup',
    'contract-codec',
    'renderer-react-cache',
    'renderer-react',
    'dialog-parents',
    'grid',
    'form-races',
    'access-prefix',
    'selection-order',
    'diagnostics'
  ]) {
    const errors = []
    const { observe } = await import(`./${name}-observe.mjs`)
    await observingNativeErrors(
      (error) => errors.push(nativeError(error)),
      () => observe(mutation)
    )
    rows.push({ case: name, errors })
  }
  for (const original of [
    new Error('SUBSCRIPTION_DUPLICATE_FEED_URL', { cause: new TypeError('root') }),
    Object.assign(new RangeError('delegated', { cause: null }), { code: 'FIXTURE' })
  ]) {
    for (const method of ['create', 'update', 'list', 'queueItem', 'remove', 'refresh']) {
      const h = invokeHarness(mutation, { error: original })
      try {
        await h.instance[method](
          {},
          ...{
            create: [{ url: 'url' }],
            update: ['sub', {}],
            list: [],
            queueItem: ['sub', 'item'],
            remove: ['sub'],
            refresh: ['sub']
          }[method]
        )
        rows.push({ method, fulfilled: true })
      } catch (error) {
        rows.push({ case: 'installed-service', method, error: nativeError(error, original) })
      }
    }
  }
  const { host } = kernelHost(mutation)
  for (const method of ['get', 'update', 'refresh', 'itemsList', 'itemsQueue']) {
    const h = host({}, [])
    try {
      await h.api[method](
        method.startsWith('items')
          ? { subscriptionId: 'missing', itemId: 'item' }
          : { id: 'missing' }
      )
    } catch (error) {
      rows.push({ case: 'native-core-generated', method, error: nativeError(error) })
    }
  }
  const load = kernelLoader(mutation)
  const errors = load('packages/subscriptions-core/src/Subscriptions.errors.ts')
  const { legacyError } = load('packages/subscriptions-core-legacy/src/Host.driver.ts')
  const original = new TypeError('original', { cause: new RangeError('cause') })
  for (const [name, payload] of Object.entries({
    SubscriptionNotFound: { id: 'missing', legacyMessage: 'missing' },
    DuplicateFeed: { duplicateOf: 'other', legacyMessage: 'duplicate' },
    ProfileHostRequired: { legacyMessage: 'host' },
    InvalidCategories: { legacyMessage: 'categories' },
    FeedHttpStatus: { status: 503, legacyMessage: 'HTTP 503' },
    FeedRequestTimeout: { timeoutMs: 1, legacyMessage: 'timeout' },
    FeedParseFailure: { original, legacyMessage: 'parse' },
    FeedTraversalFailure: { original, legacyMessage: 'traversal' },
    FeedCancelled: { reason: original },
    HostFailure: { original, legacyMessage: 'host failure' }
  })) {
    const typed = errors[name].make(payload)
    const value = legacyError(Cause.fail(typed))
    rows.push({ case: 'native-facade-error-boundary', name, error: nativeError(value, original) })
  }
  const child = spawnSync(
    process.execPath,
    [
      '--import',
      'tsx',
      'apps/desktop/scripts/port/subscriptions/edge-expanded-worker.mjs',
      'feed-boundaries'
    ],
    {
      encoding: 'utf8',
      timeout: 30_000,
      env: {
        ...process.env,
        ...(mutation ? { SUBSCRIPTION_EDGE_MUTATION: JSON.stringify(mutation) } : {})
      }
    }
  )
  assert.equal(child.status, 0, `Native error process failed: ${child.stderr}`)
  const output = JSON.parse(child.stdout.trim())
  if (output.mutationApplied && mutation) {
    mutation.applied = true
  }
  rows.push({ case: 'native-feed-provider-errors', errors: output.nativeErrors })
  return retained(rows)
}
