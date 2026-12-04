import type { AppIconMenuState } from '@shared/app-icon-menu'
import type { IpcContext } from 'electron-ipc-decorator'
import { registerLegacy } from '../../legacy/registrar.js'
import { mediaActivation } from '../../lib/legacy/MediaActivationRegistry'

/** Channels registered for the historical player service. */
export interface PlayerChannels {
  attach(
    context: IpcContext,
    input: { readonly filePath: string }
  ): Promise<{ readonly playablePath: string }>
  detach(context: IpcContext): Promise<void>
  syncIconMenu(context: IpcContext, state: AppIconMenuState): void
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
 * Registers the historical `player.*` channels with the decorator's async wrapper.
 *
 * **Example** (The binder is a function)
 *
 * ```ts
 * import { bindPlayer } from "./Player.entry.js"
 * bindPlayer.name === "bindPlayer"
 * ```
 *
 * @category registration
 * @since 0.0.0
 */
export const bindPlayer = (original: PlayerChannels): void => {
  const service = mediaActivation?.player ?? original
  once('player.attach', (context: IpcContext, input: { readonly filePath: string }) =>
    service.attach(context, input)
  )
  once('player.detach', (context: IpcContext) => service.detach(context))
  once('player.syncIconMenu', (context: IpcContext, state: AppIconMenuState) =>
    service.syncIconMenu(context, state)
  )
}
