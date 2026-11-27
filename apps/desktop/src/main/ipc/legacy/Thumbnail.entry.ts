import type { IpcContext } from 'electron-ipc-decorator'
import { registerLegacy } from '../../legacy/registrar.js'
import { mediaActivation } from '../../lib/legacy/MediaActivationRegistry'
import { posterSourceKey } from '../../lib/local-poster-args'

/** Channels registered for the historical thumbnail service. */
export interface ThumbnailChannels {
  getLocalPoster(
    context: IpcContext,
    request: { filePath?: string | null; directory?: string | null } | null | undefined
  ): Promise<string | null>
  getThumbnailPath(context: IpcContext, url: string | null | undefined): Promise<string | null>
}

/** Keeps the historical decorator text without recording decorator metadata. */
export function IpcMethod() {
  return (_target: object, _key: string | symbol, descriptor: PropertyDescriptor) => descriptor
}

const registered: string[] = []

const once = <A extends unknown[], R>(
  channel: string,
  handler: (context: IpcContext, ...args: A) => R
): void => {
  if (registered.includes(channel)) {
    return
  }
  registered.push(channel)
  registerLegacy(channel, handler)
}

/**
 * Registers the historical `thumbnail.*` channels with the decorator's async wrapper.
 *
 * **Example** (The binder is a function)
 *
 * ```ts
 * import { bindThumbnail } from "./Thumbnail.entry.js"
 * bindThumbnail.name === "bindThumbnail"
 * ```
 *
 * @category registration
 * @since 0.0.0
 */
export const bindThumbnail = (original: ThumbnailChannels): void => {
  const service = mediaActivation?.thumbnail ?? original
  once('thumbnail.getThumbnailPath', (context: IpcContext, url: string | null | undefined) =>
    service.getThumbnailPath(context, url)
  )
  once(
    'thumbnail.getLocalPoster',
    (
      context: IpcContext,
      request: { filePath?: string | null; directory?: string | null } | null | undefined
    ) => service.getLocalPoster(context, request)
  )
}

/** Synchronous poster identity supplied by the legacy Node crypto host. */
export const posterKey = posterSourceKey
