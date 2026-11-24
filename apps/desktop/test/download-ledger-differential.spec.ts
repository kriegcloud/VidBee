import { strict as assert } from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { it } from '@effect/vitest'
import {
  createMetadataRequestCoordinator,
  hasDownloadableFormats as uiHasDownloadableFormats
} from '@vidbee/ui/lib/download-metadata'
import * as Effect from 'effect/Effect'
import * as Fiber from 'effect/Fiber'
import * as Layer from 'effect/Layer'
import { createStore } from 'jotai/vanilla'
import { makeBrowserCookieSession } from '../src/renderer/src/store/BrowserCookies.atoms.js'
import {
  cookieSetupAutoPromptedAtom,
  cookieSetupRequestAtom,
  extensionConnectionAtom
} from '../src/renderer/src/store/cookie-setup.js'
import { makeDownloadLedger } from '../src/renderer/src/store/DownloadLedger.model.js'
import { acknowledgementFailure } from '../src/renderer/src/store/Downloads.atoms.js'
import {
  bindRendererDownloads,
  releaseDownloadLedger
} from '../src/renderer/src/store/download-ledger-bridge.js'
import { downloadLivePatchesAtom } from '../src/renderer/src/store/download-live-patch.js'
import {
  addDownloadAtom,
  addHistoryRecordAtom,
  bindDownloadLedger,
  clearHistoryRecordsAtom,
  downloadRecordsAtom,
  downloadsArrayAtom,
  removeDownloadAtom,
  updateDownloadAtom
} from '../src/renderer/src/store/downloads.js'
import { HydrationPolicy, hydrateHistory } from '../src/renderer/src/store/History.atoms.js'
import {
  hasDownloadableFormats,
  makeMetadataSession
} from '../src/renderer/src/store/Metadata.atoms.js'
import {
  RendererDownloads,
  layer as rendererDownloadsLayer
} from '../src/renderer/src/store/RendererDownloads.service.js'
import { playbackPlaylistAtom } from '../src/renderer/src/store/transcript-playlist.js'
import { createVideoRequestCoordinator } from '../src/renderer/src/store/VideoRequestCoordinator.atoms.js'
import {
  DocumentDelivery,
  makeDeliveryGate
} from '../src/renderer/src/transport/DocumentDelivery.service.js'
import { proveRendererCalls } from './renderer-call-census.js'

const repo = fileURLToPath(new URL('../../..', import.meta.url))

const copyFields = (value: unknown): unknown => {
  if (value === null || typeof value !== 'object') {
    return value
  }
  const copy: { [key: string]: unknown } = {}
  for (const [key, field] of Object.entries(value)) {
    copy[key] = field
  }
  return copy
}

type Store = ReturnType<typeof createStore>

const liveSnap = (store: Store, patches: typeof downloadLivePatchesAtom) =>
  [...store.get(patches).entries()].map(([id, patch]) => ({
    id,
    speed: patch.speed,
    log: patch.ytDlpLog,
    progress: copyFields(patch.progress)
  }))

const task = (id: string | number, createdAt: number, status: string) => ({
  id,
  url: 'https://example.test/item',
  title: 'item',
  type: 'video' as const,
  status,
  createdAt
})

const historyItem = (id: string, downloadedAt: number) => ({
  id,
  url: 'https://example.test/item',
  title: 'item',
  type: 'video' as const,
  status: 'completed' as const,
  downloadedAt
})

interface Atoms {
  readonly add: typeof addDownloadAtom
  readonly update: typeof updateDownloadAtom
  readonly remove: typeof removeDownloadAtom
  readonly history: typeof addHistoryRecordAtom
  readonly clearHistory: typeof clearHistoryRecordsAtom
  readonly records: typeof downloadRecordsAtom
  readonly live: typeof downloadLivePatchesAtom
  readonly order: typeof downloadsArrayAtom
  readonly playlist: typeof playbackPlaylistAtom
}

