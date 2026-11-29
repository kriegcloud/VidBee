import { $DifferentialKitId } from "@vidbee/identity/packages";
import * as Context from "effect/Context";
import type * as Effect from "effect/Effect";
import type { DifferentialError } from "./Differential.errors.js";
import type { ModulePair, ModuleRequest } from "./Differential.model.js";

const $I = $DifferentialKitId.create("GitModules.service");

/**
 * Acquires independently evaluated historical and candidate source graphs for a parity test.
 *
 * **Example** (Load the last committed parser)
 *
 * ```ts
 * import { GitModules } from "@vidbee/differential-kit"
 * const pair = GitModules.use((git) => git.loadPair({ revision: "HEAD", entry: "src/parser.ts" }))
 * ```
 *
 * @category services
 * @since 0.0.0
 */
export class GitModules extends Context.Service<
  GitModules,
  {
    readonly loadPair: (request: typeof ModuleRequest.Encoded) => Effect.Effect<ModulePair, DifferentialError>;
  }
>()($I`GitModules`) {}
