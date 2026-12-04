import { $DesktopId } from "@vidbee/identity/packages";
import * as Context from "effect/Context";
import type * as Effect from "effect/Effect";
import type { LegacyOwnerRejection } from "./LegacyOwnerRejection.model.js";
import type { MainFailure } from "./MainFailure.errors.js";

const $I = $DesktopId.create("main/lib/ThumbnailCache.service");

/**
 * Thumbnail cache lookup and publication. The fetch deadline stays inside an admitted fetch, not around cache lookup.
 *
 * **Example** (Read the thumbnail-cache contract)
 *
 * ```ts
 * import { ThumbnailCache } from "./ThumbnailCache.service.js"
 * void ThumbnailCache
 * ```
 *
 * @category services
 * @since 0.0.0
 */
export class ThumbnailCache extends Context.Service<
  ThumbnailCache,
  {
    readonly pathFor: (url: string) => Effect.Effect<string | null, MainFailure | LegacyOwnerRejection>;
  }
>()($I`ThumbnailCache`) {}
