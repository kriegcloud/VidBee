import type { IpcContext } from 'electron-ipc-decorator'
import { hasPosterInput, hasThumbnailUrl } from '../../lib/ThumbnailPolicy.model'
import type { ThumbnailChannels } from './Thumbnail.entry'

/** Raw caches borrowed by both the RPC supplier and the positional entry. */
export interface ThumbnailActivationHosts {
  readonly thumbnail: { getThumbnailUrl(url: string): Promise<string | null> }
  readonly poster: {
    getPosterUrl(request: {
      filePath?: string | null
      directory?: string | null
    }): Promise<string | null>
  }
}

/** Retain the two original async adoption frames without a native Promise runner. */
export const makeThumbnailEntry = (hosts: ThumbnailActivationHosts): ThumbnailChannels => {
  class ThumbnailEntry {
    async getThumbnailPath(
      _context: IpcContext,
      url: string | null | undefined
    ): Promise<string | null> {
      if (!hasThumbnailUrl(url)) {
        return null
      }
      return hosts.thumbnail.getThumbnailUrl(url)
    }

    async getLocalPoster(
      _context: IpcContext,
      request: { filePath?: string | null; directory?: string | null } | null | undefined
    ): Promise<string | null> {
      if (!hasPosterInput(request)) {
        return null
      }
      return hosts.poster.getPosterUrl(request)
    }
  }
  return new ThumbnailEntry()
}
