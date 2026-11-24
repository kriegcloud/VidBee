import * as Effect from "effect/Effect";
import { dual } from "effect/Function";

/**
 * Prefix bundle parameterized by the desktop app protocol scheme.
 *
 * **Example** (Custom scheme)
 *
 * ```ts
 * import { buildDesktopLocalImagePrefixes } from "./RemoteImage.model.js"
 * buildDesktopLocalImagePrefixes("vidbee://")[0] // => "vidbee://"
 * ```
 *
 * @category utilities
 * @since 0.0.0
 */
export const buildDesktopLocalImagePrefixes = (appProtocolScheme: string) =>
  [appProtocolScheme, "file://", "data:"] as const;

/**
 * Local URL prefixes the desktop image cache treats as already loadable.
 *
 * **Example** (Local vidbee scheme)
 *
 * ```ts
 * import { desktopLocalImagePrefixes } from "./RemoteImage.model.js"
 * desktopLocalImagePrefixes[0] // => "vidbee://"
 * ```
 *
 * @category models
 * @since 0.0.0
 */
export const desktopLocalImagePrefixes = buildDesktopLocalImagePrefixes("vidbee://");

/**
 * Thumbnail path lookup through an injected client.
 *
 * **Example** (Missing path becomes undefined)
 *
 * ```ts
 * import { thumbnailCachePath } from "./RemoteImage.model.js"
 * void thumbnailCachePath
 * ```
 *
 * @category utilities
 * @since 0.0.0
 */
export const thumbnailCachePath: {
  (
    url: string,
    client: { readonly getThumbnailPath: (input: string) => Effect.Effect<string | null, never> }
  ): Effect.Effect<string | undefined, never>;
  (client: {
    readonly getThumbnailPath: (input: string) => Effect.Effect<string | null, never>;
  }): (url: string) => Effect.Effect<string | undefined, never>;
} = dual(
  2,
  (
    url: string,
    client: { readonly getThumbnailPath: (input: string) => Effect.Effect<string | null, never> }
  ): Effect.Effect<string | undefined, never> =>
    client.getThumbnailPath(url).pipe(
      Effect.map((localPath) => (localPath === null ? undefined : localPath)),
      Effect.catchCause(() => Effect.void.pipe(Effect.as(undefined as string | undefined)))
    )
);
