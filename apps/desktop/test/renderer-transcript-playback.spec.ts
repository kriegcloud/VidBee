// @vitest-environment happy-dom

import { spawnSync } from "node:child_process";
import vm from "node:vm";
import { vi } from "vitest";

vi.hoisted(() => {
  const ipcRenderer = {
    invoke: async () => undefined,
    on: () => ({}),
    removeListener: () => undefined,
  };
  if (globalThis.window === undefined) {
    globalThis.window = {
      setTimeout: ((fn: () => void) => {
        fn();
        return 1;
      }) as typeof setTimeout,
      clearTimeout: (() => undefined) as typeof clearTimeout,
      electron: { ipcRenderer },
    } as Window;
    return;
  }
  globalThis.window.electron = { ipcRenderer };
});

import { strict as assert } from "node:assert";
import { beforeAll, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Predicate from "effect/Predicate";
import { createStore } from "jotai";
import { sourceMediaKind } from "../src/compatibility/shared/source-media-kind";
import { prepareTranscriptMedia } from "../src/renderer/src/hooks/RendererTranscriptPlayback.program.js";
import {
  bindTranscriptMediaPlayerClientsFromIpc,
  releaseTranscriptMediaPlayerClients,
} from "../src/renderer/src/hooks/transcript-media-player-clients.js";
import { bindTranscriptPlaybackPositionClients } from "../src/renderer/src/hooks/transcript-playback-position.clients.js";
import { transcriptPlaybackPositionRuntime } from "../src/renderer/src/hooks/transcript-playback-position.runtime.js";
import {
  bindTranscriptMediaPlayerClients,
  releaseTranscriptMediaPlayerClients as releaseStrictMedia,
  transcriptMediaPlayerClients,
} from "../src/renderer/src/hooks/use-transcript-media-player.js";
import * as strictPlayback from "../src/renderer/src/lib/TranscriptPlayback.model.js";
import * as strictPosition from "../src/renderer/src/lib/TranscriptPlaybackPosition.model.js";
import * as strictSource from "../src/renderer/src/lib/TranscriptPlaybackSource.model.js";
import * as strictFrame from "../src/renderer/src/lib/TranscriptPlayerFrame.model.js";
import * as strictPlaylist from "../src/renderer/src/lib/TranscriptPlaylist.model.js";
import * as strictFly from "../src/renderer/src/lib/TranscriptPlaylistFly.model.js";
import * as portPositionFacade from "../src/renderer/src/lib/transcript-playback-position.js";
import * as playbackStore from "../src/renderer/src/store/transcript-playback.js";
import { bindPlaybackCueSyncClients } from "../src/renderer/src/store/transcript-playback-cues.clients.js";
import * as cuesStore from "../src/renderer/src/store/transcript-playback-cues.js";
import { playbackCueSyncPorts } from "../src/renderer/src/store/transcript-playback-cues.js";
import * as playlistStore from "../src/renderer/src/store/transcript-playlist.js";
import {
  bundleBase,
  bundleLegacyComponent,
  bundlePortComponent,
  loadBaseEntry,
  loadBaseVideoJsReaders,
  loadCjs,
  same,
} from "./transcript-playback-bundle.js";
import type { TranscriptPlaybackSnapshotView } from "../src/renderer/src/store/TranscriptPlaybackViews.model.js";

let basePosition: Record<string, unknown>;
let baseStoredPosition: Record<string, unknown>;
let basePlaybackLib: Record<string, unknown>;
let basePlaybackStore: Record<string, unknown>;
let basePlaylist: Record<string, unknown>;
let basePlaylistStore: Record<string, unknown>;
let baseCues: Record<string, unknown>;
let baseFrame: Record<string, unknown>;
let baseFly: Record<string, unknown>;
let baseSource: Record<string, unknown>;
let baseDetailMerge: Record<string, unknown>;
let baseTranscripts: Record<string, unknown>;
let baseLibrary: Record<string, unknown>;

beforeAll(async () => {
  baseStoredPosition = loadCjs(await bundleBase("apps/desktop/src/renderer/src/lib/transcript-playback-position.ts"), {
    localStorage,
    Date: class extends Date {
      static now() {
        return 1234;
      }
    },
  });
  basePosition = await loadBaseEntry("apps/desktop/src/renderer/src/lib/transcript-playback-position.ts");
  basePlaybackLib = await loadBaseEntry("apps/desktop/src/renderer/src/lib/transcript-playback.ts");
  basePlaybackStore = await loadBaseEntry("apps/desktop/src/renderer/src/store/transcript-playback.ts");
  basePlaylist = await loadBaseEntry("apps/desktop/src/renderer/src/lib/transcript-playlist.ts");
  basePlaylistStore = await loadBaseEntry("apps/desktop/src/renderer/src/store/transcript-playlist.ts");
  baseFrame = await loadBaseEntry("apps/desktop/src/renderer/src/lib/transcript-player-frame.ts");
  baseFly = await loadBaseEntry("apps/desktop/src/renderer/src/lib/transcript-playlist-fly.ts");
  baseCues = await loadBaseEntry("apps/desktop/src/renderer/src/store/transcript-playback-cues.ts");
  baseSource = await loadBaseEntry("apps/desktop/src/renderer/src/lib/transcript-playback-source.ts");
  baseDetailMerge = await loadBaseEntry("apps/desktop/src/renderer/src/lib/transcript-detail-merge.ts");
  baseTranscripts = await loadBaseEntry("apps/desktop/src/renderer/src/store/transcripts.ts");
  baseLibrary = await loadBaseEntry("apps/desktop/src/renderer/src/lib/transcript-library.ts");
});

const comparatorMismatch = (error: unknown): boolean =>
  error instanceof assert.AssertionError ||
  (error instanceof Error && error.message.startsWith("Unsupported intrinsic in comparison:"));

const call = (mod: Record<string, unknown>, name: string, ...args: unknown[]) =>
  (mod[name] as (...params: unknown[]) => unknown)(...args);

/**
 * Captures a thrown error's name and message. Native property-read messages are engine text
 * (JavaScriptCore under Bun quotes base's local variable name; V8 in Electron quotes the key), so
 * eras are compared by error name, and the port's message is pinned to the V8 text production shows.
 */
const thrownBy = (run: () => unknown): { readonly name: unknown; readonly message: unknown } => {
  const seen: Array<{ readonly name: unknown; readonly message: unknown }> = [];
  assert.throws(run, (error: unknown) => {
    seen.push({ name: Reflect.get(Object(error), "name"), message: Reflect.get(Object(error), "message") });
    return true;
  });
  const [first] = seen;
  assert.ok(first, "expected a throw");
  return first;
};

it("playback position policy matches base", () => {
  assert.equal(strictPosition.MIN_RESUME_SECONDS, basePosition.MIN_RESUME_SECONDS);
  assert.equal(strictPosition.MIN_RESUME_SECONDS, 5);
  const cases: ReadonlyArray<readonly [number, number]> = [
    [0, 0],
    [6, 100],
    [96, 100],
    [12, 0],
    [Number.NaN, 90],
  ];
  for (const [time, duration] of cases) {
    same(
      strictPosition.playbackPositionWrite(time, duration),
      call(basePosition, "playbackPositionWrite", time, duration)
    );
    assert.equal(
      strictPosition.isResumablePlaybackPosition(time, duration),
      call(basePosition, "isResumablePlaybackPosition", time, duration)
    );
  }
  assert.equal(
    strictPosition.planResumeSeek(30, 0, 120, strictPosition.RESUME_STUCK_EPSILON_SECONDS),
    call(
      basePosition,
      "planResumeSeek",
      30,
      0,
      120,
      (basePosition as { RESUME_STUCK_EPSILON_SECONDS: number }).RESUME_STUCK_EPSILON_SECONDS
    )
  );
  const resumeCases: ReadonlyArray<readonly [number, number, number, number | undefined]> = [
    [30, 29.45, 120, 0.5],
    [30, 29.51, 120, 0.5],
    [30, 29.49, 120, 0.5],
    [30, 29.5, 120, 0.5],
    [30, 29, 120, 0.5],
    [30, 29, 120, 2],
    [30, 28.5, 120, undefined],
    [30, 20, 120, 12],
  ];
  for (const [startAt, currentTime, duration, stuckEpsilon] of resumeCases) {
    const expected = call(basePosition, "planResumeSeek", startAt, currentTime, duration, stuckEpsilon);
    assert.equal(strictPosition.planResumeSeek(startAt, currentTime, duration, stuckEpsilon), expected);
    assert.equal(strictPosition.planResumeSeek(currentTime, duration, stuckEpsilon)(startAt), expected);
    assert.equal(portPositionFacade.planResumeSeek(startAt, currentTime, duration, stuckEpsilon), expected);
  }
  assert.equal(
    strictPosition.planResumeSeek(28.5, 120, 0.5)(30),
    call(basePosition, "planResumeSeek", 30, 28.5, 120, 0.5)
  );
  const raw = '{"a":{"seconds":12,"updatedAt":3,"duration":90},"bad":{"seconds":"x"}}';
  same(strictPosition.parsePlaybackPositions(raw), call(basePosition, "parsePlaybackPositions", raw));
  assert.equal(
    strictPosition.PLAYBACK_POSITION_STORAGE_KEY,
    (basePosition as { PLAYBACK_POSITION_STORAGE_KEY: string }).PLAYBACK_POSITION_STORAGE_KEY
  );
});

it("transcript playback chrome matches base", () => {
  const input = { currentTime: 4, previousId: "b" };
  assert.equal(
    strictPlayback.resolvePlaybackPreviousCommand(input),
    call(basePlaybackLib, "resolvePlaybackPreviousCommand", input)
  );
  assert.equal(strictPlayback.clampPlaybackRate(5), call(basePlaybackLib, "clampPlaybackRate", 5));
  assert.equal(strictPlayback.playbackSeekPercent(25, 100), call(basePlaybackLib, "playbackSeekPercent", 25, 100));
  assert.equal(
    strictPlayback.playbackSeekTimeFromClientX(150, { left: 100, width: 100 }, 200),
    call(basePlaybackLib, "playbackSeekTimeFromClientX", 150, { left: 100, width: 100 }, 200)
  );
  assert.equal(
    strictPlayback.shouldShowPlaybackBar({
      downloadId: "a",
      pathname: "/",
      playlistCount: 2,
      started: true,
    }),
    call(basePlaybackLib, "shouldShowPlaybackBar", {
      downloadId: "a",
      pathname: "/",
      playlistCount: 2,
      started: true,
    })
  );
  const keepInput = { downloadId: "a", started: true };
  assert.equal(
    strictPlayback.shouldKeepPlaybackSession(keepInput, "b"),
    call(basePlaybackLib, "shouldKeepPlaybackSession", keepInput, "b")
  );
});

it("playlist ordering and cap match base", () => {
  const ids = ["a", "b", "c"];
  same(
    strictPlaylist.parsePlaybackPlaylist('["a","a","b"]'),
    call(basePlaylist, "parsePlaybackPlaylist", '["a","a","b"]')
  );
  same(strictPlaylist.appendPlaybackPlaylistItem(ids, "d"), call(basePlaylist, "appendPlaybackPlaylistItem", ids, "d"));
  same(
    strictPlaylist.promotePlaybackPlaylistItem(ids, "c"),
    call(basePlaylist, "promotePlaybackPlaylistItem", ids, "c")
  );
  assert.equal(
    strictPlaylist.MAX_PLAYBACK_PLAYLIST_ITEMS,
    (basePlaylist as { MAX_PLAYBACK_PLAYLIST_ITEMS: number }).MAX_PLAYBACK_PLAYLIST_ITEMS
  );
  const full = Array.from({ length: strictPlaylist.MAX_PLAYBACK_PLAYLIST_ITEMS }, (_, index) => `id-${index}`);
  same(
    strictPlaylist.appendPlaybackPlaylistItem(full, "overflow"),
    call(basePlaylist, "appendPlaybackPlaylistItem", full, "overflow")
  );
});

it("player frame and fly geometry match base", () => {
  assert.equal(
    strictFrame.DEFAULT_VIDEO_ASPECT_RATIO,
    (baseFrame as { DEFAULT_VIDEO_ASPECT_RATIO: number }).DEFAULT_VIDEO_ASPECT_RATIO
  );
  assert.equal(
    strictFrame.readVideoAspectRatio({ videoWidth: 1920, videoHeight: 1080 }),
    call(baseFrame, "readVideoAspectRatio", { videoWidth: 1920, videoHeight: 1080 })
  );
  const from = { left: 0, top: 0, width: 100, height: 50 };
  const to = { left: 80, top: 10, width: 40, height: 40 };
  same(strictFly.playlistFlyTransform(from, to), call(baseFly, "playlistFlyTransform", from, to));
  assert.equal(
    strictFly.PLAYLIST_FLY_LAND_RATIO,
    (baseFly as { PLAYLIST_FLY_LAND_RATIO: number }).PLAYLIST_FLY_LAND_RATIO
  );
});

it("playback source resolution matches base", () => {
  const records = new Map([["a", { id: "a", title: "T", taskKind: "download", filePath: "/f.mp4" }]]);
  const input = {
    download: records.get("a") ?? null,
    downloadId: "a",
    fallbackTitle: "fallback",
    snapshot: null,
  };
  const port = strictSource.buildTranscriptPlaybackInput({
    ...input,
    classifyMediaKind: sourceMediaKind,
  });
  const baseBuilt = call(baseSource, "buildTranscriptPlaybackInput", {
    download: records.get("a") ?? null,
    downloadId: "a",
    fallbackTitle: "fallback",
    snapshot: null,
  });
  same(port, baseBuilt);
});

it("playback store reducers match base clocks", () => {
  const previous = { currentTime: 0.1, duration: 10, playing: false };
  const next = { currentTime: 0.2, duration: 10, playing: false };
  assert.equal(
    playbackStore.shouldPublishPlaybackClock(previous, next),
    call(basePlaybackStore, "shouldPublishPlaybackClock", previous, next)
  );
  assert.equal(playbackStore.shouldPublishPlaybackClock(previous, next), false);
  assert.equal(
    playbackStore.playbackClockPublishBucket(1.24),
    call(basePlaybackStore, "playbackClockPublishBucket", 1.24)
  );
  assert.equal(playbackStore.playbackClockPublishBucket(1.24), 4);
  const session = {
    downloadId: "a",
    started: true,
    playWhenReady: true,
    seekTo: 5,
    filePath: "/f",
    isAudio: false,
    subtitle: null,
    thumbnail: null,
    title: "t",
  };
  const mergeInput = {
    downloadId: "b",
    started: false,
    playWhenReady: false,
    seekTo: null,
    filePath: null,
    isAudio: false,
    subtitle: null,
    thumbnail: null,
    title: "t",
  };
  const kept = playbackStore.mergeEnsurePlaybackSession(session, mergeInput);
  const baseKeptStore = createStore();
  baseKeptStore.set(basePlaybackStore.playbackSessionAtom, session);
  baseKeptStore.set(basePlaybackStore.ensurePlaybackSessionAtom, mergeInput);
  same(kept, baseKeptStore.get(basePlaybackStore.playbackSessionAtom));
  const fresh = playbackStore.mergeEnsurePlaybackSession(null, mergeInput);
  const baseFreshStore = createStore();
  baseFreshStore.set(basePlaybackStore.ensurePlaybackSessionAtom, mergeInput);
  same(fresh, baseFreshStore.get(basePlaybackStore.playbackSessionAtom));
  const portConsumeStore = createStore();
  portConsumeStore.set(playbackStore.playbackSessionAtom, session);
  portConsumeStore.set(playbackStore.consumePlaybackPlayWhenReadyAtom);
  const baseConsumeStore = createStore();
  baseConsumeStore.set(basePlaybackStore.playbackSessionAtom, session);
  baseConsumeStore.set(basePlaybackStore.consumePlaybackPlayWhenReadyAtom);
  same(
    portConsumeStore.get(playbackStore.playbackSessionAtom),
    baseConsumeStore.get(basePlaybackStore.playbackSessionAtom)
  );
  assert.equal(playbackStore.consumePlaybackPlayWhenReady(session)?.playWhenReady, false);
});

it("playlist progress quantization matches base", () => {
  for (const sample of [1.9, -1, 0, 12.999]) {
    assert.equal(playlistStore.playlistProgressSeconds(sample), Math.floor(Math.max(0, sample)));
  }
  const update = { downloadId: "a", currentTime: 1.2, duration: 10 };
  const portNext = playlistStore.nextPlaylistPlaybackProgress({}, update);
  const baseStore = createStore();
  baseStore.set(basePlaylistStore.updatePlaylistPlaybackProgressAtom, update);
  const baseMap = baseStore.get(basePlaylistStore.playlistPlaybackProgressAtom);
  same(portNext.map, baseMap);
  const againUpdate = { downloadId: "a", currentTime: 1.4, duration: 10 };
  const portAgain = playlistStore.nextPlaylistPlaybackProgress(portNext.map, againUpdate);
  baseStore.set(basePlaylistStore.updatePlaylistPlaybackProgressAtom, againUpdate);
  same(portAgain.map, baseStore.get(basePlaylistStore.playlistPlaybackProgressAtom));
  assert.equal(portAgain.changed, false);
});

it("playback cue sync matches base", () => {
  const snapshot = { record: { id: "t1", sourceKind: "asr" as const, language: null }, sourceKind: "asr" as const };
  const bodyKey = cuesStore.playbackCueBodyKey(snapshot);
  assert.equal(bodyKey, call(baseDetailMerge, "transcriptBodyKey", snapshot));
  const plan = cuesStore.planPlaybackCueSync(cuesStore.EMPTY_PLAYBACK_CUES, {
    downloadTaskId: "a",
    identity: "body",
    updatedAt: 1,
    paused: true,
  });
  const basePlan = call(baseCues, "planPlaybackCueSync", cuesStore.EMPTY_PLAYBACK_CUES, {
    downloadTaskId: "a",
    identity: "body",
    updatedAt: 1,
    paused: true,
  });
  same(plan, basePlan);
  assert.equal(plan.fetch, true);
  assert.equal(cuesStore.EMPTY_PLAYBACK_CUES.segments.length, 0);
  const primed = {
    ...cuesStore.EMPTY_PLAYBACK_CUES,
    downloadTaskId: "a",
    identity: "body",
    updatedAt: 1,
    loaded: true,
    segments: [
      {
        id: "s",
        startMs: 0,
        endMs: 1,
        text: "x",
        sortIndex: 0,
        confidence: null,
        speakerId: null,
      },
    ],
  };
  const pausedKeep = cuesStore.planPlaybackCueSync(primed, {
    downloadTaskId: "a",
    identity: "body",
    updatedAt: 2,
    paused: true,
  });
  assert.equal(pausedKeep.keep, true);
  same(
    pausedKeep,
    call(baseCues, "planPlaybackCueSync", primed, {
      downloadTaskId: "a",
      identity: "body",
      updatedAt: 2,
      paused: true,
    })
  );
});

it("playback cue response gate matches base", () => {
  const token = {
    downloadTaskId: "a",
    identity: "body",
    language: null,
    requestId: 1,
    snapshotSourceKind: null,
    sourceKind: "asr" as const,
    transcriptId: "t",
    updatedAt: 2,
  };
  const payload = {
    language: null,
    segments: [],
    snapshotSourceKind: null,
    sourceKind: "asr" as const,
    transcriptId: "t",
    updatedAt: 2,
  };
  assert.equal(cuesStore.playbackCueResponseMatches(token, 1, payload), true);
  assert.equal(cuesStore.playbackCueResponseMatches(token, 2, payload), false);
  assert.equal(
    cuesStore.playbackCueResponseMatches(token, 1, payload),
    call(baseCues, "playbackCueResponseMatches", token, 1, payload)
  );
});

it("cuesFromDetailSnapshot rejects stale bodies like base", () => {
  const staleSnapshot: TranscriptPlaybackSnapshotView = {
    bodyStale: true,
    downloadTaskId: "a",
    record: { id: "t", sourceKind: "asr", language: null, segmentsLoaded: true, segments: [], updatedAt: 1 },
    sourceKind: "asr",
  };
  const readySnapshot: TranscriptPlaybackSnapshotView = {
    bodyStale: false,
    downloadTaskId: "a",
    record: {
      id: "t",
      sourceKind: "asr",
      language: null,
      segmentsLoaded: true,
      updatedAt: 1,
      segments: [{ id: "s", startMs: 0, endMs: 1, text: "x", sortIndex: 0, confidence: null, speakerId: null }],
    },
    sourceKind: "asr",
  };
  const stale = cuesStore.cuesFromDetailSnapshot(staleSnapshot);
  const ready = cuesStore.cuesFromDetailSnapshot(readySnapshot);
  assert.equal(stale, call(baseCues, "cuesFromDetailSnapshot", staleSnapshot));
  same(ready, call(baseCues, "cuesFromDetailSnapshot", readySnapshot));
  assert.equal(ready?.length, 1);
});

it.effect("playback cue sync ignores stale fetch responses", () =>
  Effect.gen(function* () {
    let revision = 0;
    const ports = {
      getPlaybackCues: () =>
        new Promise<cuesStore.PlaybackCuePayload | null>((resolve) => {
          setTimeout(() => {
            revision += 1;
            if (revision === 1) {
              resolve({
                language: "en",
                segments: [{ confidence: 1, endMs: 2, id: "s", sortIndex: 0, speakerId: null, startMs: 0, text: "x" }],
                snapshotSourceKind: "asr",
                sourceKind: "asr",
                transcriptId: "t",
                updatedAt: 1,
              });
              return;
            }
            resolve({
              language: "en",
              segments: [{ confidence: 1, endMs: 2, id: "s", sortIndex: 0, speakerId: null, startMs: 0, text: "x" }],
              snapshotSourceKind: "asr",
              sourceKind: "asr",
              transcriptId: "t",
              updatedAt: 3,
            });
          }, 0);
        }),
    };
    const request = {
      downloadTaskId: "a",
      identity: "body",
      language: "en",
      paused: false,
      snapshotSourceKind: "asr" as const,
      sourceKind: "asr" as const,
      transcriptId: "t",
      updatedAt: 2,
    };
    const stalePayload = {
      language: "en",
      segments: [{ confidence: 1, endMs: 2, id: "s", sortIndex: 0, speakerId: null, startMs: 0, text: "x" }],
      snapshotSourceKind: "asr",
      sourceKind: "asr",
      transcriptId: "t",
      updatedAt: 1,
    };
    const token = {
      downloadTaskId: "a",
      identity: "body",
      language: "en",
      requestId: 1,
      snapshotSourceKind: null,
      sourceKind: "asr" as const,
      transcriptId: "t",
      updatedAt: 2,
    };
    assert.equal(
      cuesStore.playbackCueResponseMatches(token, 1, stalePayload),
      call(baseCues, "playbackCueResponseMatches", token, 1, stalePayload)
    );
    let state = cuesStore.EMPTY_PLAYBACK_CUES;
    const read = () => state;
    const write = (next: cuesStore.PlaybackCueState) => {
      state = next;
    };
    yield* Effect.promise(() => cuesStore.runPlaybackCueSync(ports, state, request, read, write));
    assert.equal(state.segments.length, 0);

    yield* Effect.promise(async () => {
      let baseRevision = 0;
      globalThis.__playbackCueFetcher = async () => {
        baseRevision += 1;
        if (baseRevision === 1) {
          return stalePayload;
        }
        return {
          language: "en",
          segments: stalePayload.segments,
          snapshotSourceKind: "asr",
          sourceKind: "asr",
          transcriptId: "t",
          updatedAt: 3,
        };
      };
      const baseStore = createStore();
      const playbackCueStateAtom = baseCues.playbackCueStateAtom as typeof cuesStore.playbackCueStateAtom;
      const syncPlaybackCuesAtom = baseCues.syncPlaybackCuesAtom as typeof cuesStore.syncPlaybackCuesAtom;
      baseStore.set(playbackCueStateAtom, baseCues.EMPTY_PLAYBACK_CUES as cuesStore.PlaybackCueState);
      await baseStore.set(syncPlaybackCuesAtom, request);
      const baseState = baseStore.get(playbackCueStateAtom);
      assert.equal(baseState.segments.length, 0);
      same(
        { segmentsLength: state.segments.length, loaded: state.loaded },
        { segmentsLength: baseState.segments.length, loaded: baseState.loaded }
      );
      delete globalThis.__playbackCueFetcher;
    });
  })
);

it("video.js strict readers match base expectations", async () => {
  const player = await import("../src/renderer/src/components/transcript/TranscriptVideoJsPlayer.model.js");
  const baseReaders = await loadBaseVideoJsReaders();
  const errorStates: ReadonlyArray<unknown> = [
    new Error("state error"),
    42,
    "state",
    {},
    { error: null },
    { error: undefined },
    { error: "" },
    { error: "decode failed" },
    { error: new Error("real error") },
    { error: { message: 42 } },
    { error: { message: "player fault", name: "Error" } },
    { error: { message: "" } },
    { error: { message: "from-object" } },
    { error: { code: 1 } },
    { error: 42 },
  ];
  for (const state of [null, undefined]) {
    const portThrow = thrownBy(() => player.readPlayerError(state));
    const baseThrow = thrownBy(() => baseReaders.readPlayerError(state));
    assert.equal(portThrow.name, "TypeError");
    assert.equal(baseThrow.name, "TypeError");
    assert.equal(portThrow.message, `Cannot read properties of ${String(state)} (reading 'error')`);
  }
  for (const state of errorStates) {
    same(player.readPlayerError(state), baseReaders.readPlayerError(state));
  }
  const mediaCases: ReadonlyArray<unknown> = [
    null,
    undefined,
    {},
    { error: null },
    { error: { message: "net" } },
    { error: { code: 1 } },
    { error: { code: 2 } },
    { error: { code: 3 } },
    { error: { code: 4 } },
    { error: { code: 4, message: "" } },
    { error: { message: "" } },
    "not-media",
  ];
  for (const media of mediaCases) {
    same(player.readMediaElementError(media), baseReaders.readMediaElementError(media));
  }
  assert.equal(player.readMediaElementError({ error: { code: 3 } }), "media-error-3");
  const clockCases: ReadonlyArray<unknown> = [
    new Error("state error"),
    42,
    "state",
    {},
    { currentTime: Number.NaN, duration: Number.POSITIVE_INFINITY },
    { currentTime: -3, duration: -0 },
    { currentTime: 3, duration: 9 },
    { duration: 50 },
    { currentTime: "bad", duration: "bad" },
  ];
  for (const clock of [null, undefined]) {
    const portThrow = thrownBy(() => player.readPlayerClock(clock));
    const baseThrow = thrownBy(() => baseReaders.readPlayerClock(clock));
    assert.equal(portThrow.name, "TypeError");
    assert.equal(baseThrow.name, "TypeError");
    assert.equal(portThrow.message, `Cannot read properties of ${String(clock)} (reading 'currentTime')`);
  }
  for (const clock of clockCases) {
    same(player.readPlayerClock(clock), baseReaders.readPlayerClock(clock));
  }
});

it("transcripts.ts exports match base differentials", async () => {
  const current = await import("../src/renderer/src/store/transcripts.js");
  const baseKeys = Object.keys(baseTranscripts);
  const currentKeys = Object.keys(current);
  // Membership-only check; behavioral observations below retain their original order.
  assert.equal(currentKeys.length, baseKeys.length);
  for (const key of baseKeys) assert.ok(currentKeys.includes(key), key);
  const snapshot = {
    downloadTaskId: "task-a",
    error: null,
    listState: "completed" as const,
    record: null,
    sourceFilePath: null,
    stage: null,
    transcriptId: null,
    transcriptionTaskId: null,
  };
  const snapshotB = { ...snapshot, downloadTaskId: "task-b" };
  const run = async (era: "base" | "port") => {
    const mod = era === "base" ? (baseTranscripts as typeof current) : current;
    const store = createStore();
    const observations: unknown[] = [];
    const ipc: unknown[] = [];
    let response: unknown = {};
    let reject = false;
    const priorInvoke = window.electron.ipcRenderer.invoke;
    window.electron.ipcRenderer.invoke = async (channel: string, ...args: unknown[]) => {
      ipc.push({ channel, args });
      if (reject) throw new Error("status unavailable");
      return response;
    };
    const observe = () =>
      observations.push([
        store.get(mod.transcriptMapAtom),
        store.get(mod.upsertTranscriptAtom),
        store.get(mod.loadTranscriptMapAtom),
      ]);
    try {
      observe();
      for (const item of [snapshot, snapshotB, { ...snapshot, error: "replaced" }]) {
        store.set(mod.upsertTranscriptAtom, item);
        observe();
      }
      response = { "task-c": { ...snapshot, downloadTaskId: "task-c", listState: "running" } };
      await store.set(mod.loadTranscriptMapAtom);
      observe();
      response = { "task-a": { ...snapshot, listState: "running" } };
      await store.set(mod.loadTranscriptMapAtom);
      observe();
      store.set(mod.transcriptMapAtom, { "task-b": snapshotB });
      observe();
      reject = true;
      await assert.rejects(store.set(mod.loadTranscriptMapAtom), /status unavailable/);
      observe();
      store.set(mod.transcriptMapAtom, {});
      observe();
    } finally {
      window.electron.ipcRenderer.invoke = priorInvoke;
    }
    return { observations, ipc };
  };
  const base = await run("base");
  const port = await run("port");
  same(port, base);
  same(base.ipc, [
    { channel: "transcript.getStatusMap", args: [] },
    { channel: "transcript.getStatusMap", args: [] },
    { channel: "transcript.getStatusMap", args: [] },
  ]);
});

it.effect("prepareTranscriptMedia detaches native audio fast path", () =>
  Effect.gen(function* () {
    let detached = 0;
    const ports = {
      attach: () => Effect.succeed({ playablePath: "/prep.mp4", reason: null }),
      detach: Effect.sync(() => {
        detached += 1;
      }),
    };
    const result = yield* prepareTranscriptMedia(ports, "/song.mp3");
    assert.equal(result.playablePath, "/song.mp3");
    assert.equal(result.error, null);
    assert.equal(detached, 1);
  })
);

it.effect("prepareTranscriptMedia attaches and detaches video path", () =>
  Effect.gen(function* () {
    let detached = 0;
    let attached = 0;
    const ports = {
      attach: () =>
        Effect.sync(() => {
          attached += 1;
          return { playablePath: "/prep.mp4", reason: null };
        }),
      detach: Effect.sync(() => {
        detached += 1;
      }),
    };
    const result = yield* prepareTranscriptMedia(ports, "/clip.mkv");
    assert.equal(attached, 1);
    assert.equal(detached, 0);
    assert.equal(result.playablePath, "/prep.mp4");
  })
);

it("strict media registry is empty until composition shell binds", () => {
  releaseStrictMedia();
  assert.equal(transcriptMediaPlayerClients(), undefined);
});

it("composition shell binds IPC-backed clients at call site", () => {
  releaseTranscriptMediaPlayerClients();
  bindTranscriptMediaPlayerClientsFromIpc();
  assert.notEqual(transcriptMediaPlayerClients(), undefined);
});

it.effect("wired cue and position clients register IPC and timers", () =>
  Effect.sync(() => {
    bindTranscriptMediaPlayerClientsFromIpc();
    bindPlaybackCueSyncClients();
    bindTranscriptPlaybackPositionClients();
    assert.notEqual(transcriptMediaPlayerClients(), undefined);
    assert.notEqual(playbackCueSyncPorts(), undefined);
    assert.notEqual(transcriptPlaybackPositionRuntime(), undefined);
    const manual = {
      prepare: async () => ({ error: null, playablePath: "/x" }),
      detach: async () => undefined,
    };
    bindTranscriptMediaPlayerClients(manual);
    assert.strictEqual(transcriptMediaPlayerClients()?.prepare, manual.prepare);
  })
);

it("download record lookup base behavior", () => {
  const populated = new Map([
    ["a", { id: "a", title: "one", taskKind: "download" as const, filePath: "/a.mp4" }],
    ["b", { id: "b", title: "two", taskKind: "download" as const, filePath: "/b.mp4" }],
  ]);
  for (const id of ["a", "b", "missing"] as const) {
    assert.equal(strictSource.findDownloadRecord(populated, id), call(baseSource, "findDownloadRecord", populated, id));
  }
});

it("comparator rejects five lossy structural counterexamples", () => {
  same(vm.runInNewContext("new Map([[1, 2]])"), vm.runInNewContext("new Map([[1, 2]])"));
  same(
    {
      callback: function callback(value: unknown) {
        return value;
      },
    },
    {
      callback: function callback(value: unknown) {
        return value;
      },
    }
  );
  assert.throws(() => same(vm.runInNewContext("new globalThis.Set([1])"), [1]), comparatorMismatch);
  assert.throws(
    () => same(vm.runInNewContext("new Map([[1, 2]])"), vm.runInNewContext("new Map([[1, 3]])")),
    comparatorMismatch
  );
  const symbol = Symbol("extra");
  assert.throws(() => same({ a: 1, [symbol]: 2 }, { a: 1 }), comparatorMismatch);
  assert.throws(() => same({ 0: "x", length: 1, extra: true }, { 0: "x", length: 1 }), comparatorMismatch);
  assert.throws(
    () =>
      same(
        {
          a: 1,
          callback: function act(value: unknown) {
            return value;
          },
        },
        { a: 1 }
      ),
    comparatorMismatch
  );
  assert.throws(() => same(Object.assign([1], { extra: 2 }), [1]), comparatorMismatch);
  const sparse: unknown[] = [];
  sparse.length = 2;
  sparse[1] = 1;
  assert.throws(() => same(sparse, [undefined, 1]), comparatorMismatch);
  assert.throws(() => same({ x: undefined }, {}), comparatorMismatch);
  assert.throws(() => same(Number.NaN, null), comparatorMismatch);
  assert.throws(() => same(-0, 0), comparatorMismatch);
});

it("live player readers preserve every getter and proxy access", async () => {
  const port = await import("../src/renderer/src/components/transcript/TranscriptVideoJsPlayer.model.js");
  const base = await loadBaseVideoJsReaders();
  for (const proxy of [false, true]) {
    for (const mode of ["clock", "clock-short", "clock-changing", "string", "object", "empty", "message-short"]) {
      const run = (reader: (input: unknown) => unknown) => {
        const trace: unknown[] = [];
        let count = 0;
        let messages = 0;
        const error = {
          get message(): unknown {
            trace.push(["message", ++messages]);
            return mode === "message-short" ? 0 : `message-${messages}`;
          },
        };
        const target = {
          get currentTime(): unknown {
            trace.push("currentTime");
            return mode === "clock-short" || (mode === "clock-changing" && count > 0) ? "bad" : ++count;
          },
          get duration(): unknown {
            trace.push("duration");
            return ++count;
          },
          get error(): unknown {
            trace.push(["error", ++count]);
            return mode === "string" ? `${count}` : mode === "empty" ? null : error;
          },
        };
        const input = proxy
          ? new Proxy(target, {
              get: (object, key, receiver) => {
                trace.push(["get", key]);
                return Reflect.get(object, key, receiver);
              },
              has: (object, key) => {
                trace.push(["has", key]);
                return Reflect.has(object, key);
              },
            })
          : target;
        return { result: reader(input), trace };
      };
      const name = mode.startsWith("clock") ? "readPlayerClock" : "readPlayerError";
      same(run(port[name]), run(base[name]));
    }
  }
});

it("player error changing getters preserve failure names and full access traces", async () => {
  const port = await import("../src/renderer/src/components/transcript/TranscriptVideoJsPlayer.model.js");
  const base = await loadBaseVideoJsReaders();
  for (const mode of ["message", "error"]) {
    const run = (reader: (input: unknown) => unknown) => {
      const trace: unknown[] = [];
      let count = 0;
      const error = new Proxy(
        {
          get message(): unknown {
            return ++count === 1 ? "first" : undefined;
          },
        },
        {
          get: (object, key, receiver) => {
            trace.push(["get", key]);
            return Reflect.get(object, key, receiver);
          },
          has: (object, key) => {
            trace.push(["has", key]);
            return Reflect.has(object, key);
          },
        }
      );
      const state = {
        get error(): unknown {
          trace.push("error");
          return mode === "message" ? error : ++count === 1 ? "first" : undefined;
        },
      };
      return { errorName: thrownBy(() => reader(state)).name, trace };
    };
    same(run(port.readPlayerError), run(base.readPlayerError));
  }
});

it("native media errors preserve falsy scalars and changing message traces", async () => {
  const port = await import("../src/renderer/src/components/transcript/TranscriptVideoJsPlayer.model.js");
  const base = await loadBaseVideoJsReaders();
  for (const error of [false, 0, "", Number.NaN, null, undefined, true, 1, "fault"]) {
    same(port.readMediaElementError({ error }), base.readMediaElementError({ error }));
  }
  for (const values of [["first", undefined], ["first", "second", "third"], ["", "unused"], [42]]) {
    const run = (reader: (input: unknown) => unknown) => {
      const trace: unknown[] = [];
      let index = 0;
      const error = new Proxy(
        {
          get message(): unknown {
            return values[index++];
          },
          get code(): unknown {
            return index++;
          },
        },
        {
          get: (object, key, receiver) => {
            trace.push(["get", key]);
            return Reflect.get(object, key, receiver);
          },
          has: (object, key) => {
            trace.push(["has", key]);
            return Reflect.has(object, key);
          },
        }
      );
      const media = new Proxy(
        { error },
        {
          get: (object, key, receiver) => {
            trace.push(["get", key]);
            return Reflect.get(object, key, receiver);
          },
          has: (object, key) => {
            trace.push(["has", key]);
            return Reflect.has(object, key);
          },
        }
      );
      if (values[1] === undefined && values[0] === "first") {
        return { errorName: thrownBy(() => reader(media)).name, trace };
      }
      return { result: reader(media), trace };
    };
    same(run(port.readMediaElementError), run(base.readMediaElementError));
  }
});

it("frame readers preserve inherited accessors and avoid proxy has traps", () => {
  for (const kind of ["Video", "Image"] as const) {
    const name = `read${kind}AspectRatio` as const;
    const keys = kind === "Video" ? ["videoWidth", "videoHeight"] : ["naturalWidth", "naturalHeight"];
    for (const mode of ["inherited", "has-false", "has-throws", "changing"]) {
      const run = (reader: (input: unknown) => unknown) => {
        const trace: unknown[] = [];
        let count = 0;
        const prototype = Object.defineProperties(
          {},
          {
            [keys[0]]: {
              get: () => {
                trace.push(keys[0]);
                return mode === "changing" ? 100 + ++count : 1920;
              },
            },
            [keys[1]]: {
              get: () => {
                trace.push(keys[1]);
                return 1080;
              },
            },
          }
        );
        const target = Object.create(prototype);
        const input =
          mode === "inherited"
            ? target
            : new Proxy(target, {
                get: (object, key, receiver) => {
                  trace.push(["get", key]);
                  return Reflect.get(object, key, receiver);
                },
                has: (_object, key) => {
                  trace.push(["has", key]);
                  if (mode === "has-throws") throw new Error("unexpected has");
                  return false;
                },
              });
        return { result: reader(input), trace };
      };
      same(
        run(kind === "Video" ? strictFrame.readVideoAspectRatio : strictFrame.readImageAspectRatio),
        run((input) => call(baseFrame, name, input))
      );
    }
  }
});

it("comparator distinguishes intrinsic bytes prototypes descriptors and decorated functions", () => {
  same(vm.runInNewContext("({ x: [1, 2] })"), { x: [1, 2] });
  same(vm.runInNewContext("/a/g"), /a/g);
  assert.throws(() => same(/a/g, /b/i), comparatorMismatch);
  assert.throws(() => same(Uint8Array.of(1).buffer, Uint8Array.of(2).buffer), comparatorMismatch);
  assert.throws(
    () => same(new DataView(Uint8Array.of(1).buffer), new DataView(Uint8Array.of(2).buffer)),
    comparatorMismatch
  );
  assert.throws(() => same(Uint16Array.of(1), Uint16Array.of(2)), comparatorMismatch);
  assert.throws(() => same(Object.create(null), {}), comparatorMismatch);
  assert.throws(() => same(Object.create({ x: 1 }), Object.create({ x: 2 })), comparatorMismatch);
  class First {
    x = 1;
  }
  class Second {
    x = 1;
  }
  assert.throws(() => same(new First(), new Second()), comparatorMismatch);
  assert.throws(
    () =>
      same(
        {
          get x() {
            return 1;
          },
        },
        { x: 1 }
      ),
    comparatorMismatch
  );
  assert.throws(() => same(Object.defineProperty({}, "x", { value: 1 }), { x: 1 }), comparatorMismatch);
  const left = Object.assign(function callback() {}, { x: 1 });
  const right = Object.assign(function callback() {}, { x: 2 });
  assert.throws(() => same(left, right), comparatorMismatch);
  const error = (message: string, code: number, name = "Error") =>
    Object.assign(new Error(message), { stack: "fixed stack", code, name });
  assert.throws(() => same(error("a", 1), error("a", 2)), comparatorMismatch);
  assert.throws(() => same(error("a", 1), error("b", 1)), comparatorMismatch);
  assert.throws(() => same(error("a", 1), error("a", 1, "CustomError")), comparatorMismatch);
  same(vm.runInNewContext("new Uint8Array([1,2]).buffer"), Uint8Array.of(1, 2).buffer);
  same(vm.runInNewContext("new DataView(new Uint8Array([1,2]).buffer)"), new DataView(Uint8Array.of(1, 2).buffer));
  assert.throws(() => same(new WeakMap(), new WeakMap()), /Unsupported intrinsic/);
});

it("comparator retains array subclasses view offsets backing sharing and buffer capacity across realms", () => {
  class First extends Array {
    inherited = 1;
  }
  class Second extends Array {
    inherited = 1;
  }
  assert.throws(() => same(new First(1, 2), new Second(1, 2)), comparatorMismatch);
  const custom = (value: number) => {
    class Items extends Array {}
    Object.defineProperty(Items.prototype, "inherited", { value });
    return new Items(1, 2);
  };
  assert.throws(() => same(custom(1), custom(2)), comparatorMismatch);
  same(
    vm.runInNewContext("class Items extends Array {}; new Items(1, 2)"),
    (() => {
      class Items extends Array {}
      return new Items(1, 2);
    })()
  );
  for (const View of [DataView, Uint8Array]) {
    assert.throws(
      () => same(new View(Uint8Array.of(9, 1, 2).buffer, 1, 2), new View(Uint8Array.of(1, 2).buffer, 0, 2)),
      comparatorMismatch
    );
    assert.throws(
      () => same(new View(new ArrayBuffer(4), 0, 2), new View(new ArrayBuffer(4), 1, 2)),
      comparatorMismatch
    );
    const buffer = Uint8Array.of(1, 2).buffer;
    assert.throws(
      () => same([new View(buffer), new View(buffer)], [new View(buffer.slice(0)), new View(buffer.slice(0))]),
      comparatorMismatch
    );
    same(
      vm.runInNewContext("new " + View.name + "(new Uint8Array([9,1,2]).buffer, 1, 2)"),
      new View(Uint8Array.of(9, 1, 2).buffer, 1, 2)
    );
  }
  // Construct in the VM too: the capacity probes run on the same engine as the base sandbox.
  const buffer = (capacity: number) => vm.runInNewContext("new ArrayBuffer(2, { maxByteLength: " + capacity + " })");
  assert.throws(() => same(buffer(4), buffer(8)), comparatorMismatch);
  assert.throws(() => same(buffer(2), new ArrayBuffer(2)), comparatorMismatch);
  same(buffer(4), new ArrayBuffer(2, { maxByteLength: 4 }));
  same(vm.runInNewContext("new SharedArrayBuffer(2)"), new SharedArrayBuffer(2));
  assert.throws(() => same(new SharedArrayBuffer(2), new ArrayBuffer(2)), comparatorMismatch);
  assert.throws(
    () =>
      same(
        new Uint8Array(new ArrayBuffer(2, { maxByteLength: 4 })),
        new Uint8Array(new ArrayBuffer(2, { maxByteLength: 4 }))
      ),
    /Unsupported intrinsic/
  );
});

it("frame dimensions of one and non-default aspect styles match base", () => {
  for (const [width, height] of [
    [1, 20],
    [20, 1],
    [1, 1],
    [640, 480],
    [480, 800],
  ]) {
    for (const inherited of [false, true]) {
      const dimensions = Object.defineProperties(
        {},
        {
          videoWidth: { get: () => width },
          videoHeight: { get: () => height },
        }
      );
      const media = inherited ? Object.create(dimensions) : dimensions;
      same(strictFrame.readVideoAspectRatio(media), call(baseFrame, "readVideoAspectRatio", media));
    }
    same(
      strictFrame.transcriptPlayerAspectStyle(width / height),
      call(baseFrame, "transcriptPlayerAspectStyle", width / height)
    );
  }
});

it("position eviction and duration storage round trips match base including key order", () => {
  for (const tied of [false, true]) {
    const positions: Record<string, { seconds: number; updatedAt: number; duration: number }> = {};
    for (let index = 0; index < 117; index++) {
      positions["item-" + index] = {
        seconds: index + 6,
        updatedAt: tied ? Math.floor(index / 4) : index,
        duration: 200,
      };
    }
    same(
      strictPosition.prunePlaybackPositions(positions, 100),
      call(basePosition, "prunePlaybackPositions", positions, 100)
    );
    const run = (save: () => void) => {
      localStorage.setItem(strictPosition.PLAYBACK_POSITION_STORAGE_KEY, JSON.stringify(positions));
      save();
      const serialized = localStorage.getItem(strictPosition.PLAYBACK_POSITION_STORAGE_KEY);
      return { serialized, entries: Object.entries(JSON.parse(serialized ?? "{}")) };
    };
    // The base storage boundary is supplied below; all pruning and serialization is real.
    same(
      run(() => strictPosition.savePlaybackPosition("fresh", 12, 1234, 90)),
      run(() => call(baseStoredPosition, "savePlaybackPosition", "fresh", 12, 1234, 90))
    );
  }
  for (const duration of [0, 1, 0.25]) {
    const raw = JSON.stringify({ sample: { seconds: 12, updatedAt: 1234, duration } });
    same(strictPosition.parsePlaybackPositions(raw), call(basePosition, "parsePlaybackPositions", raw));
    const run = (save: () => void) => {
      localStorage.clear();
      save();
      const serialized = localStorage.getItem(strictPosition.PLAYBACK_POSITION_STORAGE_KEY);
      return { serialized, parsed: strictPosition.parsePlaybackPositions(serialized) };
    };
    same(
      run(() => strictPosition.savePlaybackPosition(12, 1234, duration)("sample")),
      run(() => call(baseStoredPosition, "savePlaybackPosition", "sample", 12, 1234, duration))
    );
    same(
      run(() => strictPosition.savePlaybackPosition("sample", 12, 1234, duration)),
      run(() => call(baseStoredPosition, "savePlaybackPosition", "sample", 12, 1234, duration))
    );
  }
});

it("default production cue adapter sends exact base IPC channel and arguments", async () => {
  const run = async (mod: Record<string, unknown>, bind: () => void) => {
    const invocations: unknown[] = [];
    const invoke = async (channel: string, ...args: unknown[]) => {
      invocations.push([channel, args]);
      return null;
    };
    const original = window.electron.ipcRenderer.invoke;
    window.electron.ipcRenderer.invoke = invoke;
    Reflect.set(globalThis, "__playbackCueFetcher", (...args: unknown[]) =>
      invoke("transcript.getPlaybackCues", ...args)
    );
    try {
      bind();
      const store = createStore();
      await store.set(mod.syncPlaybackCuesAtom as typeof cuesStore.syncPlaybackCuesAtom, {
        downloadTaskId: "session-needing-body",
        identity: "body",
        updatedAt: 9,
        transcriptId: "t1",
        sourceKind: "asr",
        language: null,
        snapshotSourceKind: "asr",
      });
      assert.deepStrictEqual(invocations, [["transcript.getPlaybackCues", ["session-needing-body"]]]);
      return { invocations, state: store.get(mod.playbackCueStateAtom as typeof cuesStore.playbackCueStateAtom) };
    } finally {
      window.electron.ipcRenderer.invoke = original;
      Reflect.deleteProperty(globalThis, "__playbackCueFetcher");
    }
  };
  same(await run(cuesStore, () => bindPlaybackCueSyncClients()), await run(baseCues, () => undefined));
});

it("changing error RHS preserves the native in TypeError message in the same runtime", async () => {
  const port = await import("../src/renderer/src/components/transcript/TranscriptVideoJsPlayer.model.js");
  const base = await loadBaseVideoJsReaders();
  const run = (reader: (...args: unknown[]) => unknown) => {
    const trace: unknown[] = [];
    let count = 0;
    const state = {
      get error() {
        trace.push(++count);
        return count <= 3 ? {} : undefined;
      },
    };
    return { failure: thrownBy(() => reader(state)), trace };
  };
  same(run(port.readPlayerError), run(base.readPlayerError));
});

it("position facade preserves base positional defaults and every exported operation", () => {
  const originalNow = Date.now;
  Date.now = () => 1234;
  const saved = localStorage.getItem(strictPosition.PLAYBACK_POSITION_STORAGE_KEY);
  const positions = Object.fromEntries(
    Array.from({ length: 117 }, (_, i) => [`id-${i}`, { seconds: i + 6, updatedAt: i }])
  );
  const run = (mod: Record<string, unknown>) => {
    const observations: unknown[] = [];
    for (const name of Object.keys(baseStoredPosition)) {
      if (typeof baseStoredPosition[name] !== "function") observations.push([name, mod[name]]);
    }
    const cases: ReadonlyArray<readonly [string, ReadonlyArray<unknown>]> = [
      ["savePlaybackPosition", ["id", 12]],
      ["savePlaybackPosition", ["id", 12, undefined]],
      ["savePlaybackPosition", ["id", 12, 99]],
      ["savePlaybackPosition", ["id", 12, 99, undefined]],
      ["savePlaybackPosition", ["id", 12, undefined, 90]],
      ["savePlaybackPosition", ["id", 12, 99, 90]],
      ["savePlaybackPosition", ["id", 12, 99, 0]],
      ["applyPlaybackPositionWrite", ["id", 12, 90]],
      ["applyPlaybackPositionWrite", ["id", 12, 90, undefined]],
      ["applyPlaybackPositionWrite", ["id", 12, 90, 99]],
      ["applyPlaybackPositionWrite", ["id", 1, 90, 99]],
      ["applyPlaybackPositionWrite", ["id", -1, 90, 99]],
      ["clearPlaybackPosition", ["id"]],
      ["readPlaybackPosition", ["id"]],
      ["loadPlaybackPositions", []],
      ["parsePlaybackPositions", [null]],
      ["parsePlaybackPositions", ['{"id":{"seconds":12,"updatedAt":99,"duration":90}}']],
      ["prunePlaybackPositions", [positions]],
      ["prunePlaybackPositions", [positions, undefined]],
      ["prunePlaybackPositions", [positions, 2]],
      ["planResumeSeek", [30, 29, 120]],
      ["planResumeSeek", [30, 29, 120, undefined]],
      ["planResumeSeek", [30, 29, 120, 0.5]],
      ["isResumablePlaybackPosition", [12, 90]],
      ["playbackPositionWrite", [12, 90]],
    ];
    for (const [name, args] of cases) {
      localStorage.setItem(strictPosition.PLAYBACK_POSITION_STORAGE_KEY, '{"id":{"seconds":20,"updatedAt":10}}');
      observations.push([
        name,
        args.length,
        call(mod, name, ...args),
        localStorage.getItem(strictPosition.PLAYBACK_POSITION_STORAGE_KEY),
      ]);
    }
    return observations;
  };
  try {
    same(run(portPositionFacade), run(baseStoredPosition));
    for (const name of Object.keys(baseStoredPosition)) {
      if (Predicate.isFunction(baseStoredPosition[name])) {
        assert.equal(
          Reflect.get(Object(Reflect.get(portPositionFacade, name)), "length"),
          Reflect.get(Object(baseStoredPosition[name]), "length"),
          name
        );
      }
    }
  } finally {
    Date.now = originalNow;
    if (saved === null) localStorage.removeItem(strictPosition.PLAYBACK_POSITION_STORAGE_KEY);
    else localStorage.setItem(strictPosition.PLAYBACK_POSITION_STORAGE_KEY, saved);
  }
});

it("position native dual overloads preserve data-first and curried results", () => {
  const positions = { id: { seconds: 20, updatedAt: 10 } };
  for (const duration of [undefined, 0, 0.25, 90]) {
    const expected = {
      ...positions,
      other: duration ? { duration, seconds: 12, updatedAt: 99 } : { seconds: 12, updatedAt: 99 },
    };
    same(strictPosition.upsertPlaybackPosition(positions, "other", 12, 99, duration), expected);
    same(strictPosition.upsertPlaybackPosition("other", 12, 99, duration)(positions), expected);
    const run = (curried: boolean) => {
      localStorage.clear();
      if (curried) strictPosition.savePlaybackPosition(12, 99, duration)("other");
      else strictPosition.savePlaybackPosition("other", 12, 99, duration);
      return localStorage.getItem(strictPosition.PLAYBACK_POSITION_STORAGE_KEY);
    };
    localStorage.clear();
    call(baseStoredPosition, "savePlaybackPosition", "other", 12, 99, duration);
    const persisted = localStorage.getItem(strictPosition.PLAYBACK_POSITION_STORAGE_KEY);
    assert.equal(run(false), persisted);
    assert.equal(run(true), persisted);
  }
  same(
    strictPosition.upsertPlaybackPosition(positions, "other", 12, 99),
    strictPosition.upsertPlaybackPosition("other", 12, 99)(positions)
  );
  same(strictPosition.upsertPlaybackPosition(positions, "other", 12, 99), {
    ...positions,
    other: { seconds: 12, updatedAt: 99 },
  });
  for (const curried of [false, true]) {
    localStorage.clear();
    if (curried) strictPosition.savePlaybackPosition(12, 99)("other");
    else strictPosition.savePlaybackPosition("other", 12, 99);
    same(strictPosition.loadPlaybackPositions(), { other: { seconds: 12, updatedAt: 99 } });
    localStorage.clear();
    if (curried) strictPosition.applyPlaybackPositionWrite(12, 90, 99)("other");
    else strictPosition.applyPlaybackPositionWrite("other", 12, 90, 99);
    same(strictPosition.loadPlaybackPositions(), { other: { duration: 90, seconds: 12, updatedAt: 99 } });
  }
  same(strictPosition.prunePlaybackPositions(positions, 0), strictPosition.prunePlaybackPositions(0)(positions));
  same(
    strictPosition.readPlaybackPositionFromMap(positions, "id"),
    strictPosition.readPlaybackPositionFromMap("id")(positions)
  );
  same(
    strictPosition.withoutPlaybackPosition(positions, "id"),
    strictPosition.withoutPlaybackPosition("id")(positions)
  );
  for (const seconds of [-1, 1, 12, 99]) {
    same(
      strictPosition.isResumablePlaybackPosition(seconds, 100),
      strictPosition.isResumablePlaybackPosition(100)(seconds)
    );
    const decision = strictPosition.playbackPositionWrite(seconds, 100);
    same(decision, strictPosition.playbackPositionWrite(100)(seconds));
    same(
      strictPosition.applyPlaybackPositionDecision(positions, "id", decision, 99, 100),
      strictPosition.applyPlaybackPositionDecision("id", decision, 99, 100)(positions)
    );
  }
  for (const epsilon of [undefined, 0, 0.5, 2]) {
    same(strictPosition.planResumeSeek(30, 29, 120, epsilon), strictPosition.planResumeSeek(29, 120, epsilon)(30));
  }
  localStorage.clear();
});

it("comparator retains custom intrinsic subclass prototype chains and cycles across realms", () => {
  for (const intrinsic of [
    "Uint8Array",
    "Map",
    "Set",
    "Date",
    "RegExp",
    "ArrayBuffer",
    "SharedArrayBuffer",
    "DataView",
    "Error",
  ]) {
    const source = (inherited: number) => `(() => {
      class Parent extends ${intrinsic} {}
      class Items extends Parent {}
      Object.defineProperty(Parent.prototype, "inherited", { value: ${inherited}, writable: true });
      Object.defineProperty(Items.prototype, "cycle", { value: Items.prototype });
      const item = new Items(${intrinsic === "DataView" ? "new ArrayBuffer(4)" : intrinsic === "Date" ? "123" : ""});
      if (${intrinsic === "Error"}) Object.defineProperty(item, "stack", { value: "fixed stack" });
      return item;
    })()`;
    same(vm.runInNewContext(source(1)), vm.runInNewContext(source(1)));
    assert.throws(
      () => same(vm.runInNewContext(source(1)), vm.runInNewContext(source(2))),
      comparatorMismatch,
      intrinsic
    );
  }
  for (const intrinsic of ["Uint8Array", "Map", "Set"]) {
    const source = (inherited: number) => `(() => {
      class Items extends ${intrinsic} {}
      Object.defineProperty(Items.prototype, "inherited", { value: ${inherited} });
      return new Items();
    })()`;
    same(vm.runInNewContext(source(1)), vm.runInNewContext(source(1)));
    assert.throws(
      () => same(vm.runInNewContext(source(1)), vm.runInNewContext(source(2))),
      comparatorMismatch,
      intrinsic
    );
  }
});

it("remaining native dual overloads agree in both calling forms", async () => {
  const session = {
    downloadId: "a",
    started: true,
    filePath: "/a",
    isAudio: false,
    subtitle: null,
    thumbnail: null,
    title: "A",
    playWhenReady: false,
    seekTo: null,
  };
  const input = { downloadId: "b", filePath: "/b", isAudio: true, subtitle: null, thumbnail: null, title: "B" };
  same(
    strictPlayback.isTranscriptDetailPath("/downloads/a/transcript", "a"),
    strictPlayback.isTranscriptDetailPath("a")("/downloads/a/transcript")
  );
  same(strictPlayback.playbackSeekPercent(12, 100), strictPlayback.playbackSeekPercent(100)(12));
  const track = { left: 5, width: 100 };
  same(
    strictPlayback.playbackSeekTimeFromClientX(55, track, 120),
    strictPlayback.playbackSeekTimeFromClientX(track, 120)(55)
  );
  same(strictPlayback.shouldKeepPlaybackSession(session, "b"), strictPlayback.shouldKeepPlaybackSession("b")(session));
  same(strictPlayback.isNowPlayingLibraryItem(session, "a"), strictPlayback.isNowPlayingLibraryItem("a")(session));
  same(
    playbackStore.mergeEnsurePlaybackSession(session, input),
    playbackStore.mergeEnsurePlaybackSession(input)(session)
  );
  same(playbackStore.mergeTakePlaybackSession(session, input), playbackStore.mergeTakePlaybackSession(input)(session));
  same(playbackStore.releaseIdlePlayback(session, "a"), playbackStore.releaseIdlePlayback("a")(session));
  const clock = { currentTime: 10, duration: 100, playing: false };
  const nextClock = { ...clock, playing: true };
  same(
    playbackStore.shouldPublishPlaybackClock(clock, nextClock),
    playbackStore.shouldPublishPlaybackClock(nextClock)(clock)
  );
  const ids = ["a", "b", "c"];
  same(strictPlaylist.appendPlaybackPlaylistItem(ids, "d"), strictPlaylist.appendPlaybackPlaylistItem("d")(ids));
  same(strictPlaylist.promotePlaybackPlaylistItem(ids, "b"), strictPlaylist.promotePlaybackPlaylistItem("b")(ids));
  same(strictPlaylist.reorderPlaybackPlaylist(ids, "a", "c"), strictPlaylist.reorderPlaybackPlaylist("a", "c")(ids));
  same(strictPlaylist.resolvePlaylistSkip(ids, "a", 1), strictPlaylist.resolvePlaylistSkip("a", 1)(ids));
  const playable = (id: string) => id === "c";
  same(
    strictPlaylist.resolvePlayablePlaylistSkip(ids, "a", 1, playable),
    strictPlaylist.resolvePlayablePlaylistSkip("a", 1, playable)(ids)
  );
  same(playlistStore.finishPlaybackPlaylistIds(ids, "b"), playlistStore.finishPlaybackPlaylistIds("b")(ids));
  same(
    playlistStore.reorderPlaybackPlaylistHead(ids, "a", "c"),
    playlistStore.reorderPlaybackPlaylistHead("a", "c")(ids)
  );
  const progress = { downloadId: "a", currentTime: 12, duration: 100 };
  same(
    playlistStore.nextPlaylistPlaybackProgress({}, progress),
    playlistStore.nextPlaylistPlaybackProgress(progress)({})
  );
  const box = { left: 5, top: 10, width: 80, height: 40 };
  const destination = { left: 50, top: 60, width: 40, height: 80 };
  same(strictFly.playlistFlyTransform(box, destination), strictFly.playlistFlyTransform(destination)(box));
  same(
    strictFly.playlistFlyDestination(box, destination, box),
    strictFly.playlistFlyDestination(destination, box)(box)
  );
  const HashMap = await import("effect/HashMap");
  const nativeRecords = HashMap.empty<string, strictSource.PlaybackDownloadRecord>();
  same(
    strictSource.findDownloadRecordFromMap(nativeRecords, "a"),
    strictSource.findDownloadRecordFromMap("a")(nativeRecords)
  );
  const records: ReadonlyMap<string, strictSource.PlaybackDownloadRecord> = vm.runInNewContext("new Map()");
  same(strictSource.findDownloadRecord(records, "a"), strictSource.findDownloadRecord("a")(records));
  const player = await import("../src/renderer/src/components/transcript/TranscriptVideoJsPlayer.model.js");
  const seek = (curried: boolean) => {
    const calls: number[] = [];
    const media = { currentTime: 0 };
    const store = { seek: (seconds: number) => calls.push(seconds) };
    if (curried) player.seekPlayer(media, 12)(store);
    else player.seekPlayer(store, media, 12);
    return { calls, media };
  };
  same(seek(false), seek(true));
  const request = { downloadTaskId: null, identity: null, updatedAt: 0 };
  same(
    cuesStore.planPlaybackCueSync(cuesStore.EMPTY_PLAYBACK_CUES, request),
    cuesStore.planPlaybackCueSync(request)(cuesStore.EMPTY_PLAYBACK_CUES)
  );
  const token = {
    downloadTaskId: "a",
    identity: "a",
    language: null,
    requestId: 1,
    snapshotSourceKind: null,
    sourceKind: "asr" as const,
    transcriptId: "t",
    updatedAt: 1,
  };
  same(cuesStore.playbackCueResponseMatches(token, 2, null), cuesStore.playbackCueResponseMatches(2, null)(token));
  const sync = async (curried: boolean) => {
    const writes: unknown[] = [];
    const ports = { getPlaybackCues: async () => null };
    const previous = { ...cuesStore.EMPTY_PLAYBACK_CUES, downloadTaskId: "a", identity: "a" };
    const read = () => previous;
    const write = (next: cuesStore.PlaybackCueState) => {
      writes.push(next);
    };
    if (curried) await cuesStore.runPlaybackCueSync(previous, request, read, write)(ports);
    else await cuesStore.runPlaybackCueSync(ports, previous, request, read, write);
    return writes;
  };
  same(await sync(false), await sync(true));
});

it("comparator rejects concealed intrinsic brands deliberately and handles arbitrary constructor cycles", () => {
  for (const [intrinsic, left, right] of [
    ["Map", '[["key", 1]]', '[["key", 2]]'],
    ["Set", "[1]", "[2]"],
    ["Date", "1", "2"],
    ["ArrayBuffer", "1", "2"],
  ]) {
    const source = (args: string) => `(() => { class Items extends ${intrinsic} {};
      Object.defineProperty(Items.prototype, Symbol.toStringTag, { value: "Object" });
      return new Items(${args}); })()`;
    assert.throws(() => same(vm.runInNewContext(source(left)), vm.runInNewContext(source(right))), comparatorMismatch);
  }
  for (const intrinsic of ["Map", "Set", "ArrayBuffer", "SharedArrayBuffer", "DataView"]) {
    const source = `(() => { class A extends ${intrinsic} {}; class B extends A {}; class C extends B {}; class D extends C {};
      C.prototype.back = D; D.cycle = A.prototype;
      return new D(${intrinsic === "DataView" ? "new ArrayBuffer(4)" : ""}); })()`;
    same(vm.runInNewContext(source), vm.runInNewContext(source));
  }
});

it("invalid frame ratios retain the base widescreen style", () => {
  for (const ratio of [Number.NaN, 0, -1, Number.POSITIVE_INFINITY]) {
    const expected = call(baseFrame, "transcriptPlayerAspectStyle", ratio);
    same(strictFrame.transcriptPlayerAspectStyle(ratio), expected);
    assert.equal(Reflect.get(Object(expected), "--transcript-video-aspect"), String(16 / 9));
  }
});

it("all 22 base builders load despite throwing desktop and workspace disk markers", () => {
  const result = spawnSync("python", ["apps/desktop/test/transcript-playback-disk-probe.py"], {
    cwd: process.cwd(),
    encoding: "utf8",
    timeout: 120_000,
  });
  assert.equal(
    result.status,
    0,
    `disk-marker base-builder probe failed (status=${result.status}, signal=${result.signal}, error=${result.error?.message}):\n${result.stdout}\n${result.stderr}`
  );
  assert.ok(result.stdout.includes("22/22 base builders loaded with disk markers"));
}, 130_000);

it("mixed persisted playlist rows retain base parser and storage-load behavior", async () => {
  const baseStoredPlaylist = loadCjs(await bundleBase("apps/desktop/src/renderer/src/lib/transcript-playlist.ts"), {
    localStorage,
  });
  const mixed = [
    " a ",
    null,
    3,
    false,
    true,
    {},
    ["nested"],
    "",
    "  ",
    "b",
    "a",
    ...Array.from({ length: 130 }, (_, i) => `id-${i}`),
  ];
  for (const rows of [["a", null, "b"], ["a", 3, "b"], ["a", false, "b"], mixed]) {
    const raw = JSON.stringify(rows);
    same(strictPlaylist.parsePlaybackPlaylist(raw), call(basePlaylist, "parsePlaybackPlaylist", raw));
    localStorage.setItem(strictPlaylist.PLAYBACK_PLAYLIST_STORAGE_KEY, raw);
    same(strictPlaylist.loadPlaybackPlaylist(), call(baseStoredPlaylist, "loadPlaybackPlaylist"));
  }
});

it("comparator closed domain rejects reassigned constructors integrity loss and proxies", () => {
  for (const [intrinsic, left, right] of [
    ["Map", '[["key", 1]]', '[["key", 2]]'],
    ["Set", "[1]", "[2]"],
    ["Date", "1", "2"],
    ["ArrayBuffer", "1", "2"],
  ]) {
    const source = (args: string) =>
      `(() => { class Items extends ${intrinsic} {}; const value = new Items(${args}); function Reassigned() {}; Reassigned.prototype = value; value.constructor = Reassigned; return value; })()`;
    assert.throws(() => same(vm.runInNewContext(source(left)), vm.runInNewContext(source(right))), comparatorMismatch);
  }
  for (const integrity of [Object.preventExtensions, Object.seal, Object.freeze]) {
    assert.throws(() => same({}, integrity({})), comparatorMismatch);
  }
  const dateProxy = (n: number) =>
    new Proxy(new Date(n), {
      get(target, key) {
        const value = Reflect.get(target, key);
        return value instanceof Function ? value.bind(target) : value;
      },
    });
  assert.throws(() => same(dateProxy(1), dateProxy(2)), comparatorMismatch);
  for (const intrinsic of [new Map(), vm.runInNewContext("new globalThis.Set()"), new ArrayBuffer(1)]) {
    assert.throws(
      () => same(new Proxy(intrinsic, {}), new Proxy(intrinsic, {})),
      /Unsupported intrinsic in comparison: Proxy/
    );
  }
  const revoked = Proxy.revocable({}, {});
  revoked.revoke();
  assert.throws(() => same(revoked.proxy, {}), /Unsupported intrinsic in comparison: Proxy/);
  assert.throws(
    () => same({ constructor: 1 }, { constructor: 1 }),
    /Unsupported intrinsic in comparison: own constructor/
  );
  assert.throws(() => same(Object.create(Map.prototype), Object.create(Map.prototype)), /Unsupported intrinsic/);
  same([Number.NaN, -0, 1n, undefined, null], [Number.NaN, -0, 1n, undefined, null]);
});

it("comparator reads intrinsic expression flags despite equal own shadows", () => {
  assert.throws(() => same(/a/g, /a/), assert.AssertionError);
  for (const flag of [
    "hasIndices",
    "global",
    "ignoreCase",
    "multiline",
    "dotAll",
    "unicode",
    "unicodeSets",
    "sticky",
  ]) {
    const letter = {
      hasIndices: "d",
      global: "g",
      ignoreCase: "i",
      multiline: "m",
      dotAll: "s",
      unicode: "u",
      unicodeSets: "v",
      sticky: "y",
    }[flag];
    const a = new RegExp("a", letter);
    const b = /a/;
    for (const value of [a, b]) Object.defineProperty(value, flag, { value: false });
    assert.equal(Object.getOwnPropertyDescriptor(RegExp.prototype, flag)?.get?.call(a), true);
    assert.equal(Object.getOwnPropertyDescriptor(RegExp.prototype, flag)?.get?.call(b), false);
    assert.throws(() => same(a, b), assert.AssertionError, flag);
  }
});

it("comparator reads buffer and view slots without invoking own accessors", () => {
  for (const make of [
    () => function fixture() {},
    () => new ArrayBuffer(4),
    () => new SharedArrayBuffer(4),
    () => new Uint8Array([1, 2]),
    () => new DataView(new ArrayBuffer(4)),
    () => new Date(42),
    () =>
      Object.defineProperty(new Error("original"), "stack", {
        value: "fixture stack",
        configurable: true,
        writable: true,
      }),
  ]) {
    const a = make();
    const b = make();
    for (const value of [a, b]) {
      // Materialize engine-lazy stack data before installing throwing Error fields.
      Object.getOwnPropertyDescriptor(value, "stack");
      for (const key of [
        "buffer",
        "byteOffset",
        "byteLength",
        "maxByteLength",
        "resizable",
        "growable",
        "valueOf",
        "name",
        "message",
      ]) {
        Object.defineProperty(value, key, {
          configurable: true,
          get() {
            throw new Error("override must not run");
          },
        });
      }
    }
    same(a, b);
  }
  const a = new Uint8Array([1, 2]);
  const b = new Uint8Array([1, 3]);
  for (const value of [a, b]) Object.defineProperty(value, "buffer", { value: null });
  assert.throws(() => same(a, b), assert.AssertionError);
});

for (const synchronous of [false, true])
  it(`production cue client failures and identical retries match base sync=${synchronous}`, async () => {
    const run = async (era: "legacy" | "port") => {
      const calls: unknown[] = [];
      let failing = true;
      const ipcRenderer = {
        invoke: (channel: string, ...args: unknown[]) => {
          calls.push([channel, args]);
          if (!failing) return Promise.resolve(null);
          if (synchronous) throw new Error("invoke failed");
          return Promise.reject(new Error("invoke failed"));
        },
        on: () => () => undefined,
        removeListener: () => undefined,
      };
      const mod = loadCjs(
        await (era === "legacy" ? bundleLegacyComponent : bundlePortComponent)(
          "apps/desktop/src/renderer/src/store/" +
            (era === "legacy" ? "transcript-playback-cues.ts" : "transcript-playback-cues.clients.ts"),
          era === "port"
            ? '\nexport { syncPlaybackCuesAtom, playbackCueStateAtom } from "./transcript-playback-cues";'
            : ""
        ),
        { window: { electron: { ipcRenderer } } }
      );
      if (era === "port") mod.bindPlaybackCueSyncClients();
      const store = createStore();
      const request = {
        downloadTaskId: "d",
        identity: "t\0asr\0\0asr",
        transcriptId: "t",
        sourceKind: "asr",
        snapshotSourceKind: "asr",
        language: null,
        updatedAt: 1,
        paused: false,
      };
      const states: unknown[] = [];
      for (let attempt = 0; attempt < 3; attempt++) {
        failing = attempt < 2;
        const completion = store.set(mod.syncPlaybackCuesAtom, request);
        assert.equal(typeof completion.then, "function", "sync atom retains Promise<void> contract");
        assert.equal(await completion, undefined, "both failure forms resolve");
        const state = store.get(mod.playbackCueStateAtom);
        assert.equal(state.inflight, null, "failure clears its owned token");
        states.push(state);
        assert.equal(calls.length, attempt + 1, "identical request retries after failure");
      }
      return { calls, states };
    };
    same(await run("port"), await run("legacy"));
  });

it("session take inputs preserve base defaults and numeric allowances", () => {
  const baseInput = { downloadId: "d", filePath: null, isAudio: false, subtitle: null, thumbnail: null, title: "T" };
  for (const input of [
    baseInput,
    { ...baseInput, seekTo: null },
    { ...baseInput, seekTo: 0 },
    { ...baseInput, seekTo: 7 },
    { ...baseInput, seekTo: Number.NaN },
    { ...baseInput, seekTo: Number.POSITIVE_INFINITY },
  ]) {
    const oldStore = createStore();
    const newStore = createStore();
    oldStore.set(basePlaybackStore.takePlaybackSessionAtom, input);
    newStore.set(playbackStore.takePlaybackSessionAtom, input);
    same(newStore.get(playbackStore.playbackSessionAtom), oldStore.get(basePlaybackStore.playbackSessionAtom));
    same(newStore.get(playbackStore.playbackClockAtom), oldStore.get(basePlaybackStore.playbackClockAtom));
  }
});

// Only the IPC boundary is supplied; both eras keep their real client and atom orchestration.
const cueClientModule = async (
  era: "legacy" | "port",
  invoke: (channel: string, ...args: unknown[]) => unknown,
  addition = ""
) => {
  const entry =
    "apps/desktop/src/renderer/src/store/" +
    (era === "legacy" ? "transcript-playback-cues.ts" : "transcript-playback-cues.clients.ts");
  const exports =
    era === "port" ? '\nexport { syncPlaybackCuesAtom, playbackCueStateAtom } from "./transcript-playback-cues";' : "";
  const mod = loadCjs(
    await (era === "legacy" ? bundleLegacyComponent : bundlePortComponent)(entry, exports + addition),
    {
      window: { electron: { ipcRenderer: { invoke, on: () => () => undefined, removeListener: () => undefined } } },
    }
  );
  if (era === "port") mod.bindPlaybackCueSyncClients();
  return mod;
};

const cueClientRequest = (id: string) => ({
  downloadTaskId: id,
  identity: id + "\0asr\0\0asr",
  transcriptId: id,
  sourceKind: "asr",
  snapshotSourceKind: "asr",
  language: null,
  updatedAt: 1,
  paused: false,
});

const cueClientPayload = (id: string) => ({
  transcriptId: id,
  sourceKind: "asr",
  snapshotSourceKind: "asr",
  language: null,
  updatedAt: 1,
  segments: [
    { id: "s", text: id, startMs: 0, endMs: 1000, sortIndex: 0, confidence: null, speakerId: null, words: ["drop"] },
  ],
});

it("production cue rejection retries on the base recovery microtask in the store realm", async () => {
  const run = async (era: "legacy" | "port") => {
    const calls: unknown[] = [];
    const mod = await cueClientModule(
      era,
      (channel, ...args) => {
        calls.push([channel, args]);
        return rejectFixture();
      },
      '\nexport const rejectFixture = () => Promise.reject(new Error("reject"));'
    );
    // The fixture is evaluated inside the store sandbox, so await uses its native Promise.
    const rejectFixture = mod.rejectFixture;
    const store = createStore();
    const first = store.set(mod.syncPlaybackCuesAtom, cueClientRequest("d"));
    assert.deepEqual(calls, [["transcript.getPlaybackCues", ["d"]]], "initial IPC invokes before any await");
    await Promise.resolve();
    const beforeRetry = store.get(mod.playbackCueStateAtom);
    assert.equal(beforeRetry.inflight, null, "rejection clears the token on the first recovery microtask");
    const second = store.set(mod.syncPlaybackCuesAtom, cueClientRequest("d"));
    assert.deepEqual(
      calls,
      [
        ["transcript.getPlaybackCues", ["d"]],
        ["transcript.getPlaybackCues", ["d"]],
      ],
      "identical retry invokes before any await"
    );
    const issuedByRetry = calls.length;
    assert.equal(await first, undefined);
    assert.equal(await second, undefined);
    const final = store.get(mod.playbackCueStateAtom);
    assert.equal(final.requestId, 2, "each admitted request increments exactly once");
    return { calls, beforeRetry, issuedByRetry, final };
  };
  same(await run("port"), await run("legacy"));
});

it("production cue successful payload preserves complete state and loaded deduplication", async () => {
  const run = async (era: "legacy" | "port") => {
    const calls: unknown[] = [];
    const mod = await cueClientModule(era, (channel, ...args) => {
      calls.push([channel, args]);
      return Promise.resolve(cueClientPayload("d"));
    });
    const store = createStore();
    const first = store.set(mod.syncPlaybackCuesAtom, cueClientRequest("d"));
    assert.deepEqual(calls, [["transcript.getPlaybackCues", ["d"]]], "success IPC invokes immediately");
    const pending = store.get(mod.playbackCueStateAtom);
    assert.equal(await first, undefined);
    const loaded = store.get(mod.playbackCueStateAtom);
    assert.equal(loaded.loaded, true, "matching success marks cues loaded");
    assert.equal(loaded.requestId, 1, "success does not increment the captured request counter");
    assert.equal(loaded.inflight, null, "success clears its token");
    same(loaded.segments, [
      { confidence: null, endMs: 1000, id: "s", sortIndex: 0, speakerId: null, startMs: 0, text: "d" },
    ]);
    const second = store.set(mod.syncPlaybackCuesAtom, cueClientRequest("d"));
    assert.deepEqual(calls, [["transcript.getPlaybackCues", ["d"]]], "identical loaded request issues no new fetch");
    assert.equal(await second, undefined);
    const final = store.get(mod.playbackCueStateAtom);
    assert.equal(final, loaded, "loaded no-work branch preserves state identity");
    return { calls, pending, loaded, final };
  };
  same(await run("port"), await run("legacy"));
});

for (const rejectA of [false, true])
  it(`production cue interleaving preserves newer retry token after late A reject=${rejectA}`, async () => {
    const run = async (era: "legacy" | "port") => {
      const calls: unknown[] = [];
      let failB = true;
      let resolveA: (value: unknown) => void = () => undefined;
      let rejectPendingA: (reason: unknown) => void = () => undefined;
      let resolveB: (value: unknown) => void = () => undefined;
      const mod = await cueClientModule(era, (channel, ...args) => {
        calls.push([channel, args]);
        if (args[0] === "A")
          return new Promise((resolve, reject) => {
            resolveA = resolve;
            rejectPendingA = reject;
          });
        if (failB) throw new Error("sync B");
        return new Promise((resolve) => {
          resolveB = resolve;
        });
      });
      const store = createStore();
      const states: unknown[] = [];
      const a = store.set(mod.syncPlaybackCuesAtom, cueClientRequest("A"));
      assert.deepEqual(calls, [["transcript.getPlaybackCues", ["A"]]], "A synchronous IPC prefix");
      states.push(store.get(mod.playbackCueStateAtom));
      const b = store.set(mod.syncPlaybackCuesAtom, cueClientRequest("B"));
      assert.deepEqual(
        calls,
        [
          ["transcript.getPlaybackCues", ["A"]],
          ["transcript.getPlaybackCues", ["B"]],
        ],
        "B synchronous IPC prefix"
      );
      assert.equal(store.get(mod.playbackCueStateAtom).inflight, null, "sync throw clears B in the calling turn");
      states.push(store.get(mod.playbackCueStateAtom));
      assert.equal(await b, undefined, "sync throw resolves the operation");
      failB = false;
      const retry = store.set(mod.syncPlaybackCuesAtom, cueClientRequest("B"));
      assert.deepEqual(
        calls,
        [
          ["transcript.getPlaybackCues", ["A"]],
          ["transcript.getPlaybackCues", ["B"]],
          ["transcript.getPlaybackCues", ["B"]],
        ],
        "identical B retry invokes immediately"
      );
      const owned = store.get(mod.playbackCueStateAtom).inflight;
      assert.equal(owned.downloadTaskId, "B", "retry owns a live B token");
      states.push(store.get(mod.playbackCueStateAtom));
      if (rejectA) rejectPendingA(new Error("late A"));
      else resolveA(cueClientPayload("A"));
      assert.equal(await a, undefined);
      assert.equal(store.get(mod.playbackCueStateAtom).inflight, owned, "late A preserves newer B token");
      states.push(store.get(mod.playbackCueStateAtom));
      resolveB(cueClientPayload("B"));
      assert.equal(await retry, undefined);
      const final = store.get(mod.playbackCueStateAtom);
      assert.equal(final.loaded, true, "B resolves normally");
      assert.equal(final.inflight, null, "B completion clears its token");
      assert.equal(final.requestId, 3, "A, failed B and retry each increment once");
      states.push(final);
      return { calls, states };
    };
    same(await run("port"), await run("legacy"));
  });

for (const kind of ["subclass", "thenable", "thenable-reject", "own-then", "own-then-throw"]) {
  it(`production cue assimilation preserves full base chronology for ${kind}`, async () => {
    const run = async (era: "legacy" | "port") => {
      const trace: unknown[] = [];
      const calls: unknown[] = [];
      let returned = false;
      let thenBeforeReturn = false;
      const noteThen = () => {
        thenBeforeReturn ||= !returned;
        trace.push(["boundary.then", returned]);
      };
      const mod = await cueClientModule(
        era,
        (channel, ...args) => {
          calls.push([channel, args]);
          trace.push("invoke");
          return mod.boundaryResult(kind, cueClientPayload("d"), noteThen);
        },
        `
export const boundaryResult = (kind, payload, noteThen) => {
  if (kind === "own-then" || kind === "own-then-throw") {
    const result = Promise.resolve(payload);
    result.then = function (...args) {
      noteThen();
      if (kind === "own-then-throw") throw new Error("own then must be bypassed");
      return Promise.prototype.then.apply(this, args);
    };
    return result;
  }
  if (kind === "subclass") {
    class P extends Promise {
      then(...args) { noteThen(); return super.then(...args); }
    }
    return P.resolve(payload);
  }
  return { then(resolve, reject) {
    noteThen();
    if (kind === "thenable-reject") return reject(new Error("boundary rejection"));
    return resolve(payload);
  } };
};`
      );
      const store = createStore();
      const unsubscribe = store.sub(mod.playbackCueStateAtom, () => {
        trace.push(["state", store.get(mod.playbackCueStateAtom)]);
      });
      try {
        trace.push(["initial", store.get(mod.playbackCueStateAtom)]);
        const operation = store.set(mod.syncPlaybackCuesAtom, cueClientRequest("d"));
        returned = true;
        trace.push("atom-returned");
        assert.deepEqual(calls, [["transcript.getPlaybackCues", ["d"]]], "IPC prefix remains synchronous");
        assert.equal(thenBeforeReturn, false, "boundary then must wait until after the atom call returns");
        let settled = false;
        const observed = operation.then(
          (value) => {
            settled = true;
            trace.push(["settled", value]);
          },
          (error) => {
            settled = true;
            trace.push(["rejected", error.message]);
          }
        );
        for (let tick = 1; tick <= 8; tick++) {
          await Promise.resolve();
          trace.push(["tick", tick, store.get(mod.playbackCueStateAtom), settled]);
        }
        await observed;
        assert.equal(await operation, undefined, "cue operation resolves void");
        assert.equal(settled, true, "observer includes caller settlement");
        assert.equal(store.get(mod.playbackCueStateAtom).loaded, kind !== "thenable-reject");
        return { calls, trace, thenBeforeReturn, final: store.get(mod.playbackCueStateAtom) };
      } finally {
        unsubscribe();
      }
    };
    const base = await run("legacy");
    same(await run("port"), base);
  });
}

for (const fault of ["projection", "read", "write"]) {
  it(`production cue fulfillment recovery matches base and retries after ${fault} fault`, async () => {
    const run = async (era: "legacy" | "port") => {
      const calls: unknown[] = [];
      const trace: unknown[] = [];
      let armed = false;
      let faultCount = 0;
      const mod = await cueClientModule(
        era,
        (channel, ...args) => {
          calls.push([channel, args]);
          const payload = cueClientPayload("d");
          if (calls.length === 1) {
            armed = true;
            if (fault === "projection") {
              Object.defineProperty(payload, "segments", {
                get() {
                  faultCount++;
                  throw new Error("projection fault");
                },
              });
            }
          }
          return mod.resolvedPayload(payload);
        },
        "\nexport const resolvedPayload = (payload) => Promise.resolve(payload);"
      );
      const store = createStore();
      // Invoke the actual atom writer with faulting accessors, retaining its real client and IPC proxy.
      const get = (target) => {
        if (armed && fault === "read") {
          armed = false;
          faultCount++;
          throw new Error("read fault");
        }
        return store.get(target);
      };
      const set = (target, next) => {
        if (armed && fault === "write") {
          armed = false;
          faultCount++;
          throw new Error("write fault");
        }
        trace.push(["write", next]);
        return store.set(target, next);
      };
      const sync = () =>
        fault === "projection"
          ? store.set(mod.syncPlaybackCuesAtom, cueClientRequest("d"))
          : mod.syncPlaybackCuesAtom.write(get, set, cueClientRequest("d"));
      const initial = store.get(mod.playbackCueStateAtom);
      const operation = sync();
      const pending = store.get(mod.playbackCueStateAtom);
      assert.deepEqual(calls, [["transcript.getPlaybackCues", ["d"]]], "fault attempt invokes synchronously");
      await assert.doesNotReject(operation, "fulfillment fault recovers to resolved void");
      assert.equal(await operation, undefined, "recovered result is void");
      assert.equal(faultCount, 1, "fault must be exercised exactly once");
      const recovered = store.get(mod.playbackCueStateAtom);
      same(recovered, { ...pending, inflight: null });
      assert.equal(recovered.loaded, false, "failed processing leaves request retryable");
      const retry = sync();
      assert.deepEqual(
        calls,
        [
          ["transcript.getPlaybackCues", ["d"]],
          ["transcript.getPlaybackCues", ["d"]],
        ],
        "identical retry invokes immediately"
      );
      const retryPending = store.get(mod.playbackCueStateAtom);
      assert.equal(await retry, undefined, "identical retry resolves void");
      const final = store.get(mod.playbackCueStateAtom);
      assert.equal(final.loaded, true, "retry publishes successful cues");
      assert.equal(final.inflight, null);
      assert.equal(final.requestId, 2);
      same(final.segments, [
        { confidence: null, endMs: 1000, id: "s", sortIndex: 0, speakerId: null, startMs: 0, text: "d" },
      ]);
      return { calls, trace, initial, pending, recovered, retryPending, final, faultCount };
    };
    const base = await run("legacy");
    same(await run("port"), base);
  });
}

it("production cue active-to-empty clears complete state without another fetch like base", async () => {
  const run = async (era: "legacy" | "port") => {
    const calls: unknown[] = [];
    const trace: unknown[] = [];
    const mod = await cueClientModule(
      era,
      (channel, ...args) => {
        calls.push([channel, args]);
        trace.push("invoke");
        return mod.resolvedPayload(cueClientPayload("d"));
      },
      "\nexport const resolvedPayload = (payload) => Promise.resolve(payload);"
    );
    const store = createStore();
    const unsubscribe = store.sub(mod.playbackCueStateAtom, () => {
      trace.push(["state", store.get(mod.playbackCueStateAtom)]);
    });
    try {
      trace.push(["initial", store.get(mod.playbackCueStateAtom)]);
      assert.equal(await store.set(mod.syncPlaybackCuesAtom, cueClientRequest("d")), undefined);
      const active = store.get(mod.playbackCueStateAtom);
      assert.equal(active.loaded, true, "setup loads a real successful request");
      assert.equal(active.segments.length, 1);
      assert.equal(active.requestId, 1);
      trace.push(["active", active]);
      const operation = store.set(mod.syncPlaybackCuesAtom, {
        downloadTaskId: null,
        identity: null,
        updatedAt: 0,
      });
      trace.push("clear-returned");
      let settled = false;
      const observed = operation.then(
        (value) => {
          settled = true;
          trace.push(["settled", value]);
        },
        (error) => {
          settled = true;
          trace.push(["rejected", error.message]);
        }
      );
      for (let tick = 1; tick <= 8; tick++) {
        await Promise.resolve();
        trace.push(["tick", tick, store.get(mod.playbackCueStateAtom), settled]);
      }
      await observed;
      await assert.doesNotReject(operation, "clearing active cues resolves void");
      assert.equal(await operation, undefined);
      assert.equal(settled, true);
      assert.deepEqual(calls, [["transcript.getPlaybackCues", ["d"]]], "clear must not fetch again");
      const final = store.get(mod.playbackCueStateAtom);
      same(final, {
        downloadTaskId: null,
        identity: null,
        inflight: null,
        loaded: false,
        requestId: 2,
        segments: [],
        updatedAt: 0,
      });
      return { calls, trace, active, final };
    } finally {
      unsubscribe();
    }
  };
  const base = await run("legacy");
  same(await run("port"), base);
});
