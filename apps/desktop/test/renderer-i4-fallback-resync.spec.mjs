// Fix round 3 (rulings H1, H3, H4): the renderer download fallback at its edges, on the real
// document, binding, layer and lib/ipc.ts, plus the resync port that app-layout supplies.
import { expect, it } from '@effect/vitest'
import * as Exit from 'effect/Exit'
import * as Rpc from 'effect/rpc/Rpc'
import * as RpcSerialization from 'effect/rpc/RpcSerialization'
import * as S from 'effect/Schema'
import * as Jotai from 'jotai/vanilla'
import { vi } from 'vitest'
import { sourceLoader } from '../../../scripts/desktop-foundation/source-harness.mjs'
import { makeVisibleRendererBinding } from '../src/renderer/src/legacy/RendererBinding.entry.ts'
import { makeDesktopDocument } from '../src/renderer/src/runtime/DesktopAtomRuntime.entry.ts'
import * as downloadsStore from '../src/renderer/src/store/downloads.ts'
import { failure } from '../src/renderer/src/transport/DocumentDelivery.errors.ts'
import { Registered } from '../src/renderer/src/transport/DocumentDelivery.model.ts'
import { Input, Output } from '../src/renderer/src/transport/ElectronRpc.model.ts'
import { DesktopRpcs } from '../src/shared/Desktop.rpc.ts'
import { DownloadsRpcs } from '../src/shared/Downloads.rpc.ts'

const watchRpc = DesktopRpcs.requests.get('Downloads.Watch')
const deeplinkRpc = DownloadsRpcs.requests.get('Downloads.WatchDeeplink')
const decodeInput = S.decodeUnknownSync(S.fromJsonString(Input))
const encodeOutput = S.encodeUnknownSync(S.fromJsonString(Output))
const encodeExit = S.encodeSync(RpcSerialization.json.codecFor(Rpc.exitSchema(watchRpc)))
const encodeDeeplinkExit = S.encodeSync(RpcSerialization.json.codecFor(Rpc.exitSchema(deeplinkRpc)))
const encodeValues = S.encodeSync(
  RpcSerialization.json.codecFor(S.NonEmptyArray(watchRpc.successSchema.success))
)
const channels = [
  'download:queued',
  'download:updated',
  'download:started',
  'download:progress',
  'download:log',
  'download:completed',
  'download:error',
  'download:cancelled',
  'download:removed'
]

// lib/ipc.ts captures window.electron.ipcRenderer at its first import: keep one bridge object.
let currentInvoke = async () => undefined
const electron = { ipcRenderer: { invoke: (channel, ...args) => currentInvoke(channel, ...args) } }
const settle = (promise, ms = 1500) =>
  Promise.race([
    promise.then(
      (value) => ({ settled: 'resolved', value }),
      (error) => ({ settled: 'rejected', reason: error?.reason })
    ),
    new Promise((resolve) => setTimeout(() => resolve({ settled: 'pending' }), ms))
  ])
const tick = (ms = 40) => new Promise((resolve) => setTimeout(resolve, ms))

