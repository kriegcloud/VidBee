import { strict as assert } from 'node:assert/strict'
import * as NodeServices from '@effect/platform-node/NodeServices'
import { it } from '@effect/vitest'
import { Task } from '@vidbee/task-queue/Task.model'
import * as A from 'effect/Array'
import * as Deferred from 'effect/Deferred'
import * as Effect from 'effect/Effect'
import * as Exit from 'effect/Exit'
import * as O from 'effect/Option'
import * as Result from 'effect/Result'
import * as Rpc from 'effect/rpc/Rpc'
import * as RpcSerialization from 'effect/rpc/RpcSerialization'
import * as S from 'effect/Schema'
import { createStore } from 'jotai/vanilla'
import { makeVisibleRendererBinding } from '../src/renderer/src/legacy/RendererBinding.entry.js'
import { makeDesktopDocument } from '../src/renderer/src/runtime/DesktopAtomRuntime.entry.js'
import { makeCapabilityFacade } from '../src/renderer/src/runtime/RendererCapabilities.entry.js'
import { recordsRevisionAtom } from '../src/renderer/src/store/download-ledger-bridge.js'
import { Registered } from '../src/renderer/src/transport/DocumentDelivery.model.js'
import { Input, Output } from '../src/renderer/src/transport/ElectronRpc.model.js'
import { DesktopRpcs } from '../src/shared/Desktop.rpc.js'
import { DownloadHistoryItem, DownloadItem } from '../src/shared/Downloads.model.js'
import {
  DownloadItem as LegacyActiveItem,
  DownloadHistoryItem as LegacyHistoryItem
} from '../src/shared/types/Desktop.model.js'
import { makeProjectionObservationOracle } from './LegacyBoundaryOracle.driver.js'
import { fromPromise, task } from './LegacyRejectionTest.driver.js'
import { conformFacade, writeFacadeRows } from './RendererI4FacadeConformance.test-fixture.js'

const session = 'bound-document'
const url = 'https://example.org/media'
const persisted = (options: Record<string, unknown>) =>
  Task.make({
    id: 'persisted',
    kind: 'video',
    parentId: null,
    input: { kind: 'video', url, options },
    priority: 0,
    groupKey: 'fixture',
    status: 'running',
    prevStatus: null,
    statusReason: null,
    enteredStatusAt: 1,
    attempt: 1,
    maxAttempts: 5,
    nextRetryAt: null,
    progress: {
      percent: null,
      bytesDownloaded: null,
      bytesTotal: null,
      speedBps: null,
      etaMs: null,
      ticks: 0
    },
    output: null,
    lastError: null,
    pid: null,
    pidStartedAt: null,
    createdAt: 1,
    updatedAt: 1
  })

const success = <Value, Error>(result: Result.Result<Value, Error>): Value => {
  if (Result.isFailure(result)) {
    assert.fail(String(result.failure))
  }
  return result.success
}

const inputCodec = S.fromJsonString(Input)
const outputCodec = S.fromJsonString(Output)
const completion = (value: unknown) => Exit.succeed({ exit: { _tag: 'Success', value }, cuts: [] })

