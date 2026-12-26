import * as A from "effect/Array";
import { dual } from "effect/Function";
import * as O from "effect/Option";
import * as S from "effect/Schema";
import * as Str from "effect/String";
import {
  applyTranscriptSnapshot as applyLibrarySnapshot,
  isInProgressTranscript as isInProgress,
  isListedTranscript as isListed,
  mergeTranscriptSnapshot as keepLatestTranscriptSnapshot,
  mergeTranscriptMaps as mergeLibrarySnapshots,
} from "../store/Transcript.atoms.js";
import { TranscriptListState } from "../store/TranscriptLibrary.model.js";
import type { TranscriptSegmentView } from "../store/TranscriptLibrary.model.js";

const isTranscriptListState = S.is(TranscriptListState);

const LIST_RANK: Record<string, number> = {
  running: 0,
  queued: 1,
  "retry-scheduled": 2,
  failed: 3,
};

/**
 * Return whether a snapshot belongs on the transcript library list.
 *
 * @param listState Compact status from the transcript snapshot.
 *
 * **Example** (Recognize an active row)
 *
 * ```ts
 * import { isListedTranscript } from "./transcript-library.js"
 * isListedTranscript("running") // => true
 * ```
 *
 * @category utilities
 * @since 0.0.0
 */
export const isListedTranscript = isListed;

/**
 * Return whether a snapshot is still queued or running.
 *
 * @param listState Compact status from the transcript snapshot.
 *
 * **Example** (Recognize completed work)
 *
 * ```ts
 * import { isInProgressTranscript } from "./transcript-library.js"
 * isInProgressTranscript("completed") // => false
 * ```
 *
 * @category utilities
 * @since 0.0.0
 */
export const isInProgressTranscript = isInProgress;

/**
 * Show the retry empty state when ASR failed, or when the user stopped a first
 * run before anything was committed. Cancelled-with-no-lines used to render a
 * blank captions pane.
 *
 * @param listState Compact status from the transcript snapshot.
 * @param hasRecord Whether a stored transcript still exists.
 * @param segmentCount Visible committed or partial lines.
 *
 * **Example** (Show retry after a failed item)
 *
 * ```ts
 * import { needsTranscriptRetry } from "./transcript-library.js"
 * needsTranscriptRetry("failed") // => true
 * ```
 *
 * @category utilities
 * @since 0.0.0
 */
export const needsTranscriptRetry: {
  (hasRecord?: boolean, segmentCount?: number): (listState: TranscriptListState) => boolean;
  (listState: TranscriptListState, hasRecord?: boolean, segmentCount?: number): boolean;
} = dual(
  (args) => typeof args[0] === "string",
  (listState: TranscriptListState, hasRecord?: boolean, segmentCount?: number): boolean =>
    listState === "failed" || (listState === "cancelled" && hasRecord !== true && (segmentCount ?? 0) === 0)
);

/**
 * Inputs used to pick on-screen transcript rows during ASR or speaker overlay.
 *
 * **Example** (Describe empty ASR state)
 *
 * ```ts
 * import type { TranscriptWorkspaceViewInput } from "./transcript-library.js"
 * export const view: TranscriptWorkspaceViewInput = { committed: [], partials: [], hasRecord: false, listState: "none", viewingCaptions: false }
 * ```
 *
 * @category models
 * @since 0.0.0
 */
export interface TranscriptWorkspaceViewInput {
  committed: TranscriptSegmentView[];
  hasRecord: boolean;
  listState: TranscriptListState;
  partials: TranscriptSegmentView[];
  rediarize?: boolean | undefined;
  viewingCaptions: boolean;
}

/**
 * Visible transcript rows plus ready/live flags for the workspace.
 *
 * **Example** (Describe a ready workspace)
 *
 * ```ts
 * import type { TranscriptWorkspaceView } from "./transcript-library.js"
 * export const view: TranscriptWorkspaceView = { ready: true, running: false, streamLive: false, segments: [] }
 * ```
 *
 * @category models
 * @since 0.0.0
 */
export interface TranscriptWorkspaceView {
  ready: boolean;
  running: boolean;
  segments: TranscriptSegmentView[];
  streamLive: boolean;
}

/**
 * Pick the on-screen transcript while ASR, captions, or a speaker overlay is active.
 *
 * Speaker overlay reuses the stored text. It must not switch the AI transcript to an
 * empty live stream, or prompt results that depend on that text disappear with it.
 * A captions-only speaker overlay must not look like an ASR run on the AI tab.
 * A failed or cancelled replacement run keeps the previous transcript ready for AI.
 *
 * @param input Stored rows, live partials, and the current source/task.
 *
 * **Example** (Read whether an empty workspace is ready)
 *
 * ```ts
 * import { resolveTranscriptWorkspaceView } from "./transcript-library.js"
 * resolveTranscriptWorkspaceView({ committed: [], partials: [], hasRecord: false, listState: "none", viewingCaptions: false }).ready // => false
 * ```
 *
 * @category utilities
 * @since 0.0.0
 */
