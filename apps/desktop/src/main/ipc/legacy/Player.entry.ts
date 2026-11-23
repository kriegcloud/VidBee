import type { IpcContext } from 'electron-ipc-decorator'
import { registerLegacy } from '../../legacy/registrar.js'
import type { PlayerService } from '../services/player-service.js'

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
export const bindPlayer = (service: PlayerService): void => {
  once('player.attach', (context: IpcContext, input: Parameters<PlayerService['attach']>[1]) =>
    service.attach(context, input)
  )
  once('player.detach', (context: IpcContext) => service.detach(context))
  once(
    'player.syncIconMenu',
    (context: IpcContext, state: Parameters<PlayerService['syncIconMenu']>[1]) =>
      service.syncIconMenu(context, state)
  )
}