// Inject at the narrow preload bridge. Both directions use the actual renderer
// Protocol and the installed JSON codecs for the frozen procedure declarations.
const withBoundDocument = Effect.fnUntraced(function* (
  host: (tag: string, payload: unknown) => unknown
) {
  const requested: { tag: string; payload: unknown; client: number }[] = []
  const legacyTrace: unknown[][] = []
  let receive: ((raw: unknown) => void) | undefined
  const pendingRegistration = yield* Deferred.make<() => void>()
  let connections = 0
  const document = makeDesktopDocument({
    sendLog: () => {},
    bridge: {
      connect: () => {
        assert.ok(receive, 'preload installed its receiver before connecting')
        connections += 1
        return Promise.resolve({ version: 1, session, generation: 1 })
      },
      subscribe: (next) => {
        receive = next
        return () => {
          receive = undefined
        }
      },
      disconnect: () => {},
      send: (raw) => {
        const frame = success(S.decodeResult(inputCodec)(raw))
        const message = frame.message
        if (message._tag !== 'Request') {
          return
        }
        const rpc = DesktopRpcs.requests.get(message.tag)
        assert.ok(rpc, message.tag)
        const payload = success(
          S.decodeUnknownResult(RpcSerialization.json.codecFor(rpc.payloadSchema))(message.payload)
        )
        requested.push({ tag: message.tag, payload, client: frame.client })
        if (
          message.tag === 'Downloads.Watch' ||
          message.tag === 'Downloads.WatchDeeplink' ||
          message.tag === 'Player.WatchIconMenu'
        ) {
          const registered = Registered.make({
            token: {
              document: session,
              client: String(frame.client),
              generation: 1,
              family: message.tag === 'Player.WatchIconMenu' ? 'player' : 'downloads',
              serial: frame.client + (message.tag === 'Player.WatchIconMenu' ? 100 : 0)
            },
            epoch: 'bound-epoch'
          })
          const reply = success(
            S.encodeUnknownResult(outputCodec)({
              session,
              client: frame.client,
              message: {
                _tag: 'Chunk',
                requestId: message.id,
                values: [success(S.encodeResult(Registered)(registered))]
              }
            })
          )
          if (message.tag === 'Downloads.Watch') {
            Deferred.doneUnsafe(
              pendingRegistration,
              Exit.succeed(() => receive?.(reply))
            )
          } else {
            receive?.(reply)
          }
          return
        }
        const value = host(message.tag, payload)
        const complete = completion(value)
        const encodedExit = S.encodeUnknownResult(
          RpcSerialization.json.codecFor(Rpc.exitSchema(rpc))
        )(complete)
        const encodedReply = S.encodeUnknownResult(outputCodec)({
          session,
          client: frame.client,
          message: { _tag: 'Exit', requestId: message.id, exit: success(encodedExit) }
        })
        const reply = success(encodedReply)
        receive?.(reply)
      }
    }
  })
  yield* Effect.addFinalizer(() => fromPromise(() => Promise.resolve(document.close())))
  const store = createStore()
  const binding = yield* fromPromise(() => makeVisibleRendererBinding(document, store))
  const legacy: Parameters<typeof binding.makeSuppliers>[0] = {
    openExternal: (input) => {
      legacyTrace.push(['openExternal', input])
      return Promise.resolve(false)
    },
    inspectCookieHealth: (input) => {
      legacyTrace.push(['inspectCookieHealth', input])
      return Promise.resolve({ status: 'unconfigured', source: 'none', sites: [] })
    },
    hiddenThumbnail: (input) => {
      legacyTrace.push(['hiddenThumbnail', input])
      return Promise.resolve('legacy-thumbnail')
    },
    importLocal: (input) => {
      legacyTrace.push(['importLocal', input])
      return Promise.resolve('legacy-transcript')
    }
  }
  const { facade, hookClients, syncHistory } = binding.makeSuppliers(legacy)
  return {
    binding,
    facade,
    hookClients,
    syncHistory,
    store,
    document,
    requested,
    legacyTrace,
    connections: () => connections,
    releaseRegistration: Deferred.await(pendingRegistration),
    capture: makeCapabilityFacade({
      document: document.owner,
      services: binding.capabilities,
      legacy,
      mode: 'capture'
    })
  }
})

const noPorts = { prefix: () => {}, deeplink: () => {}, iconMenu: () => {} }

