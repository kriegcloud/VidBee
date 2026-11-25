// @vitest-environment happy-dom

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
import * as playbackStore from "../src/renderer/src/store/transcript-playback.js";
import { bindPlaybackCueSyncClients } from "../src/renderer/src/store/transcript-playback-cues.clients.js";
import * as cuesStore from "../src/renderer/src/store/transcript-playback-cues.js";
import { playbackCueSyncPorts } from "../src/renderer/src/store/transcript-playback-cues.js";
import * as playlistStore from "../src/renderer/src/store/transcript-playlist.js";
import { loadBaseEntry, loadBaseVideoJsReaders } from "./transcript-playback-bundle.js";
import type { TranscriptPlaybackSnapshotView } from "../src/renderer/src/store/TranscriptPlaybackViews.model.js";

let basePosition: Record<string, unknown>;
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

const call = (mod: Record<string, unknown>, name: string, ...args: unknown[]) =>
  (mod[name] as (...params: unknown[]) => unknown)(...args);

/** Compare sandboxed base exports with port modules (plain data, no prototype round-trip). */
const toPlain = (value: unknown): unknown => {
  if (value === null || typeof value !== "object") {
    return value;
  }
  if (value instanceof Map) {
    return Object.fromEntries([...value.entries()].map(([key, entry]) => [key, toPlain(entry)]));
  }
  if (Array.isArray(value)) {
    return value.map(toPlain);
  }
  const record = value as Record<string, unknown>;
  const out: Record<string, unknown> = {};
  for (const key of Object.keys(record)) {
    out[key] = toPlain(record[key]);
  }
  return out;
};

import { isDeepStrictEqual } from "node:util";

const same = (left: unknown, right: unknown): void => {
  const plainLeft = toPlain(left);
  const plainRight = toPlain(right);
  if (isDeepStrictEqual(plainLeft, plainRight)) {
    return;
  }
  // Base modules load in a vm sandbox with distinct prototypes than port ESM.
  assert.equal(JSON.stringify(plainLeft), JSON.stringify(plainRight));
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
  const media = { error: { code: 3 } };
  const clock = { currentTime: 3, duration: 9 };
  same(player.readPlayerClock(clock), baseReaders.readPlayerClock(clock));
  assert.equal(player.readMediaElementError(media), baseReaders.readMediaElementError(media));
  assert.equal(player.readMediaElementError(media), "media-error-3");
});

it("transcripts.ts exports match base differentials", async () => {
  const current = await import("../src/renderer/src/store/transcripts.js");
  const baseKeys = Object.keys(baseTranscripts);
  const currentKeys = Object.keys(current);
  for (const key of ["transcriptMapAtom", "upsertTranscriptAtom", "loadTranscriptMapAtom"]) {
    assert.ok(baseKeys.includes(key), `base missing ${key}`);
    assert.ok(currentKeys.includes(key), `port missing ${key}`);
  }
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
  const portStore = createStore();
  portStore.set(current.upsertTranscriptAtom, snapshot);
  portStore.set(current.upsertTranscriptAtom, snapshotB);
  const baseStore = createStore();
  const baseUpsert = baseTranscripts.upsertTranscriptAtom as typeof current.upsertTranscriptAtom;
  const baseMapAtom = baseTranscripts.transcriptMapAtom as typeof current.transcriptMapAtom;
  baseStore.set(baseUpsert, snapshot);
  baseStore.set(baseUpsert, snapshotB);
  same(portStore.get(current.transcriptMapAtom), baseStore.get(baseMapAtom));

  const statusMap = {
    "task-c": { ...snapshot, downloadTaskId: "task-c", listState: "running" as const },
  };
  globalThis.__transcriptStatusMap = statusMap;
  const ipcRenderer = window.electron.ipcRenderer;
  const priorInvoke = ipcRenderer.invoke.bind(ipcRenderer);
  ipcRenderer.invoke = async (channel: string, ...args: unknown[]) => {
    if (channel.endsWith("getStatusMap")) {
      return statusMap;
    }
    return priorInvoke(channel, ...args);
  };
  await portStore.set(current.loadTranscriptMapAtom);
  ipcRenderer.invoke = priorInvoke;
  const mergedBaseMap = call(baseLibrary, "mergeTranscriptMaps", baseStore.get(baseMapAtom), statusMap);
  baseStore.set(baseMapAtom, mergedBaseMap as Record<string, typeof snapshot>);
  same(portStore.get(current.transcriptMapAtom), baseStore.get(baseMapAtom));
  assert.equal(portStore.get(current.transcriptMapAtom)["task-c"]?.listState, "running");
  assert.equal(baseStore.get(baseMapAtom)["task-c"]?.listState, "running");
  delete globalThis.__transcriptStatusMap;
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
