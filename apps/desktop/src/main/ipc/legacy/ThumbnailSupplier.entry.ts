import * as Layer from 'effect/Layer'
import { LocalPoster } from '../../lib/LocalPoster.service'
import { localPosterCache } from '../../lib/local-poster'
import { tryHost } from '../../lib/MediaFiles.driver'
import { layer as thumbnailLayer } from '../../lib/Thumbnail.layer'
import { ThumbnailCache } from '../../lib/ThumbnailCache.service'
import { thumbnailCache } from '../../lib/thumbnail-cache'

/** Borrow the existing cache singletons, including their FIFO admission and in-flight tables.
 * Each async return retains the original adoption of a fulfilled cache Promise's raw result.
 */
export const thumbnailSupplierLayer = thumbnailLayer.pipe(
  Layer.provide(
    Layer.mergeAll(
      Layer.succeed(ThumbnailCache, {
        pathFor: (url) =>
          tryHost('thumbnail.getThumbnailPath', async () => thumbnailCache.getThumbnailUrl(url))
      }),
      Layer.succeed(LocalPoster, {
        pathFor: (request) =>
          tryHost('thumbnail.getLocalPoster', async () => localPosterCache.getPosterUrl(request))
      })
    )
  )
)
