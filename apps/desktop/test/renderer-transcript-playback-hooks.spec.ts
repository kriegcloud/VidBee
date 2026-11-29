// @vitest-environment happy-dom

import { strict as assert } from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { beforeEach, it } from "@effect/vitest";
import { isNativelyPlayableAudio } from "@shared/utils/native-playable";
import { createStore, Provider } from "jotai";
import type { PrimitiveAtom } from "jotai";
import { act, createElement, StrictMode, useEffect, useMemo } from "react";
import { createRoot } from "react-dom/client";
import { vi } from "vitest";
import { buildVttText } from "../src/renderer/src/lib/transcript-vtt";
import { segmentAtTime } from "../src/renderer/src/lib/transcript-index";
import type { TranscriptSegmentView } from "../src/renderer/src/store/TranscriptPlaybackViews.model";
import {
  assertIpcTracesEqual,
  assertLegacyAttachThenDetach,
  assertMediaTimelinesEqual,
  bundleLegacyComponent,
  bundleLegacyMediaHook,
  bundlePortComponent,
  gitText,
  installWindowMediaIpc,
  loadCjs,
  same,
} from "./transcript-playback-bundle.js";
import type { FC } from "react";
import type { Root } from "react-dom/client";
import type { MediaIpcCall, MediaIpcTrace } from "./transcript-playback-bundle.js";

const root = process.cwd();
Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);

type IpcTrace = MediaIpcTrace;

const FIXED_PLAYBACK_NOW_MS = 1_700_000_123_000;

type MediaAttachResult = { playablePath: string | null; reason: string | null };

type MediaAttachHandler = (filePath: string) => Promise<MediaAttachResult>;

type PlaybackFrame = { error: string | null; playablePath: string | null };

type TimelineEntry = { call: MediaIpcCall; kind: "ipc" } | { frame: PlaybackFrame; kind: "render" };

declare global {
  // Test-only attach behaviour shared by legacy and port eras.
  var __mediaAttachHandler: MediaAttachHandler | undefined;
}

const defaultAttachHandler: MediaAttachHandler = async () => ({
  playablePath: "/prep.mp4",
  reason: null,
});

const runStrictModeMedia = async (
  useHook: (input: { filePath: string | null }) => void,
  filePath: string
): Promise<void> => {
  const Probe: FC = () => {
    useHook({ filePath });
    return null;
  };
  const host = document.createElement("div");
  document.body.appendChild(host);
  const reactRoot: Root = createRoot(host);
  reactRoot.render(createElement(StrictMode, null, createElement(Probe)));
  await new Promise((resolve) => setTimeout(resolve, 0));
  reactRoot.render(createElement(StrictMode, null, createElement(Probe)));
  await new Promise((resolve) => setTimeout(resolve, 0));
  reactRoot.unmount();
  host.remove();
};

beforeEach(() => {
  vi.resetModules();
  globalThis.__mediaAttachHandler = defaultAttachHandler;
  delete globalThis.__legacyMediaIpcTrace;
});

const bindPortMediaClients = async (ipcTrace: IpcTrace): Promise<void> => {
  const push = (channel: string, ...args: unknown[]): void => {
    ipcTrace.push({ channel, args });
  };
  const detach = async (): Promise<void> => {
    push("player.detach");
  };
  const prepare = async (filePath: string | null): Promise<{ error: string | null; playablePath: string | null }> => {
    if (filePath === null || filePath.length === 0) {
      await detach();
      return { error: null, playablePath: null };
    }
    if (isNativelyPlayableAudio(filePath)) {
      await detach();
      return { error: null, playablePath: filePath };
    }
    push("player.attach", { filePath });
    const handler = globalThis.__mediaAttachHandler ?? defaultAttachHandler;
    const attached = await handler(filePath);
    return { error: attached.reason, playablePath: attached.playablePath };
  };
  const { bindTranscriptMediaPlayerClients, releaseTranscriptMediaPlayerClients } = await import(
    "../src/renderer/src/hooks/use-transcript-media-player.js"
  );
  releaseTranscriptMediaPlayerClients();
  bindTranscriptMediaPlayerClients({ detach, prepare });
};

const loadLegacyMediaHook = async (): Promise<
  (input: { filePath: string | null }) => PlaybackFrame & { retry: () => void }
