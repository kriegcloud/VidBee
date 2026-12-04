import { clock, invokeHarness, retained, rule } from './harness.mjs'
export async function observe(mutation) {
  const rows = []
  for (const field of ['title', 'sourceUrl', 'feedUrl', 'platform']) {
    for (const value of [undefined, null, false, 0, '', Number.NaN, -0, 'future-text']) {
      const h = invokeHarness(mutation),
        patch = { [field]: value }
      const result = await clock(() => h.instance.update({}, 'sub', patch))
      rows.push({ field, patch: retained(patch), clock: result.trace, trace: retained(h.trace) })
    }
  }
  for (const url of [undefined, null, false, 0, '', Number.NaN, ' https://fixture.invalid ']) {
    const h = invokeHarness(mutation)
    const result = await clock(() => h.instance.create({}, { url, enabled: false }))
    rows.push({ url: retained(url), clock: result.trace, trace: retained(h.trace) })
  }
  const optional = [
    'profileOwner',
    'checkIntervalMs',
    'nextCheckAt',
    'coverUrl',
    'latestVideoTitle',
    'latestVideoPublishedAt',
    'lastCheckedAt',
    'lastSuccessAt',
    'lastError',
    'downloadDirectory',
    'namingTemplate',
    'downloadType',
    'downloadQuality',
    'downloadContainer'
  ]
  for (const field of optional) {
    for (const value of [undefined, null, '', false, 0, Number.NaN, -0, '123']) {
      const h = invokeHarness(mutation)
      h.api.update = async () => rule({ [field]: value })
      const result = await h.instance.update({}, 'sub', {})
      rows.push({
        case: 'projector-presence',
        field,
        input: retained(value),
        result: retained(result),
        own: Object.hasOwn(result, field)
      })
    }
  }
  return rows
}
