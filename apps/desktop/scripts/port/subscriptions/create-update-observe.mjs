import { clock, invokeHarness, retained, rule } from './harness.mjs'
export async function observe(mutation) {
  const rows = []
  const values = [undefined, null, false, 0, '', Number.NaN, -0, 'retained-value']
  for (const method of ['create', 'update']) {
    for (const field of [
      'keywords',
      'tags',
      'onlyDownloadLatest',
      'autoDownload',
      'downloadType',
      'downloadQuality',
      'downloadContainer',
      'downloadDirectory',
      'namingTemplate',
      'enabled',
      'categories',
      'checkIntervalMs',
      'items'
    ]) {
      for (const value of values) {
        const h = invokeHarness(mutation)
        const input =
          method === 'create'
            ? { url: 'input', enabled: false, [field]: value }
            : { [field]: value }
        const result = await clock(() =>
          h.instance[method]({}, ...(method === 'create' ? [input] : ['sub', input]))
        )
        rows.push({
          method,
          field,
          input: retained(input),
          clock: result.trace,
          trace: retained(h.trace)
        })
      }
    }
  }
  for (const text of [
    'SUBSCRIPTION_DUPLICATE_FEED_URL',
    'Subscription not found: sub',
    'Subscription not found unexpectedly',
    'other'
  ]) {
    for (const method of ['create', 'update']) {
      const original = Object.assign(new Error(text), { duplicateOf: 'other' })
      const h = invokeHarness(mutation, { error: original })
      const r = await clock(() =>
        h.instance[method]({}, ...(method === 'create' ? [{ url: 'input' }] : ['sub', {}]))
      )
      rows.push({
        method,
        text,
        clock: r.trace,
        original: r.error === original,
        trace: retained(h.trace)
      })
    }
  }
  const h = invokeHarness(mutation)
  const populated = rule({
    checkIntervalMs: -0,
    downloadDirectory: null,
    coverUrl: '123',
    lastError: undefined,
    extra: 'drop'
  })
  // Real projector reached through the service, with populated items and no read.
  h.api.update = async (input) => {
    h.trace.push(['update', input])
    return populated
  }
  const result = await clock(() => h.instance.update({}, 'sub', { items: populated.items }))
  rows.push({
    case: 'populated-immediate',
    clock: result.trace,
    trace: retained(h.trace),
    keys: Object.keys(result.value ?? {}),
    itemKeys: result.value?.items?.[0] ? Object.keys(result.value.items[0]) : []
  })
  return rows
}
