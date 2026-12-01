import * as Deferred from 'effect/Deferred'
import * as Effect from 'effect/Effect'
import { dual } from 'effect/Function'
import * as Scope from 'effect/Scope'
import type { createStore } from 'jotai'
import { APP_ICON_MENU_COMMAND_CHANNEL } from '../../../shared/app-icon-menu'
import { type DownloadEvent, ShareReady } from '../../../shared/Downloads.model'
import { MERMAID_EXPORT_CHANNEL } from '../../../shared/types/mermaid-export'
import {
  SHARE_CAPTURE_READY_CHANNEL,
  SHARE_CAPTURE_RENDER_CHANNEL
} from '../../../shared/types/share-card'
import type { makeDesktopDocument } from '../runtime/DesktopAtomRuntime.entry'
import { invokeLegacyCapability } from '../runtime/LegacyCapabilityInvocation.entry'
import { makeHookSuppliers, makeRendererListeners } from '../runtime/RendererBinding.driver'
import { makeCapabilityFacade } from '../runtime/RendererCapabilities.entry'
import type { VisibleBindingPorts } from '../runtime/RendererCapabilities.layer'
import { BindingFailure, type CaptureTokens } from '../runtime/RendererCapabilities.model'
import type {
  CapabilityCallError,
  CaptureApplicationPorts,
  VisibleApplicationPorts
} from '../runtime/RendererCapabilities.service'
import {
  bindRendererDownloads,
  liveRevisionAtom,
  recordsRevisionAtom,
  replaceBoundHistoryAtom
} from '../store/download-ledger-bridge'
import { cookiesRevisionAtom, metadataRevisionAtom } from '../store/RendererBinding.atoms'

import { getDesktopDocument } from './document'

export const getVisibleRendererDocument = () => getDesktopDocument()

type DesktopDocument = ReturnType<typeof makeDesktopDocument>
type Store = ReturnType<typeof createStore>
type LegacyHookPorts = Parameters<typeof makeCapabilityFacade>[0]['legacy'] & {
  readonly importLocal: (input: { paths: readonly string[] }) => Promise<unknown>
}

const replacedBinding = (operation: string) =>
  BindingFailure.make({
    operation,
    reason: 'Replaced',
    message: 'Observer generation ended before registration'
  })

const deeplinkChannel = 'download:deeplink'
const downloadEventChannels = {
  Queued: 'download:queued',
  Updated: 'download:updated',
  Started: 'download:started',
  Progress: 'download:progress',
  Log: 'download:log',
  Completed: 'download:completed',
  Error: 'download:error',
  Cancelled: 'download:cancelled',
  Removed: 'download:removed'
} satisfies Record<DownloadEvent['_tag'], string>

const downloadEventPayload = (event: DownloadEvent): unknown => {
  switch (event._tag) {
    case 'Queued':
      return event.item
    case 'Updated':
      return { id: event.id, updates: event.updates }
    case 'Progress':
      return { id: event.id, progress: event.progress }
    case 'Log':
      return { id: event.id, chunk: event.chunk }
    case 'Error':
      return { id: event.id, error: event.error }
    default:
      return event.id
  }
}

