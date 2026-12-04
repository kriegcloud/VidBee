import * as Layer from 'effect/Layer'
import type { makeDownloadsStreams } from '../../DownloadsStreams.service'
import { makeCapabilityHandlers } from '../CapabilityRpc.layer'
import { browserCookiesSupplierLayer } from './BrowserCookiesSupplier.entry'
import { capabilityDeliveryLayer } from './CapabilityDelivery.entry'
import { filesSupplierLayer } from './FilesSupplier.entry'
import { historySupplierLayer } from './HistorySupplier.entry'
import { playerSupplierLayer } from './PlayerSupplier.entry'
import { thumbnailSupplierLayer } from './ThumbnailSupplier.entry'

/** Inert supplier composition for the future activation package. Import from no shipping root. */
export const capabilitySuppliers = (streams: ReturnType<typeof makeDownloadsStreams>) =>
  makeCapabilityHandlers(streams).pipe(
    Layer.provide(
      Layer.mergeAll(
        historySupplierLayer,
        browserCookiesSupplierLayer,
        filesSupplierLayer,
        playerSupplierLayer,
        thumbnailSupplierLayer,
        capabilityDeliveryLayer
      )
    )
  )
