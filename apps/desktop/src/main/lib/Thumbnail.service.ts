import { $DesktopId } from "@vidbee/identity/packages";
import * as Context from "effect/Context";
import type * as Effect from "effect/Effect";
import type { LocalPosterRequest } from "../../shared/Downloads.model.js";
import type { LegacyOwnerRejection } from "./LegacyOwnerRejection.model.js";
import type { MainFailure } from "./MainFailure.errors.js";

const $I = $DesktopId.create("main/lib/Thumbnail.service");

/**
 * Native thumbnail and poster reads. Null remains a successful result.
 *
 * **Example** (Read the thumbnail contract)
 *
 * ```ts
 * import { Thumbnail } from "./Thumbnail.service.js"
 * void Thumbnail
 * ```
 *
 * @category services
 * @since 0.0.0
 */
export class Thumbnail extends Context.Service<
  Thumbnail,
  {
    readonly getThumbnailPath: (
      url?: string | null
    ) => Effect.Effect<string | null, MainFailure | LegacyOwnerRejection>;
    readonly getLocalPoster: (
      request?: LocalPosterRequest | null
    ) => Effect.Effect<string | null, MainFailure | LegacyOwnerRejection>;
  }
>()($I`Thumbnail`) {}
