import { $DesktopId } from "@vidbee/identity/packages";
import * as Context from "effect/Context";
import type * as Effect from "effect/Effect";
import type { LocalPosterRequest } from "../../shared/Downloads.model.js";
import type { MainFailure } from "./MainFailure.errors.js";

const $I = $DesktopId.create("main/lib/LocalPoster.service");

/**
 * Local poster render. A recognized missing file does not fall back to a directory.
 * Same-key callers adopt one shared completion in registration order on both
 * exits. Pending cleanup precedes public settlement, so callback reentry starts
 * a fresh task. Interrupting one subscriber does not cancel that shared task.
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
