import * as A from "effect/Array";
import { useCallback, useEffect, useRef, useState } from "react";
import {
  bumpDetailRequest,
  detailVersionMoved,
  mergeTranscriptDetail,
  takeDetailResponse,
  transcriptBodyKey,
} from "../lib/transcript-detail-merge.js";
import { toPartialSegmentViews } from "../lib/transcript-stream.js";
import { isInProgressTranscript, isListedTranscript } from "../store/Transcript.atoms.js";
import type { PartialTranscriptRow } from "../lib/transcript-stream.js";
import type { TranscriptSegmentView, TranscriptSnapshotView } from "../store/TranscriptLibrary.model.js";

type PartialObservation =
  | {
      readonly downloadTaskId?: string | undefined;
      readonly segments?: PartialTranscriptRow[] | undefined;
    }
  | null
  | undefined;

/** Observations and one-shot reads borrowed from the document. The viewport has no RPC or playback owner of its own.
 *
 * @category models
 * @since 0.0.0
 */
export interface TranscriptViewportPorts {
  readonly onPartial: (receive: (partial: PartialObservation) => void) => () => void;
  readonly onUpdated: (receive: (snapshot: TranscriptSnapshotView | null | undefined) => void) => () => void;
  readonly readDetail: (downloadId: string) => Promise<TranscriptSnapshotView>;
  readonly readPartials: (downloadId: string) => Promise<PartialTranscriptRow[]>;
}

const emptySegments: TranscriptSegmentView[] = [];

/** Keep the body for the open transcript and apply updates according to their individual freshness rules.
 *
 * **Example** (Bind the viewport to a route and document)
 *
 * ```ts
 * import { useTranscriptViewport } from "./use-transcript-viewport.js"
 * export const useViewport = useTranscriptViewport
 * ```
 *
 * @category utilities
 * @since 0.0.0
 */
export const useTranscriptViewport = ({
  downloadId,
  ports,
  refresh,
  upsert,
  onRemoved,
  playbackDownloadId,
  seedCues,
}: {
  readonly downloadId: string;
  readonly ports: TranscriptViewportPorts;
  readonly refresh: () => Promise<TranscriptSnapshotView>;
  readonly upsert: (snapshot: TranscriptSnapshotView) => void;
  readonly onRemoved: () => void;
  readonly playbackDownloadId: string | undefined;
  readonly seedCues: (snapshot: TranscriptSnapshotView) => void;
}) => {
  const detailRequestRef = useRef(0);
  const detailExpectRef = useRef<{ identity: string | null; updatedAt: number }>({ identity: null, updatedAt: 0 });
  const hadListedTranscript = useRef(false);
  // The page stays mounted when it moves on to another download.
  const shownDownloadRef = useRef(downloadId);
  shownDownloadRef.current = downloadId;
  const [snapshot, setSnapshot] = useState<TranscriptSnapshotView | null>(null);
  const [holdingAsrIdle, setHolding] = useState(false);
  const [partials, setPartials] = useState<TranscriptSegmentView[]>(emptySegments);
  const invalidateDetail = useCallback(() => {
    detailRequestRef.current = bumpDetailRequest(detailRequestRef.current);
  }, []);

  const setHoldingAsrIdle = useCallback(
    (holding: boolean) => {
      if (shownDownloadRef.current === downloadId) setHolding(holding);
    },
    [downloadId]
  );

  // The answer to an action on the previous download still belongs in the list, but not on this page.
  const applyLoaded = useCallback(
    (next: TranscriptSnapshotView) => {
      if (shownDownloadRef.current === downloadId) {
        invalidateDetail();
        setSnapshot((current) => mergeTranscriptDetail(current, next));
      }
      upsert(next);
    },
    [downloadId, invalidateDetail, upsert]
  );

  useEffect(() => {
    let active = true;
    hadListedTranscript.current = false;
    setHolding(false);
    setSnapshot(null);
    // The lines of the previous download must not stand on the page of this one.
    setPartials(emptySegments);
    void refresh()
      .then((next) => {
        if (!active) return;
        if (isListedTranscript(next.listState)) hadListedTranscript.current = true;
        applyLoaded(next);
      })
      .catch(() => undefined);
    const offUpdated = ports.onUpdated((next) => {
      if (next?.downloadTaskId !== downloadId) return;
      if (isListedTranscript(next.listState)) hadListedTranscript.current = true;
      setSnapshot((current) => {
        if (detailVersionMoved(current, next)) invalidateDetail();
        return mergeTranscriptDetail(current, next);
      });
      upsert(next);
      if (hadListedTranscript.current && next.listState === "none") onRemoved();
    });
    const offPartial = ports.onPartial((payload) => {
      if (payload?.downloadTaskId !== downloadId || payload.segments == null) return;
      setPartials(toPartialSegmentViews(payload.segments));
    });
    return () => {
      active = false;
      invalidateDetail();
      offUpdated();
      offPartial();
    };
  }, [applyLoaded, downloadId, invalidateDetail, onRemoved, ports, refresh, upsert]);

  const detailFetchKey =
    snapshot?.record == null
      ? ""
      : A.join(
          [
            snapshot.record.id,
            snapshot.record.sourceKind ?? "",
            snapshot.record.language ?? "",
            String(snapshot.record.updatedAt ?? 0),
            snapshot.record.segmentsLoaded === true ? "1" : "0",
            snapshot.bodyStale === true ? "1" : "0",
            String(snapshot.bodyUpdatedAt ?? ""),
            snapshot.sourceKind ?? "",
          ],
          "|"
        );
  const needsDetailBody =
    snapshot?.record != null && (snapshot.record.segmentsLoaded !== true || snapshot.bodyStale === true);
  detailExpectRef.current = {
    identity: transcriptBodyKey(snapshot),
    updatedAt: snapshot?.record?.updatedAt ?? 0,
  };

  useEffect(() => {
    if (!needsDetailBody || detailFetchKey === "") return;
    const requestId = bumpDetailRequest(detailRequestRef.current);
    detailRequestRef.current = requestId;
    const expected = detailExpectRef.current;
    let cancelled = false;
    void ports
      .readDetail(downloadId)
      .then((next) => {
        if (cancelled) return;
        let applied = false;
        setSnapshot((current) => {
          const taken = takeDetailResponse(detailRequestRef.current, requestId, current, next, expected);
          applied = !taken.stale;
          return taken.stale ? current : taken.snapshot;
        });
        if (applied) upsert(next);
      })
      .catch(() => {
        // Keep the displayed body. The next list revision starts another read.
      });
    return () => {
      cancelled = true;
      invalidateDetail();
    };
  }, [detailFetchKey, downloadId, invalidateDetail, needsDetailBody, ports, upsert]);

  useEffect(() => {
    if (playbackDownloadId === downloadId && snapshot !== null && snapshot.bodyStale !== true) seedCues(snapshot);
  }, [downloadId, playbackDownloadId, seedCues, snapshot]);

  const listState = snapshot?.listState;
  useEffect(() => {
    if (listState === undefined || !isInProgressTranscript(listState)) return;
    let active = true;
    void ports.readPartials(downloadId).then((rows) => {
      if (active) setPartials(toPartialSegmentViews(rows));
    });
    return () => {
      active = false;
    };
  }, [downloadId, listState, ports]);

  return { snapshot, partials, holdingAsrIdle, setHoldingAsrIdle, invalidateDetail, applyLoaded };
};
