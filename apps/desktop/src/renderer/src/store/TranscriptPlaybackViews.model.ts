import { LiteralKit } from "@vidbee/schema/LiteralKit";
import * as S from "effect/Schema";

const SourceKind = LiteralKit(["asr", "captions"]);
const Word = S.Struct({ endMs: S.Finite, startMs: S.Finite, text: S.String });
const Segment = S.Struct({
  confidence: S.NullOr(S.Finite),
  endMs: S.Finite,
  id: S.String,
  sortIndex: S.Finite,
  speakerId: S.NullOr(S.String),
  startMs: S.Finite,
  text: S.String,
  words: Word.pipe(S.Array, S.optionalKey),
});
const Snapshot = S.Struct({
  bodyStale: S.optionalKey(S.Boolean),
  downloadTaskId: S.String,
  record: S.NullOr(
    S.Struct({
      id: S.String,
      language: S.String.pipe(S.NullOr, S.optionalKey),
      segments: Segment.pipe(S.Array, S.optionalKey),
      segmentsLoaded: S.optionalKey(S.Boolean),
      sourceKind: S.optionalKey(SourceKind),
      updatedAt: S.optionalKey(S.Finite),
    })
  ),
  sourceKind: SourceKind.pipe(S.NullOr, S.optionalKey),
});

/**
 * Karaoke segment row used by the playback cue store.
 *
 * @category models
 * @since 0.0.0
 */
export type TranscriptSegmentView = typeof Segment.Type;

/**
 * Schema for a karaoke segment, reused without decoding or copying cue state.
 *
 * **Example** (Segment schema)
 *
 * ```ts
 * import { TranscriptSegmentView } from "./TranscriptPlaybackViews.model.js"
 * TranscriptSegmentView.make({ id: "s", startMs: 0, endMs: 1, text: "hi", sortIndex: 0, confidence: null, speakerId: null })
 * ```
 *
 * @category schemas
 * @since 0.0.0
 */
export const TranscriptSegmentView = Segment;

/**
 * Minimal transcript detail snapshot consumed by playback cue sync.
 *
 * @category models
 * @since 0.0.0
 */
export type TranscriptPlaybackSnapshotView = typeof Snapshot.Type;
