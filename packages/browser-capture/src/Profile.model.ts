import * as OnlyFans from "@vidbee/downloader-core/onlyfans-profile";
import { dual } from "effect/Function";
import * as S from "effect/Schema";

export const ChatVideoAttachment = S.Struct({
  id: S.String.pipe(S.mutableKey),
  postId: S.String.pipe(S.mutableKey),
  state: OnlyFans.OnlyFansItemSchema.fields.state.pipe(S.mutableKey),
  durationSec: S.NullOr(S.Finite).pipe(S.mutableKey),
  previewPath: S.NullOr(S.String).pipe(S.mutableKey),
});
export type ChatVideoAttachment = typeof ChatVideoAttachment.Type;
export const MediaReference = S.Struct({
  item: OnlyFans.OnlyFansItemSchema.pipe(S.mutableKey),
  mediaUrl: S.NullOr(S.String).pipe(S.mutableKey),
});
export type MediaReference = typeof MediaReference.Type;
export const EnqueueResult = S.Struct({ count: S.Finite });
export const DownloadResult = S.Struct({ filePath: S.String, size: S.Finite });
// Transfer progress is a typed in-process calculation; this model is not a decoder
// for derived totals (which intentionally retain infinities and signed zero).
export const TransferProgress = S.Struct({ bytes: S.Finite, total: S.Finite });
export type TransferProgress = typeof TransferProgress.Type;

/**
 * When a healthy full map (one that completed without an error or rate limit) last saw each
 * item locked, in epoch milliseconds, keyed by item id. Kept in its own file beside the saved
 * map, because the saved map's item schema is a frozen contract. A download refreshes a locked
 * item unless its lock is recorded here and younger than `lockTrustMs`.
 */
export const LockProvenance = S.Struct({
  lockedAt: S.Record(S.String, S.Finite).pipe(S.mutableKey),
});
export type LockProvenance = typeof LockProvenance.Type;
/** How long a lock seen by a healthy full map is trusted without asking the site again. */
export const lockTrustMs = 24 * 60 * 60 * 1000;
/**
 * The provenance after a healthy full map: items the map saw locked are stamped `now`, items it
 * saw available lose their stamp, and items it did not see keep theirs.
 */
export const nextLockProvenance: {
  (
    items: ReadonlyArray<OnlyFans.OnlyFansItem>,
    seen: (id: string) => boolean,
    now: number
  ): (previous: LockProvenance) => LockProvenance;
  (
    previous: LockProvenance,
    items: ReadonlyArray<OnlyFans.OnlyFansItem>,
    seen: (id: string) => boolean,
    now: number
  ): LockProvenance;
} = dual(
  4,
  (
    previous: LockProvenance,
    items: ReadonlyArray<OnlyFans.OnlyFansItem>,
    seen: (id: string) => boolean,
    now: number
  ): LockProvenance => {
    const lockedAt: Record<string, number> = {};
    for (const item of items) {
      if (seen(item.id)) {
        if (item.state !== "available") lockedAt[item.id] = now;
        continue;
      }
      const stamp = previous.lockedAt[item.id];
      if (stamp !== undefined) lockedAt[item.id] = stamp;
    }
    return { lockedAt };
  }
);
/** Whether a full-map lock on `id` is recent enough to refuse a download without a refresh. */
export const trustedLock: {
  (id: string, now: number): (provenance: LockProvenance) => boolean;
  (provenance: LockProvenance, id: string, now: number): boolean;
} = dual(3, (provenance: LockProvenance, id: string, now: number): boolean => {
  const stamp = provenance.lockedAt[id];
  return stamp !== undefined && now - stamp >= 0 && now - stamp < lockTrustMs;
});
