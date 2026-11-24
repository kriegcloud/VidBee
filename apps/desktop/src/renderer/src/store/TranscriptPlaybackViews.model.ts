/**
 * Karaoke segment row used by the playback cue store.
 *
 * @category models
 * @since 0.0.0
 */
export interface TranscriptSegmentView {
  readonly confidence: number | null;
  readonly endMs: number;
  readonly id: string;
  readonly sortIndex: number;
  readonly speakerId: string | null;
  readonly startMs: number;
  readonly text: string;
  readonly words?: ReadonlyArray<{
    readonly endMs: number;
    readonly startMs: number;
    readonly text: string;
  }>;
}

/**
 * Minimal transcript detail snapshot consumed by playback cue sync.
 *
 * @category models
 * @since 0.0.0
 */
export interface TranscriptPlaybackSnapshotView {
  readonly bodyStale?: boolean;
  readonly downloadTaskId: string;
  readonly record: {
    readonly id: string;
    readonly language?: string | null;
    readonly segments?: ReadonlyArray<TranscriptSegmentView>;
    readonly segmentsLoaded?: boolean;
    readonly sourceKind?: "asr" | "captions";
    readonly updatedAt?: number;
  } | null;
  readonly sourceKind?: "asr" | "captions" | null;
}
