import {
  applyPlaybackPositionWrite as applyPlaybackPositionWriteModel,
  clearPlaybackPosition,
  MIN_RESUME_SECONDS,
  PLAYBACK_POSITION_SAVE_INTERVAL_MS,
  readPlaybackPosition,
} from "@renderer/lib/TranscriptPlaybackPosition.model.js";
import { dual } from "effect/Function";
import * as S from "effect/Schema";
import { useCallback, useEffect, useMemo, useRef } from "react";
import { transcriptPlaybackPositionRuntime } from "./transcript-playback-position.runtime";

const applyPlaybackPositionWrite = (downloadId: string, currentTime: number, duration: number): void => {
  const runtime = transcriptPlaybackPositionRuntime();
  if (runtime === undefined) {
    return;
  }
  applyPlaybackPositionWriteModel(downloadId, currentTime, duration, runtime.nowMillis());
};

const PositionResultData = S.Struct({
  startAt: S.declare((value: unknown): value is number => typeof value === "number").pipe(S.mutableKey),
});
type PositionResultDataType = typeof PositionResultData.Type;
interface UseTranscriptPlaybackPositionResult extends PositionResultDataType {
  getStartAt: () => number;
  persistTime: (currentTime: number, duration: number) => void;
  restartPlayback: () => void;
}

/**
 * Remember playback progress for a transcript and expose the resume point.
 *
 * **Example** (Resume point)
 * ```ts
 * import { useTranscriptPlaybackPosition } from "@renderer/hooks/use-transcript-playback-position.js";
 * // useTranscriptPlaybackPosition("id", "/song.mp4").startAt
 * ```
 *
 * @category hooks
 * @since 0.0.0
 */
const useTranscriptPlaybackPositionImpl = (
  downloadId: string,
  mediaPath: string | null
): UseTranscriptPlaybackPositionResult => {
  const startAt = useMemo(() => readPlaybackPosition(downloadId) ?? 0, [downloadId]);
  const downloadIdRef = useRef(downloadId);
  const waitingForResumeRef = useRef(startAt >= MIN_RESUME_SECONDS);
  const latestRef = useRef({ duration: 0, time: startAt });
  const timerRef = useRef<number | null>(null);
  downloadIdRef.current = downloadId;

  /**
   * Write the latest clock immediately and cancel a pending throttled save.
   */
  const flush = useCallback((id: string, time: number, duration: number): void => {
    const runtime = transcriptPlaybackPositionRuntime();
    if (runtime !== undefined && timerRef.current !== null) {
      runtime.clearDeferred(timerRef.current);
      timerRef.current = null;
    }
    applyPlaybackPositionWrite(id, time, duration);
  }, []);

  /**
   * Return the clock the player should restore, including progress from this visit.
   */
  const getStartAt = useCallback((): number => latestRef.current.time, []);

  /**
   * Forget the stored resume point so the next visit starts at 0:00.
   */
  const restartPlayback = useCallback((): void => {
    waitingForResumeRef.current = false;
    latestRef.current = { duration: latestRef.current.duration, time: 0 };
    const runtime = transcriptPlaybackPositionRuntime();
    if (runtime !== undefined && timerRef.current !== null) {
      runtime.clearDeferred(timerRef.current);
      timerRef.current = null;
    }
    clearPlaybackPosition(downloadIdRef.current);
  }, []);

  /**
   * Record a player clock sample, ignoring the initial 0s before resume sticks.
   */
  const persistTime = useCallback((currentTime: number, duration: number): void => {
    if (waitingForResumeRef.current && currentTime < MIN_RESUME_SECONDS) {
      if (duration > 0) {
        latestRef.current = { duration, time: latestRef.current.time };
      }
      return;
    }
    if (currentTime < MIN_RESUME_SECONDS && latestRef.current.time >= MIN_RESUME_SECONDS) {
      return;
    }
    waitingForResumeRef.current = false;
    latestRef.current = { duration, time: currentTime };
    if (timerRef.current != null) {
      return;
    }
    const runtime = transcriptPlaybackPositionRuntime();
    if (runtime === undefined) {
      return;
    }
    applyPlaybackPositionWrite(downloadIdRef.current, currentTime, duration);
    timerRef.current = runtime.scheduleDeferred(() => {
      timerRef.current = null;
      const latest = latestRef.current;
      applyPlaybackPositionWrite(downloadIdRef.current, latest.time, latest.duration);
    }, PLAYBACK_POSITION_SAVE_INTERVAL_MS);
  }, []);

  useEffect(() => {
    waitingForResumeRef.current = startAt >= MIN_RESUME_SECONDS;
    latestRef.current = { duration: 0, time: startAt };
    return () => {
      const latest = latestRef.current;
      flush(downloadId, latest.time, latest.duration);
    };
  }, [downloadId, flush, startAt]);

  useEffect(() => {
    waitingForResumeRef.current = mediaPath != null && latestRef.current.time >= MIN_RESUME_SECONDS;
  }, [mediaPath]);

  useEffect(() => {
    /**
     * Flush when the window hides so leaving the transcript still remembers progress.
     */
    const onLeave = (): void => {
      const latest = latestRef.current;
      flush(downloadIdRef.current, latest.time, latest.duration);
    };
    const onVisibility = (): void => {
      if (document.visibilityState === "hidden") {
        onLeave();
      }
    };
    window.addEventListener("pagehide", onLeave);
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      window.removeEventListener("pagehide", onLeave);
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, [flush]);

  return { getStartAt, persistTime, restartPlayback, startAt };
};

/**
 * Remember playback progress for a transcript and expose the resume point.
 *
 * **Example** (Resume hook)
 *
 * ```ts
 * import { useTranscriptPlaybackPosition } from "./use-transcript-playback-position.js"
 * // useTranscriptPlaybackPosition("download-id", "/clip.mp4").startAt
 * ```
 *
 * @category hooks
 * @since 0.0.0
 */
export const useTranscriptPlaybackPosition: {
  (mediaPath: string | null): (downloadId: string) => UseTranscriptPlaybackPositionResult;
  (downloadId: string, mediaPath: string | null): UseTranscriptPlaybackPositionResult;
} = dual(2, useTranscriptPlaybackPositionImpl);