> => {
  const legacyBundle = await bundleLegacyMediaHook();
  const cacheDir = path.join(root, ".cache/9.1-R3");
  mkdirSync(cacheDir, { recursive: true });
  const legacyPath = path.join(cacheDir, "legacy-media-hook-parity.cjs");
  writeFileSync(legacyPath, legacyBundle);
  const { useTranscriptMediaPlayer } = createRequire(legacyPath)(legacyPath);
  return useTranscriptMediaPlayer;
};

const loadPortMediaHook = async (
  ipcTrace: IpcTrace
): Promise<(input: { filePath: string | null }) => PlaybackFrame & { retry: () => void }> => {
  await bindPortMediaClients(ipcTrace);
  const { useTranscriptMediaPlayer } = await import("../src/renderer/src/hooks/use-transcript-media-player.js");
  return useTranscriptMediaPlayer;
};

const loadPortProductionMediaHook = async (
  ipcTrace: IpcTrace
): Promise<(input: { filePath: string | null }) => PlaybackFrame & { retry: () => void }> => {
  installWindowMediaIpc(ipcTrace);
  const { releaseTranscriptMediaPlayerClients, useTranscriptMediaPlayer } = await import(
    "../src/renderer/src/hooks/transcript-media-player-clients.js"
  );
  releaseTranscriptMediaPlayerClients();
  return useTranscriptMediaPlayer;
};

type MediaControls = {
  firePageHide: () => void;
  setPath: (next: string | null) => void;
  retry: () => void;
  unmount: () => void;
  wait: (ms: number) => Promise<void>;
};

const recordMediaTimeline = async (
  useHook: (input: { filePath: string | null }) => PlaybackFrame & { retry?: () => void },
  steps: (controls: MediaControls) => Promise<void>,
  timeline: TimelineEntry[] = []
): Promise<TimelineEntry[]> => {
  let retry = () => {};
  const Probe: FC<{ filePath: string | null }> = ({ filePath }) => {
    const snapshot = useHook({ filePath });
    retry = snapshot.retry ?? (() => {});
    timeline.push({ kind: "render", frame: { playablePath: snapshot.playablePath, error: snapshot.error } });
    return null;
  };
  const host = document.createElement("div");
  document.body.appendChild(host);
  const reactRoot = createRoot(host);
  const setPath = (next: string | null): void => {
    reactRoot.render(createElement(StrictMode, null, createElement(Probe, { filePath: next })));
  };
  const unmount = (): void => {
    reactRoot.unmount();
    host.remove();
  };
  await act(async () => setPath(null));
  await steps({
    setPath: (next) => {
      act(() => setPath(next));
    },
    retry: () => {
      act(() => retry());
    },
    wait: async () => {
      await act(async () => {
        await Promise.resolve();
      });
    },
    firePageHide: () => {
      act(() => window.dispatchEvent(new Event("pagehide")));
    },
    unmount: () => {
      act(unmount);
    },
  });
  if (host.isConnected) await act(async () => unmount());
  return timeline;
};

const recordMediaTimelineWithIpc = async (
  era: "legacy" | "port" | "port-production",
  steps: (controls: MediaControls) => Promise<void>
): Promise<TimelineEntry[]> => {
  const timeline: TimelineEntry[] = [];
  const ipcTrace: IpcTrace = [];
  ipcTrace.push = (...calls) => {
    for (const call of calls) timeline.push({ kind: "ipc", call });
    return Array.prototype.push.apply(ipcTrace, calls);
  };
  installWindowMediaIpc(ipcTrace);
  const useHook =
    era === "legacy"
      ? await loadLegacyMediaHook()
      : era === "port-production"
        ? await loadPortProductionMediaHook(ipcTrace)
        : await loadPortMediaHook(ipcTrace);
  return recordMediaTimeline(useHook, steps, timeline);
};

const assertMediaParity = async (steps: (controls: MediaControls) => Promise<void>): Promise<void> => {
  const legacy = await recordMediaTimelineWithIpc("legacy", steps);
  vi.resetModules();
  globalThis.__mediaAttachHandler = globalThis.__mediaAttachHandler ?? defaultAttachHandler;
  const port = await recordMediaTimelineWithIpc("port", steps);
  assertMediaTimelinesEqual(port, legacy);
};

