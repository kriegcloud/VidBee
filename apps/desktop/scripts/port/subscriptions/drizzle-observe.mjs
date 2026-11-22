import {
  baseInput,
  setup
} from '../../../../../packages/subscriptions-core-legacy/test/fixtures/store-scenario.ts'
import { retained } from './harness.mjs'
export async function observe() {
  const rows = []
  for (const patch of [
    {},
    { checkIntervalMs: undefined },
    { checkIntervalMs: null },
    { checkIntervalMs: -0 },
    { downloadDirectory: null },
    { downloadQuality: 'future-quality' },
    { lastError: undefined }
  ]) {
    const h = setup()
    try {
      const row = await h.store.add({ ...baseInput, checkIntervalMs: 1000, lastError: 'old' })
      const immediate = await h.store.update(row.id, patch),
        read = await h.store.get(row.id)
      // Only the generated row ID is normalized, never arbitrary text.
      const normalize = (value) => value && { ...value, id: '<created-id>' }
      rows.push({
        patch,
        immediate: normalize(immediate),
        read: normalize(read),
        raw: h.handle
          .prepare('SELECT check_interval_ms,download_directory,last_error FROM subscriptions')
          .get()
      })
    } finally {
      h.handle.close()
    }
  }
  return retained(rows)
}
