import { TranscriptSegmentView } from "@renderer/store/TranscriptPlaybackViews.model.js";
import { LiteralKit } from "@vidbee/schema/LiteralKit";
import * as A from "effect/Array";
import { dual } from "effect/Function";
import * as S from "effect/Schema";
import { atom } from "jotai";
import type { TranscriptPlaybackSnapshotView } from "@renderer/store/TranscriptPlaybackViews.model.js";

// In-process geometry/cue metadata intentionally permits every JavaScript number.
// No runtime decoding is added: this declaration preserves the existing numeric contract.
const PlaybackNumber = S.declare((value: unknown): value is number => typeof value === "number");

const EMPTY_SEGMENTS: TranscriptSegmentView[] = [];

/**
 * Identity of the transcript body on screen for cue sync.
 *
 * **Example** (Composite key)
 *
 * ```ts
 * import { playbackCueBodyKey } from "./transcript-playback-cues.js"
 * playbackCueBodyKey({ record: { id: "t1", sourceKind: "asr" }, sourceKind: "asr" }) // => "t1\\0asr\\0\\0asr"
 * ```
 *
 * @category utilities
 * @since 0.0.0
 */
export const playbackCueBodyKey = (
  snapshot: Pick<TranscriptPlaybackSnapshotView, "record" | "sourceKind"> | null | undefined
): string | null => {
  const record = snapshot?.record;
  if (record === undefined || record === null) {
    return null;
  }
  return A.join([record.id, record.sourceKind ?? "", record.language ?? "", snapshot?.sourceKind ?? ""], "\0");
};

const CueSourceKind = LiteralKit(["asr", "captions"]);
const CueSegment = S.Struct({
  confidence: S.NullOr(PlaybackNumber),
  endMs: PlaybackNumber,
  id: S.String,
  sortIndex: PlaybackNumber,
  speakerId: S.NullOr(S.String),
  startMs: PlaybackNumber,
  text: S.String,
  words: S.optionalKey(S.Unknown),
});
const CueInflight = S.Struct({
  downloadTaskId: S.String,
  identity: S.String,
  language: S.NullOr(S.String),
  requestId: PlaybackNumber,
  snapshotSourceKind: S.NullOr(CueSourceKind),
  sourceKind: CueSourceKind,
  transcriptId: S.String,
  updatedAt: PlaybackNumber,
});
const CuePayload = S.Struct({
  language: S.NullOr(S.String),
  segments: S.Array(CueSegment),
  snapshotSourceKind: S.NullOr(CueSourceKind),
  sourceKind: CueSourceKind,
  transcriptId: S.String,
  updatedAt: PlaybackNumber,
});
const CueState = S.Struct({
  downloadTaskId: S.NullOr(S.String),
  identity: S.NullOr(S.String),
  inflight: S.NullOr(CueInflight),
  loaded: S.Boolean,
  requestId: PlaybackNumber,
  segments: TranscriptSegmentView.pipe(S.Array, S.mutable),
  updatedAt: PlaybackNumber,
});
const CueRequest = S.Struct({
  downloadTaskId: S.NullOr(S.String),
  identity: S.NullOr(S.String),
  language: S.String.pipe(S.NullOr, S.optionalKey),
  paused: S.optionalKey(S.Boolean),
  snapshotSourceKind: CueSourceKind.pipe(S.NullOr, S.optionalKey),
  sourceKind: CueSourceKind.pipe(S.NullOr, S.optionalKey),
  transcriptId: S.String.pipe(S.NullOr, S.optionalKey),
  updatedAt: PlaybackNumber,
});

const CuePlan = S.Struct({ fetch: S.Boolean, keep: S.Boolean, next: CueState });

/**
 * In-flight cue fetch token used to ignore stale responses.
 *
 * @category models
 * @since 0.0.0
 */
export type PlaybackCueInflight = typeof CueInflight.Type;

/**
 * Cue payload returned from the renderer cue sync path.
 *
 * @category models
 * @since 0.0.0
 */
export type PlaybackCuePayload = typeof CuePayload.Type;