const drive = (store: Store, atoms: Atoms) => {
  const snaps: unknown[] = []
  const shoot = () => {
    snaps.push(liveSnap(store, atoms.live))
  }
  store.set(atoms.playlist, ['keep', 'row'])
  store.set(atoms.add, task(7, 1, 'downloading'))
  const numericId = [...store.get(atoms.records).values()].find(
    (item) => String(item.id) === '7'
  )?.id
  store.set(atoms.update, {
    id: '7',
    changes: { speed: null, ytDlpLog: null, progress: { percent: '12' } }
  })
  shoot()
  store.set(atoms.update, { id: '7', changes: { speed: '' } })
  shoot()
  store.set(atoms.update, { id: '7', changes: { progress: { percent: Number.NaN } } })
  shoot()
  store.set(atoms.add, task('new', 2, 'downloading'))
  store.set(atoms.add, task('old', 1, 'pending'))
  store.set(atoms.remove, '7')
  const sorted = store.get(atoms.order).map((item) => item.id)
  shoot()
  const firstHistory = historyItem('aged', 5)
  store.set(atoms.history, firstHistory)
  const aged = [...store.get(atoms.records).values()].find((item) => item.id === 'aged')
  const generation = store.get(atoms.records)
  store.set(atoms.history, firstHistory)
  const secondSame = generation === store.get(atoms.records)
  store.set(atoms.history, historyItem('row', 6))
  store.set(atoms.clearHistory)
  return {
    snaps,
    numericId,
    sorted,
    createdAt: aged?.createdAt,
    secondSame,
    playlist: [...store.get(atoms.playlist)]
  }
}

const loadPreport = () => {
  const dir = mkdtempSync(join(tmpdir(), 'vidbee-preport-'))
  const show = (path: string) =>
    execFileSync('git', ['show', `8e56a6a9:${path}`], { cwd: repo, encoding: 'utf8' })
  writeFileSync(
    join(dir, 'downloads.ts'),
    show('apps/desktop/src/renderer/src/store/downloads.ts').replace(
      "from './transcript-playlist'",
      "from './playlist-stub'"
    )
  )
  writeFileSync(
    join(dir, 'download-live-patch.ts'),
    show('apps/desktop/src/renderer/src/store/download-live-patch.ts')
  )
  writeFileSync(
    join(dir, 'playlist-stub.ts'),
    `import { atom } from 'jotai'
export const playbackPlaylistAtom = atom<string[]>([])
export const removePlaybackPlaylistItemsAtom = atom(null, (get, set, ids: string[]) => {
  if (ids.length === 0) return
  const current = get(playbackPlaylistAtom)
  const next = current.filter((id) => !ids.includes(id))
  if (next.length === current.length) return
  set(playbackPlaylistAtom, next)
})
`
  )
  writeFileSync(
    join(dir, 'entry.ts'),
    `export {
  addDownloadAtom,
  addHistoryRecordAtom,
  clearHistoryRecordsAtom,
  downloadRecordsAtom,
  downloadsArrayAtom,
  removeDownloadAtom,
  updateDownloadAtom,
} from './downloads'
export { downloadLivePatchesAtom } from './download-live-patch'
export { playbackPlaylistAtom } from './playlist-stub'
`
  )
  const outfile = join(dir, 'preport.mjs')
  execFileSync(
    'bun',
    [
      'build',
      join(dir, 'entry.ts'),
      '--outfile',
      outfile,
      '--external',
      'jotai',
      '--format',
      'esm'
    ],
    {
      cwd: repo
    }
  )
  return outfile
}

const preport = await import(pathToFileURL(loadPreport()).href)

const currentAtoms: Atoms = {
  add: addDownloadAtom,
  update: updateDownloadAtom,
  remove: removeDownloadAtom,
  history: addHistoryRecordAtom,
  clearHistory: clearHistoryRecordsAtom,
  records: downloadRecordsAtom,
  live: downloadLivePatchesAtom,
  order: downloadsArrayAtom,
  playlist: playbackPlaylistAtom
}

const legacyAtoms: Atoms = {
  add: preport.addDownloadAtom,
  update: preport.updateDownloadAtom,
  remove: preport.removeDownloadAtom,
  history: preport.addHistoryRecordAtom,
  clearHistory: preport.clearHistoryRecordsAtom,
  records: preport.downloadRecordsAtom,
  live: preport.downloadLivePatchesAtom,
  order: preport.downloadsArrayAtom,
  playlist: preport.playbackPlaylistAtom
}