const makeFixture = ({ watch = 'registers', deeplink = 'registers' } = {}) => {
  const session = `resync-${Math.random().toString(36).slice(2)}`
  const invoked = []
  const onCalls = []
  const live = []
  currentInvoke = async (channel, ...args) => {
    invoked.push([channel, ...args])
    return [{ id: 'active' }]
  }
  vi.stubGlobal('window', {
    electron,
    api: {
      on: (channel, callback) => {
        onCalls.push(channel)
        live.push([channel, callback])
        return callback
      },
      removeListener: (channel, callback) => {
        const index = live.findIndex((entry) => entry[0] === channel && entry[1] === callback)
        if (index !== -1) {
          live.splice(index, 1)
        }
      }
    }
  })
  let receive
  const watches = []
  let pendingDeeplink
  const register = ({ id, client, token }) =>
    receive?.(
      encodeOutput({
        session,
        client,
        message: {
          _tag: 'Chunk',
          requestId: id,
          values: [S.encodeSync(Registered)(Registered.make({ token, epoch: 'resync-epoch' }))]
        }
      })
    )
  const overflow = ({ id, client }, encode = encodeExit) =>
    receive?.(
      encodeOutput({
        session,
        client,
        message: { _tag: 'Exit', requestId: id, exit: encode(Exit.fail(failure('StreamOverflow'))) }
      })
    )
  const document = makeDesktopDocument({
    sendLog: () => {},
    bridge: {
      connect: () => Promise.resolve({ version: 1, session, generation: 1 }),
      subscribe: (next) => {
        receive = next
        return () => {
          receive = undefined
        }
      },
      disconnect: () => {},
      send: (raw) => {
        const { client, message } = decodeInput(raw)
        if (message._tag !== 'Request') {
          return
        }
        const menu = message.tag === 'Player.WatchIconMenu'
        const entry = {
          id: message.id,
          client,
          token: {
            document: session,
            client: String(client),
            generation: 1,
            family: menu ? 'player' : 'downloads',
            serial: client + (menu ? 100 : 0)
          },
          sequence: 0
        }
        if (message.tag === 'Downloads.Watch') {
          watches.push(entry)
          if (watch === 'fails') {
            overflow(entry)
            return
          }
          if (watch === 'holds') {
            return
          }
        }
        if (message.tag === 'Downloads.WatchDeeplink') {
          if (deeplink === 'fails') {
            overflow(entry, encodeDeeplinkExit)
            return
          }
          if (deeplink === 'defers') {
            pendingDeeplink = entry
            return
          }
        }
        register(entry)
      }
    }
  })
  let closed = false
  const current = () => watches.at(-1)
  return {
    document,
    invoked,
    onCalls,
    live,
    watchCount: () => watches.length,
    registerDeeplink: () => {
      if (pendingDeeplink) {
        register(pendingDeeplink)
      }
    },
    observe: (value) => {
      const entry = current()
      entry.sequence++
      receive?.(
        encodeOutput({
          session,
          client: entry.client,
          message: {
            _tag: 'Chunk',
            requestId: entry.id,
            values: encodeValues([
              {
                _tag: 'Observation',
                token: entry.token,
                epoch: 'resync-epoch',
                sequence: entry.sequence,
                value
              }
            ])
          }
        })
      )
    },
    // What main sends when the subscription queue of a stalled renderer overflows.
    overflowWatch: () => overflow(current()),
    positional: (channel, ...args) => {
      for (const [candidate, callback] of [...live]) {
        if (candidate === channel) {
          callback(...args)
        }
      }
    },
    closeDocument: async () => {
      if (!closed) {
        closed = true
        await document.close()
      }
    },
    close: async () => {
      if (!closed) {
        closed = true
        await document.close()
      }
      vi.unstubAllGlobals()
    }
  }
}

const mount = async (fixture, resync) => {
  const ipc = await import('../src/renderer/src/lib/ipc.ts')
  const binding = await makeVisibleRendererBinding(fixture.document, Jotai.createStore())
  const { facade } = binding.makeSuppliers(
    ipc.visibleLegacyPorts(),
    resync === undefined ? undefined : { downloadsResync: resync }
  )
  const releaseIpc = ipc.publishVisibleIpc(facade, binding.events, binding.downloadsReady)
  const seen = []
  const handlers = channels.map((channel) => [
    channel,
    ipc.ipcEvents.on(channel, (...args) => seen.push([channel, ...args]))
  ])
  return {
    ipc,
    binding,
    seen,
    facade,
    release: () => {
      for (const [channel, handler] of handlers) {
        ipc.ipcEvents.removeListener(channel, handler)
      }
      releaseIpc()
    }
  }
}

it('runs the resync once, after the nine positional listeners, when a stalled Watch overflows after Registered', async () => {
  const fixture = makeFixture()
  const resyncs = []
  try {
    const mounted = await mount(fixture, () => {
      resyncs.push([...fixture.onCalls].sort())
      // A positional send made while the resync runs already reaches a handler.
      fixture.positional('download:completed', 'during-resync')
    })
    const lease = mounted.binding.acquireVisibleBinding()
    await lease.ready
    fixture.observe({ _tag: 'Started', id: 'a' })
    await tick()
    expect(mounted.seen).toEqual([['download:started', 'a']])
    expect(resyncs).toEqual([])
    // The renderer stopped acknowledging; main's queue overflowed and ended the Watch.
    fixture.overflowWatch()
    await expect.poll(() => fixture.onCalls.length).toBe(9)
    expect(resyncs).toEqual([[...channels].sort()])
    expect(mounted.seen.slice(1)).toEqual([['download:completed', 'during-resync']])
    fixture.positional('download:started', 'after-switch')
    expect(mounted.seen.slice(2)).toEqual([['download:started', 'after-switch']])
    await expect(mounted.binding.downloadsReady()).resolves.toBeUndefined()
    await tick()
    expect(resyncs).toHaveLength(1)
    lease.release()
    mounted.release()
  } finally {
    await fixture.close()
  }
  expect(fixture.live).toEqual([])
})

