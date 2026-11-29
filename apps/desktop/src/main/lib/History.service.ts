import { $DesktopId } from "@vidbee/identity/packages";
import * as Context from "effect/Context";
import type * as Effect from "effect/Effect";
import type { DownloadHistoryItem, DownloadHistoryItemInput } from "../../shared/Downloads.model.js";
import type { MainFailure } from "./MainFailure.errors.js";

const $I = $DesktopId.create("main/lib/History.service");

/**
 * History counts. Active stays zero, matching the current read.
 *
 * @category type-level
 * @since 0.0.0
 */
export interface HistoryCount {
  readonly active: number;
  readonly cancelled: number;
  readonly completed: number;
  readonly error: number;
  readonly total: number;
}
/**
 * Native history reads and removals. The URL predicate is separate from the list. No token argument is accepted.
 *
 * **Example** (Read the history contract)
 *
 * ```ts
 * import { History } from "./History.service.js"
 * void History
 * ```
 *
 * @category services
 * @since 0.0.0
 */
export class History extends Context.Service<
  History,
  {
    readonly getHistory: Effect.Effect<ReadonlyArray<DownloadHistoryItem>, MainFailure>;
    readonly getHistoryById: (id: string) => Effect.Effect<DownloadHistoryItem | undefined, MainFailure>;
    readonly addHistoryItem: (
      item: Pick<DownloadHistoryItemInput, "id" | "url" | "status">
    ) => Effect.Effect<void, MainFailure>;
    readonly removeHistoryItem: (id: string) => Effect.Effect<boolean, MainFailure>;
    readonly removeHistoryItems: (ids: ReadonlyArray<string>) => Effect.Effect<number, MainFailure>;
    readonly removeHistoryByPlaylistId: (playlistId: string) => Effect.Effect<number, MainFailure>;
    readonly clearHistory: Effect.Effect<void, MainFailure>;
    readonly getHistoryCount: Effect.Effect<HistoryCount, MainFailure>;
    readonly hasHistoryForUrl: (url: string) => Effect.Effect<boolean, MainFailure>;
  }
>()($I`History`) {}
