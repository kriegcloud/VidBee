import * as A from "effect/Array";
import { dual } from "effect/Function";
import type { TranscriptSnapshotView } from "../store/TranscriptLibrary.model.js";

/** Result of applying a detail response that may already be stale.
 *
 * **Example** (A rejected detail response)
 *
 * ```ts
 * import type { TranscriptDetailTake } from "./transcript-detail-merge.js"
 * export const stale: TranscriptDetailTake = { stale: true }
 * ```
 *
 * @category models
 * @since 0.0.0
 */
export type TranscriptDetailTake = { stale: true } | { snapshot: TranscriptSnapshotView; stale: false };

/**
 * Identity of the transcript body on screen.
 * Source, language, and record id changes must not keep the previous text.
 *
 * @param snapshot Detail or list snapshot.
 * **Example** (Read the identity of an absent body)
 *
 * ```ts
 * import { transcriptBodyKey } from "./transcript-detail-merge.js"
 * transcriptBodyKey(null) // => null
 * ```
 *
 * @category utilities
 * @since 0.0.0
 */
export const transcriptBodyKey = (
  snapshot: Pick<TranscriptSnapshotView, "record" | "sourceKind"> | null | undefined
): string | null => {
  const record = snapshot?.record;
  if (record == null) {
    return null;
  }
  return A.join([record.id, record.sourceKind ?? "", record.language ?? "", snapshot?.sourceKind ?? ""], "\0");
};

/**
 * Drop caption text, speakers, and detail-only flags before a snapshot enters the library map.
 *
 * @param snapshot Full RPC snapshot or a list snapshot.
 * **Example** (Project the body to a compact row)
 *
 * ```ts
 * import { stripTranscriptMapSnapshot } from "./transcript-detail-merge.js"
 * export const compact = stripTranscriptMapSnapshot
 * ```
 *
 * @category utilities
 * @since 0.0.0
 */
export const stripTranscriptMapSnapshot = (snapshot: TranscriptSnapshotView): TranscriptSnapshotView => {
  const { bodyStale: _bodyStale, bodyUpdatedAt: _bodyUpdatedAt, sources: _sources, record, ...rest } = snapshot;
  if (record == null) {
    return { ...rest, record: null };
  }
  return {
    ...rest,
    record: {
      asrTier: record.asrTier,
      createdAt: record.createdAt,
      id: record.id,
      language: record.language,
      modelVersion: record.modelVersion,
      resultKind: record.resultKind,
      sourceKind: record.sourceKind,
      updatedAt: record.updatedAt,
    },
  };
};

/**
 * Advance the detail request token. A later response must carry the same token.
 *
 * @param current Token stored for the open transcript page.
 * **Example** (Advance the route request token)
 *
 * ```ts
 * import { bumpDetailRequest } from "./transcript-detail-merge.js"
 * bumpDetailRequest(4) // => 5
 * ```
 *
 * @category utilities
 * @since 0.0.0
 */
export const bumpDetailRequest = (current: number): number => current + 1;

/** List identity and revision a `getDetail` read was started for.
 *
 * **Example** (Capture a visible revision)
 *
 * ```ts
 * import type { DetailResponseExpect } from "./transcript-detail-merge.js"
 * export const expected: DetailResponseExpect = { identity: null, updatedAt: 0 }
 * ```
 *
 * @category models
 * @since 0.0.0
 */
export interface DetailResponseExpect {
  identity: string | null;
  updatedAt: number;
}

/**
 * True when a list event names another body or another stored revision.
 * A second event for the same revision must not drop `bodyStale` or the open read.
 *
 * @param previous Body currently on the page.
 * @param incoming List event or RPC snapshot.
 * **Example** (Detect changed body identity or revision)
 *
 * ```ts
 * import { detailVersionMoved } from "./transcript-detail-merge.js"
 * export const moved = detailVersionMoved
 * ```
 *
 * @category utilities
 * @since 0.0.0
 */
export const detailVersionMoved: {
  (previous: TranscriptSnapshotView | null, incoming: TranscriptSnapshotView): boolean;
  (incoming: TranscriptSnapshotView): (previous: TranscriptSnapshotView | null) => boolean;
} = dual(
  2,
  (previous: TranscriptSnapshotView | null, incoming: TranscriptSnapshotView) =>
    transcriptBodyKey(previous) !== transcriptBodyKey(incoming) ||
    (previous?.record?.updatedAt ?? 0) !== (incoming.record?.updatedAt ?? 0) ||
    Boolean(previous?.record) !== Boolean(incoming.record)
);

/**
 * True when a read-only detail body is the identity and revision that was requested.
 * Full RPC actions do not use this check; they commit their snapshot directly.
 *
 * @param incoming `getDetail` payload.
 * @param expected Token captured when that read started.
 * **Example** (Check a response against a captured revision)
 *
 * ```ts
 * import { detailResponseMatchesExpect } from "./transcript-detail-merge.js"
 * export const matches = detailResponseMatchesExpect
 * ```
 *
 * @category utilities
 * @since 0.0.0
 */
