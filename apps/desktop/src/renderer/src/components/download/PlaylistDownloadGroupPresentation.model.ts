import { LiteralKit } from "@vidbee/schema/LiteralKit";
import * as Arr from "effect/Array";
import { dual } from "effect/Function";

type DownloadRecordShape = {
  readonly id: string;
  readonly status?: string;
  readonly progress?: { readonly percent?: number | null } | null;
};

type DownloadLivePatch = {
  readonly progress?: { readonly percent?: number | null } | null;
};

const aggregatePlaylistGroupPercentBody = (
  records: readonly DownloadRecordShape[],
  patches: ReadonlyMap<string, DownloadLivePatch>,
  totalCount: number
): number => {
  const totalProgress = Arr.reduce(records, 0, (sum, record) => {
    if (record.status === "completed") {
      return sum + 1;
    }
    const patch = patches.get(record.id);
    const percent = patch?.progress?.percent ?? record.progress?.percent;
    if (percent !== undefined && percent !== null && percent > 0) {
      return sum + Math.min(percent, 100) / 100;
    }
    return sum;
  });
  return totalCount > 0 ? Math.min((totalProgress / totalCount) * 100, 100) : 0;
};

/**
 * Sum structural completion with live percents for a playlist header.
 *
 * **Example** (One completed of two)
 *
 * ```ts
 * import { aggregatePlaylistGroupPercent } from "./PlaylistDownloadGroupPresentation.model.js"
 * void aggregatePlaylistGroupPercent
 * ```
 *
 * @category utilities
 * @since 0.0.0
 */
export const aggregatePlaylistGroupPercent: {
  (
    records: readonly DownloadRecordShape[],
    patches: ReadonlyMap<string, DownloadLivePatch>,
    totalCount: number
  ): number;
  (
    patches: ReadonlyMap<string, DownloadLivePatch>,
    totalCount: number
  ): (records: readonly DownloadRecordShape[]) => number;
} = dual(3, aggregatePlaylistGroupPercentBody);

/**
 * Active statuses counted toward the playlist header progress chip.
 *
 * **Example** (Pending is active)
 *
 * ```ts
 * import { playlistGroupActiveStatuses } from "./PlaylistDownloadGroupPresentation.model.js"
 * playlistGroupActiveStatuses.includes("pending") // => true
 * ```
 *
 * @category models
 * @since 0.0.0
 */
export const PlaylistGroupActiveStatus = LiteralKit(["downloading", "processing", "pending"]);
/**
 * Literal values for {@link PlaylistGroupActiveStatus}.
 *
 * **Example** (Pending is active)
 *
 * ```ts
 * import { playlistGroupActiveStatuses } from "./PlaylistDownloadGroupPresentation.model.js"
 * playlistGroupActiveStatuses.includes("pending") // => true
 * ```
 *
 * @category models
 * @since 0.0.0
 */
export const playlistGroupActiveStatuses = PlaylistGroupActiveStatus.literals;

/**
 * Whether a record counts as actively downloading for the group header.
 *
 * **Example** (Downloading row)
 *
 * ```ts
 * import { playlistGroupRecordIsActive } from "./PlaylistDownloadGroupPresentation.model.js"
 * playlistGroupRecordIsActive("downloading") // => true
 * ```
 *
 * @category utilities
 * @since 0.0.0
 */
export const playlistGroupRecordIsActive = (status: string | undefined): boolean =>
  status !== undefined && Arr.some(playlistGroupActiveStatuses, (active) => active === status);
