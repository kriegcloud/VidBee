import * as Layer from "effect/Layer";
import { SourceFiles } from "./SourceFiles.service.js";
import { selectSourceFile } from "./SourceSelection.model.js";
import type { SourceSelectionHost } from "./SourceSelection.model.js";

/**
 * Binds the frozen source-file contract to qualified filesystem observations
 * and the existing social cache owner. It allocates no additional cache.
 *
 * **Example** (Bind the source-file contract)
 *
 * ```ts
 * import { sourceFilesLayer } from "./SourceFiles.layer.js"
 * import type { SourceSelectionHost } from "./SourceSelection.model.js"
 * export const bind = (host: SourceSelectionHost) => sourceFilesLayer(host)
 * ```
 *
 * @category layers
 * @since 0.0.0
 */
export const sourceFilesLayer = (host: SourceSelectionHost) =>
  Layer.succeed(SourceFiles)({ resolve: selectSourceFile(host) });