/**
 * Strict store state for transcript playback cues.
 *
 * @category models
 * @since 0.0.0
 */
export type PlaybackCueState = typeof CueState.Type;

/**
 * Request describing the cue sync the host should perform.
 *
 * @category models
 * @since 0.0.0
 */
export type PlaybackCueRequest = typeof CueRequest.Type;

/**
 * Ports for phase-9.3 cue fetch. Reducers stay free of IPC.
 *
 * @category models
 * @since 0.0.0
 */
export interface PlaybackCueSyncPorts {
  readonly getPlaybackCues: (downloadTaskId: string) => Promise<PlaybackCuePayload | null>;
}

const isRegistrationSlot = (value: unknown): value is { current?: PlaybackCueSyncPorts } =>
  typeof value === "object" && value !== null;

const registrationSlot = (): { current?: PlaybackCueSyncPorts } => {
  const key = "__vidbeePlaybackCueSyncPorts";
  const slot = Reflect.get(globalThis, key);
  if (!isRegistrationSlot(slot)) {
    const next: { current?: PlaybackCueSyncPorts } = {};
    Reflect.set(globalThis, key, next);
    return next;
  }
  return slot;
};

/**
 * Register cue fetch ports. Production binds IPC wiring from a legacy composition shell.
 *
 * **Example** (Bind ports)
 *
 * ```ts
 * import { bindPlaybackCueSyncPorts } from "./transcript-playback-cues.js"
 * bindPlaybackCueSyncPorts({ fetch: async () => null })
 * ```
 *
 * @category utilities
 * @since 0.0.0
 */
export const bindPlaybackCueSyncPorts = (ports: PlaybackCueSyncPorts): void => {
  registrationSlot().current = ports;
};

/**
 * Drop registered cue ports for isolated tests.
 *
 * **Example** (Release)
 *
 * ```ts
 * import { releasePlaybackCueSyncPorts } from "./transcript-playback-cues.js"
 * releasePlaybackCueSyncPorts()
 * ```
 *
 * @category utilities
 * @since 0.0.0
 */
export const releasePlaybackCueSyncPorts = (): void => {
  delete registrationSlot().current;
};

/**
 * Bound cue ports when a composition shell has registered them.
 *
 * **Example** (Before bind)
 *
 * ```ts
 * import { playbackCueSyncPorts } from "./transcript-playback-cues.js"
 * playbackCueSyncPorts() // => undefined
 * ```
 *
 * @category utilities
 * @since 0.0.0
 */
export const playbackCueSyncPorts = (): PlaybackCueSyncPorts | undefined => registrationSlot().current;

/**
 * Empty cue state before any transcript session is active.
 *
 * **Example** (No segments)
 *
 * ```ts
 * import { EMPTY_PLAYBACK_CUES } from "./transcript-playback-cues.js"
 * EMPTY_PLAYBACK_CUES.segments.length // => 0
 * ```
 *
 * @category constants
 * @since 0.0.0
 */
export const EMPTY_PLAYBACK_CUES: PlaybackCueState = {
  downloadTaskId: null,
  identity: null,
  inflight: null,
  loaded: false,
  requestId: 0,
  segments: EMPTY_SEGMENTS,
  updatedAt: 0,
};

const isEmptyDownloadTaskId = (value: string | null): boolean => value === null || value.length === 0;

const isEmptyIdentity = (value: string | null | undefined): boolean =>
  value === null || value === undefined || value.length === 0;

/**
 * Decide whether a cue sync should keep, clear, or refresh.
 *
 * **Example** (Pause keeps cues)
 *
 * ```ts
 * import { planPlaybackCueSync, EMPTY_PLAYBACK_CUES } from "./transcript-playback-cues.js"
 * planPlaybackCueSync({ ...EMPTY_PLAYBACK_CUES, downloadTaskId: "a", identity: "b" }, { downloadTaskId: "a", identity: "b", updatedAt: 1, paused: true }).keep // => true
 * ```
 *
 * @category utilities
 * @since 0.0.0
 */
