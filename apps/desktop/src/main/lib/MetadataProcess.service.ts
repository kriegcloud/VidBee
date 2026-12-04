import { $DesktopId } from "@vidbee/identity/packages";
import * as Context from "effect/Context";
import type * as Effect from "effect/Effect";
import type { LegacyOwnerRejection } from "./LegacyOwnerRejection.model.js";
import type { MainFailure } from "./MainFailure.errors.js";

const $I = $DesktopId.create("main/lib/MetadataProcess.service");

/**
 * Metadata child process with the legacy cap, stderr policy and tree-kill behavior.
 *
 * **Example** (Read the metadata process contract)
 *
 * ```ts
 * import { MetadataProcess } from "./MetadataProcess.service.js";
 * void MetadataProcess;
 * ```
 *
 * @category services
 * @since 0.0.0
 */
export class MetadataProcess extends Context.Service<
  MetadataProcess,
  {
    readonly runRaw: (
      executable: string,
      args: readonly string[],
      signal?: AbortSignal
    ) => Effect.Effect<string, LegacyOwnerRejection>;
    readonly run: (
      executable: string,
      args: readonly string[],
      signal?: AbortSignal
    ) => Effect.Effect<string, MainFailure>;
  }
>()($I`MetadataProcess`) {}
