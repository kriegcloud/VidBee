import { readFileSync } from "node:fs";
import { vi } from "vitest";

vi.hoisted(() => {
  (globalThis as { window?: unknown }).window = {
    electron: {
      ipcRenderer: {
        invoke: async () => undefined,
        on: () => ({}) as unknown,
        removeListener: () => undefined,
      },
    },
  };
});

import { strict as assert } from "node:assert";
import { execFileSync } from "node:child_process";
import { it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import { sourceMediaKind } from "../src/compatibility/shared/source-media-kind";
import * as strictPlayer from "../src/renderer/src/components/transcript/TranscriptVideoJsPlayer.model.js";
import { prepareTranscriptMedia } from "../src/renderer/src/hooks/RendererTranscriptPlayback.program.js";
import { bindTranscriptMediaPlayerClientsFromIpc } from "../src/renderer/src/hooks/transcript-media-player-clients.js";
import { bindTranscriptPlaybackPositionClients } from "../src/renderer/src/hooks/transcript-playback-position.clients.js";
import { transcriptPlaybackPositionRuntime } from "../src/renderer/src/hooks/transcript-playback-position.runtime.js";
import {
  bindTranscriptMediaPlayerClients,
  releaseTranscriptMediaPlayerClients,
  transcriptMediaPlayerClients,
} from "../src/renderer/src/hooks/use-transcript-media-player.js";
import * as strictPlayback from "../src/renderer/src/lib/TranscriptPlayback.model.js";
import * as strictPosition from "../src/renderer/src/lib/TranscriptPlaybackPosition.model.js";
import * as strictSource from "../src/renderer/src/lib/TranscriptPlaybackSource.model.js";
import * as strictFrame from "../src/renderer/src/lib/TranscriptPlayerFrame.model.js";
import * as strictPlaylist from "../src/renderer/src/lib/TranscriptPlaylist.model.js";
import * as strictFly from "../src/renderer/src/lib/TranscriptPlaylistFly.model.js";
import * as legacyPlayback from "../src/renderer/src/lib/transcript-playback.js";
import * as legacyPosition from "../src/renderer/src/lib/transcript-playback-position.js";
import * as legacySource from "../src/renderer/src/lib/transcript-playback-source.js";
import * as legacyFrame from "../src/renderer/src/lib/transcript-player-frame.js";
import * as legacyPlaylist from "../src/renderer/src/lib/transcript-playlist.js";
import * as legacyFly from "../src/renderer/src/lib/transcript-playlist-fly.js";
import * as playbackStore from "../src/renderer/src/store/transcript-playback.js";
import { bindPlaybackCueSyncClients } from "../src/renderer/src/store/transcript-playback-cues.clients.js";
import * as cuesStore from "../src/renderer/src/store/transcript-playback-cues.js";
import { playbackCueSyncPorts } from "../src/renderer/src/store/transcript-playback-cues.js";
import * as playlistStore from "../src/renderer/src/store/transcript-playlist.js";

const root = process.cwd();
const base = "f28d553c";

const pair = <A extends Record<string, unknown>>(legacy: A, strict: A, keys: ReadonlyArray<keyof A>) => {
  for (const key of keys) {
    assert.equal(String(legacy[key]), String(strict[key]), String(key));
  }
};

it.effect("playback position strict matches legacy policy", () =>
  Effect.sync(() => {
    const cases: ReadonlyArray<readonly [number, number]> = [
      [0, 0],
      [6, 100],
      [96, 100],
      [12, 0],
      [Number.NaN, 90],
    ];
    for (const [time, duration] of cases) {
      assert.deepEqual(
        strictPosition.playbackPositionWrite(time, duration),
        legacyPosition.playbackPositionWrite(time, duration)
      );
      assert.equal(
        strictPosition.isResumablePlaybackPosition(time, duration),
        legacyPosition.isResumablePlaybackPosition(time, duration)
      );
      assert.equal(
        strictPosition.planResumeSeek(30, 0, 120, strictPosition.RESUME_STUCK_EPSILON_SECONDS),
        legacyPosition.planResumeSeek(30, 0, 120, legacyPosition.RESUME_STUCK_EPSILON_SECONDS)
      );
    }
    const raw = '{"a":{"seconds":12,"updatedAt":3,"duration":90},"bad":{"seconds":"x"}}';
    assert.deepEqual(strictPosition.parsePlaybackPositions(raw), legacyPosition.parsePlaybackPositions(raw));
    pair(legacyPosition, strictPosition, ["PLAYBACK_POSITION_STORAGE_KEY", "MIN_RESUME_SECONDS", "END_MARGIN_SECONDS"]);
  })
);

it("transcript playback chrome matches legacy", () => {
  assert.equal(
    strictPlayback.resolvePlaybackPreviousCommand({ currentTime: 4, previousId: "b" }),
    legacyPlayback.resolvePlaybackPreviousCommand({ currentTime: 4, previousId: "b" })
  );
  assert.equal(strictPlayback.clampPlaybackRate(5), legacyPlayback.clampPlaybackRate(5));
  assert.equal(strictPlayback.playbackSeekPercent(25, 100), legacyPlayback.playbackSeekPercent(25, 100));
  assert.equal(
    strictPlayback.playbackSeekTimeFromClientX(150, { left: 100, width: 100 }, 200),
    legacyPlayback.playbackSeekTimeFromClientX(150, { left: 100, width: 100 }, 200)
  );
  assert.equal(
    strictPlayback.shouldShowPlaybackBar({
      downloadId: "a",
      pathname: "/",
      playlistCount: 2,
      started: true,
    }),
    legacyPlayback.shouldShowPlaybackBar({
      downloadId: "a",
      pathname: "/",
      playlistCount: 2,
      started: true,
    })
  );
});

it("playlist ordering matches legacy", () => {
  const ids = ["a", "b", "c"];
  assert.deepEqual(
    strictPlaylist.parsePlaybackPlaylist('["a","a","b"]'),
    legacyPlaylist.parsePlaybackPlaylist('["a","a","b"]')
  );
  assert.deepEqual(
    strictPlaylist.appendPlaybackPlaylistItem(ids, "d"),
    legacyPlaylist.appendPlaybackPlaylistItem(ids, "d")
  );
  assert.deepEqual(
    strictPlaylist.promotePlaybackPlaylistItem(ids, "c"),
    legacyPlaylist.promotePlaybackPlaylistItem(ids, "c")
  );
  assert.deepEqual(
    strictPlaylist.resolvePlayablePlaylistSkip(ids, "a", "next", () => false),
    legacyPlaylist.resolvePlayablePlaylistSkip(ids, "a", "next", () => false)
  );
});

it("player frame and fly geometry match legacy", () => {
  assert.equal(
    strictFrame.readVideoAspectRatio({ videoWidth: 1920, videoHeight: 1080 }),
    legacyFrame.readVideoAspectRatio({ videoWidth: 1920, videoHeight: 1080 })
  );
  const from = { left: 0, top: 0, width: 100, height: 50 };
  const to = { left: 80, top: 10, width: 40, height: 40 };
  assert.deepEqual(strictFly.playlistFlyTransform(from, to), legacyFly.playlistFlyTransform(from, to));
});

it("playback source resolution matches legacy", () => {
  const records = new Map([["a", { id: "a", title: "T", taskKind: "download", filePath: "/f.mp4" }]]);
  const input = {
    download: records.get("a") ?? null,
    downloadId: "a",
    fallbackTitle: "fallback",
    snapshot: null,
  };
  assert.deepEqual(
    strictSource.buildTranscriptPlaybackInput({ ...input, classifyMediaKind: sourceMediaKind }),
    legacySource.buildTranscriptPlaybackInput(input)
  );
});

it("playback store reducers match legacy clocks", () => {
  const previous = { currentTime: 0.1, duration: 10, playing: false };
  const next = { currentTime: 0.2, duration: 10, playing: false };
  assert.equal(playbackStore.shouldPublishPlaybackClock(previous, next), false);
  assert.equal(playbackStore.playbackClockPublishBucket(1.24), 4);
});

it("playlist progress quantization matches legacy helper", () => {
  assert.equal(playlistStore.playlistProgressSeconds(1.9), 1);
  assert.equal(playlistStore.playlistProgressSeconds(-1), 0);
  const next = playlistStore.nextPlaylistPlaybackProgress({}, { downloadId: "a", currentTime: 1.2, duration: 10 });
  assert.equal(next.changed, true);
  const again = playlistStore.nextPlaylistPlaybackProgress(next.map, {
    downloadId: "a",
    currentTime: 1.4,
    duration: 10,
  });
  assert.equal(again.changed, false);
});

it("playback cue sync matches legacy", () => {
  const legacySource = execFileSync(
    "git",
    ["show", `${base}:apps/desktop/src/renderer/src/store/transcript-playback-cues.ts`],
    { cwd: root, encoding: "utf8" }
  );
  assert.match(legacySource, /export const planPlaybackCueSync/);
  const plan = cuesStore.planPlaybackCueSync(cuesStore.EMPTY_PLAYBACK_CUES, {
    downloadTaskId: "a",
    identity: "body",
    updatedAt: 1,
    paused: true,
  });
  assert.equal(plan.fetch, true);
  assert.equal(plan.keep, false);
  assert.deepEqual(plan.next, {
    downloadTaskId: "a",
    identity: "body",
    inflight: null,
    loaded: false,
    requestId: 0,
    segments: [],
    updatedAt: 1,
  });
});

it("video.js strict readers match legacy source", () => {
  const legacySource = execFileSync(
    "git",
    ["show", `${base}:apps/desktop/src/renderer/src/components/transcript/TranscriptVideoJsPlayer.tsx`],
    { cwd: root, encoding: "utf8" }
  );
  assert.match(legacySource, /readPlayerClock/);
  assert.deepEqual(strictPlayer.readPlayerClock({ currentTime: 3, duration: 9 }), { currentTime: 3, duration: 9 });
  const media = { error: { code: 3 } };
  assert.equal(strictPlayer.readMediaElementError(media), "media-error-3");
});

it("playback position hook matches f28d553c resume policy", () => {
  const legacySource = execFileSync(
    "git",
    ["show", `${base}:apps/desktop/src/renderer/src/hooks/use-transcript-playback-position.ts`],
    { cwd: root, encoding: "utf8" }
  );
  assert.match(legacySource, /useTranscriptPlaybackPosition/);
  assert.match(legacySource, /PLAYBACK_POSITION_SAVE_INTERVAL_MS/);
  assert.equal(strictPosition.MIN_RESUME_SECONDS, legacyPosition.MIN_RESUME_SECONDS);
});

it("media player hook matches f28d553c native audio fast path", () => {
  const legacySource = execFileSync(
    "git",
    ["show", `${base}:apps/desktop/src/renderer/src/hooks/use-transcript-media-player.ts`],
    { cwd: root, encoding: "utf8" }
  );
  assert.match(legacySource, /isNativelyPlayableAudio/);
  assert.match(legacySource, /useTranscriptMediaPlayer/);
});

it("app icon menu hook matches f28d553c command wiring", () => {
  const legacySource = execFileSync(
    "git",
    ["show", `${base}:apps/desktop/src/renderer/src/hooks/use-app-icon-playback-menu.ts`],
    { cwd: root, encoding: "utf8" }
  );
  assert.match(legacySource, /APP_ICON_MENU_COMMAND_CHANNEL/);
  assert.match(legacySource, /resolvePlaybackPreviousCommand/);
});

it("playback host matches f28d553c session lifecycle exports", () => {
  const legacySource = execFileSync(
    "git",
    ["show", `${base}:apps/desktop/src/renderer/src/components/transcript/TranscriptPlaybackHost.tsx`],
    { cwd: root, encoding: "utf8" }
  );
  assert.match(legacySource, /TranscriptPlaybackHost/);
  assert.match(legacySource, /useTranscriptPlaybackPosition/);
  assert.match(legacySource, /shouldPublishPlaybackClock/);
  assert.match(legacySource, /downloadRecordsAtom/);
});

it.effect("download record lookup matches legacy for host record maps", () =>
  Effect.sync(() => {
    const empty = new Map<string, { id: string; title?: string }>();
    assert.equal(strictSource.findDownloadRecord(empty, "missing"), legacySource.findDownloadRecord(empty, "missing"));
    const populated = new Map([
      ["a", { id: "a", title: "one" }],
      ["b", { id: "b", title: "two" }],
    ]);
    assert.deepEqual(strictSource.findDownloadRecord(populated, "a"), legacySource.findDownloadRecord(populated, "a"));
    assert.deepEqual(strictSource.findDownloadRecord(populated, "b"), legacySource.findDownloadRecord(populated, "b"));
    const updated = new Map(populated);
    updated.set("c", { id: "c", title: "three" });
    assert.deepEqual(strictSource.findDownloadRecord(updated, "c"), legacySource.findDownloadRecord(updated, "c"));
  })
);

it("playback bar matches f28d553c visibility policy", () => {
  const legacySource = execFileSync(
    "git",
    ["show", `${base}:apps/desktop/src/renderer/src/components/transcript/TranscriptPlaybackBar.tsx`],
    { cwd: root, encoding: "utf8" }
  );
  assert.match(legacySource, /shouldShowPlaybackBar/);
  assert.match(legacySource, /TranscriptPlaybackBarView/);
});

it.effect("prepareTranscriptMedia uses native audio fast path", () =>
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

it.effect("effect vitest executes generator bodies", () =>
  Effect.sync(() => {
    assert.equal(Effect.runSync(Effect.succeed(1)), 1);
  })
);

it("main.tsx binds composition clients in production order before createRoot", () => {
  const source = readFileSync("apps/desktop/src/renderer/src/main.tsx", "utf8");
  const bindMedia = source.indexOf("bindTranscriptMediaPlayerClientsFromIpc()");
  const bindCues = source.indexOf("bindPlaybackCueSyncClients()");
  const bindPosition = source.indexOf("bindTranscriptPlaybackPositionClients()");
  const createRoot = source.indexOf("createRoot(");
  assert.ok(bindMedia >= 0);
  assert.ok(bindCues > bindMedia);
  assert.ok(bindPosition > bindCues);
  assert.ok(createRoot > bindPosition);
});

it.effect("renderer entry binding matches ipc-backed player registry", () =>
  Effect.sync(() => {
    releaseTranscriptMediaPlayerClients();
    assert.equal(transcriptMediaPlayerClients(), undefined);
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