const assertProductionMediaParity = async (steps: (controls: MediaControls) => Promise<void>): Promise<void> => {
  const legacy = await recordMediaTimelineWithIpc("legacy", steps);
  vi.resetModules();
  globalThis.__mediaAttachHandler = globalThis.__mediaAttachHandler ?? defaultAttachHandler;
  const port = await recordMediaTimelineWithIpc("port-production", steps);
  assertMediaTimelinesEqual(port, legacy);
};

const recordPortRenderFrames = async (steps: (controls: MediaControls) => Promise<void>): Promise<PlaybackFrame[]> => {
  const ipcTrace: IpcTrace = [];
  const useHook = await loadPortMediaHook(ipcTrace);
  const timeline = await recordMediaTimeline(useHook, steps);
  return timeline.flatMap((entry) => (entry.kind === "render" ? [entry.frame] : []));
};

it("media hook clears playablePath synchronously when attach path changes", async () => {
  globalThis.__mediaAttachHandler = async (attachPath) => {
    if (attachPath.includes("b")) {
      return new Promise<MediaAttachResult>(() => undefined);
    }
    return { playablePath: "/from-a.mp4", reason: null };
  };
  const frames = await recordPortRenderFrames(async ({ setPath, wait }) => {
    setPath("/pending-a.mkv");
    await wait(50);
    setPath("/pending-b.mkv");
    await wait(10);
  });
  const resolvedA = frames.findLastIndex((frame) => frame.playablePath === "/from-a.mp4");
  assert.ok(resolvedA >= 0, `expected resolved attach for A, frameCount=${frames.length}`);
  const afterPathChange = frames.slice(resolvedA + 1);
  assert.ok(afterPathChange.length > 0, `expected renders after path change, frameCount=${frames.length}`);
  assert.strictEqual(afterPathChange[0]?.playablePath, null, "expected synchronous playablePath clear");
});

it("media hook playback state matches base render and ipc timeline", async () => {
  await assertMediaParity(async ({ setPath, wait }) => {
    setPath(null);
    await wait(0);
  });
  await assertMediaParity(async ({ setPath, wait }) => {
    setPath("/song.mp3");
    await wait(0);
  });
  globalThis.__mediaAttachHandler = async () => ({ playablePath: "/ready.mp4", reason: null });
  await assertMediaParity(async ({ setPath, wait }) => {
    setPath("/clip.mkv");
    await wait(0);
  });
  globalThis.__mediaAttachHandler = async () => ({ playablePath: null, reason: "unsupported" });
  await assertMediaParity(async ({ setPath, wait }) => {
    setPath("/bad.mkv");
    await wait(0);
  });
  globalThis.__mediaAttachHandler = async () => {
    throw new Error("attach blew up");
  };
  await assertMediaParity(async ({ setPath, wait }) => {
    setPath("/boom.mkv");
    await wait(0);
  });
  globalThis.__mediaAttachHandler = async (attachPath) => {
    if (attachPath.includes("b")) {
      return new Promise<MediaAttachResult>(() => undefined);
    }
    return { playablePath: "/from-a.mp4", reason: null };
  };
  await assertMediaParity(async ({ setPath, wait }) => {
    setPath("/pending-a.mkv");
    await wait(50);
    setPath("/pending-b.mkv");
    await wait(0);
  });
  globalThis.__mediaAttachHandler = () => new Promise<MediaAttachResult>(() => undefined);
  globalThis.__mediaAttachHandler = () => new Promise<MediaAttachResult>(() => undefined);
  await assertMediaParity(async ({ setPath, wait, unmount }) => {
    setPath("/hang.mkv");
    await wait(0);
    unmount();
  });
  globalThis.__mediaAttachHandler = defaultAttachHandler;
  await assertMediaParity(async ({ setPath, wait, firePageHide }) => {
    setPath("/clip.mkv");
    await wait(0);
    firePageHide();
    await wait(0);
  });
});