export const resolveTranscriptWorkspaceView = (input: TranscriptWorkspaceViewInput): TranscriptWorkspaceView => {
  const pipelineRunning = isInProgressTranscript(input.listState);
  const captionOverlayOnAsr = pipelineRunning && input.rediarize === true && !input.viewingCaptions && !input.hasRecord;
  const running = pipelineRunning && !captionOverlayOnAsr;
  const relabelingSpeakers = running && input.rediarize === true;
  const streamLive = running && !input.viewingCaptions && !relabelingSpeakers;
  const segments = !streamLive && input.committed.length > 0 ? input.committed : input.partials;
  const ready =
    (!pipelineRunning && input.hasRecord && input.committed.length > 0) ||
    (input.viewingCaptions && input.hasRecord) ||
    (relabelingSpeakers && input.hasRecord) ||
    (input.listState === "completed" && (segments.length > 0 || input.hasRecord));
  return { ready, running, segments, streamLive };
};

/**
 * Start local ASR when the transcript page opens and no captions were imported.
 *
 * @param snapshot Compact status after `getForDownload` has tried caption import.
 *
 * **Example** (Start available local media)
 *
 * ```ts
 * import { shouldAutoStartAsr } from "./transcript-library.js"
 * shouldAutoStartAsr({ listState: "none", sourceFilePath: "/clip.mp4" }) // => true
 * ```
 *
 * @category utilities
 * @since 0.0.0
 */
export const shouldAutoStartAsr = (snapshot: {
  listState: TranscriptListState;
  sourceFilePath?: string | null | undefined;
}): boolean => snapshot.listState === "none" && snapshot.sourceFilePath != null && snapshot.sourceFilePath !== "";

/**
 * True when a loaded download has no transcript and no task that would make one.
 *
 * @param snapshot Compact transcript status, or null while it is still loading.
 *
 * **Example** (Report a download without a transcript)
 *
 * ```ts
 * import { hasNoTranscript } from "./transcript-library.js"
 * hasNoTranscript({ listState: "none", record: null }) // => true
 * ```
 *
 * @category utilities
 * @since 0.0.0
 */
export const hasNoTranscript = (
  snapshot: { readonly listState: TranscriptListState; readonly record?: object | null | undefined } | null
): boolean => snapshot !== null && snapshot.listState === "none" && snapshot.record == null;

/**
 * True when local ASR is already queued or running, not a captions speaker overlay.
 *
 * @param snapshot Compact transcript status for the open download.
 *
 * **Example** (Ignore speaker relabeling)
 *
 * ```ts
 * import { isAsrTaskInFlight } from "./transcript-library.js"
 * isAsrTaskInFlight({ listState: "running", rediarize: true }) // => false
 * ```
 *
 * @category utilities
 * @since 0.0.0
 */
export const isAsrTaskInFlight = (snapshot: {
  listState?: TranscriptListState | null | undefined;
  rediarize?: boolean | undefined;
}): boolean => isInProgressTranscript(snapshot.listState ?? "none") && snapshot.rediarize !== true;

/**
 * Show the idle AI-transcript empty state until the user starts local ASR.
 *
 * @param input Visible source and workspace flags after switching to ASR.
 *
 * **Example** (Offer a first ASR run)
 *
 * ```ts
 * import { shouldOfferAsrStart } from "./transcript-library.js"
 * shouldOfferAsrStart({ selectedSourceKind: "asr", failed: false, noSpeech: false, ready: false, running: false }) // => true
 * ```
 *
 * @category utilities
 * @since 0.0.0
 */
export const shouldOfferAsrStart = (input: {
  failed: boolean;
  noSpeech: boolean;
  ready: boolean;
  running: boolean;
  selectedSourceKind: "asr" | "captions" | null;
}): boolean => input.selectedSourceKind === "asr" && !input.failed && !input.noSpeech && !input.ready && !input.running;

/**
 * Build a one-line preview from transcript segments.
 *
 * @param segments Ordered transcript segments.
 * @param maxLength Maximum preview length, not including the ellipsis.
 * @returns Joined preview text, or an empty string when nothing is ready.
 *
 * **Example** (Trim a caption preview)
 *
 * ```ts
 * import { previewTranscriptText } from "./transcript-library.js"
 * previewTranscriptText([{ text: " caption " }]) // => "caption"
 * ```
 *
 * @category utilities
 * @since 0.0.0
 */