it.layer(NodeServices.layer)((suite) => {
  suite.effect(
    'bound hook reads use the persistent Registered token and borrow the facade and transcript port',
    () =>
      Effect.gen(function* () {
        const base = yield* makeProjectionObservationOracle()
        const row = persisted({
          description: false,
          selectedFormat: { nested: [undefined, Number.NaN] }
        })
        const baseActive: unknown = structuredClone(base.projectTaskForRenderer(row))
        const baseHistory: unknown = structuredClone(
          base.projectTaskForRendererHistory({ ...row, status: 'completed' })
        )
        const h = yield* withBoundDocument((tag) => {
          if (tag === 'Downloads.GetActiveDownloads') {
            return [baseActive]
          }
          if (tag === 'History.GetHistory') {
            return [baseHistory]
          }
          if (tag === 'History.GetHistoryById') {
            return baseHistory
          }
          if (tag === 'Thumbnail.GetThumbnailPath') {
            return '/thumbnail'
          }
          if (tag === 'Thumbnail.GetLocalPoster') {
            return '/poster'
          }
          if (tag === 'Files.SelectMediaFiles') {
            return ['/media']
          }
          throw new Error(`Unexpected host request ${tag}`)
        })
        const { exact, forward, reverse } = conformFacade(h.facade)
        const thumbnail = yield* fromPromise(() => h.hookClients.thumbnailPath(url))
        assert.equal(thumbnail, '/thumbnail')
        assert.equal(h.hookClients.thumbnailPath, exact.thumbnail.getThumbnailPath)
        assert.equal(h.hookClients.localPoster, exact.thumbnail.getLocalPoster)
        assert.equal(h.hookClients.selectMediaFiles, exact.fs.selectMediaFiles)
        assert.equal(h.hookClients.loadHistory, exact.history.getHistory)
        const poster = yield* fromPromise(() =>
          h.hookClients.localPoster({ directory: null, filePath: '/media' })
        )
        assert.equal(poster, '/poster')
        const paths = yield* fromPromise(h.hookClients.selectMediaFiles)
        paths.push('/second')
        const imported = yield* fromPromise(() => h.hookClients.importLocal(paths))
        assert.equal(imported, 'legacy-transcript')
        assert.deepEqual(h.legacyTrace, [['importLocal', { paths }]])
        const importedInput = h.legacyTrace[0]?.[1]
        assert.ok(typeof importedInput === 'object' && importedInput !== null)
        assert.equal(Reflect.get(importedInput, 'paths'), paths)
        const sameBinding = yield* fromPromise(() =>
          makeVisibleRendererBinding(h.store)(h.document)
        )
        assert.equal(sameBinding, h.binding)

        const lease = h.binding.acquireVisibleBinding(noPorts)
        const release = yield* h.releaseRegistration
        const read = observe(h.hookClients.loadHistory())
        const activeRead = observe(forward.download.getActiveDownloads())
        const sync = observe(h.syncHistory())
        yield* task
        assert.deepEqual(
          A.filter(
            h.requested,
            ({ tag }) => tag === 'History.GetHistory' || tag === 'Downloads.GetActiveDownloads'
          ),
          [],
          'no snapshot read leaves the renderer before Registered'
        )
        release()
        yield* fromPromise(() => lease.ready)
        const historyResult = yield* fromPromise(() => read)
        const activeResult = yield* fromPromise(() => activeRead)
        const syncResult = yield* fromPromise(() => sync)
        assert.equal(historyResult.kind, 'fulfilled')
        assert.equal(activeResult.kind, 'fulfilled')
        assert.deepEqual(syncResult, fulfilled(undefined))
        const history = historyResult.value
        const active = activeResult.value
        const graph = yield* h.document.capabilityGraph
        assert.equal(h.store.get(recordsRevisionAtom), 2)
        assert.deepEqual(graph.downloads.ledger.recordEntries().at(0)?.[1].selectedFormat, {
          nested: [undefined, Number.NaN]
        })
        assert.equal(graph.downloads.ledger.recordEntries().at(0)?.[1].description, false)
        const detail = yield* fromPromise(() => reverse.history.getHistoryById('persisted'))
        assert.ok(detail)
        const expectedHistory = baseHistory
        const expectedActive = baseActive
        assert.deepEqual(history, [expectedHistory])
        assert.deepEqual(active, [expectedActive])
        assert.deepEqual(detail, expectedHistory)
        assert.ok(typeof expectedHistory === 'object' && expectedHistory !== null)
        assert.deepEqual(Reflect.ownKeys(detail), Reflect.ownKeys(expectedHistory))
        const token = yield* h.binding.capabilities.downloadsRegistered
        const snapshots = A.filter(
          h.requested,
          ({ tag }) => tag === 'History.GetHistory' || tag === 'Downloads.GetActiveDownloads'
        )
        assert.deepEqual(
          A.map(snapshots, ({ payload }) => payload),
          [{ token }, { token }, { token }]
        )
        const primary = A.findFirst(h.requested, ({ tag }) => tag === 'Downloads.Watch')
        assert.ok(O.isSome(primary))
        assert.deepEqual(
          A.map(snapshots, ({ client }) => client),
          [primary.value.client, primary.value.client, primary.value.client]
        )
        const replay = h.binding.acquireVisibleBinding(noPorts)
        lease.release()
        yield* fromPromise(() => replay.ready)
        const second = yield* fromPromise(h.hookClients.loadHistory)
        assert.deepEqual(second, [expectedHistory])
        assert.equal(h.connections(), 1)
        assert.equal(A.filter(h.requested, ({ tag }) => tag === 'Downloads.Watch').length, 1)
        assert.deepEqual(h.requested.at(-1)?.payload, { token })

        const activeRow = active[0]
        const historyRow = history[0]
        assert.ok(activeRow && historyRow)
        writeFacadeRows({
          active,
          history,
          detail,
          nextActive: { ...activeRow, title: 'edited active' },
          nextHistory: {
            ...historyRow,
            title: 'edited history',
            cookieSources: [{ type: 'browser', browser: 'firefox' }]
          }
        })
        assert.equal(active[1]?.title, 'edited active')
        assert.equal(history[1]?.title, 'edited history')
        assert.equal(detail.title, 'edited history')
        historyRow.cookieSources?.push({ type: 'file' })
        assert.equal(historyRow.cookieSources?.length, 2)
        replay.release()
      })
  )

  const weakOptions = [
    ...A.map(
      [
        'selectedFormat',
        'description',
        'sourceMediaKind',
        'channel',
        'uploader',
        'viewCount',
        'duration',
        'playlistTitle',
        'playlistSize',
        'mediaKind',
        'batchId',
        'batchKind',
        'batchTitle',
        'batchCategory',
        'batchOrder',
        'batchSourceCount',
        'batchAssetCount',
        'fileSize',
        'startedAt',
        'completedAt'
      ],
      (key) => ({ key, value: false, active: true })
    ),
    { key: 'tags', value: [false], active: true },
    { key: 'downloadPath', value: false, active: false }
  ]
  for (const { key, value, active } of weakOptions) {
    suite.effect(
      `git-base facade producer retains persisted ${key} outside the legacy declaration`,
      () =>
        Effect.gen(function* () {
          const base = yield* makeProjectionObservationOracle()
          const row = persisted({ [key]: value })
          const activeRow = yield* S.decodeUnknownEffect(S.toType(DownloadItem))(
            structuredClone(base.projectTaskForRenderer(row))
          )
          const historyRow = yield* S.decodeUnknownEffect(S.toType(DownloadHistoryItem))(
            structuredClone(base.projectTaskForRendererHistory({ ...row, status: 'completed' }))
          )
          if (active) {
            assert.deepEqual(Reflect.get(activeRow, key), value)
            assert.equal(S.is(LegacyActiveItem)(activeRow), false, key)
            assert.equal(S.is(LegacyActiveItem)({ ...activeRow, [key]: undefined }), true, key)
          }
          assert.deepEqual(Reflect.get(historyRow, key), value)
          assert.equal(S.is(LegacyHistoryItem)(historyRow), false, key)
          assert.equal(
            S.is(LegacyHistoryItem)({
              ...historyRow,
              [key]: undefined,
              ...(key === 'startedAt' ? { downloadedAt: 1 } : {})
            }),
            true,
            key
          )
          if (key === 'startedAt') {
            assert.equal(historyRow.downloadedAt, false)
            assert.equal(S.is(LegacyHistoryItem)({ ...historyRow, startedAt: undefined }), false)
            assert.equal(S.is(LegacyHistoryItem)({ ...historyRow, downloadedAt: 1 }), false)
          }
          const h = yield* withBoundDocument((tag) => {
            if (tag === 'Downloads.GetActiveDownloads') {
              return [activeRow]
            }
            if (tag === 'History.GetHistory') {
              return [historyRow]
            }
            if (tag === 'History.GetHistoryById') {
              return historyRow
            }
            throw new Error(`Unexpected host request ${tag}`)
          })
          const lease = h.binding.acquireVisibleBinding(noPorts)
          const release = yield* h.releaseRegistration
          release()
          yield* fromPromise(() => lease.ready)
          const actual = yield* fromPromise(h.facade.download.getActiveDownloads)
          const actualHistory = yield* fromPromise(h.hookClients.loadHistory)
          const detail = yield* fromPromise(() => h.facade.history.getHistoryById('persisted'))
          assert.deepEqual(actual, [activeRow])
          assert.deepEqual(actualHistory, [historyRow])
          assert.deepEqual(detail, historyRow)
          lease.release()
        })
    )
  }
})