it.effect('bound ledger matches the pre-port store at each write', () =>
  Effect.sync(() => {
    const previousWindow = globalThis.window
    Reflect.deleteProperty(globalThis, 'window')
    releaseDownloadLedger()
    createStore().get(downloadRecordsAtom)
    Object.assign(globalThis, { window: { vidbeeRpc: { late: true } } })
    const lateA = createStore()
    const lateB = createStore()
    lateA.set(addDownloadAtom, task('late', 1, 'pending'))
    assert.equal(lateB.get(downloadRecordsAtom).size, 0)
    Object.assign(globalThis, { window: { vidbeeRpc: { ready: true } } })
    try {
      releaseDownloadLedger()
      const isolatedA = createStore()
      const isolatedB = createStore()
      isolatedA.set(addDownloadAtom, task('only', 1, 'pending'))
      assert.equal(isolatedB.get(downloadRecordsAtom).size, 0)
      createStore().get(downloadRecordsAtom)
      Object.assign(globalThis, { window: { vidbeeRpc: { late: true } } })
      assert.equal(createStore().get(downloadRecordsAtom).size, 0)
      Object.assign(globalThis, { window: {} })
      const bareA = createStore()
      const bareB = createStore()
      bareA.set(addDownloadAtom, task('bare', 1, 'pending'))
      assert.equal(bareB.get(downloadRecordsAtom).size, 0)
      Object.assign(globalThis, { window: { vidbeeRpc: { ready: true } } })
      const unbound = drive(createStore(), currentAtoms)
      const original = drive(createStore(), legacyAtoms)
      assert.deepEqual(unbound.snaps, original.snaps)
      assert.deepEqual(unbound.sorted, ['new', 'old'])
      assert.deepEqual(original.sorted, ['new', 'old'])
      assert.equal(unbound.numericId, 7)
      assert.equal(original.numericId, 7)
      assert.equal(unbound.createdAt, 5)
      assert.equal(original.createdAt, 5)
      assert.equal(unbound.secondSame, true)
      assert.equal(original.secondSame, true)
      assert.deepEqual(unbound.playlist, ['keep', 'row'])
      assert.deepEqual(original.playlist, ['keep', 'row'])
      const ledger = makeDownloadLedger()
      bindDownloadLedger(ledger)
      const bound = drive(createStore(), currentAtoms)
      assert.deepEqual(bound.snaps, original.snaps)
      assert.deepEqual(bound.sorted, original.sorted)
      assert.equal(bound.createdAt, original.createdAt)
      assert.equal(bound.secondSame, true)
      assert.deepEqual(bound.playlist, ['keep', 'row'])
      const sharedA = createStore()
      const sharedB = createStore()
      sharedA.set(addDownloadAtom, task('shared', 3, 'downloading'))
      assert.equal(sharedB.get(downloadRecordsAtom).has('active:shared'), true)
      const beforeDirect = liveSnap(sharedA, downloadLivePatchesAtom)
      sharedA.set(downloadLivePatchesAtom, new Map([['x', { speed: 'nope' }]]))
      assert.deepEqual(liveSnap(sharedA, downloadLivePatchesAtom), beforeDirect)
      const numeric = createStore()
      numeric.set(addDownloadAtom, task(7, 4, 'downloading'))
      numeric.set(updateDownloadAtom, { id: '7', changes: { speed: '' } })
      assert.equal([...numeric.get(downloadRecordsAtom).keys()].includes('active:7'), true)
      assert.equal(numeric.get(downloadLivePatchesAtom).get('7')?.speed, '')
      const kept = ledger.addHistory(historyItem('same', 8))
      const again = ledger.addHistory(historyItem('same', 8))
      assert.equal(kept.records, true)
      assert.equal(again.records, false)
    } finally {
      releaseDownloadLedger()
      globalThis.window = previousWindow
    }
  })
)