export const planPlaybackCueSync: {
  (request: PlaybackCueRequest): (previous: PlaybackCueState) => typeof CuePlan.Type;
  (previous: PlaybackCueState, request: PlaybackCueRequest): typeof CuePlan.Type;
} = dual(2, (previous: PlaybackCueState, request: PlaybackCueRequest) => {
  if (isEmptyDownloadTaskId(request.downloadTaskId)) {
    if (isEmptyDownloadTaskId(previous.downloadTaskId) && previous.segments.length === 0) {
      return { fetch: false, keep: true, next: previous };
    }
    return {
      fetch: false,
      keep: false,
      next: { ...EMPTY_PLAYBACK_CUES, requestId: previous.requestId },
    };
  }
  const sameSession = previous.downloadTaskId === request.downloadTaskId && previous.identity === request.identity;
  if (request.paused === true && sameSession) {
    return { fetch: false, keep: true, next: previous };
  }
  if (isEmptyIdentity(request.identity)) {
    if (sameSession && previous.segments.length === 0 && previous.inflight === null) {
      return { fetch: false, keep: true, next: previous };
    }
    return {
      fetch: false,
      keep: false,
      next: {
        ...EMPTY_PLAYBACK_CUES,
        downloadTaskId: request.downloadTaskId,
        requestId: previous.requestId,
      },
    };
  }
  const sameKey = sameSession && previous.updatedAt === request.updatedAt;
  if (sameKey && previous.loaded === true) {
    return { fetch: false, keep: true, next: previous };
  }
  const inflight = previous.inflight;
  if (
    inflight !== null &&
    inflight.downloadTaskId === request.downloadTaskId &&
    inflight.identity === request.identity &&
    inflight.updatedAt === request.updatedAt
  ) {
    return { fetch: false, keep: true, next: previous };
  }
  return {
    fetch: true,
    keep: false,
    next: {
      ...previous,
      downloadTaskId: request.downloadTaskId,
      identity: request.identity,
      inflight: null,
      loaded: false,
      segments: sameSession ? previous.segments : EMPTY_SEGMENTS,
      updatedAt: request.updatedAt,
    },
  };
});

/**
 * Accept a cue response only when every field of the request token still matches.
 *
 * **Example** (Reject stale request id)
 *
 * ```ts
 * import { playbackCueResponseMatches, EMPTY_PLAYBACK_CUES } from "./transcript-playback-cues.js"
 * playbackCueResponseMatches({ downloadTaskId: "a", identity: "b", language: null, requestId: 1, snapshotSourceKind: null, sourceKind: "asr", transcriptId: "t", updatedAt: 1 }, 2, null) // => false
 * ```
 *
 * @category utilities
 * @since 0.0.0
 */
export const playbackCueResponseMatches: {
  (currentRequestId: number, snapshot: PlaybackCuePayload | null): (token: PlaybackCueInflight) => boolean;
  (token: PlaybackCueInflight, currentRequestId: number, snapshot: PlaybackCuePayload | null): boolean;
} = dual(3, (token: PlaybackCueInflight, currentRequestId: number, snapshot: PlaybackCuePayload | null): boolean => {
  if (snapshot === null || currentRequestId !== token.requestId) {
    return false;
  }
  return (
    snapshot.transcriptId === token.transcriptId &&
    snapshot.sourceKind === token.sourceKind &&
    (snapshot.language ?? null) === token.language &&
    (snapshot.snapshotSourceKind ?? null) === token.snapshotSourceKind &&
    snapshot.updatedAt === token.updatedAt
  );
});

/**
 * Copy cue rows and drop word timestamps.
 *
 * **Example** (Strip words)
 *
 * ```ts
 * import { toCueSegments } from "./transcript-playback-cues.js"
 * toCueSegments([{ id: "1", startMs: 0, endMs: 1, text: "hi", sortIndex: 0, confidence: null, speakerId: null }]).length // => 1
 * ```
 *
 * @category utilities
 * @since 0.0.0
 */
export const toCueSegments = (cues: PlaybackCuePayload["segments"]): TranscriptSegmentView[] =>
  A.map(cues, (cue) => ({
    confidence: cue.confidence,
    endMs: cue.endMs,
    id: cue.id,
    sortIndex: cue.sortIndex,
    speakerId: cue.speakerId,
    startMs: cue.startMs,
    text: cue.text,
  }));