const weakValues: readonly unknown[] = ['', undefined, null, false, 0, Number.NaN]

const fulfilled = <A>(value: A) => ({ kind: 'fulfilled' as const, value })
const rejected = (error: unknown) => ({ kind: 'rejected' as const, error })
const observe = <A>(promise: Promise<A>) => promise.then(fulfilled, rejected)
const outcome = <A>(body: () => Promise<A>) =>
  fromPromise(() => observe(Promise.resolve().then(body)))

it.effect('Files guards short-circuit each weak path and send every valid path', () =>
  Effect.gen(function* () {
    const h = yield* withBoundDocument((tag) =>
      tag === 'Files.ValidateCookiesFile' ? { valid: true } : true
    )
    const files = h.facade.fs
    const paths = [
      ['Files.OpenFileLocation', files.openFileLocation],
      ['Files.OpenFile', files.openFile],
      ['Files.CopyFileToClipboard', files.copyFileToClipboard],
      ['Files.FileExists', files.fileExists],
      ['Files.DeleteFile', files.deleteFile]
    ] as const
    for (const value of weakValues) {
      for (const [name, call] of paths) {
        const result = yield* outcome(() => Reflect.apply(call, undefined, [value]))
        assert.deepEqual(result, fulfilled(false), name)
      }
      const validation = yield* outcome(() =>
        Reflect.apply(files.validateCookiesFile, undefined, [value])
      )
      assert.deepEqual(
        validation,
        fulfilled({ valid: false, reason: 'not-found' }),
        'cookie file guard'
      )
    }
    assert.deepEqual(h.requested, [])
    for (const [, call] of paths) {
      const result = yield* outcome(() => call('/media'))
      assert.deepEqual(result, fulfilled(true))
    }
    const validated = yield* outcome(() => files.validateCookiesFile('/media'))
    assert.deepEqual(validated, fulfilled({ valid: true }))
    assert.deepEqual(
      A.map(h.requested, ({ tag }) => tag),
      [...A.map(paths, ([tag]) => tag), 'Files.ValidateCookiesFile']
    )
    assert.deepEqual(
      A.map(h.requested, ({ payload }) => payload),
      A.map([...paths, 'validate'], () => ({ filePath: '/media' }))
    )
  })
)

