import { $DesktopId } from "@vidbee/identity/packages";
import * as Context from "effect/Context";
import type { procedureDependencies, streamDependencies } from "../../shared/Downloads.rpc.js";

const $I = $DesktopId.create("main/ipc/DownloadsDelivery.service");

/**
 * Frozen download capability ledgers. Handlers bind through DownloadsStreams wiring in the layer.
 *
 * **Example** (Read the unary ledger)
 *
 * ```ts
 * import { DownloadsDelivery } from "./DownloadsDelivery.service.js";
 * void DownloadsDelivery;
 * ```
 *
 * @category services
 * @since 0.0.0
 */
export class DownloadsDelivery extends Context.Service<
  DownloadsDelivery,
  {
    readonly procedureDependencies: typeof procedureDependencies;
    readonly streamDependencies: typeof streamDependencies;
  }
>()($I`DownloadsDelivery`) {}