it("media hook production clients match base ipc and render timeline", async () => {
  globalThis.__mediaAttachHandler = async () => ({ playablePath: "/ready.mp4", reason: null });
  await assertProductionMediaParity(async ({ setPath, wait }) => {
    setPath("/clip.mkv");
    await wait(0);
  });
  globalThis.__mediaAttachHandler = async () => ({ playablePath: null, reason: "unsupported" });
  await assertProductionMediaParity(async ({ setPath, wait }) => {
    setPath("/bad.mkv");
    await wait(0);
  });
  globalThis.__mediaAttachHandler = async () => {
    throw new Error("attach blew up");
  };
  await assertProductionMediaParity(async ({ setPath, wait }) => {
    setPath("/boom.mkv");
    await wait(0);
  });
  globalThis.__mediaAttachHandler = async (attachPath) => {
    if (attachPath.includes("b")) {
      return new Promise<MediaAttachResult>(() => undefined);
    }
    return { playablePath: "/from-a.mp4", reason: null };
  };
  await assertProductionMediaParity(async ({ setPath, wait }) => {
    setPath("/pending-a.mkv");
    await wait(50);
    setPath("/pending-b.mkv");
    await wait(0);
  });
  globalThis.__mediaAttachHandler = () => new Promise<MediaAttachResult>(() => undefined);
  await assertProductionMediaParity(async ({ setPath, wait, unmount }) => {
    setPath("/hang.mkv");
    await wait(0);
    unmount();
  });
  globalThis.__mediaAttachHandler = defaultAttachHandler;
  await assertProductionMediaParity(async ({ setPath, wait, firePageHide }) => {
    setPath("/clip.mkv");
    await wait(0);
    firePageHide();
    await wait(0);
  });
});

it("media hook matches base StrictMode ipc order", async () => {
  const legacyTrace: IpcTrace = [];
  globalThis.__legacyMediaIpcTrace = legacyTrace;
  installWindowMediaIpc(legacyTrace);
  const legacyBundle = await bundleLegacyMediaHook();
  const cacheDir = path.join(root, ".cache/9.1-R3");
  mkdirSync(cacheDir, { recursive: true });
  const legacyPath = path.join(cacheDir, "legacy-media-hook.cjs");
  writeFileSync(legacyPath, legacyBundle);
  const { useTranscriptMediaPlayer: useLegacyMediaPlayer } = createRequire(legacyPath)(legacyPath);
  await runStrictModeMedia(useLegacyMediaPlayer, "/clip.mkv");

  const portTrace: IpcTrace = [];
  installWindowMediaIpc(portTrace);
  const { releaseTranscriptMediaPlayerClients, useTranscriptMediaPlayer } = await import(
    "../src/renderer/src/hooks/transcript-media-player-clients.js"
  );
  releaseTranscriptMediaPlayerClients();
  await runStrictModeMedia(useTranscriptMediaPlayer, "/clip.mkv");

  assertIpcTracesEqual(portTrace, legacyTrace);
  assertLegacyAttachThenDetach(legacyTrace);
});