it.effect('Thumbnail guards give weak URLs and empty poster inputs local null results', () =>
  Effect.gen(function* () {
    const h = yield* withBoundDocument((tag) =>
      tag === 'Thumbnail.GetLocalPoster' ? '/poster' : '/thumbnail'
    )
    const { thumbnail } = h.facade
    for (const value of weakValues) {
      const image = yield* outcome(() =>
        Reflect.apply(thumbnail.getThumbnailPath, undefined, [value])
      )
      assert.deepEqual(image, fulfilled(null), 'visible thumbnail weak input')
      const poster = yield* outcome(() =>
        Reflect.apply(thumbnail.getLocalPoster, undefined, [{ directory: value, filePath: value }])
      )
      assert.deepEqual(poster, fulfilled(null), 'local poster weak fields')
    }
    const nullPoster = yield* outcome(() =>
      Reflect.apply(thumbnail.getLocalPoster, undefined, [null])
    )
    assert.deepEqual(nullPoster, fulfilled(null), 'null poster request')
    assert.deepEqual(h.requested, [])
    const image = yield* outcome(() => thumbnail.getThumbnailPath(url))
    assert.deepEqual(image, fulfilled('/thumbnail'))
    const validPoster = { directory: '/media', filePath: null }
    const poster = yield* outcome(() => thumbnail.getLocalPoster(validPoster))
    assert.deepEqual(poster, fulfilled('/poster'))
    assert.deepEqual(
      A.map(h.requested, ({ tag, payload }) => [tag, payload]),
      [
        ['Thumbnail.GetThumbnailPath', { url }],
        ['Thumbnail.GetLocalPoster', { request: validPoster }]
      ]
    )
  })
)

