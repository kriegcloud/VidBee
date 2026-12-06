import { LiteralKit } from "@vidbee/schema/LiteralKit";
import { dual } from "effect/Function";

/**
 * Default estimated height for a download task virtual row.
 *
 * **Example** (Task row estimate)
 *
 * ```ts
 * import { downloadHistoryTaskRowEstimatePx } from "./DownloadHistoryVirtualListPresentation.model.js"
 * downloadHistoryTaskRowEstimatePx // => 96
 * ```
 *
 * @category models
 * @since 0.0.0
 */
export const downloadHistoryTaskRowEstimatePx = 96 as const;

/**
 * Default estimated height for a playlist header virtual row.
 *
 * **Example** (Playlist row estimate)
 *
 * ```ts
 * import { downloadHistoryPlaylistRowEstimatePx } from "./DownloadHistoryVirtualListPresentation.model.js"
 * downloadHistoryPlaylistRowEstimatePx // => 56
 * ```
 *
 * @category models
 * @since 0.0.0
 */
export const downloadHistoryPlaylistRowEstimatePx = 56 as const;

/**
 * Default estimated height for a nested task row.
 *
 * **Example** (Nested row estimate)
 *
 * ```ts
 * import { downloadHistoryNestedTaskRowEstimatePx } from "./DownloadHistoryVirtualListPresentation.model.js"
 * downloadHistoryNestedTaskRowEstimatePx // => 72
 * ```
 *
 * @category models
 * @since 0.0.0
 */
export const downloadHistoryNestedTaskRowEstimatePx = 72 as const;

/**
 * Virtual list overscan window.
 *
 * **Example** (Overscan count)
 *
 * ```ts
 * import { downloadHistoryVirtualOverscan } from "./DownloadHistoryVirtualListPresentation.model.js"
 * downloadHistoryVirtualOverscan // => 8
 * ```
 *
 * @category models
 * @since 0.0.0
 */
export const downloadHistoryVirtualOverscan = 8 as const;

/**
 * Default estimated height for a post header nested in a group (title line plus thumbnail strip).
 *
 * **Example** (Post row estimate)
 *
 * ```ts
 * import { downloadHistoryPostRowEstimatePx } from "./DownloadHistoryVirtualListPresentation.model.js"
 * downloadHistoryPostRowEstimatePx // => 84
 * ```
 *
 * @category models
 * @since 0.0.0
 */
export const downloadHistoryPostRowEstimatePx = 84 as const;

const listRowKind = LiteralKit(["playlist", "post", "task"]);
type ListRowKind = typeof listRowKind.Type;

const estimateDownloadHistoryRowSizeBody = (kind: ListRowKind | undefined, depth: number): number => {
  if (kind === "playlist") {
    return downloadHistoryPlaylistRowEstimatePx;
  }
  if (kind === "post") {
    return downloadHistoryPostRowEstimatePx;
  }
  if (depth > 0) {
    return downloadHistoryNestedTaskRowEstimatePx;
  }
  return downloadHistoryTaskRowEstimatePx;
};

/**
 * Estimate a virtual row height before measurement.
 *
 * **Example** (Playlist header row)
 *
 * ```ts
 * import { estimateDownloadHistoryRowSize } from "./DownloadHistoryVirtualListPresentation.model.js"
 * estimateDownloadHistoryRowSize("playlist", 0) // => 56
 * ```
 *
 * @category utilities
 * @since 0.0.0
 */
export const estimateDownloadHistoryRowSize: {
  (kind: ListRowKind | undefined, depth: number): number;
  (depth: number): (kind: ListRowKind | undefined) => number;
} = dual(2, estimateDownloadHistoryRowSizeBody);
