import { readFile } from 'node:fs/promises'
import path from 'node:path'
import { APP_PROTOCOL_SCHEME } from '@shared/constants'
import { app } from 'electron'
import type { DownloadHistoryItem } from '../../shared/types'
import { localPosterCache } from './local-poster'
import type { LocalPosterRequest } from './local-poster-args'
import { thumbnailCache } from './thumbnail-cache'

export interface DownloadPicture {
  /** A JPEG of at most 320 pixels in width, as a base64 data URL. */
  readonly dataUrl: string
  /** Whether it shows the cover from the site or a frame of the saved file. */
  readonly source: 'cover' | 'file'
}

/** The poster cache scales any image or video down, so that a large or WebP cover becomes a small JPEG. */
async function smallPicture(
  request: LocalPosterRequest,
  source: DownloadPicture['source']
): Promise<DownloadPicture | null> {
  const url = await localPosterCache.getPosterUrl(request)
  if (!url?.startsWith(APP_PROTOCOL_SCHEME)) {
    return null
  }
  const file = path.join(app.getPath('userData'), url.slice(APP_PROTOCOL_SCHEME.length))
  return { dataUrl: `data:image/jpeg;base64,${(await readFile(file)).toString('base64')}`, source }
}

const cachedCover = async (link: string) => {
  const filePath = await thumbnailCache.cachedPath(link)
  return filePath ? smallPicture({ filePath }, 'cover') : null
}

/**
 * Find the picture that the window shows for a stored download, through the same two caches.
 *
 * A cover that is on disk already comes first, then a picture made from the saved file. Only when
 * both are absent does it load the cover from its site, because signed links stop working.
 *
 * @param item Library record. Its link and its paths are the only ones that are read.
 */
export async function downloadPicture(
  item: Pick<
    DownloadHistoryItem,
    'collectionSummary' | 'fileCount' | 'filePath' | 'outputDirectory' | 'thumbnail'
  >
): Promise<DownloadPicture | null> {
  // The record may name a local file as its cover. The poster of the saved file replaces that one.
  const link = item.thumbnail && /^https?:\/\//i.test(item.thumbnail) ? item.thumbnail : null
  const isCollection = Boolean(item.collectionSummary) || (item.fileCount ?? 0) > 1
  const found =
    (link ? await cachedCover(link) : null) ??
    (await smallPicture(
      { filePath: item.filePath, directory: isCollection ? item.outputDirectory : null },
      'file'
    ))
  if (found || !link) {
    return found
  }
  return (await thumbnailCache.getThumbnailUrl(link)) ? cachedCover(link) : null
}