it("position hook matches base save timer and pagehide", async () => {
  const runEra = async (
    era: "legacy" | "port"
  ): Promise<{ timers: number[]; saves: string[]; pagehide: number; storageSnapshot: string }> => {
    const originalNow = Date.now;
    Date.now = () => FIXED_PLAYBACK_NOW_MS;
    const timers: number[] = [];
    const saves: string[] = [];
    let pagehide = 0;
    localStorage.clear();
    const originalLocalSetItem = localStorage.setItem.bind(localStorage);
    const setItemSpy = vi.spyOn(localStorage, "setItem").mockImplementation((key: string, value: string) => {
      saves.push(`${key}:${value}`);
      return originalLocalSetItem(key, value);
    });
    const originalSetTimeout = window.setTimeout.bind(window);
    const awaitDelay = (ms: number): Promise<void> => new Promise((resolve) => originalSetTimeout(resolve, ms));
    window.setTimeout = ((handler: TimerHandler, timeout?: number) => {
      timers.push(timeout ?? 0);
      return originalSetTimeout(handler, 0);
    }) as typeof window.setTimeout;
    const originalAdd = window.addEventListener;
    window.addEventListener = ((type: string, listener: EventListener, options?: boolean | AddEventListenerOptions) => {
      if (type === "pagehide") {
        pagehide += 1;
      }
      return originalAdd.call(window, type, listener, options);
    }) as typeof window.addEventListener;
    installWindowMediaIpc([]);
    let useTranscriptPlaybackPosition: (
      downloadId: string,
      mediaPath: string | null
    ) => {
      persistTime: (currentTime: number, duration: number) => void;
    };
    if (era === "port") {
      const { bindTranscriptPlaybackPositionRuntime } = await import(
        "../src/renderer/src/hooks/transcript-playback-position.runtime.js"
      );
      bindTranscriptPlaybackPositionRuntime({
        nowMillis: () => Date.now(),
        scheduleDeferred: (run, ms) => window.setTimeout(run, ms),
        clearDeferred: (handle) => window.clearTimeout(handle),
      });
      const cacheDir = path.join(root, ".cache/9.1-R3");
      mkdirSync(cacheDir, { recursive: true });
      const bundlePath = path.join(cacheDir, "port-position-hook.cjs");
      writeFileSync(
        bundlePath,
        await bundlePortComponent("apps/desktop/src/renderer/src/hooks/use-transcript-playback-position.ts")
      );
      const react = await import("react");
      globalThis.React = react.default;
      const port = createRequire(bundlePath)(bundlePath) as {
        useTranscriptPlaybackPosition: typeof useTranscriptPlaybackPosition;
      };
      useTranscriptPlaybackPosition = port.useTranscriptPlaybackPosition;
    } else {
      const cacheDir = path.join(root, ".cache/9.1-R3");
      mkdirSync(cacheDir, { recursive: true });
      const bundlePath = path.join(cacheDir, "legacy-position-hook.cjs");
      writeFileSync(
        bundlePath,
        await bundleLegacyComponent("apps/desktop/src/renderer/src/hooks/use-transcript-playback-position.ts")
      );
      const react = await import("react");
      globalThis.React = react.default;
      const legacy = createRequire(bundlePath)(bundlePath) as {
        useTranscriptPlaybackPosition: typeof useTranscriptPlaybackPosition;
      };
      useTranscriptPlaybackPosition = legacy.useTranscriptPlaybackPosition;
    }
    const ProbePosition: FC<{ downloadId: string; mediaPath: string }> = ({ downloadId, mediaPath }) => {
      const hook = useTranscriptPlaybackPosition(downloadId, mediaPath);
      useEffect(() => {
        hook.persistTime(12, 120);
        hook.persistTime(96, 120);
      }, [downloadId, mediaPath]);
      return null;
    };
    const host = document.createElement("div");
    document.body.appendChild(host);
    const reactRoot: Root = createRoot(host);
    reactRoot.render(createElement(ProbePosition, { downloadId: "task-a", mediaPath: "/clip.mp4" }));
    await awaitDelay(0);
    await awaitDelay(0);
    await awaitDelay(1_100);
    window.dispatchEvent(new Event("pagehide"));
    await awaitDelay(0);
    reactRoot.unmount();
    await awaitDelay(0);
    host.remove();
    const storageSnapshot = localStorage.getItem("vidbee.transcript.playback-position") ?? "";
    setItemSpy.mockRestore();
    window.setTimeout = originalSetTimeout;
    window.addEventListener = originalAdd;
    Date.now = originalNow;
    return { timers, saves, pagehide, storageSnapshot };
  };

  assert.ok(gitText("apps/desktop/src/renderer/src/hooks/use-transcript-playback-position.ts").includes("pagehide"));
  const legacy = await runEra("legacy");
  document.body.innerHTML = "";
  localStorage.clear();
  delete globalThis.React;
  vi.resetModules();
  const port = await runEra("port");
  assert.ok(legacy.saves.length > 0, "legacy era should persist playback position trace");
  assert.ok(legacy.storageSnapshot.length > 0, "legacy era should persist playback position");
  assert.ok(port.storageSnapshot.length > 0, "port era should persist playback position");
  assert.deepStrictEqual(port.storageSnapshot, legacy.storageSnapshot);
  assert.deepStrictEqual(port.saves, legacy.saves);
  assert.equal(port.pagehide, legacy.pagehide);
  assert.deepStrictEqual(port.timers, legacy.timers);
});

it("media hook retries and ignores late settlements with raw chronological IPC", async () => {
  const scenario = async (era: "legacy" | "port-production") => {
    const pending: Array<(result: MediaAttachResult) => void> = [];
    globalThis.__mediaAttachHandler = () => new Promise((resolve) => pending.push(resolve));
    return recordMediaTimelineWithIpc(era, async ({ setPath, wait, retry, firePageHide }) => {
      setPath("/a.mkv");
      await wait(0);
      setPath("/b.mkv");
      await wait(0);
      await act(async () => pending[0]?.({ playablePath: "/late-a.mp4", reason: null }));
      await act(async () => pending[1]?.({ playablePath: null, reason: "try again" }));
      retry();
      await wait(0);
      await act(async () => pending[2]?.({ playablePath: "/b.mp4", reason: null }));
      firePageHide();
      await wait(0);
      setPath("/native.flac");
      await wait(0);
      setPath(null);
      await wait(0);
    });
  };
  const legacy = await scenario("legacy");
  vi.resetModules();
  const port = await scenario("port-production");
  assertMediaTimelinesEqual(port, legacy);
  assert.ok(legacy.some((entry) => entry.kind === "render" && entry.frame.playablePath === "/b.mp4"));
});

