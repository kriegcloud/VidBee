import { $DesktopId } from "@vidbee/identity/packages";
import * as Context from "effect/Context";

const $I = $DesktopId.create("main/lib/MetadataProcessHost.service");

/**
 * Native metadata child-process runner supplied by the legacy entry (runYtDlpMetadataCommand wiring).
 *
 * **Example** (Read the metadata process host contract)
 *
 * ```ts
 * import { MetadataProcessHost } from "./MetadataProcessHost.service.js";
 * void MetadataProcessHost;
 * ```
 *
 * @category services
 * @since 0.0.0
 */
export class MetadataProcessHost extends Context.Service<
  MetadataProcessHost,
  {
    readonly run: (executable: string, args: readonly string[], signal?: AbortSignal) => Promise<string>;
  }
>()($I`MetadataProcessHost`) {}
