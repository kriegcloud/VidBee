import * as A from "effect/Array";
import { useEffect, useState } from "react";
import { nextRevealedLength, revealSegment, STREAM_TICK_MS, transcriptCharCount } from "../lib/transcript-stream.js";
import type { TranscriptSegmentView } from "../store/TranscriptLibrary.model.js";

/** Caption rows and the reveal state for the current worker segment.
 *
 * @category models
 * @since 0.0.0
 */
export interface StreamingTranscriptView {
  segments: TranscriptSegmentView[];
  streaming: boolean;
  streamingId: string | null;
}

/** Reveal the current caption at the existing browser tick rate.
 *
 * **Example** (Render incoming caption segments with explicit browser timing)
 *
 * ```ts
 * import { useStreamingTranscript } from "./use-streaming-transcript.js"
 * export const useReveal = (ports: Parameters<typeof useStreamingTranscript>[0]["ports"]) =>
 *   useStreamingTranscript({ segments: [], enabled: true, ports })
 * ```
 *
 * @category utilities
 * @since 0.0.0
 */
export const useStreamingTranscript = ({
  segments,
  enabled,
  ports,
}: {
  readonly segments: TranscriptSegmentView[];
  readonly enabled: boolean;
  readonly ports: {
    readonly prefersReducedMotion: () => boolean;
    readonly schedule: (tick: () => void, delay: number) => () => void;
  };
}): StreamingTranscriptView => {
  const last = segments[segments.length - 1] ?? null;
  const lastId = last?.id ?? null;
  const target = last !== null ? transcriptCharCount(last.text) : 0;
  const instant = !enabled || ports.prefersReducedMotion();
  const [activeId, setActiveId] = useState<string | null>(lastId);
  const [revealed, setRevealed] = useState(() => (instant ? target : 0));

  useEffect(() => {
    if (lastId === activeId) {
      return;
    }
    setActiveId(lastId);
    setRevealed(instant ? target : 0);
  }, [activeId, instant, lastId, target]);

  useEffect(() => {
    if (instant || lastId === null || lastId === "" || revealed >= target) {
      return;
    }
    return ports.schedule(() => {
      setRevealed((current) => nextRevealedLength(current, target));
    }, STREAM_TICK_MS);
  }, [instant, lastId, ports, revealed, target]);

  if (!enabled || last === null) {
    return { segments, streaming: false, streamingId: null };
  }

  const visibleChars = instant ? target : lastId === activeId ? revealed : 0;
  return {
    segments: A.append(segments.slice(0, -1), revealSegment(last, visibleChars)),
    streaming: visibleChars < target,
    streamingId: last.id,
  };
};