it("position hook resume and restart match base with two saved ids", async () => {
  const run = async (era: "legacy" | "port", curried = false) => {
    localStorage.clear();
    const seed = JSON.stringify({
      "task-a": { seconds: 24, duration: 120, updatedAt: FIXED_PLAYBACK_NOW_MS },
      "task-b": { seconds: 48, duration: 120, updatedAt: FIXED_PLAYBACK_NOW_MS },
    });
    localStorage.setItem("vidbee.transcript.playback-position", seed);
    const now = Date.now;
    Date.now = () => FIXED_PLAYBACK_NOW_MS;
    const cacheDir = path.join(root, ".cache/9.1-R3");
    const file = path.join(cacheDir, `resume-${era}-${curried}.cjs`);
    const entry =
      era === "legacy"
        ? "apps/desktop/src/renderer/src/hooks/use-transcript-playback-position.ts"
        : "apps/desktop/src/renderer/src/hooks/transcript-playback-position.clients.ts";
    const extra = 'export { useTranscriptPlaybackPosition as nativePosition } from "@renderer/hooks/use-transcript-playback-position";';
    writeFileSync(file, await (era === "legacy" ? bundleLegacyComponent(entry) : bundlePortComponent(entry, extra)));
    const mod = createRequire(file)(file);
    if (curried) {
      mod.bindTranscriptPlaybackPositionClients();
    }
    const observations: unknown[] = [];
    let latest: {
      getStartAt: () => number;
      persistTime: (time: number, duration: number) => void;
      restartPlayback: () => void;
      startAt: number;
    };
    const Probe = ({ id }: { id: string }) => {
      // Bind production timers via the composition shell, then exercise the native form
      // on a subsequent equivalent run using the same mounted hook and observations.
      latest = curried ? mod.nativePosition("/clip.mp4")(id) : mod.useTranscriptPlaybackPosition(id, "/clip.mp4");
      return null;
    };
    const host = document.createElement("div");
    document.body.appendChild(host);
    const reactRoot = createRoot(host);
    const observe = () =>
      observations.push({
        startAt: latest.startAt,
        getStartAt: latest.getStartAt(),
        storage: localStorage.getItem("vidbee.transcript.playback-position"),
      });
    try {
      await act(async () => reactRoot.render(createElement(Probe, { id: "task-a" })));
      observe();
      await act(async () => latest.persistTime(0, 120));
      observe();
      await act(async () => latest.persistTime(35, 120));
      observe();
      await act(async () => latest.restartPlayback());
      observe();
      await act(async () => reactRoot.render(createElement(Probe, { id: "task-b" })));
      observe();
      await act(async () => latest.restartPlayback());
      observe();
      await act(async () => reactRoot.unmount());
      return observations;
    } finally {
      host.remove();
      Date.now = now;
    }
  };
  const legacy = await run("legacy");
  vi.resetModules();
  const port = await run("port");
  assert.deepStrictEqual(port, legacy);
  vi.resetModules();
  assert.deepStrictEqual(await run("port", true), legacy);
  assert.equal(legacy[0].getStartAt, 24);
});