it('falls back and resyncs when the Watch fails before Registered, and both reads settle', async () => {
  const fixture = makeFixture({ watch: 'fails' })
  const resyncs = []
  let report
  try {
    const mounted = await mount(fixture, () => resyncs.push(fixture.onCalls.length))
    // Production order: the read hooks run before the layout effect acquires its lease.
    const earlyRead = mounted.ipc.ipcServices.download.getActiveDownloads()
    const earlyReady = mounted.binding.downloadsReady()
    const lease = mounted.binding.acquireVisibleBinding()
    const ready = await settle(lease.ready)
    report = {
      ready,
      earlyRead: await settle(earlyRead),
      earlyReady: await settle(earlyReady),
      lateReady: await settle(mounted.binding.downloadsReady()),
      lateRead: await settle(mounted.ipc.ipcServices.download.getActiveDownloads())
    }
    fixture.positional('download:started', 'p')
    expect(mounted.seen).toEqual([['download:started', 'p']])
    lease.release()
    mounted.release()
  } finally {
    await fixture.close()
  }
  expect([...fixture.onCalls].sort()).toEqual([...channels].sort())
  expect(resyncs).toEqual([9])
  expect(report.ready.settled).toBe('rejected')
  expect(report.earlyRead).toEqual({ settled: 'resolved', value: [{ id: 'active' }] })
  expect(report.earlyReady.settled).toBe('resolved')
  expect(report.lateReady.settled).toBe('resolved')
  expect(report.lateRead).toEqual({ settled: 'resolved', value: [{ id: 'active' }] })
  expect(fixture.live).toEqual([])
})

it('engages nothing when a rollback replaces a Watch that had not registered, and later reads reject with NotRegistered', async () => {
  const fixture = makeFixture({ watch: 'holds', deeplink: 'fails' })
  const resyncs = []
  try {
    const mounted = await mount(fixture, () => resyncs.push(fixture.onCalls.length))
    const lease = mounted.binding.acquireVisibleBinding()
    const ready = await settle(lease.ready)
    expect(ready.settled).toBe('rejected')
    await tick()
    expect(fixture.onCalls).toEqual([])
    expect(resyncs).toEqual([])
    expect(await settle(mounted.binding.downloadsReady())).toEqual({
      settled: 'rejected',
      reason: 'NotRegistered'
    })
    lease.release()
    mounted.release()
  } finally {
    await fixture.close()
  }
})

it('stops an idle Watch without the fallback; a late read rejects with NotRegistered, while a read in the turn of a new lease waits for it', async () => {
  const fixture = makeFixture()
  const resyncs = []
  try {
    const mounted = await mount(fixture, () => resyncs.push(fixture.onCalls.length))
    const lease = mounted.binding.acquireVisibleBinding()
    await lease.ready
    mounted.release()
    lease.release()
    await tick(80)
    expect(fixture.onCalls).toEqual([])
    expect(resyncs).toEqual([])
    expect(await settle(mounted.binding.downloadsReady())).toEqual({
      settled: 'rejected',
      reason: 'NotRegistered'
    })
    // A layout remount reads before its layout effect acquires the next lease.
    const remountRead = mounted.binding.downloadsReady()
    const lease2 = mounted.binding.acquireVisibleBinding()
    expect((await settle(lease2.ready)).settled).toBe('resolved')
    expect((await settle(remountRead)).settled).toBe('resolved')
    expect(fixture.watchCount()).toBe(2)
    expect(fixture.onCalls).toEqual([])
    lease2.release()
  } finally {
    await fixture.close()
  }
})