export const previewTranscriptText: {
  (maxLength?: number): (segments: Pick<TranscriptSegmentView, "text">[]) => string;
  (segments: Pick<TranscriptSegmentView, "text">[], maxLength?: number): string;
} = dual(
  (args) => A.isArray(args[0]),
  (segments: Pick<TranscriptSegmentView, "text">[], maxLength = 140): string => {
    const texts = A.map(segments, (segment) => Str.trim(segment.text));
    const joined = A.join(
      A.filter(texts, (text) => text !== ""),
      " "
    );
    if (joined === "") {
      return "";
    }
    if (joined.length <= maxLength) {
      return joined;
    }
    return `${Str.trimEnd(Str.slice(0, Math.max(1, maxLength - 1))(joined))}…`;
  }
);

/**
 * Pick the i18n key for in-page progress copy on the transcript workspace.
 *
 * @param listState Compact status from the transcript snapshot.
 * @param stage Live transcription stage, if the task is active.
 * @param hasTranscript Whether ASR text has already started streaming.
 * @returns A translation key under `transcript.*`.
 *
 * **Example** (Label queued work)
 *
 * ```ts
 * import { transcriptProgressLabelKey } from "./transcript-library.js"
 * transcriptProgressLabelKey("queued") // => "transcript.library.queued"
 * ```
 *
 * @category utilities
 * @since 0.0.0
 */
export const transcriptProgressLabelKey: {
  (listState?: TranscriptListState | null, stage?: string | null, hasTranscript?: boolean): string;
  (stage?: string | null, hasTranscript?: boolean): (listState?: TranscriptListState | null) => string;
} = dual(
  (args) => args.length > 2 || (typeof args[1] !== "boolean" && (args[0] == null || isTranscriptListState(args[0]))),
  (listState?: TranscriptListState | null, stage?: string | null, hasTranscript?: boolean): string => {
    if (listState === "queued") {
      return "transcript.library.queued";
    }
    if (listState === "retry-scheduled") {
      return "transcript.library.retrySoon";
    }
    if (stage === "preparing-models" && hasTranscript === true) {
      return "transcript.preparingSpeakerModels";
    }
    if (stage === "preparing-models") {
      return "transcript.modelsPreparing";
    }
    if (stage == null || stage === "" || stage === "preparing-audio") {
      return "transcript.preparingAudio";
    }
    if (stage === "detecting-speech") {
      return "transcript.detectingSpeech";
    }
    if (stage === "diarizing") {
      return "transcript.identifyingSpeakers";
    }
    return "transcript.transcribing";
  }
);

/**
 *
 * **Example** (Describe an active recognition stage)
 *
 * ```ts
 * import type { TranscriptThinkingStep } from "./transcript-library.js"
 * export const step: TranscriptThinkingStep = { id: "recognizing", status: "active", labelKey: "transcript.transcribing" }
 * ```
 *
 * @category models
 * @since 0.0.0
 */
export interface TranscriptThinkingStep {
  id: string;
  labelKey: string;
  status: "active" | "complete";
}

/**
 * Format a running duration for thinking-step labels.
 *
 * @param ms Elapsed milliseconds.
 *
 * **Example** (Display a short elapsed time)
 *
 * ```ts
 * import { formatElapsedClock } from "./transcript-library.js"
 * formatElapsedClock(2000) // => "2s"
 * ```
 *
 * @category utilities
 * @since 0.0.0
 */
export const formatElapsedClock = (ms: number): string => {
  const totalSec = Math.max(0, Math.floor(ms / 1000));
  const hours = Math.floor(totalSec / 3600);
  const minutes = Math.floor((totalSec % 3600) / 60);
  const seconds = totalSec % 60;
  if (hours > 0) {
    return `${hours}:${Str.padStart(2, "0")(String(minutes))}:${Str.padStart(2, "0")(String(seconds))}`;
  }
  if (minutes > 0) {
    return `${minutes}:${Str.padStart(2, "0")(String(seconds))}`;
  }
  return `${seconds}s`;
};

/**
 * Map a worker stage onto the user-facing thinking-step sequence.
 * Model downloads stay visible; after ASR they are labeled as speaker models.
 *
 * @param stage Raw worker stage.
 * @param previous User-facing stages already shown.
 *
 * **Example** (Show the default preparation step)
 *
 * ```ts
 * import { toUserFacingTranscriptStage } from "./transcript-library.js"
 * toUserFacingTranscriptStage(null) // => "preparing-audio"
 * ```
 *
 * @category utilities
 * @since 0.0.0
 */