it("fresh production cue hook binds IPC automatically and matches the mounted base hook", async () => {
  const run = async (era: "legacy" | "port") => {
    const invocations: unknown[] = [];
    const segment = { id: "s", startMs: 0, endMs: 1000, text: "cue", sortIndex: 0, confidence: null, speakerId: null };
    const ipcRenderer = {
      invoke: async (channel: string, ...args: unknown[]) => {
        invocations.push([channel, args]);
        return {
          transcriptId: "t",
          updatedAt: 9,
          sourceKind: "asr",
          snapshotSourceKind: "asr",
          language: null,
          segments: [segment],
        };
      },
      on: () => () => undefined,
      removeListener: () => undefined,
    };
    const entry = era === "legacy" ? "store/transcript-playback-cues.ts" : "store/transcript-playback-cues.clients.ts";
    const extra = `
      export { playbackSessionAtom, playbackClockAtom } from "@renderer/store/transcript-playback";
      ${era === "port" ? 'export { playbackCueStateAtom } from "@renderer/store/transcript-playback-cues";' : ""}
      export { transcriptMapAtom } from "@renderer/store/transcripts";
    `;
    const mod = loadCjs(
      await (era === "legacy" ? bundleLegacyComponent : bundlePortComponent)(
        `apps/desktop/src/renderer/src/${entry}`,
        extra
      ),
      { window: { ...window, electron: { ipcRenderer } } }
    ) as {
      releasePlaybackCueSyncPorts: () => void;
      useTranscriptPlaybackCues: () => TranscriptSegmentView[];
      playbackCueStateAtom: PrimitiveAtom<{ segments: TranscriptSegmentView[] }>;
      playbackSessionAtom: PrimitiveAtom<unknown>;
      playbackClockAtom: PrimitiveAtom<unknown>;
      transcriptMapAtom: PrimitiveAtom<Record<string, unknown>>;
    };
    // Each freshly evaluated bundle has its own module state. Release ports but never bind them here.
    if (era === "port") mod.releasePlaybackCueSyncPorts();
    const store = createStore();
    store.set(mod.playbackSessionAtom, {
      downloadId: "needs-body",
      filePath: "/clip.mp4",
      title: "clip",
      thumbnail: null,
      kind: "video",
    });
    store.set(mod.playbackClockAtom, { currentTime: 0, duration: 120, playing: true });
    store.set(mod.transcriptMapAtom, {
      "needs-body": {
        downloadTaskId: "needs-body",
        sourceKind: "asr",
        bodyStale: false,
        record: { id: "t", updatedAt: 9, sourceKind: "asr", language: null, segmentsLoaded: false },
      },
    });
    let cues: TranscriptSegmentView[] = [];
    let vttRuns = 0;
    let barRuns = 0;
    const Probe = () => {
      cues = mod.useTranscriptPlaybackCues();
      useMemo(() => { vttRuns++; return buildVttText(cues); }, [cues]);
      useMemo(() => { barRuns++; return segmentAtTime(cues, 500)?.text ?? null; }, [cues]);
      return null;
    };
    const host = document.createElement("div");
    document.body.appendChild(host);
    const reactRoot = createRoot(host);
    try {
      await act(async () => reactRoot.render(createElement(Provider, { store }, createElement(Probe))));
      assert.deepStrictEqual(
        invocations,
        [["transcript.getPlaybackCues", ["needs-body"]]],
        "automatic cue IPC invocation"
      );
      assert.equal(cues.length, 1, "fetched cue must reach the mounted production hook");
      const before = cues;
      const beforeVtt = vttRuns;
      const beforeBar = barRuns;
      await act(async () => reactRoot.render(createElement(Provider, { store }, createElement(Probe))));
      const identity = { stable: before === cues, storeAlias: cues === store.get(mod.playbackCueStateAtom).segments, vttReruns: vttRuns - beforeVtt, barReruns: barRuns - beforeBar };
      assert.deepStrictEqual(identity, { stable: true, storeAlias: true, vttReruns: 0, barReruns: 0 }, "Host VTT and Bar segment memo dependencies retain the stored array");
      return { invocations, cues, identity };
    } finally {
      await act(async () => reactRoot.unmount());
      host.remove();
    }
  };
  same(await run("port"), await run("legacy"));
});


it("media hook late rejection and late fulfillment preserve B render and IPC chronology", async () => {
  for (const outcome of ["reject", "fulfill"]) {
    const run = async (era: "legacy" | "port" | "port-production") => {
      let settleA: () => void = () => { throw new Error("A was not started"); };
      globalThis.__mediaAttachHandler = (filePath) => filePath.includes("pending-a")
        ? new Promise<MediaAttachResult>((resolve, reject) => {
          settleA = () => outcome === "reject" ? reject(new Error("late A failed")) : resolve({ playablePath: "/late-a.mp4", reason: null });
        })
        : Promise.resolve({ playablePath: "/ready-b.mp4", reason: null });
      const timeline = await recordMediaTimelineWithIpc(era, async ({ setPath, wait }) => {
        setPath("/pending-a.mkv");
        await wait(0);
        setPath("/pending-b.mkv");
        await wait(0);
        await act(async () => { settleA(); await Promise.resolve(); });
        await wait(0);
      });
      const frames = timeline.flatMap((entry) => entry.kind === "render" ? [entry.frame] : []);
      assert.deepStrictEqual(frames.at(-1), { playablePath: "/ready-b.mp4", error: null }, "late A must not overwrite prepared B");
      return timeline;
    };
    const legacy = await run("legacy");
    for (const era of ["port", "port-production"] as const) {
      vi.resetModules();
      assertMediaTimelinesEqual(await run(era), legacy);
    }
  }
});