it.effect(
  'BrowserCookies guards short-circuit weak browsers and forward unknown browsers and profiles',
  () =>
    Effect.gen(function* () {
      const h = yield* withBoundDocument((tag) =>
        tag === 'BrowserCookies.GetBrowserProfilePath' ? '/profile' : { valid: true }
      )
      const cookies = h.facade.browserCookies
      for (const value of weakValues) {
        const path = yield* outcome(() =>
          Reflect.apply(cookies.getBrowserProfilePath, undefined, [value])
        )
        assert.deepEqual(path, fulfilled(''), 'browser profile lookup guard')
      }
      for (const value of [...weakValues, 'none']) {
        const validation = yield* outcome(() =>
          Reflect.apply(cookies.validateBrowserProfilePath, undefined, [value, '/ignored'])
        )
        assert.deepEqual(
          validation,
          fulfilled({ valid: false, reason: 'browserUnsupported' }),
          'browser validation guard'
        )
      }
      assert.deepEqual(h.requested, [])
      const path = yield* outcome(() => cookies.getBrowserProfilePath('unknown-browser'))
      const validation = yield* outcome(() =>
        cookies.validateBrowserProfilePath('unknown-browser', '/profile')
      )
      assert.deepEqual(path, fulfilled('/profile'))
      assert.deepEqual(validation, fulfilled({ valid: true }))
      assert.deepEqual(
        A.map(h.requested, ({ tag, payload }) => [tag, payload]),
        [
          ['BrowserCookies.GetBrowserProfilePath', { browser: 'unknown-browser' }],
          [
            'BrowserCookies.ValidateBrowserProfilePath',
            { browser: 'unknown-browser', profilePath: '/profile' }
          ]
        ]
      )
    })
)

it.effect(
  'legacy exceptions forward every input unchanged and hidden Thumbnail borrows only the URL method',
  () =>
    Effect.gen(function* () {
      const h = yield* withBoundDocument((tag) => {
        assert.equal(tag, 'Thumbnail.GetLocalPoster')
        return '/poster'
      })
      const inputs = [...weakValues, 'malformed', url]
      for (const input of inputs) {
        const external = yield* outcome(() =>
          Reflect.apply(h.facade.fs.openExternal, undefined, [input])
        )
        assert.deepEqual(external, fulfilled(false))
        const thumbnail = yield* outcome(() =>
          Reflect.apply(h.capture.thumbnail.getThumbnailPath, undefined, [input])
        )
        assert.deepEqual(thumbnail, fulfilled('legacy-thumbnail'))
        const healthInput = { browser: input, cookiesPath: input, profile: input }
        const health = yield* outcome(() =>
          Reflect.apply(h.facade.browserCookies.inspectCookieHealth, undefined, [healthInput])
        )
        assert.deepEqual(health, fulfilled({ status: 'unconfigured', source: 'none', sites: [] }))
        assert.equal(h.legacyTrace.at(-1)?.[1], healthInput)
      }
      assert.deepEqual(
        h.legacyTrace,
        A.flatMap(inputs, (input) => [
          ['openExternal', input],
          ['hiddenThumbnail', input],
          ['inspectCookieHealth', { browser: input, cookiesPath: input, profile: input }]
        ])
      )
      assert.deepEqual(h.requested, [])
      const poster = yield* outcome(() =>
        h.capture.thumbnail.getLocalPoster({ filePath: '/media' })
      )
      assert.deepEqual(poster, fulfilled('/poster'))
      assert.deepEqual(
        A.map(h.requested, ({ tag }) => tag),
        ['Thumbnail.GetLocalPoster']
      )
    })
)