export const toUserFacingTranscriptStage: {
  (previous?: readonly string[]): (stage: string | null | undefined) => string;
  (stage: string | null | undefined, previous?: readonly string[]): string;
} = dual(
  (args) => !A.isArray(args[0]),
  (stage: string | null | undefined, previous: readonly string[] = []): string => {
    const trimmed = Str.trim(stage ?? "");
    const raw = trimmed === "" ? "preparing-audio" : trimmed;
    if (raw === "queued" || raw === "retry-scheduled") {
      return raw;
    }
    const transcribed = A.contains(previous, "recognizing");
    if (raw === "preparing-models") {
      return transcribed ? "preparing-speaker-models" : "preparing-models";
    }
    if (raw === "committing") {
      if (A.contains(previous, "diarizing") || transcribed) {
        return "diarizing";
      }
      return "recognizing";
    }
    return raw;
  }
);

/**
 * i18n key for one user-facing thinking step.
 *
 * @param stage User-facing stage id.
 */
const thinkingStepLabelKey = (stage: string): string => {
  if (stage === "queued") {
    return "transcript.library.queued";
  }
  if (stage === "retry-scheduled") {
    return "transcript.library.retrySoon";
  }
  if (stage === "preparing-speaker-models") {
    return "transcript.preparingSpeakerModels";
  }
  return transcriptProgressLabelKey("running", stage);
};

/**
 *
 * **Example** (Read the time an active step began)
 *
 * ```ts
 * import type { TimedThinkingStep } from "./transcript-library.js"
 * export const startedAt: TimedThinkingStep["startedAt"] = 0
 * ```
 *
 * @category models
 * @since 0.0.0
 */
export interface TimedThinkingStep extends TranscriptThinkingStep {
  endedAt: number;
  startedAt: number;
}

/**
 * Collapse persisted worker timings into user-facing thinking steps.
 *
 * @param history Raw stage timings from the host.
 * @param now Current wall clock for the active step.
 *
 * **Example** (Show a provisional stage)
 *
 * ```ts
 * import { collapseTimedStages } from "./transcript-library.js"
 * collapseTimedStages([], 10)[0]?.labelKey // => "transcript.preparingAudio"
 * ```
 *
 * @category utilities
 * @since 0.0.0
 */
export const collapseTimedStages: {
  (now: number): (history: Array<{ stage: string; startedAt: number }>) => TimedThinkingStep[];
  (history: Array<{ stage: string; startedAt: number }>, now: number): TimedThinkingStep[];
} = dual(2, (history: Array<{ stage: string; startedAt: number }>, now: number): TimedThinkingStep[] => {
  const groups: Array<{ stage: string; startedAt: number }> = [];
  for (const item of history.length > 0 ? history : [{ stage: "preparing-audio", startedAt: now }]) {
    const next = toUserFacingTranscriptStage(
      item.stage,
      A.map(groups, (group) => group.stage)
    );
    if (O.getOrUndefined(A.last(groups))?.stage === next) {
      continue;
    }
    groups[groups.length] = { stage: next, startedAt: item.startedAt };
  }
  return A.map(
    groups,
    (group, index): TimedThinkingStep => ({
      endedAt: groups[index + 1]?.startedAt ?? now,
      id: `${group.stage}-${index}`,
      labelKey: thinkingStepLabelKey(group.stage),
      startedAt: group.startedAt,
      status: index === groups.length - 1 ? "active" : "complete",
    })
  );
});

/**
 * Turn the live ASR stage history into ThinkingSteps rows.
 *
 * @param stages Worker stages observed in order.
 *
 * **Example** (Render recognition steps)
 *
 * ```ts
 * import { transcriptThinkingSteps } from "./transcript-library.js"
 * transcriptThinkingSteps(["recognizing"])[0]?.labelKey // => "transcript.transcribing"
 * ```
 *
 * @category utilities
 * @since 0.0.0
 */
export const transcriptThinkingSteps = (stages: string[]): TranscriptThinkingStep[] =>
  A.map(
    collapseTimedStages(
      A.map(stages, (stage, index) => ({ stage, startedAt: index })),
      stages.length
    ),
    ({ id, labelKey, status }) => ({ id, labelKey, status })
  );

/**
 * Pick the i18n key for a library row's status label.
 *
 * @param listState Compact status from the transcript snapshot.
 * @param sourceKind Caption vs ASR origin, when the row is complete.
 * @returns A translation key under `transcript.*`.
 *
 * **Example** (Label a ready caption track)
 *
 * ```ts
 * import { transcriptLibraryStatusKey } from "./transcript-library.js"
 * transcriptLibraryStatusKey("completed", "captions") // => "transcript.sourceCaptions"
 * ```
 *
 * @category utilities
 * @since 0.0.0
 */