it('engages nothing when the document closes under a healthy registered Watch', async () => {
  const fixture = makeFixture()
  const resyncs = []
  try {
    const mounted = await mount(fixture, () => resyncs.push(fixture.onCalls.length))
    const lease = mounted.binding.acquireVisibleBinding()
    await lease.ready
    await fixture.closeDocument()
    await tick()
    expect(fixture.onCalls).toEqual([])
    expect(resyncs).toEqual([])
    expect(fixture.live).toEqual([])
  } finally {
    await fixture.close()
  }
})

it('takes over all nine channels once when the Watch ends after Registered while the deeplink observer is registering (accepted F-4 gap)', async () => {
  const fixture = makeFixture({ deeplink: 'defers' })
  const resyncs = []
  let report
  try {
    const mounted = await mount(fixture, () => resyncs.push(fixture.onCalls.length))
    const lease = mounted.binding.acquireVisibleBinding()
    await mounted.binding.downloadsReady()
    fixture.overflowWatch()
    await expect.poll(() => fixture.onCalls.length).toBe(9)
    const ready = await settle(lease.ready)
    fixture.registerDeeplink()
    await tick()
    for (const channel of channels) {
      fixture.positional(channel, `p-${channel}`)
    }
    report = {
      ready,
      seen: mounted.seen,
      downloadsReady: await settle(mounted.binding.downloadsReady())
    }
    lease.release()
    mounted.release()
  } finally {
    await fixture.close()
  }
  expect([...fixture.onCalls].sort()).toEqual([...channels].sort())
  expect(report.seen).toEqual(channels.map((channel) => [channel, `p-${channel}`]))
  expect(resyncs).toEqual([9])
  expect(report.ready.settled).toBe('rejected')
  expect(report.downloadsReady.settled).toBe('resolved')
})

it('after the fallback, an idle release and a re-acquire start a new generation that is not delivered twice, and a second ending adds no listeners', async () => {
  const fixture = makeFixture()
  const seen = []
  const resyncs = []
  let detach = () => {}
  try {
    const mounted = await mount(fixture, () => resyncs.push(fixture.onCalls.length))
    const lease = mounted.binding.acquireVisibleBinding()
    await lease.ready
    fixture.overflowWatch()
    await expect.poll(() => fixture.onCalls.length).toBe(9)
    // Idle: every handler and the lease go, so the binding stops the ended generation.
    mounted.release()
    lease.release()
    await tick(80)
    // Handlers come back (layout remount) and the lease is re-acquired on the same binding.
    const releaseIpc = mounted.ipc.publishVisibleIpc(
      mounted.facade,
      mounted.binding.events,
      mounted.binding.downloadsReady
    )
    const handlers = channels.map((channel) => [
      channel,
      mounted.ipc.ipcEvents.on(channel, (...args) => seen.push([channel, ...args]))
    ])
    detach = () => {
      for (const [channel, handler] of handlers) {
        mounted.ipc.ipcEvents.removeListener(channel, handler)
      }
      releaseIpc()
    }
    const lease2 = mounted.binding.acquireVisibleBinding()
    expect((await settle(lease2.ready)).settled).toBe('resolved')
    expect(fixture.watchCount()).toBe(2)
    fixture.observe({ _tag: 'Started', id: 'b' })
    await tick()
    expect(seen).toEqual([])
    fixture.positional('download:started', 'b')
    expect(seen).toEqual([['download:started', 'b']])
    fixture.overflowWatch()
    await tick(80)
    expect(fixture.onCalls.length).toBe(9)
    expect(resyncs).toEqual([9])
    fixture.positional('download:started', 'c')
    expect(seen.filter(([, value]) => value === 'c')).toHaveLength(1)
    await expect(mounted.binding.downloadsReady()).resolves.toBeUndefined()
    lease2.release()
  } finally {
    detach()
    await fixture.close()
  }
  expect(fixture.live).toEqual([])
})

// The app-layout seam: AppLayout's selection effect supplies the resync port to the binding.
const layoutHooks = () => {
  let cursor = 0
  const slots = []
  const effects = []
  return {
    effects,
    render: (fn) => {
      cursor = 0
      effects.length = 0
      return fn()
    },
    react: {
      useEffect: (fn) => effects.push(fn),
      useMemo: (fn) => fn(),
      useCallback: (fn) => fn,
      useState: (initial) => {
        const index = cursor++
        if (!(index in slots)) {
          slots[index] = typeof initial === 'function' ? initial() : initial
        }
        return [
          slots[index],
          (value) => {
            slots[index] = value
          }
        ]
      },
      useRef: (initial) => {
        const index = cursor++
        slots[index] ??= { current: initial }
        return slots[index]
      }
    }
  }
}
const row = (id, status, title = id) => ({
  id,
  url: `https://example.test/${id}`,
  title,
  type: 'video',
  status,
  createdAt: 1,
  progress: { percent: 0 }
})

