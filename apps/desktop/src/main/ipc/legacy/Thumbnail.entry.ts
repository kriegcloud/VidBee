import type { IpcContext } from 'electron-ipc-decorator'
import { registerLegacy } from '../../legacy/registrar.js'
import type { ThumbnailService } from '../services/thumbnail-service.js'

/** Keeps the historical decorator text without recording decorator metadata. */
export function IpcMethod() {
  return (_target, _key, descriptor) => descriptor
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
export const bindThumbnail = (service: ThumbnailService): void => {
  once('thumbnail.getThumbnailPath', (context: IpcContext, url: string | null | undefined) =>
    service.getThumbnailPath(context, url)
  )
  once(
    'thumbnail.getLocalPoster',
    (context: IpcContext, request: Parameters<ThumbnailService['getLocalPoster']>[1]) =>
      service.getLocalPoster(context, request)
  )
}