export const transcriptLibraryStatusKey: {
  (sourceKind?: "asr" | "captions" | null): (listState: TranscriptListState) => string;
  (listState: TranscriptListState, sourceKind?: "asr" | "captions" | null): string;
} = dual(
  (args) =>
    args.length > 1 || (args.length === 1 && !(args[0] === "asr" || args[0] === "captions" || args[0] === null)),
  (listState: TranscriptListState, sourceKind?: "asr" | "captions" | null): string => {
    if (listState === "running") {
      return "transcript.library.processing";
    }
    if (listState === "queued") {
      return "transcript.library.queued";
    }
    if (listState === "retry-scheduled") {
      return "transcript.library.retrySoon";
    }
    if (listState === "completed") {
      return sourceKind === "captions" ? "transcript.sourceCaptions" : "transcript.ready";
    }
    if (listState === "no-speech") {
      return "transcript.noSpeech";
    }
    if (listState === "failed") {
      return "transcript.error";
    }
    if (listState === "cancelled") {
      return "transcript.library.cancelled";
    }
    return "transcript.title";
  }
);

/**
 *
 * **Example** (Describe a sortable row)
 *
 * ```ts
 * import type { TranscriptLibrarySortItem } from "./transcript-library.js"
 * export const row: TranscriptLibrarySortItem = { listState: "running", recency: 0 }
 * ```
 *
 * @category models
 * @since 0.0.0
 */
export interface TranscriptLibrarySortItem {
  listState: TranscriptListState;
  recency: number;
}

/**
 * Sort library rows: active work first, then newest first.
 *
 * @param items Rows with a list state and recency timestamp.
 * @returns A new sorted array.
 *
 * **Example** (Sort an empty library)
 *
 * ```ts
 * import { sortTranscriptLibraryItems } from "./transcript-library.js"
 * sortTranscriptLibraryItems([]) // => []
 * ```
 *
 * @category utilities
 * @since 0.0.0
 */
export const sortTranscriptLibraryItems = <T extends TranscriptLibrarySortItem>(items: T[]): T[] =>
  A.sort(items, (left: T, right: T) => {
    const rankDelta = (LIST_RANK[left.listState] ?? 8) - (LIST_RANK[right.listState] ?? 8);
    if (rankDelta !== 0) {
      return rankDelta < 0 ? -1 : 1;
    }
    const recencyDelta = right.recency - left.recency;
    return recencyDelta < 0 ? -1 : recencyDelta > 0 ? 1 : 0;
  });

/**
 *
 * **Example** (Reuse the library snapshot merge)
 *
 * ```ts
 * import { mergeTranscriptSnapshot } from "./transcript-library.js"
 * export const merge = mergeTranscriptSnapshot
 * ```
 *
 * @category utilities
 * @since 0.0.0
 */
export const mergeTranscriptSnapshot = keepLatestTranscriptSnapshot;
/**
 *
 * **Example** (Reuse the library registry update)
 *
 * ```ts
 * import { applyTranscriptSnapshot } from "./transcript-library.js"
 * export const apply = applyTranscriptSnapshot
 * ```
 *
 * @category utilities
 * @since 0.0.0
 */
export const applyTranscriptSnapshot = applyLibrarySnapshot;
/**
 *
 * **Example** (Reuse the library map merge)
 *
 * ```ts
 * import { mergeTranscriptMaps } from "./transcript-library.js"
 * export const merge = mergeTranscriptMaps
 * ```
 *
 * @category utilities
 * @since 0.0.0
 */
export const mergeTranscriptMaps = mergeLibrarySnapshots;

/**
 * Display name from a local media path when the download title is missing.
 *
 * @param sourceFilePath Absolute path or null.
 *
 * **Example** (Use the filename as a fallback title)
 *
 * ```ts
 * import { titleFromSourcePath } from "./transcript-library.js"
 * titleFromSourcePath("/media/clip.mp4") // => "clip.mp4"
 * ```
 *
 * @category utilities
 * @since 0.0.0
 */
export const titleFromSourcePath = (sourceFilePath: string | null | undefined): string => {
  if (sourceFilePath == null || sourceFilePath === "") {
    return "";
  }
  const trimmed = Str.replace(/[/\\]+$/, "")(sourceFilePath);
  const parts = Str.split(/[/\\]/)(trimmed);
  return A.lastNonEmpty(parts);
};