/**
 * Cues from a detail body that is already showing the current revision.
 *
 * **Example** (Stale body returns null)
 *
 * ```ts
 * import { cuesFromDetailSnapshot } from "./transcript-playback-cues.js"
 * cuesFromDetailSnapshot({ bodyStale: true, record: { segmentsLoaded: true, segments: [] } }) // => null
 * ```
 *
 * @category utilities
 * @since 0.0.0
 */
export const cuesFromDetailSnapshot = (
  snapshot: TranscriptPlaybackSnapshotView | null | undefined
): TranscriptSegmentView[] | null => {
  if (snapshot === null || snapshot === undefined) {
    return null;
  }
  const record = snapshot.record;
  if (record === undefined || record === null || snapshot.bodyStale === true || record.segmentsLoaded !== true) {
    return null;
  }
  if (!A.isArray(record.segments)) {
    return null;
  }
  return toCueSegments(record.segments);
};

const hasCueInflightRequest = (
  request: PlaybackCueRequest
): request is PlaybackCueRequest & {
  readonly downloadTaskId: string;
  readonly identity: string;
  readonly sourceKind: "asr" | "captions";
  readonly transcriptId: string;
} =>
  !isEmptyDownloadTaskId(request.downloadTaskId) &&
  !isEmptyIdentity(request.identity) &&
  !isEmptyIdentity(request.transcriptId) &&
  request.sourceKind !== null &&
  request.sourceKind !== undefined;

const buildCueInflight = (request: PlaybackCueRequest, requestId: number): PlaybackCueInflight | null => {
  if (!hasCueInflightRequest(request)) {
    return null;
  }
  const { downloadTaskId, identity, transcriptId, sourceKind } = request;
  return {
    downloadTaskId,
    identity,
    language: request.language ?? null,
    requestId,
    snapshotSourceKind: request.snapshotSourceKind ?? null,
    sourceKind,
    transcriptId,
    updatedAt: request.updatedAt,
  };
};

const withoutPlaybackInflight = (current: PlaybackCueState, requestId: number): PlaybackCueState | null => {
  if (current.inflight?.requestId !== requestId) {
    return null;
  }
  return { ...current, inflight: null };
};

const runPlaybackCueSyncImpl = (
  ports: PlaybackCueSyncPorts,
  previous: PlaybackCueState,
  request: PlaybackCueRequest,
  read: () => PlaybackCueState,
  write: (next: PlaybackCueState) => void
): Promise<void> => {
  const plan = planPlaybackCueSync(previous, request);
  if (plan.keep) {
    return Promise.resolve();
  }
  const requestId = previous.requestId + 1;
  const inflight = plan.fetch ? buildCueInflight(request, requestId) : null;
  write({ ...plan.next, inflight, requestId });
  if (inflight === null) {
    return Promise.resolve();
  }
  const recover = (): void => {
    const cleared = withoutPlaybackInflight(read(), requestId);
    if (cleared !== null) {
      write(cleared);
    }
  };
  // Assimilate like await and use its intrinsic reaction, bypassing an own then method.
  try {
    return (Promise.prototype.then<void, void>).call(
      Promise.resolve(ports.getPlaybackCues(inflight.downloadTaskId)),
      (snapshot: PlaybackCuePayload | null) => {
        try {
          const current = read();
          if (!playbackCueResponseMatches(inflight, current.requestId, snapshot)) {
            const cleared = withoutPlaybackInflight(current, requestId);
            if (cleared !== null) {
              write(cleared);
            }
            return;
          }
          if (snapshot === null) {
            return;
          }
          write({
            ...current,
            inflight: null,
            loaded: true,
            segments: toCueSegments(snapshot.segments),
          });
        } catch {
          recover();
        }
      },
      recover
    );
  } catch {
    recover();
    return Promise.resolve();
  }
};

