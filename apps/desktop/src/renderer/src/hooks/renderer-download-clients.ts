import type { DownloadHistoryItem } from '@shared/types'
import type { RendererCapabilityShape } from '@shared/types/CapabilityIpc.model'
import * as Effect from 'effect/Effect'
import type { Scope } from 'effect/Scope'
import { getDesktopDocument } from '../legacy/document'
import { makeHookSuppliers } from '../runtime/RendererBinding.driver'
import type { DesktopRpcClient } from '../transport/ElectronRpcClient.layer'
import {
  importLocalMedia,
  loadHistoryFromDocument,
  loadLocalPoster,
  loadThumbnailPath,
  selectMediaFiles as selectMediaFilesEffect
} from './RendererDownload.program'

/**
 * The visible AppLayout registers these adapters when it publishes its document
 * binding. Hooks outside that layout can still use their positional IPC ports.
 */
export interface RendererDownloadClients<HistoryRow = DownloadHistoryItem> {
  readonly loadHistory: () => Promise<HistoryRow[]>
  readonly thumbnailPath: (url: string | null | undefined) => Promise<string | null>
  readonly localPoster: (input: {
    readonly directory: string | null
    readonly filePath: string | null
  }) => Promise<string | null>
  readonly selectMediaFiles: () => Promise<string[]>
  readonly importLocal: (paths: readonly string[]) => Promise<unknown>
}

type RegisteredDownloadClients = Omit<RendererDownloadClients, 'importLocal'> & {
  readonly importLocal: (paths: string[]) => Promise<unknown>
}

interface RegistrationSlot {
  current?: RegisteredDownloadClients | undefined
  owner?: symbol | undefined
}

const isRegistrationSlot = (value: unknown): value is RegistrationSlot =>
  typeof value === 'object' && value !== null

const registrationSlot = (): RegistrationSlot => {
  const key = '__vidbeeRendererDownloadClients'
  const slot = Reflect.get(globalThis, key)
  if (!isRegistrationSlot(slot)) {
    const next: RegistrationSlot = {}
    Reflect.set(globalThis, key, next)
    return next
  }
  return slot
}

/** Register the document adapters and return the release for this registration. */
export const bindRendererDownloadClients = (clients: RegisteredDownloadClients): (() => void) => {
  const slot = registrationSlot()
  const owner = Symbol('renderer download clients')
  slot.current = clients
  slot.owner = owner
  return () => {
    if (slot.owner === owner) {
      releaseRendererDownloadClients()
    }
  }
}

/** Drop the document adapters. The hooks return to the IPC calls. */
export const releaseRendererDownloadClients = (): void => {
  const slot = registrationSlot()
  slot.current = undefined
  slot.owner = undefined
}

/** The explicit registration, or `undefined` while the hooks stay on IPC. */
export const rendererDownloadClients = (): RegisteredDownloadClients | undefined =>
  registrationSlot().current

/**
 * A non-array history payload is thrown as itself.
 * An array is returned unchanged: `History.GetHistory` already decodes
 * `RpcArray(DownloadHistoryItem)` before a successful reply is exposed.
 */
const historyItems = (value: unknown): DownloadHistoryItem[] => {
  if (!Array.isArray(value)) {
    throw value
  }
  return value
}

const run = <A, E>(effect: Effect.Effect<A, E, DesktopRpcClient | Scope>): Promise<A> => {
  const document = getDesktopDocument()
  return document.owner.invokePromise(
    Effect.flatMap(document.runtime.contextEffect, (context) =>
      Effect.provideContext(Effect.scoped(effect), context)
    )
  )
}

/** Load history through the document client, then apply `historyItems`. */
export const loadHistoryRecords = (): Promise<DownloadHistoryItem[]> =>
  run(loadHistoryFromDocument()).then(historyItems)

/** Resolve one remote thumbnail URL through the document client. */
export const loadThumbnailPathForHook = (url: string): Promise<string | null> =>
  run(loadThumbnailPath(url))

/** Render a poster from a saved file or collection directory. */
export const loadLocalPosterForHook = (input: {
  filePath: string | null
  directory: string | null
}): Promise<string | null> => run(loadLocalPoster(input))

/** Open the native media file picker through the document client. */
export const selectMediaFilesForHook = (): Promise<string[]> =>
  run(selectMediaFilesEffect()).then((paths) => [...paths])

/** Import local media paths through the document client. */
export const importLocalPathsForHook = (paths: readonly string[]): Promise<unknown> =>
  run(importLocalMedia(paths))

/** The document adapters passed to `bindRendererDownloadClients` by a test or by lane I. */
export const documentRendererDownloadClients = (): RendererDownloadClients => ({
  loadHistory: () => loadHistoryRecords(),
  thumbnailPath: (url) => loadThumbnailPathForHook(url ?? ''),
  localPoster: (input) => loadLocalPosterForHook(input),
  selectMediaFiles: () => selectMediaFilesForHook(),
  importLocal: (paths) => importLocalPathsForHook(paths)
})

/** Map hook calls to the existing capability facade and explicit history and transcript ports. */
export const makeBoundRendererDownloadClients = <HistoryRow>(
  facade: Pick<RendererCapabilityShape, 'thumbnail' | 'fs'>,
  ports: Pick<RendererDownloadClients<HistoryRow>, 'loadHistory' | 'importLocal'>
): RendererDownloadClients<HistoryRow> =>
  makeHookSuppliers({ facade, loadHistory: ports.loadHistory, importLocal: ports.importLocal })
