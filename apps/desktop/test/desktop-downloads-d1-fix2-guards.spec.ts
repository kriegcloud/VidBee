import { strict as assert } from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { it } from '@effect/vitest'
import * as Effect from 'effect/Effect'
import { PROGRESS_IPC_INTERVAL_MS } from '../src/main/lib/KeyedCoalescer.service.js'

const read = (rel: string) => readFileSync(fileURLToPath(new URL(rel, import.meta.url)), 'utf8')

it.effect('DownloadsDelivery layer exports Downloads.Watch RPC', () =>
  Effect.sync(() => {
    const src = read('../src/main/ipc/DownloadsDelivery.layer.ts')
    assert.match(src, /"Downloads\.Watch":/)
    assert.match(src, /streams\.watch/)
  })
)

it.effect('DownloadsStreams watch uses progress and log interval constants', () =>
  Effect.sync(() => {
    const src = read('../src/main/DownloadsStreams.service.ts')
    const progressAt = src.indexOf('const progress =')
    const logAt = src.indexOf('const log =')
    assert.ok(progressAt >= 0 && logAt > progressAt)
    const watchBlock = src.slice(Math.max(0, progressAt - 120), logAt + 400)
    assert.match(watchBlock, /const progressInterval = PROGRESS_IPC_INTERVAL_MS/)
    assert.match(watchBlock, /intervalMs: progressInterval/)
    assert.match(watchBlock, /intervalMs: LOG_IPC_INTERVAL_MS/)
  })
)

it.effect('DesktopMetadata layer depends on JsonSyntax', () =>
  Effect.sync(() => {
    const src = read('../src/main/lib/DesktopMetadata.layer.ts')
    assert.match(src, /JsonSyntax(?!X)/)
  })
)

it.effect('MetadataProcess driver references ProcessSpec', () =>
  Effect.sync(() => {
    const src = read('../src/main/lib/MetadataProcess.driver.ts')
    assert.match(src, /ProcessSpec(?!X)/)
  })
)

it.effect('DownloadsFacade entry references DownloadsFacadeHost', () =>
  Effect.sync(() => {
    const src = read('../src/main/lib/legacy/DownloadsFacade.entry.ts')
    assert.match(
      src,
      /import \{ DownloadsFacadeHost \} from '\.\.\/DownloadsFacadeHost\.service\.js'/
    )
  })
)

it.effect('DownloadsDeeplink entry exposes publishDownloadDeeplink', () =>
  Effect.sync(() => {
    const src = read('../src/main/lib/legacy/DownloadsDeeplink.entry.ts')
    assert.match(src, /export const publishDownloadDeeplink =/)
  })
)

it.effect('Downloads layer references DownloadsFacadeHost', () =>
  Effect.sync(() => {
    const src = read('../src/main/lib/Downloads.layer.ts')
    assert.match(
      src,
      /import \{ DownloadsFacadeHost \} from "\.\/DownloadsFacadeHost\.service\.js"/
    )
  })
)

it.effect('DownloadsFacadeHost exposes getQueueStatus', () =>
  Effect.sync(() => {
    const src = read('../src/main/lib/DownloadsFacadeHost.service.ts')
    assert.match(src, /getQueueStatus(?!X)/)
  })
)

it.effect('main process delivers download deeplinks to the renderer channel', () =>
  Effect.sync(() => {
    const src = read('../src/main/index.ts')
    assert.match(src, /sendToRenderer\('download:deeplink', data\)/)
  })
)

it.effect('DesktopMetadataHost exposes fetchVideoInfo', () =>
  Effect.sync(() => {
    const src = read('../src/main/lib/DesktopMetadataHost.service.ts')
    assert.match(src, /readonly fetchVideoInfo: /)
  })
)

it.effect('MetadataProcessHost documents runYtDlpMetadataCommand wiring', () =>
  Effect.sync(() => {
    const src = read('../src/main/lib/MetadataProcessHost.service.ts')
    assert.match(src, /runYtDlpMetadataCommand(?!X)/)
  })
)

it.effect('DownloadsDelivery layer binds DownloadsStreams', () =>
  Effect.sync(() => {
    const src = read('../src/main/ipc/DownloadsDelivery.layer.ts')
    assert.doesNotMatch(src, /Downloads\.WatchX/)
    assert.match(src, /makeDownloadsStreams/)
  })
)

it.effect('DownloadsDelivery service documents DownloadsStreams wiring', () =>
  Effect.sync(() => {
    const src = read('../src/main/ipc/DownloadsDelivery.service.ts')
    assert.match(src, /DownloadsStreams(?!X) wiring/)
  })
)

it.effect('download-path-policy treats false as an absent current path', () =>
  Effect.sync(() => {
    const src = read('../src/main/lib/download-path-policy.ts')
    assert.match(src, /value === false/)
  })
)

it.effect('download queue surfacing treats null as a new row', () =>
  Effect.sync(() => {
    const src = read('../src/main/lib/download-queue-events.ts')
    assert.match(src, /status === null/)
  })
)

it.effect('DownloadsStreams wires progress before log coalescer intervals', () =>
  Effect.sync(() => {
    const src = read('../src/main/DownloadsStreams.service.ts')
    const progress = src.indexOf('intervalMs: progressInterval')
    const log = src.indexOf('intervalMs: LOG_IPC_INTERVAL_MS')
    assert.ok(progress >= 0 && log > progress)
  })
)

it.effect('DesktopDeepLinkFanout calls send before publish', () =>
  Effect.sync(() => {
    const src = read('../src/main/lib/DesktopDeepLinkFanout.ts')
    const sendAt = src.indexOf('send(data)')
    const publishAt = src.indexOf('publish(data)')
    assert.ok(sendAt >= 0 && publishAt > sendAt)
  })
)

it.effect('coalescer progress interval constant is 250', () =>
  Effect.sync(() => {
    assert.equal(PROGRESS_IPC_INTERVAL_MS, 250)
  })
)
