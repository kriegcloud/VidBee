import type { DownloadHistoryItem } from '@shared/types'
import * as Effect from 'effect/Effect'
import type { Scope } from 'effect/Scope'
import { getDesktopDocument } from '../legacy/document'
import type { DesktopRpcClient } from '../transport/ElectronRpcClient.layer'
import {
  importLocalMedia,
  loadHistoryFromDocument,
  loadLocalPoster,
  loadThumbnailPath,
  selectMediaFiles as selectMediaFilesEffect
} from './RendererDownload.program'

/**
 * Document adapters the hooks use only after `bindRendererDownloadClients`.
 * Production never calls that registration, and this module does not read
 * `window.vidbeeRpc`. Lane I's service bind is the caller once it lands.
 */
export interface RendererDownloadClients {
  readonly loadHistory: () => Promise<DownloadHistoryItem[]>
  readonly thumbnailPath: (url: string | null | undefined) => Promise<string | null>
  readonly localPoster: (input: {
    readonly directory: string | null
    readonly filePath: string | null
  }) => Promise<string | null>
  readonly selectMediaFiles: () => Promise<string[]>
  readonly importLocal: (paths: readonly string[]) => Promise<unknown>
}

const isRegistrationSlot = (value: unknown): value is { current?: RendererDownloadClients } =>
  typeof value === 'object' && value !== null

const registrationSlot = (): { current?: RendererDownloadClients } => {
  const key = '__vidbeeRendererDownloadClients'
  const slot = Reflect.get(globalThis, key)
  if (!isRegistrationSlot(slot)) {
    const next: { current?: RendererDownloadClients } = {}
    Reflect.set(globalThis, key, next)
    return next
  }
  return slot
}

/** Register the document adapters. Production does not call this. */
export const bindRendererDownloadClients = (clients: RendererDownloadClients): void => {
  registrationSlot().current = clients
}

/** Drop the document adapters. The hooks return to the IPC calls. */
export const releaseRendererDownloadClients = (): void => {
  registrationSlot().current = undefined
}

/** The explicit registration, or `undefined` while the hooks stay on IPC. */
export const rendererDownloadClients = (): RendererDownloadClients | undefined =>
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
