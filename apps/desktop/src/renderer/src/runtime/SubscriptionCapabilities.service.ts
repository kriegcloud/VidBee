import { $DesktopId } from "@vidbee/identity/packages";
import * as Context from "effect/Context";
import type * as Effect from "effect/Effect";
import type * as HashMap from "effect/HashMap";
import type * as Stream from "effect/Stream";
import type { DesktopOperationError } from "../../../shared/DesktopOperation.errors.js";
import type { DownloadStatus } from "../../../shared/types/Desktop.model.js";

const $I = $DesktopId.create("renderer/src/runtime/SubscriptionCapabilities.service");

/** Borrowed browser-safe operations available at both subscription dialog mounts.
 * The provider supplies existing filesystem, clipboard, image and download/history owners.
 * Download records carry structural statuses; history caching belongs to each items mount.
 * Clipboard absence stays explicit so the UI preserves its existing availability guard before logging/calling.
 *
 * **Example** (Request a directory without importing main)
 * ```ts
 * import { SubscriptionCapabilities } from "./SubscriptionCapabilities.service.js"
 * export const selected = SubscriptionCapabilities.use(capabilities => capabilities.selectDirectory)
 * ```
 * @category services
 * @since 0.0.0
 */
export class SubscriptionCapabilities extends Context.Service<
  SubscriptionCapabilities,
  {
    readonly selectDirectory: Effect.Effect<string | null, DesktopOperationError>;
    readonly openExternal: (url: string) => Effect.Effect<void, DesktopOperationError>;
    readonly writeClipboard: ((text: string) => Effect.Effect<void, DesktopOperationError>) | undefined;
    readonly resolveImage: (url: string) => Effect.Effect<string | undefined, DesktopOperationError>;
    readonly downloads: Stream.Stream<HashMap.HashMap<string, DownloadStatus>, DesktopOperationError>;
    readonly historyStatus: (id: string) => Effect.Effect<DownloadStatus | null, DesktopOperationError>;
  }
>()($I`SubscriptionCapabilities`) {}