it.effect('metadata and cookies project one session after an explicit bind', () =>
  Effect.sync(() => {
    releaseDownloadLedger()
    const session = makeMetadataSession()
    const request = session.beginRequest()
    session.publish(request, { info: null }, 'https://example.test', 'failed')
    assert.equal(session.snapshot().video, null)
    assert.equal(session.snapshot().command, undefined)
    assert.equal(session.snapshot().error, 'failed')
    session.clear()
    assert.equal(session.snapshot().loading, false)
    assert.equal(session.snapshot().error, null)
    assert.equal(session.snapshot().sourceUrl, null)
    assert.equal(session.snapshot().command, null)
    const formatCases = [
      undefined,
      [],
      [{ formatId: '18', vcodec: 'none' }],
      [{ formatId: '18', vcodec: null }],
      [{ formatId: '18', vcodec: 'avc1', videoExt: 'mp4' }],
      [{ format_id: '140', acodec: 'mp4a', vcodec: 'none', video_ext: 'none' }],
      [{ vcodec: 'avc1' }],
      [{ formatId: '', format_id: '18', acodec: 'mp4a', videoExt: 'none' }]
    ]
    for (const formats of formatCases) {
      assert.equal(hasDownloadableFormats(formats), uiHasDownloadableFormats(formats))
    }
    assert.equal(hasDownloadableFormats([{ formatId: '18', vcodec: 'none' }]), false)
    assert.equal(hasDownloadableFormats([{ formatId: '18', vcodec: null }]), false)
    const left = createVideoRequestCoordinator()
    const right = createMetadataRequestCoordinator()
    const firstLeft = left.beginRequest()
    const firstRight = right.beginRequest()
    left.invalidate()
    right.invalidate()
    assert.equal(left.isCurrentRequest(firstLeft), false)
    assert.equal(right.isCurrentRequest(firstRight), false)
    const cookies = makeBrowserCookieSession()
    bindRendererDownloads({
      cookies,
      ledger: makeDownloadLedger(),
      metadata: makeMetadataSession()
    })
    const store = createStore()
    store.set(cookieSetupRequestAtom, { failureKind: 'needed' })
    store.set(cookieSetupAutoPromptedAtom, true)
    store.set(extensionConnectionAtom, { connected: true, sites: [], sources: [] })
    assert.equal(cookies.readAutoPrompted(), true)
    assert.equal(cookies.readRequest()?.failureKind, 'needed')
    assert.equal(cookies.readConnection().connected, true)
    assert.equal(createStore().get(cookieSetupAutoPromptedAtom), true)
    releaseDownloadLedger()
    cookies.registry.dispose()
    assert.equal(createStore().get(cookieSetupAutoPromptedAtom), false)
  })
)

it.effect('a joined watermark still waits and a parallel hydration does not', () =>
  Effect.gen(function* () {
    const gate = makeDeliveryGate()
    const parallel = yield* Effect.forkChild(
      hydrateHistory(
        [
          Effect.succeed({ exit: { _tag: 'Success' as const, value: 'first' }, cuts: [] }),
          Effect.succeed({ exit: { _tag: 'Success' as const, value: 'second' }, cuts: [] })
        ],
        undefined,
        Effect.never
      ).pipe(Effect.provideService(DocumentDelivery, gate))
    )
    const hydrated = yield* Fiber.join(parallel)
    assert.deepEqual(hydrated.values, ['first', 'second'])
    const serial = yield* Effect.forkChild(
      hydrateHistory(
        [Effect.succeed({ exit: { _tag: 'Success' as const, value: 'only' }, cuts: [] })],
        new HydrationPolicy({ joinWatermark: true }),
        Effect.never
      ).pipe(Effect.provideService(DocumentDelivery, gate))
    )
    yield* Effect.yieldNow
    assert.equal(serial.pollUnsafe() === undefined, true)
    yield* Fiber.interrupt(serial)
    assert.equal(acknowledgementFailure({ code: 1 }).message, 'acknowledgement failed')
  })
)

it.effect('renderer readers reach the production client', () => Effect.scoped(proveRendererCalls()))

it.effect('the download service layer owns the ledger and the sessions', () =>
  Effect.scoped(
    Effect.gen(function* () {
      const context = yield* Layer.build(rendererDownloadsLayer)
      yield* RendererDownloads.use((owned) =>
        Effect.sync(() => {
          assert.equal(owned.metadata.snapshot().video, null)
          assert.equal(owned.cookies.readConnection().connected, false)
          owned.ledger.addDownload({
            id: 'a',
            url: 'https://example.test/a',
            title: 'a',
            type: 'video',
            status: 'pending',
            createdAt: 1
          })
          assert.equal(owned.ledger.recordEntries().length, 1)
        })
      ).pipe(Effect.provide(context))
    })
  )
)