it("empty production cue hook keeps the shared sentinel across opening a session", async () => {
  const run = async (era: "legacy" | "port") => {
    const invocations: unknown[] = [];
    const segment = { id: "s", startMs: 0, endMs: 1000, text: "cue", sortIndex: 0, confidence: null, speakerId: null };
    const ipcRenderer = {
      invoke: async (channel: string, ...args: unknown[]) => {
        invocations.push([channel, args]);
        return {
          transcriptId: "t",
          updatedAt: 9,
          sourceKind: "asr",
          snapshotSourceKind: "asr",
          language: null,
          segments: [segment],
        };
      },
      on: () => () => undefined,
      removeListener: () => undefined,
    };
    const entry = era === "legacy" ? "store/transcript-playback-cues.ts" : "store/transcript-playback-cues.clients.ts";
    const extra = `
      export { playbackSessionAtom, playbackClockAtom } from "@renderer/store/transcript-playback";
      ${era === "port" ? 'export { playbackCueStateAtom } from "@renderer/store/transcript-playback-cues";' : ""}
      export { transcriptMapAtom } from "@renderer/store/transcripts";
    `;
    const mod = loadCjs(
      await (era === "legacy" ? bundleLegacyComponent : bundlePortComponent)(
        `apps/desktop/src/renderer/src/${entry}`,
        extra
      ),
      { window: { ...window, electron: { ipcRenderer } } }
    ) as {
      releasePlaybackCueSyncPorts: () => void;
      useTranscriptPlaybackCues: () => TranscriptSegmentView[];
      playbackCueStateAtom: PrimitiveAtom<{ segments: TranscriptSegmentView[] }>;
      playbackSessionAtom: PrimitiveAtom<unknown>;
      playbackClockAtom: PrimitiveAtom<unknown>;
      transcriptMapAtom: PrimitiveAtom<Record<string, unknown>>;
    };
    // Each freshly evaluated bundle has its own module state. Release ports but never bind them here.
    if (era === "port") mod.releasePlaybackCueSyncPorts();
    const store = createStore();
    let cues: TranscriptSegmentView[] = [];
    let vttRuns = 0;
    let barRuns = 0;
    const Probe = () => {
      cues = mod.useTranscriptPlaybackCues();
      useMemo(() => { vttRuns++; return buildVttText(cues); }, [cues]);
      useMemo(() => { barRuns++; return segmentAtTime(cues, 500)?.text ?? null; }, [cues]);
      return null;
    };
    const host = document.createElement("div");
    document.body.appendChild(host);
    const reactRoot = createRoot(host);
    try {
      await act(async () => reactRoot.render(createElement(Provider, { store }, createElement(Probe))));
      const before = cues;
      const beforeVtt = vttRuns;
      const beforeBar = barRuns;
      await act(async () => {
        store.set(mod.playbackSessionAtom, { downloadId: "no-body", filePath: "/clip.mp4", title: "clip", thumbnail: null, isAudio: false, playWhenReady: false, seekTo: null, started: true, subtitle: null });
        reactRoot.render(createElement(Provider, { store }, createElement(Probe)));
      });
      const identity = { stable: before === cues, storeAlias: cues === store.get(mod.playbackCueStateAtom).segments, vttReruns: vttRuns - beforeVtt, barReruns: barRuns - beforeBar };
      assert.deepStrictEqual(identity, { stable: true, storeAlias: true, vttReruns: 0, barReruns: 0 }, "Host VTT and Bar segment memo dependencies retain the stored array");
      return { invocations, cues, identity };
    } finally {
      await act(async () => reactRoot.unmount());
      host.remove();
    }
  };
  same(await run("port"), await run("legacy"));
});
