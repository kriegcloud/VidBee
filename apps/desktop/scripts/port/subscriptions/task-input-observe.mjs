import { main, retained, rule, sourceLoader, transformer } from './harness.mjs'
export async function observe(mutation) {
  const m = sourceLoader({
    $transform: transformer(mutation),
    '../download-engine/args-builder': {
      sanitizeFilenameTemplate: (x) => `safe:${x}`,
      toSharedSettings: (x) => ({ ...x, shared: true })
    }
  })(`${main}lib/subscription-enqueue.ts`)
  const rows = []
  for (const downloadType of [undefined, 'video', 'audio', 'subtitles']) {
    for (const directory of [undefined, null, '', '  ', ' /custom ']) {
      for (const trigger of ['auto', 'manual']) {
        const input = {
          settings: {
            downloadPath: '/default',
            subtitleLanguages: ['fr', 'en'],
            language: 'en',
            oneClickQuality: '720p',
            oneClickContainer: 'mkv'
          },
          subscription: rule({
            downloadType,
            downloadDirectory: directory,
            namingTemplate: ' %(title)s ',
            tags: ['custom', 'x', 'x', 'y']
          }),
          item: { id: 'item', url: 'url', title: 'Title', thumbnail: '' },
          trigger,
          creation: { origin: 'agent', subscriptionId: 'wrong', itemId: 'wrong', batchId: 'batch' }
        }
        try {
          rows.push({ input, output: m.buildDesktopSubscriptionTaskInput(input) })
        } catch (error) {
          rows.push({ input, error })
        }
      }
    }
  }
  return retained(rows)
}
