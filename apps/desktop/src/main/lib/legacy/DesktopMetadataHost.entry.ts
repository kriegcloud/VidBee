import { DownloadTiming } from '@vidbee/downloader-core/DownloadTiming.service'
import * as Effect from 'effect/Effect'
import * as Layer from 'effect/Layer'
import { settingsManager } from '../../settings.compatibility'
import { scopedLoggers } from '../../utils/logger'
import { probeConfiguredBrowserCookieAccess } from '../browser-cookie-access'
import { buildPlaylistInfoArgs, buildVideoInfoArgs } from '../command-utils'
import { DesktopMetadataHost } from '../DesktopMetadataHost.service.js'
import { layer as metadataImplementation } from '../DesktopMetadataWire.layer.js'
import { applyExtensionCookieSettings } from '../extension-cookies'
import { layer as syntaxLayer } from '../JsonSyntax.driver.js'
import { layer as processImplementation } from '../MetadataProcess.driver.js'
import { ytdlpManager } from '../ytdlp-manager'
import { parseNativeJson } from './JsonSyntaxHost.entry.js'
import { metadataProcessHostLayer } from './MetadataProcess.entry.js'

/**
 * Supplies only settings, cookie, argument and logging primitives to the metadata owner.
 *
 * **Example** (The layer is a layer)
 *
 * ```ts
 * import { metadataHostLayer } from "./DesktopMetadataHost.entry.js";
 * import * as Layer from "effect/Layer";
 * Layer.isLayer(metadataHostLayer) === true;
 * ```
 *
 * @category entrypoints
 * @since 0.0.0
 */
export const metadataHostLayer = Layer.succeed(
  DesktopMetadataHost,
  DesktopMetadataHost.of({
    readSettings: () => settingsManager.getAll(),
    applyCookieSettings: applyExtensionCookieSettings,
    probeCookieAccess: probeConfiguredBrowserCookieAccess,
    buildVideoArgs: buildVideoInfoArgs,
    buildPlaylistArgs: buildPlaylistInfoArgs,
    executable: () => ytdlpManager.getPath(),
    error: (message, url, original) => scopedLoggers.download.error(message, url, original),
    warn: (message, original) => scopedLoggers.download.warn(message, original)
  })
)

/**
 * Composes the strict metadata owner with the existing application providers and native syntax parser.
 *
 * **Example** (Inspect the fully supplied metadata layer)
 *
 * ```ts
 * import { metadataLayer } from "./DesktopMetadataHost.entry.js";
 * import * as Layer from "effect/Layer";
 * Layer.isLayer(metadataLayer) === true;
 * ```
 *
 * @category entrypoints
 * @since 0.0.0
 */
export const metadataLayer = metadataImplementation.pipe(
  Layer.provide(metadataHostLayer),
  Layer.provide(processImplementation.pipe(Layer.provide(metadataProcessHostLayer))),
  Layer.provide(syntaxLayer(parseNativeJson)),
  Layer.provide(
    Layer.succeed(DownloadTiming, {
      turn: () => Effect.promise(() => Promise.resolve()),
      sleep: (milliseconds) => Effect.sleep(milliseconds)
    })
  )
)