/**
 * Run fetch and revision orchestration for one cue sync request.
 *
 * **Example** (Injected fetch)
 *
 * ```ts
 * import { runPlaybackCueSync, EMPTY_PLAYBACK_CUES } from "./transcript-playback-cues.js"
 * const ports = { getPlaybackCues: async () => null }
 * // runPlaybackCueSync(ports, EMPTY_PLAYBACK_CUES, { downloadTaskId: null, identity: null, updatedAt: 0 }, () => EMPTY_PLAYBACK_CUES, (s) => { s })
 * ```
 *
 * @category utilities
 * @since 0.0.0
 */
export const runPlaybackCueSync: {
  (
    previous: PlaybackCueState,
    request: PlaybackCueRequest,
    read: () => PlaybackCueState,
    write: (next: PlaybackCueState) => void
  ): (ports: PlaybackCueSyncPorts) => Promise<void>;
  (
    ports: PlaybackCueSyncPorts,
    previous: PlaybackCueState,
    request: PlaybackCueRequest,
    read: () => PlaybackCueState,
    write: (next: PlaybackCueState) => void
  ): Promise<void>;
} = dual(
  5,
  (
    ports: PlaybackCueSyncPorts,
    previous: PlaybackCueState,
    request: PlaybackCueRequest,
    read: () => PlaybackCueState,
    write: (next: PlaybackCueState) => void
  ) => runPlaybackCueSyncImpl(ports, previous, request, read, write)
);

/**
 * Cues for the single playing download. Word timestamps are not stored.
 *
 * **Example** (Cue cache)
 *
 * ```ts
 * import { playbackCueStateAtom } from "./transcript-playback-cues.js"
 * // jotai get(playbackCueStateAtom)
 * ```
 *
 * @category state
 * @since 0.0.0
 */
export const playbackCueStateAtom = atom<PlaybackCueState>(EMPTY_PLAYBACK_CUES);

/**
 * Load cues for the playing download through injected fetch ports.
 *
 * **Example** (Sync atom)
 *
 * ```ts
 * import { syncPlaybackCuesAtom } from "./transcript-playback-cues.js"
 * // jotai set(syncPlaybackCuesAtom, { downloadTaskId: "a", identity: "b", updatedAt: 1 })
 * ```
 *
 * @category state
 * @since 0.0.0
 */
export const syncPlaybackCuesAtom = atom(null, (get, set, request: PlaybackCueRequest) => {
  const ports = playbackCueSyncPorts();
  if (ports === undefined) {
    return;
  }
  const previous = get(playbackCueStateAtom);
  return runPlaybackCueSync(
    ports,
    previous,
    request,
    () => get(playbackCueStateAtom),
    (next) => {
      set(playbackCueStateAtom, next);
    }
  );
});

/**
 * Seed the playing item from a non-stale detail body. Word timestamps are dropped.
 *
 * **Example** (Seed from detail)
 *
 * ```ts
 * import { seedPlaybackCuesAtom } from "./transcript-playback-cues.js"
 * // jotai set(seedPlaybackCuesAtom, snapshot)
 * ```
 *
 * @category state
 * @since 0.0.0
 */
export const seedPlaybackCuesAtom = atom(null, (get, set, snapshot: TranscriptPlaybackSnapshotView): void => {
  const segments = cuesFromDetailSnapshot(snapshot);
  const identity = playbackCueBodyKey(snapshot);
  const record = snapshot.record;
  if (segments === null || identity === null || identity.length === 0 || record === undefined || record === null) {
    return;
  }
  const previous = get(playbackCueStateAtom);
  if (
    previous.downloadTaskId !== null &&
    previous.downloadTaskId.length > 0 &&
    previous.downloadTaskId !== snapshot.downloadTaskId
  ) {
    return;
  }
  const updatedAt = record.updatedAt ?? 0;
  if (
    previous.loaded &&
    previous.downloadTaskId === snapshot.downloadTaskId &&
    previous.identity === identity &&
    previous.updatedAt === updatedAt
  ) {
    return;
  }
  set(playbackCueStateAtom, {
    downloadTaskId: snapshot.downloadTaskId,
    identity,
    inflight: null,
    loaded: true,
    requestId: previous.requestId + 1,
    segments,
    updatedAt,
  });
});