const buildVisibleRendererBinding = (document: DesktopDocument, store: Store) =>
  document.runtime.runPromise(
    Effect.fnUntraced(function* () {
      const graph = yield* document.capabilityGraph
      const { capabilities, downloads } = graph
      let current: { ports: VisibleApplicationPorts | undefined } | undefined
      let idleScheduled = false
      let closed = false
      const scheduleIdle = () => {
        if (idleScheduled || closed) {
          return
        }
        idleScheduled = true
        queueMicrotask(() => {
          idleScheduled = false
          if (closed || current !== undefined) {
            return
          }
          document.runtime.runFork(
            Effect.suspend(() => {
              if (closed || current !== undefined) {
                return Effect.void
              }
              return capabilities.stopIdleVisible({
                downloads: !(prefixes.hasListeners() || downloadEvents.hasListeners()),
                deeplink: !(links.hasListeners() || deeplinkEvents.hasListeners()),
                iconMenu: !(menus.hasListeners() || menuEvents.hasListeners())
              })
            })
          )
        })
      }
      const prefixes =
        makeRendererListeners<Parameters<VisibleApplicationPorts['prefix']>>(scheduleIdle)
      const links =
        makeRendererListeners<Parameters<VisibleApplicationPorts['deeplink']>>(scheduleIdle)
      const menus =
        makeRendererListeners<Parameters<VisibleApplicationPorts['iconMenu']>>(scheduleIdle)
      const downloadEvents = makeRendererListeners<unknown[]>(scheduleIdle)
      const deeplinkEvents = makeRendererListeners<unknown[]>(scheduleIdle)
      const menuEvents = makeRendererListeners<unknown[]>(scheduleIdle)
      const downloadChannels = Object.values(downloadEventChannels)
      const events = (channel: string) => {
        if (channel === deeplinkChannel) {
          return deeplinkEvents
        }
        if (channel === APP_ICON_MENU_COMMAND_CHANNEL) {
          return menuEvents
        }
        return downloadChannels.some((candidate) => candidate === channel)
          ? downloadEvents
          : undefined
      }
      // Once a Watch ends on its own (after Registered, or failing before it),
      // the download handlers take the positional sends that main still makes
      // to every window, for the rest of this document.
      let positional: { channel: string; subscription: (...args: unknown[]) => void }[] | undefined
      let downloadsResync: VisibleBindingPorts['downloadsResync']
      const fallBackToPositional = () => {
        if (positional !== undefined || closed) {
          return
        }
        const api = globalThis.window.api
        positional = downloadChannels.map((channel) => ({
          channel,
          subscription: api.on(channel, (...args) => downloadEvents.dispatch(channel, ...args))
        }))
        // Observations queued on the dead Watch are gone; repair the store from the raw reads.
        downloadsResync?.()
      }
      const dispatch: VisibleBindingPorts = {
        prefix: (event) => {
          current?.ports?.prefix(event)
          prefixes.dispatch(event._tag, event)
          if (positional === undefined) {
            downloadEvents.dispatch(downloadEventChannels[event._tag], downloadEventPayload(event))
          }
        },
        downloadsEnded: fallBackToPositional,
        deeplink: (url, type) => {
          current?.ports?.deeplink(url, type)
          links.dispatch(deeplinkChannel, url, type)
          // The legacy main-process broadcast passes one object to both App subscribers.
          deeplinkEvents.dispatch(deeplinkChannel, { url, type })
        },
        iconMenu: (command) => {
          current?.ports?.iconMenu(command)
          menus.dispatch(APP_ICON_MENU_COMMAND_CHANNEL, command)
          menuEvents.dispatch(APP_ICON_MENU_COMMAND_CHANNEL, command)
        }
      }
      const publish = () => {
        for (const revision of [
          recordsRevisionAtom,
          liveRevisionAtom,
          metadataRevisionAtom,
          cookiesRevisionAtom
        ]) {
          store.set(revision, store.get(revision) + 1)
        }
      }
      let releaseProjection: (() => void) | undefined
      yield* Scope.addFinalizer(
        document.runtime.scope,
        Effect.sync(() => {
          closed = true
          bindings.delete(document)
          current = undefined
          prefixes.close()
          links.close()
          menus.close()
          for (const { channel, subscription } of positional ?? []) {
            globalThis.window.api.removeListener(channel, subscription)
          }
          downloadEvents.close()
          deeplinkEvents.close()
          menuEvents.close()
          releaseProjection?.()
          if (releaseProjection !== undefined) {
            publish()
          }
        })
      )
      if (!closed) {
        releaseProjection = bindRendererDownloads(downloads)
        publish()
      }
      return {
        capabilities,
        // After the fallback, also one engaged while a read waits, the raw reads no longer wait for a Watch.
        downloadsReady: () =>
          positional === undefined
            ? document.runtime
                .runPromise(capabilities.downloadsRegistered)
                .catch((error: unknown) => {
                  if (positional === undefined) {
                    throw error
                  }
                })
            : Promise.resolve(undefined),
        events,
        onDeparture: (release: () => void) =>
          document.runtime.runPromise(
            Scope.addFinalizer(document.runtime.scope, Effect.sync(release))
          ),
        makeSuppliers: (
          legacy: LegacyHookPorts,
          ports?: Pick<VisibleBindingPorts, 'downloadsResync'>
        ) => {
          if (ports?.downloadsResync !== undefined) {
            downloadsResync = ports.downloadsResync
          }
          const facade = makeCapabilityFacade({
            document: document.owner,
            services: capabilities,
            legacy
          })
          const hookClients = makeHookSuppliers({
            facade,
            loadHistory: facade.history.getHistory,
            importLocal: (paths: readonly string[]) => legacy.importLocal({ paths })
          })
          return {
            facade,
            hookClients,
            syncHistory: () =>
              hookClients.loadHistory().then((rows) => {
                store.set(replaceBoundHistoryAtom, { ledger: downloads.ledger, rows })
              })
          }
        },
        prefixes,
        links,
        menus,
        acquireVisibleBinding: (ports?: VisibleApplicationPorts) => {
          const lease = { ports }
          if (!closed) {
            current = lease
          }
          const ready = document.runtime.runPromise(
            Effect.suspend(() =>
              current !== undefined ||
              prefixes.hasListeners() ||
              links.hasListeners() ||
              menus.hasListeners()
                ? capabilities.startVisible(dispatch)
                : Effect.fail(replacedBinding('visible'))
            )
          )
          return {
            ready,
            updatePorts: (replacement: VisibleApplicationPorts) => {
              if (current === lease) {
                lease.ports = replacement
              }
            },
            release: () => {
              if (current !== lease) {
                return
              }
              current = undefined
              scheduleIdle()
            }
          }
        }
      }
    })()
  )

