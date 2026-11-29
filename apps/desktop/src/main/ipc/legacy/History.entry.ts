import { type IpcContext, IpcService } from 'electron-ipc-decorator'
import type { DownloadHistoryItem } from '../../../shared/types'
import { registerLegacy } from '../../legacy/registrar'
import { historyManager } from '../../lib/legacy/HistoryManager.entry'

const registered: string[] = []
const once = <Args extends unknown[], Value>(
  channel: string,
  handler: (context: IpcContext, ...args: Args) => Value
): void => {
  if (registered.includes(channel)) {
    return
  }
  registered.push(channel)
  registerLegacy(channel, handler)
}

/**
 * Keeps the historical callable service and channels over the qualified history
 * owner. The original decorator-bound module remains available to its oracle.
 *
 * **Example** (Construct the compatibility service)
 *
 * ```ts
 * import { HistoryService } from "./History.entry"
 * export const make = () => new HistoryService()
 * ```
 *
 * @category services
 * @since 0.0.0
 */
class HistoryService extends IpcService {
  static readonly groupName = 'history'

  getHistory(_context: IpcContext): DownloadHistoryItem[] {
    return historyManager.getHistory()
  }

  getHistoryById(_context: IpcContext, id: string): Promise<DownloadHistoryItem | undefined> {
    return historyManager.getHistoryById(id)
  }

  addHistoryItem(_context: IpcContext, item: DownloadHistoryItem): void {
    historyManager.addHistoryItem(item)
  }

  removeHistoryItem(_context: IpcContext, id: string): Promise<boolean> {
    return historyManager.removeHistoryItem(id)
  }

  removeHistoryItems(_context: IpcContext, ids: string[]): Promise<number> {
    return historyManager.removeHistoryItems(ids)
  }

  removeHistoryByPlaylistId(_context: IpcContext, playlistId: string): Promise<number> {
    return historyManager.removeHistoryByPlaylistId(playlistId)
  }

  clearHistory(_context: IpcContext): Promise<void> {
    return historyManager.clearHistory()
  }

  getHistoryCount(_context: IpcContext): {
    active: number
    completed: number
    error: number
    cancelled: number
    total: number
  } {
    return historyManager.getHistoryCount()
  }
  constructor() {
    super()
    once('history.getHistory', (context: IpcContext) => this.getHistory(context))
    once('history.getHistoryById', (context: IpcContext, id: string) =>
      this.getHistoryById(context, id)
    )
    once('history.addHistoryItem', (context: IpcContext, item: DownloadHistoryItem) =>
      this.addHistoryItem(context, item)
    )
    once('history.removeHistoryItem', (context: IpcContext, id: string) =>
      this.removeHistoryItem(context, id)
    )
    once('history.removeHistoryItems', (context: IpcContext, ids: string[]) =>
      this.removeHistoryItems(context, ids)
    )
    once('history.removeHistoryByPlaylistId', (context: IpcContext, playlistId: string) =>
      this.removeHistoryByPlaylistId(context, playlistId)
    )
    once('history.clearHistory', (context: IpcContext) => this.clearHistory(context))
    once('history.getHistoryCount', (context: IpcContext) => this.getHistoryCount(context))
  }
}

export { HistoryService }
