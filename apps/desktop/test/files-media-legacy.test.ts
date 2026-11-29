import assert from 'node:assert/strict'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { test } from 'node:test'
import { sourceLoader } from '../../../scripts/desktop-foundation/source-harness.mjs'
import {
  cancelledPartTargets,
  deleteCancelledDownloadParts
} from '../src/main/lib/CancelledParts.model'
import {
  deleteCancelledDownloadParts as legacyDelete,
  cancelledPartTargets as legacyTargets
} from '../src/main/lib/cancelled-download-parts'
import { createLimiter } from '../src/main/lib/concurrency-limiter'
import { buildPosterArgs as portedPosterArgs } from '../src/main/lib/LocalPoster.layer'
import { buildPosterArgs } from '../src/main/lib/local-poster-args'
import { markdownToPrintableHtml } from '../src/main/lib/markdown-pdf'

test('ported cancellation targets match the legacy directory order', () => {
  const input = {
    downloadDir: '/fixture/downloads',
    filePath: '/fixture/downloads/nested/clip.mp4.part',
    log: 'Destination: /fixture/downloads/other.mkv\n'
  }
  assert.deepEqual(cancelledPartTargets(input), legacyTargets(input))
})

test('printable export html keeps the body, attribution and source url', () => {
  const html = markdownToPrintableHtml('Body line', 'Clip', undefined, {
    url: 'https://example.test/watch'
  })
  assert.equal(html.includes('Body line'), true)
  assert.equal(html.includes('Made with'), true)
  assert.equal(html.includes('https://example.test/watch'), true)
})

test('cancelled part removal stats a regular file before rm and skips other entries', async () => {
  const order: string[] = []
  const removed = await deleteCancelledDownloadParts('/fixture/downloads', ['clip.mp4'], {
    readdir: async () => ['clip.mp4.part', 'clip.mp4.ytdl', 'notes.txt'],
    stat: async (filePath) => {
      order.push(`stat ${filePath}`)
      if (filePath.endsWith('.ytdl')) {
        throw Object.assign(new Error('busy'), { code: 'EIO' })
      }
      return { isFile: () => filePath.endsWith('.part') }
    },
    rm: async (filePath) => {
      order.push(`rm ${filePath}`)
    }
  })
  assert.deepEqual(removed, ['clip.mp4.part'])
  assert.deepEqual(order, [
    'stat /fixture/downloads/clip.mp4.part',
    'rm /fixture/downloads/clip.mp4.part',
    'stat /fixture/downloads/clip.mp4.ytdl'
  ])
})

test('cancelled part removal matches the legacy directory walk', async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'vidbee-parts-'))
  const other = await mkdtemp(path.join(os.tmpdir(), 'vidbee-parts-'))
  try {
    await writeFile(path.join(root, 'clip.mp4.part'), 'partial')
    await mkdir(path.join(root, 'clip.mp4.part-Frag1'))
    await writeFile(path.join(other, 'clip.mp4.part'), 'partial')
    await mkdir(path.join(other, 'clip.mp4.part-Frag1'))
    const ported = await deleteCancelledDownloadParts(root, ['clip.mp4'])
    const legacy = await legacyDelete(other, ['clip.mp4'])
    assert.deepEqual(ported, legacy)
  } finally {
    await rm(root, { recursive: true, force: true })
    await rm(other, { recursive: true, force: true })
  }
})

test('a video poster seek stays in the ffmpeg arguments', () => {
  assert.equal(buildPosterArgs('/fixture/clip.mp4', '/fixture/poster.jpg', 1).includes('-ss'), true)
  assert.deepEqual(
    portedPosterArgs('/fixture/clip.mp4', '/fixture/poster.jpg', 1),
    buildPosterArgs('/fixture/clip.mp4', '/fixture/poster.jpg', 1)
  )
  assert.deepEqual(
    portedPosterArgs('/fixture/still.png', '/fixture/poster.jpg', 0),
    buildPosterArgs('/fixture/still.png', '/fixture/poster.jpg', 0)
  )
})

test('a directory stat is not removed and a NaN cap admits nobody', async () => {
  let removed = false
  const removedNames = await deleteCancelledDownloadParts('/fixture/downloads', ['clip.mp4'], {
    readdir: async () => ['clip.mp4.part'],
    stat: async () => ({ isFile: () => false }),
    rm: async () => {
      removed = true
    }
  })
  assert.deepEqual(removedNames, [])
  assert.equal(removed, false)
  const limiter = createLimiter(Number.NaN)
  let ran = false
  const pending = limiter(() => {
    ran = true
    return Promise.resolve(true)
  })
  await new Promise((resolve) => setTimeout(resolve, 20))
  assert.equal(ran, false)
  pending.catch(() => undefined)
})

test('the source harness forwards the dialog stub object itself', () => {
  const stub = { mediaFileDialogFilters: () => [{ name: 'media', extensions: ['mp4'] }] }
  let seen: unknown
  const load = sourceLoader({
    electron: { ipcMain: { handle: () => undefined } },
    '../../lib/import-local-media': stub,
    $onDialogModule: (forwarded) => {
      seen = forwarded
    },
    $require: (id) => (id === 'electron-ipc-decorator' ? undefined : {})
  })
  try {
    load('apps/desktop/src/main/ipc/services/file-system-service.ts')
  } catch {
    // The service body needs the rest of the desktop graph. The dialog import is the assertion.
  }
  assert.equal(Object.is(seen, stub), true)
})
