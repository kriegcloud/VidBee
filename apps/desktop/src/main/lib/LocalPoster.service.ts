import { $DesktopId } from "@vidbee/identity/packages";
import * as Context from "effect/Context";
import type * as Effect from "effect/Effect";
import type { LocalPosterRequest } from "../../shared/Downloads.model.js";
import type { MainFailure } from "./MainFailure.errors.js";

const $I = $DesktopId.create("main/lib/LocalPoster.service");

/**
 * Local poster render. A recognized missing file does not fall back to a directory.
 *
 * **Example** (Read the local-poster contract)
 *
 * ```ts
 * import { LocalPoster } from "./LocalPoster.service.js"
 * void LocalPoster
 * ```
 *
 * @category services
 * @since 0.0.0
 */
export class LocalPoster extends Context.Service<
  LocalPoster,
  {
    readonly pathFor: (request: LocalPosterRequest) => Effect.Effect<string | null, MainFailure>;
  }
>()($I`LocalPoster`) {}
