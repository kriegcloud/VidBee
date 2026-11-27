import type { IpcContext } from 'electron-ipc-decorator'
import type { AppIconMenuState } from '../../../shared/app-icon-menu'
import type { PlayerAttachInput, PlayerAttachResult } from '../../../shared/types/player'
import type { PlayerChannels } from './Player.entry'

/** Lend the original process player and menu callback; do not allocate a player. */
export interface PlayerActivationHosts {
  readonly player: () => {
    attach(input: PlayerAttachInput): Promise<PlayerAttachResult>
    detach(): Promise<void>
  }
  readonly menu: (state: AppIconMenuState) => void
}

/** Direct returns retain raw Promise identity and synchronous host throws. */
export const makePlayerEntry = (hosts: PlayerActivationHosts): PlayerChannels => {
  class PlayerEntry {
    attach(_context: IpcContext, input: PlayerAttachInput): Promise<PlayerAttachResult> {
      const player = hosts.player
      return player().attach(input)
    }

    detach(_context: IpcContext): Promise<void> {
      const player = hosts.player
      return player().detach()
    }

    syncIconMenu(_context: IpcContext, state: AppIconMenuState): void {
      const menu = hosts.menu
      menu(state)
    }
  }
  return new PlayerEntry()
}
