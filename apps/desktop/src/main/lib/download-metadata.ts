/** needs oracle — characterization loads this module in continuation-d.mjs / fix1.mjs. */

import * as Effect from 'effect/Effect'
import { hasDisplayMetadata } from '../../compatibility/shared/utils/pending-download'
import type { DownloadOptions } from '../../shared/types'
import { buildVideoInfoDownloadMetadata } from '../../shared/utils/video-info-metadata'
import { scopedLoggers } from '../utils/logger'
import { hydrateMetadata } from './DesktopMetadata.layer'
import { runHydration } from './legacy/DownloadsCleanup.entry'
import { tryHost } from './MediaFiles.driver'
import { fetchVideoInfo } from './yt-dlp-info'

type DownloadMetadataInput = Pick<
  DownloadOptions,
  'url' | 'title' | 'thumbnail' | 'description' | 'channel' | 'uploader' | 'viewCount' | 'duration'
>

/** Fill missing display metadata before admission without blocking downloads on probe failures. */
export const hydrateDownloadMetadata = <T extends DownloadMetadataInput>(
  options: T,
  signal?: AbortSignal
): Promise<T & DownloadMetadataInput> =>
  runHydration(
    hydrateMetadata(options, {
      signal,
      complete: () => hasDisplayMetadata(options),
      fetch: () =>
        tryHost('DesktopMetadata.hydrateDownloadMetadata', () =>
          Promise.resolve(fetchVideoInfo(options.url, signal))
        ),
      metadata: buildVideoInfoDownloadMetadata,
      warn: (error) => {
        scopedLoggers.download.warn('Failed to hydrate download metadata', error)
      },
      afterFetch: Effect.void
    })
  )