it.effect(
  'positional optionals retain omission and explicit undefined across all three mappings',
  () =>
    Effect.gen(function* () {
      const inspection = {
        inspectionId: 'id',
        expiresAt: 1,
        complete: true,
        profile: { username: 'profile', profileUrl: url },
        categories: [],
        totalSourceCount: 0,
        totalAssetCount: 0
      }
      const h = yield* withBoundDocument((tag) => {
        if (tag === 'Downloads.InspectInstagramProfile') {
          return inspection
        }
        return tag === 'Files.DeleteFile' ? true : { count: 3 }
      })
      const { fs, download } = h.facade
      const vectors = [
        () => fs.deleteFile('/media'),
        () => fs.deleteFile('/media', undefined),
        () => fs.deleteFile('/media', true),
        () => download.inspectInstagramProfile(url),
        () => download.inspectInstagramProfile(url, undefined),
        () => download.inspectInstagramProfile(url, ['posts']),
        () => download.downloadSocialProfileItems(url, 'posts', ['id']),
        () => download.downloadSocialProfileItems(url, 'posts', ['id'], undefined),
        () => download.downloadSocialProfileItems(url, 'posts', ['id'], '/destination')
      ]
      for (const invoke of vectors) {
        const result = yield* outcome<unknown>(invoke)
        if (result.kind === 'rejected') {
          assert.fail(String(result.error))
        }
      }
      assert.deepEqual(
        A.map(h.requested, ({ payload }) => payload),
        [
          { filePath: '/media' },
          { filePath: '/media', allowMissing: undefined },
          { filePath: '/media', allowMissing: true },
          { url },
          { url, categories: undefined },
          { url, categories: ['posts'] },
          { url, category: 'posts', ids: ['id'] },
          { url, category: 'posts', ids: ['id'], destination: undefined },
          { url, category: 'posts', ids: ['id'], destination: '/destination' }
        ]
      )
    })
)

it.effect(
  'binary wrappers send original byte ranges and the saved path view retains own keys and extras',
  () =>
    Effect.gen(function* () {
      const saved = { extra: { nested: [undefined, Number.NaN] }, path: '/saved' }
      const h = yield* withBoundDocument((tag) => (tag === 'Files.SaveBinaryFile' ? saved : true))
      const bytes = Uint8Array.from([255, 0, 1, 127, 128, 254, 0])
      const data = bytes.buffer.slice(1, 6)
      const result = yield* fromPromise(() =>
        h.facade.fs.saveBinaryFile({ data, defaultFileName: 'name' })
      )
      const shared = yield* fromPromise(() => h.facade.fs.shareFile({ data, fileName: 'shared' }))
      assert.equal(shared, true)
      assert.deepEqual(
        A.map(h.requested, ({ payload }) => payload),
        [
          { options: { data: new Uint8Array([0, 1, 127, 128, 254]), defaultFileName: 'name' } },
          { options: { data: new Uint8Array([0, 1, 127, 128, 254]), fileName: 'shared' } }
        ]
      )
      assert.ok(result)
      assert.deepEqual(Reflect.ownKeys(result), ['extra', 'path'])
      assert.deepEqual(result, saved)
      result.path = '/edited'
      assert.equal(result.path, '/edited')
    })
)

it.effect(
  'Downloads forwarding keeps absent and undefined options, nested extras, and non-finite observations',
  () =>
    Effect.gen(function* () {
      const h = yield* withBoundDocument((tag) =>
        tag === 'Downloads.StartDownload' ? true : undefined
      )
      const selectedFormat = {
        format_id: '18',
        ext: 'mp4',
        extra: { trace: [undefined, Number.NaN] }
      }
      const options = { url, type: 'video' as const, title: undefined, selectedFormat }
      const started = yield* fromPromise(() => h.facade.download.startDownload('id', options))
      assert.equal(started, true)
      const changes = { selectedFormat, thumbnail: undefined }
      yield* fromPromise(() => h.facade.download.updateDownloadInfo('id', changes))
      assert.deepEqual(
        A.map(h.requested, ({ tag, payload }) => [tag, payload]),
        [
          ['Downloads.StartDownload', { id: 'id', options }],
          ['Downloads.UpdateDownloadInfo', { id: 'id', updates: changes }]
        ]
      )
    })
)
