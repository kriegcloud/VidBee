import { $StandardsId } from "@vidbee/identity/packages";
import * as Context from "effect/Context";
import type * as Effect from "effect/Effect";
import type { MergeConflict, RegistrationFile, StageTexts } from "./Merge.model.js";

const $I = $StandardsId.create("registrations/Merge.service");

/**
 * Reads the three unmerged entries for a supported repository path.
 *
 * **Example** (Read the script conflict)
 *
 * ```ts
 * import { GitIndex } from "./Merge.service.js";
 * const stages = GitIndex.use((git) => git.read("package.json"));
 * ```
 *
 * @category services
 * @since 0.0.0
 */
export class GitIndex extends Context.Service<
  GitIndex,
  { readonly read: (file: RegistrationFile) => Effect.Effect<StageTexts, MergeConflict> }
>()($I`GitIndex`) {}

/**
 * Publishes a resolved candidate to the worktree.
 *
 * **Example** (Construct a worktree write)
 *
 * ```ts
 * import { RegistrationWriter } from "./Merge.service.js";
 * const write = RegistrationWriter.use((writer) => writer.write("package.json", "{}"));
 * ```
 *
 * @category services
 * @since 0.0.0
 */
export class RegistrationWriter extends Context.Service<
  RegistrationWriter,
  { readonly write: (file: RegistrationFile, text: string) => Effect.Effect<void, MergeConflict> }
>()($I`RegistrationWriter`) {}
