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
import { bindSubscriptionProjection } from '../runtime/SubscriptionProjection.atoms'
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
      const { atoms, session, state } = yield* document.subscriptionGraph(capabilities)
      const releaseSubscriptions = bindSubscriptionProjection({
        atoms,
        session,
        state,
        store,
        registry: document.registry,
        invoke: document.owner.invokePromise
      })
      yield* Scope.addFinalizer(document.runtime.scope, Effect.sync(releaseSubscriptions))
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
      let initialLoad: Promise<void> | undefined
      return {
        capabilities,
        loadSubscriptions: () => {
          initialLoad ??= document.owner.invokePromise(session.load())
          return initialLoad
        },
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
          // Every lease qualifies its pair through the layer: a live generation hands
          // back the same Registered pair, while a retired one fails instead of
          // authorizing Ready with a token main has already withdrawn.
          const tokens = Deferred.makeUnsafe<typeof CaptureTokens.Type, CapabilityCallError>()
          document.runtime.runFork(
            Effect.suspend(() =>
              closed ? Effect.fail(replacedBinding('capture')) : capabilities.startCapture(dispatch)
            ).pipe(Effect.onExit((exit) => Deferred.done(tokens, exit)))
          )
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

/** Creates the hidden document's paired observer entry; the capture page selects it per effect setup. */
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

type CaptureBinding = Awaited<ReturnType<typeof buildCaptureRendererBinding>>
type CaptureLease = ReturnType<CaptureBinding['acquireCaptureBinding']>
type CardCallback = Parameters<CaptureBinding['cards']['on']>[1]
type MermaidCallback = Parameters<CaptureBinding['mermaids']['on']>[1]
type CardWrapper = ReturnType<CaptureBinding['cards']['on']>
type MermaidWrapper = ReturnType<CaptureBinding['mermaids']['on']>
type CaptureReady = Parameters<CaptureLease['ready']>[0]
interface BoundWrapper<Wrapper> {
  readonly local: Wrapper
  readonly bound: Wrapper
}

// The page's callbacks reach main only through these listener registries, so the lease's own ports stay inert.
const inertCapturePorts: CaptureApplicationPorts = { card: () => {}, mermaid: () => {} }
const ignoreSettlement = () => {}

/**
 * One capture-page effect setup on the existing desktop document. Callback installs,
 * removals and Ready intents keep their call order across the asynchronous binding
 * acquisition and StrictMode replay. The first Ready acquires this setup's
 * registration lease after the page has installed both callbacks, and every later
 * Ready from this setup is bound to that lease's original pair. Ready is
 * fire-and-observe: a send lost to document departure settles nothing, is never
 * retried and never falls back to the legacy channel.
 *
 * **Example** (Open one capture-page effect setup)
 *
 * ```ts
 * import { openShareCaptureSetup } from "./RendererBinding.entry";
 * const capture = openShareCaptureSetup();
 * const onCard = (..._args: unknown[]) => {};
 * capture.onCard(onCard);
 * capture.ready({ requestId: 0, width: 0, height: 0 }); // => sent once both families are Registered
 * capture.removeCard(onCard);
 * capture.release();
 * ```
 *
 * @category legacy
 * @since 0.0.0
 */
export const openShareCaptureSetup = (document: DesktopDocument = getDesktopDocument()) => {
  let binding: CaptureBinding | undefined
  let abandoned = false
  let lease: CaptureLease | undefined
  let queued: ((binding: CaptureBinding) => void)[] = []
  let cardWrappers: BoundWrapper<CardWrapper>[] = []
  let mermaidWrappers: BoundWrapper<MermaidWrapper>[] = []
  const whenBound = (operation: (binding: CaptureBinding) => void) => {
    if (binding !== undefined) {
      operation(binding)
    } else if (!abandoned) {
      queued.push(operation)
    }
  }
  void makeCaptureRendererBinding(document).then(
    (resolved) => {
      binding = resolved
      const operations = queued
      queued = []
      for (const operation of operations) {
        operation(resolved)
      }
    },
    () => {
      // The document departed before the binding existed: unsent intents are released.
      abandoned = true
      queued = []
    }
  )
  return {
    /** Install a card callback; the returned wrapper mirrors the preload `on` wrapper. */
    onCard: (callback: CardCallback): CardWrapper => {
      const local: CardWrapper = (_event, message) => callback(message)
      whenBound(({ cards }) => {
        cardWrappers = [
          ...cardWrappers,
          { local, bound: cards.on(SHARE_CAPTURE_RENDER_CHANNEL, callback) }
        ]
      })
      return local
    },
    /** Remove a card callback; a raw callback matches no installed wrapper, as with preload. */
    removeCard: (supplied: CardCallback | CardWrapper) => {
      whenBound(({ cards }) => {
        const entry = cardWrappers.find(({ local }) => local === supplied)
        cardWrappers = cardWrappers.filter((candidate) => candidate !== entry)
        cards.removeListener(SHARE_CAPTURE_RENDER_CHANNEL, entry?.bound ?? supplied)
      })
    },
    /** Install a Mermaid export callback and return its removable wrapper. */
    onMermaid: (callback: MermaidCallback): MermaidWrapper => {
      const local: MermaidWrapper = (_event, message) => callback(message)
      whenBound(({ mermaids }) => {
        mermaidWrappers = [
          ...mermaidWrappers,
          { local, bound: mermaids.on(MERMAID_EXPORT_CHANNEL, callback) }
        ]
      })
      return local
    },
    /** Remove a Mermaid export callback by the wrapper `onMermaid` returned. */
    removeMermaid: (supplied: MermaidCallback | MermaidWrapper) => {
      whenBound(({ mermaids }) => {
        const entry = mermaidWrappers.find(({ local }) => local === supplied)
        mermaidWrappers = mermaidWrappers.filter((candidate) => candidate !== entry)
        mermaids.removeListener(MERMAID_EXPORT_CHANNEL, entry?.bound ?? supplied)
      })
    },
    /** Send one Ready through this setup's registration pair, observing its outcome without retry. */
    ready: (message: CaptureReady) => {
      whenBound((resolved) => {
        lease ??= resolved.acquireCaptureBinding(inertCapturePorts)
        lease.ready(message).then(ignoreSettlement, ignoreSettlement)
      })
    },
    /** End this setup's ownership of the registration lease; issued Ready intents still go out. */
    release: () => {
      whenBound(() => {
        lease?.release()
      })
    }
  }
}