it('app-layout supplies a resync that reloads history, then active downloads, and replaces stale store state', async () => {
  const noop = () => {}
  const auto = new Proxy({}, { get: (_target, key) => (key === '__esModule' ? true : noop) })
  const store = Jotai.createStore()
  const calls = []
  let supplied
  const binding = {
    downloadsReady: () => Promise.resolve(),
    makeSuppliers: (_legacy, ports) => {
      supplied = ports
      return { facade: {}, hookClients: {} }
    },
    onDeparture: () => Promise.resolve(),
    acquireVisibleBinding: () => ({ ready: Promise.resolve(), release: noop })
  }
  const hooks = layoutHooks()
  const layout = sourceLoader({
    react: hooks.react,
    'react/jsx-runtime': { jsx: (type, props) => ({ type, props }), jsxs: () => null },
    '@tanstack/react-router': {
      useRouteContext: () => ({ platform: 'linux' }),
      useNavigate: () => () => new Promise(() => {}),
      useRouterState: () => '/'
    },
    jotai: {
      useAtom: () => [{ theme: 'system' }],
      useSetAtom: () => noop,
      useAtomValue: () => [],
      useStore: () => store
    },
    'next-themes': { useTheme: () => ({ setTheme: noop }) },
    './store/downloads': downloadsStore,
    './lib/ipc': {
      ipcEvents: { on: noop, removeListener: noop },
      ipcServices: {
        download: {
          getActiveDownloads: async () => {
            calls.push('getActiveDownloads')
            return [row('kept', 'downloading', 'fresh title'), row('new-active', 'pending')]
          }
        }
      },
      visibleLegacyPorts: () => ({
        loadHistory: async () => {
          calls.push('loadHistory')
          return [{ ...row('fresh-history', 'completed'), downloadedAt: 2 }]
        }
      }),
      publishVisibleIpc: () => noop
    },
    './legacy/RendererBinding.entry': {
      getVisibleRendererDocument: () => ({}),
      makeVisibleRendererBinding: () => Promise.resolve(binding)
    },
    './hooks/renderer-download-clients': { bindRendererDownloadClients: () => noop },
    './hooks/use-import-local-media': { useImportLocalMedia: () => ({ applyImportResult: noop }) },
    './lib/url': { withDesktopUtm: (value) => value },
    './desktop-chrome': { DesktopChromeContext: { Provider: noop } },
    $require: (id, filename) =>
      filename.includes('/src/shared/')
        ? undefined
        : id.startsWith('./') || id.startsWith('@renderer/')
          ? auto
          : undefined
  })('apps/desktop/src/renderer/src/app-layout.tsx')
  store.set(downloadsStore.addDownloadAtom, row('stale-active', 'downloading'))
  store.set(downloadsStore.addDownloadAtom, row('kept', 'downloading', 'stale title'))
  store.set(downloadsStore.addHistoryRecordAtom, {
    ...row('stale-history', 'completed'),
    downloadedAt: 1
  })
  hooks.render(() => layout.AppLayout())
  hooks.effects[0]()
  await expect.poll(() => supplied).toBeDefined()
  expect(typeof supplied.downloadsResync).toBe('function')
  expect(calls).toEqual([])
  supplied.downloadsResync()
  await expect.poll(() => calls).toEqual(['loadHistory', 'getActiveDownloads'])
  const snapshot = () =>
    [...store.get(downloadsStore.downloadRecordsAtom).values()]
      .map((record) => [record.entryType, record.id, record.title])
      .sort((a, b) => `${a[0]}:${a[1]}`.localeCompare(`${b[0]}:${b[1]}`))
  await expect.poll(snapshot).toEqual([
    ['active', 'kept', 'fresh title'],
    ['active', 'new-active', 'new-active'],
    ['history', 'fresh-history', 'fresh-history']
  ])
})