const bindings = new WeakMap<
  DesktopDocument,
  { readonly store: Store; readonly binding: ReturnType<typeof buildVisibleRendererBinding> }
>()

/** Explicit composition entry for the visible document, called before publishing bound children. */
export const makeVisibleRendererBinding: {
  (store: Store): (document: DesktopDocument) => ReturnType<typeof buildVisibleRendererBinding>
  (document: DesktopDocument, store: Store): ReturnType<typeof buildVisibleRendererBinding>
} = dual(2, (document: DesktopDocument, store: Store) => {
  const existing = bindings.get(document)
  if (existing !== undefined) {
    return existing.store === store
      ? existing.binding
      : Promise.reject(new Error('The renderer document already owns a projection store'))
  }
  const binding = buildVisibleRendererBinding(document, store).catch((error: unknown) => {
    bindings.delete(document)
    throw error
  })
  bindings.set(document, { store, binding })
  return binding
})

const buildCaptureRendererBinding = (document: DesktopDocument) =>
  document.runtime.runPromise(
    Effect.gen(function* () {
      const { capabilities } = yield* document.capabilityGraph
      let closed = false
      let queued = false
      let current: { readonly ports: CaptureApplicationPorts } | undefined
      let registration:
        | Deferred.Deferred<typeof CaptureTokens.Type, CapabilityCallError>
        | undefined
      const scheduleIdle = () => {
        if (closed || queued) {
          return
        }
        queued = true
        queueMicrotask(() => {
          queued = false
          if (closed || current !== undefined || cards.hasListeners() || mermaids.hasListeners()) {
            return
          }
          document.runtime.runFork(
            Effect.suspend(() => {
              if (
                closed ||
                current !== undefined ||
                cards.hasListeners() ||
                mermaids.hasListeners()
              ) {
                return Effect.void
              }
              registration = undefined
              return capabilities.stopCapture
            })
          )
        })
      }
      const cards = makeRendererListeners<Parameters<CaptureApplicationPorts['card']>>(scheduleIdle)
      const mermaids =
        makeRendererListeners<Parameters<CaptureApplicationPorts['mermaid']>>(scheduleIdle)
      const dispatch: CaptureApplicationPorts = {
        card: (message) => {
          current?.ports.card(message)
          cards.dispatch(SHARE_CAPTURE_RENDER_CHANNEL, message)
        },
        mermaid: (message) => {
          current?.ports.mermaid(message)
          mermaids.dispatch(MERMAID_EXPORT_CHANNEL, message)
        }
      }
      yield* Scope.addFinalizer(
        document.runtime.scope,
        Effect.sync(() => {
          closed = true
          captureBindings.delete(document)
          current = undefined
          registration = undefined
          cards.close()
          mermaids.close()
        })
      )
      return {
        cards,
        mermaids,
        acquireCaptureBinding: (ports: CaptureApplicationPorts) => {
          const lease = { ports }
          if (!closed) {
            current = lease
          }
          const tokens =
            registration ?? Deferred.makeUnsafe<typeof CaptureTokens.Type, CapabilityCallError>()
          if (registration === undefined && !closed) {
            registration = tokens
            document.runtime.runFork(
              Effect.suspend(() =>
                registration === tokens && !closed
                  ? capabilities.startCapture(dispatch)
                  : Effect.fail(replacedBinding('capture'))
              ).pipe(Effect.onExit((exit) => Deferred.done(tokens, exit)))
            )
          }
          return {
            ready: (message: Parameters<typeof ShareReady.make>[0]) =>
              invokeLegacyCapability({
                document: document.owner,
                channel: SHARE_CAPTURE_READY_CHANNEL,
                call: () =>
                  Deferred.await(tokens).pipe(
                    Effect.flatMap(({ card, mermaid }) =>
                      capabilities.client['ShareCapture.Ready']({
                        message: ShareReady.make(message),
                        tokens: [card, mermaid]
                      })
                    )
                  )
              }),
            release: () => {
              if (current !== lease) {
                return
              }
              current = undefined
              scheduleIdle()
            }
          }
        }
      }
    })
  )

const captureBindings = new WeakMap<
  DesktopDocument,
  ReturnType<typeof buildCaptureRendererBinding>
>()

/** Creates the hidden document's paired observer entry without a production selection. */
export const makeCaptureRendererBinding = (document: DesktopDocument) => {
  const existing = captureBindings.get(document)
  if (existing !== undefined) {
    return existing
  }
  const binding = buildCaptureRendererBinding(document).catch((error: unknown) => {
    captureBindings.delete(document)
    throw error
  })
  captureBindings.set(document, binding)
  return binding
}
