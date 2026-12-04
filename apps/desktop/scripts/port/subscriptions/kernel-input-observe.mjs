import { retained } from './harness.mjs'
import { kernelHost } from './kernel-harness.mjs'
export async function observe(mutation) {
  const { host } = kernelHost(mutation),
    rows = []
  for (const field of [
    'title',
    'sourceUrl',
    'feedUrl',
    'platform',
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
    'profileOwner',
    'sourceKind',
    'checkIntervalMs',
    'items'
  ]) {
    for (const value of [undefined, null, false, 0, '', -0, Number.NaN, 'future-value']) {
      const h = host()
      let result
      try {
        result = await h.api.update({ id: 'sub', [field]: value })
      } catch (error) {
        result = error
      }
      rows.push({
        field,
        input: retained(value),
        result: retained(result),
        trace: retained(h.trace)
      })
    }
  }
  return rows
}