export const detailResponseMatchesExpect: {
  (incoming: TranscriptSnapshotView, expected: DetailResponseExpect): boolean;
  (expected: DetailResponseExpect): (incoming: TranscriptSnapshotView) => boolean;
} = dual(
  2,
  (incoming: TranscriptSnapshotView, expected: DetailResponseExpect) =>
    transcriptBodyKey(incoming) === expected.identity && (incoming.record?.updatedAt ?? 0) === expected.updatedAt
);

/**
 * Merge a list event or a full snapshot into the open transcript page.
 * A list event has no `segments` array. A full snapshot includes that array, even when empty.
 *
 * @param previous Body currently on the page.
 * @param incoming IPC event or RPC result.
 * **Example** (Apply a full reply or compact update)
 *
 * ```ts
 * import { mergeTranscriptDetail } from "./transcript-detail-merge.js"
 * export const merge = mergeTranscriptDetail
 * ```
 *
 * @category utilities
 * @since 0.0.0
 */
export const mergeTranscriptDetail: {
  (previous: TranscriptSnapshotView | null, incoming: TranscriptSnapshotView): TranscriptSnapshotView;
  (incoming: TranscriptSnapshotView): (previous: TranscriptSnapshotView | null) => TranscriptSnapshotView;
} = dual(2, (previous: TranscriptSnapshotView | null, incoming: TranscriptSnapshotView) => {
  const sources = incoming.sources === undefined ? previous?.sources : incoming.sources;
  if (incoming.record == null) {
    return { ...incoming, bodyStale: false, bodyUpdatedAt: undefined, record: null, sources };
  }
  if (A.isArray(incoming.record.segments)) {
    return {
      ...incoming,
      bodyStale: false,
      bodyUpdatedAt: incoming.record.updatedAt,
      record: { ...incoming.record, segmentsLoaded: true },
      sources,
    };
  }
  const sameBody = previous?.record != null && transcriptBodyKey(previous) === transcriptBodyKey(incoming);
  const bodyLoaded = Boolean(
    sameBody && previous?.record?.segmentsLoaded === true && A.isArray(previous.record.segments)
  );
  if (!bodyLoaded || previous?.record == null) {
    return {
      ...incoming,
      bodyStale: false,
      bodyUpdatedAt: undefined,
      record: {
        asrTier: incoming.record.asrTier,
        createdAt: incoming.record.createdAt,
        id: incoming.record.id,
        language: incoming.record.language,
        modelVersion: incoming.record.modelVersion,
        resultKind: incoming.record.resultKind,
        segments: [],
        segmentsLoaded: false,
        sourceKind: incoming.record.sourceKind,
        speakers: [],
        updatedAt: incoming.record.updatedAt,
      },
      sources,
    };
  }
  const bodyUpdatedAt = previous.bodyUpdatedAt ?? previous.record.updatedAt;
  return {
    ...incoming,
    bodyStale: previous.bodyStale === true || (incoming.record.updatedAt ?? 0) !== (bodyUpdatedAt ?? 0),
    bodyUpdatedAt,
    record: {
      ...incoming.record,
      segments: previous.record.segments,
      segmentsLoaded: true,
      speakers: previous.record.speakers,
    },
    sources,
  };
});

/**
 * Keep a `getDetail` body only when the request token, identity, and `updatedAt` still match.
 * A newer list revision already on the page also rejects the response.
 * Full RPC actions (import, source switch, edit, start, cancel) call `mergeTranscriptDetail` instead.
 *
 * @param currentRequest Token after later switches or full RPC commits.
 * @param responseRequest Token captured when this fetch started.
 * @param previous Body currently on the page.
 * @param incoming Full snapshot from `getDetail`.
 * @param expected Identity and revision this read was allowed to apply.
 * **Example** (Validate a pending detail reply)
 *
 * ```ts
 * import { takeDetailResponse } from "./transcript-detail-merge.js"
 * export const take = takeDetailResponse
 * ```
 *
 * @category utilities
 * @since 0.0.0
 */
export const takeDetailResponse: {
  (
    currentRequest: number,
    responseRequest: number,
    previous: TranscriptSnapshotView | null,
    incoming: TranscriptSnapshotView,
    expected: DetailResponseExpect
  ): TranscriptDetailTake;
  (
    responseRequest: number,
    previous: TranscriptSnapshotView | null,
    incoming: TranscriptSnapshotView,
    expected: DetailResponseExpect
  ): (currentRequest: number) => TranscriptDetailTake;
} = dual(
  5,
  (
    currentRequest: number,
    responseRequest: number,
    previous: TranscriptSnapshotView | null,
    incoming: TranscriptSnapshotView,
    expected: DetailResponseExpect
  ) => {
    if (currentRequest !== responseRequest || !detailResponseMatchesExpect(incoming, expected)) {
      return { stale: true };
    }
    if (
      previous?.record != null &&
      (transcriptBodyKey(previous) !== expected.identity || (previous.record.updatedAt ?? 0) !== expected.updatedAt)
    ) {
      return { stale: true };
    }
    return { snapshot: mergeTranscriptDetail(previous, incoming), stale: false };
  }
);
