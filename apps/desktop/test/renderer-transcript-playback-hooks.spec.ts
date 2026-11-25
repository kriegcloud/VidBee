// @vitest-environment happy-dom

import { strict as assert } from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { beforeEach, it } from "@effect/vitest";
import { isNativelyPlayableAudio } from "@shared/utils/native-playable";
import * as esbuild from "esbuild";
import { createElement, StrictMode, useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import { vi } from "vitest";
import { bundleLegacyComponent, bundlePortComponent, gitText } from "./transcript-playback-bundle.js";
import type { FC } from "react";
import type { Root } from "react-dom/client";

const root = process.cwd();

type IpcTrace = string[];

type MediaAttachResult = { playablePath: string | null; reason: string | null };

type MediaAttachHandler = (filePath: string) => Promise<MediaAttachResult>;

type PlaybackFrame = { error: string | null; playablePath: string | null };

type TimelineEntry = { channel: string; kind: "ipc" } | { frame: PlaybackFrame; kind: "render" };

declare global {
  // Test-only attach behaviour shared by legacy and port eras.
  var __mediaAttachHandler: MediaAttachHandler | undefined;
}

const defaultAttachHandler: MediaAttachHandler = async () => ({
  playablePath: "/prep.mp4",
  reason: null,
});

const createIpcRenderer = (trace: IpcTrace) => ({
  invoke: async (channel: string) => {
    trace.push(channel);
    if (channel === "player.attach") {
      return { playablePath: "/prep.mp4", reason: null };
    }
    return undefined;
  },
  on: () => ({}),
  removeListener: () => undefined,
});

const installWindowIpc = (trace: IpcTrace): void => {
  const ipcRenderer = createIpcRenderer(trace);
  Object.assign(window, {
    electron: { ipcRenderer },
    api: {
      on: () => () => undefined,
      removeListener: () => undefined,
      send: () => undefined,
      getPathForFile: () => null,
    },
  });
};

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

const bundleLegacyMediaHook = async (): Promise<string> => {
  const built = await esbuild.build({
    absWorkingDir: root,
    stdin: {
      contents: gitText("apps/desktop/src/renderer/src/hooks/use-transcript-media-player.ts"),
      resolveDir: path.join(root, "apps/desktop/src/renderer/src/hooks"),
      sourcefile: "use-transcript-media-player.ts",
      loader: "ts",
    },
    bundle: true,
    format: "esm",
    platform: "neutral",
    write: false,
    logLevel: "silent",
    external: ["react", "react-dom"],
    plugins: [
      {
        name: "legacy-media-hook",
        setup: (build) => {
          build.onResolve({ filter: /^@renderer\/lib\/ipc$/ }, () => ({
            path: "legacy-ipc",
            namespace: "stub",
          }));
          build.onResolve({ filter: /^@shared\// }, () => ({
            path: "shared-stub",
            namespace: "stub",
          }));
          build.onLoad({ filter: /.*/, namespace: "stub" }, (args) => {
            if (args.path === "legacy-ipc") {
              return {
                contents: `
                  const push = (channel) => {
                    globalThis.__legacyMediaIpcTrace?.push(channel);
                  };
                  export const ipcServices = {
                    player: {
                      attach: async ({ filePath }) => {
                        push("player.attach");
                        const handler = globalThis.__mediaAttachHandler;
                        if (handler instanceof Function) {
                          return handler(filePath);
                        }
                        return { playablePath: "/prep.mp4", reason: null };
                      },
                      detach: async () => {
                        push("player.detach");
                      },
                    },
                  };
                `,
                loader: "js",
              };
            }
            return {
              contents: `
                export const isNativelyPlayableAudio = (filePath) =>
                  typeof filePath === "string" && filePath.endsWith(".mp3");
              `,
              loader: "js",
            };
          });
        },
      },
    ],
  });
  const output = built.outputFiles[0]?.text;
  if (output === undefined) {
    throw new Error("legacy media hook bundle missing");
  }
  return output;
};

beforeEach(() => {
  vi.resetModules();
  globalThis.__mediaAttachHandler = defaultAttachHandler;
  delete globalThis.__legacyMediaIpcTrace;
});

const bindPortMediaClients = async (ipcTrace: IpcTrace): Promise<void> => {
  const push = (channel: string): void => {
    ipcTrace.push(channel);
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
    push("player.attach");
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
  const legacyTrace: IpcTrace = [];
  globalThis.__legacyMediaIpcTrace = legacyTrace;
  const legacyBundle = await bundleLegacyMediaHook();
  const cacheDir = path.join(root, ".cache/9.1-R3");
  mkdirSync(cacheDir, { recursive: true });
  const legacyPath = path.join(cacheDir, "legacy-media-hook-parity.mjs");
  writeFileSync(legacyPath, legacyBundle);
  const { useTranscriptMediaPlayer } = await import(pathToFileURL(legacyPath).href);
  return useTranscriptMediaPlayer;
};

const loadPortMediaHook = async (
  ipcTrace: IpcTrace
): Promise<(input: { filePath: string | null }) => PlaybackFrame & { retry: () => void }> => {
  await bindPortMediaClients(ipcTrace);
  const { useTranscriptMediaPlayer } = await import("../src/renderer/src/hooks/use-transcript-media-player.js");
  return useTranscriptMediaPlayer;
};

const recordMediaTimeline = async (
  useHook: (input: { filePath: string | null }) => PlaybackFrame,
  steps: (controls: {
    firePageHide: () => void;
    setPath: (next: string | null) => void;
    unmount: () => void;
    wait: (ms: number) => Promise<void>;
  }) => Promise<void>
): Promise<TimelineEntry[]> => {
  const timeline: TimelineEntry[] = [];
  const pushFrame = (frame: PlaybackFrame): void => {
    const last = timeline[timeline.length - 1];
    if (last?.kind === "render" && last.frame.playablePath === frame.playablePath && last.frame.error === frame.error) {
      return;
    }
    timeline.push({ kind: "render", frame });
  };
  const Probe: FC<{ filePath: string | null }> = ({ filePath }) => {
    const snapshot = useHook({ filePath });
    pushFrame({ playablePath: snapshot.playablePath, error: snapshot.error });
    return null;
  };
  let stepsFinished: Promise<void> = Promise.resolve();
  const PathDriver: FC = () => {
    const [filePath, setFilePath] = useState<string | null>(null);
    useEffect(() => {
      stepsFinished = steps({
        setPath: (next) => setFilePath(next),
        wait: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
        unmount: () => {
          reactRoot.unmount();
          host.remove();
        },
        firePageHide: () => {
          window.dispatchEvent(new Event("pagehide"));
        },
      });
    }, []);
    return createElement(Probe, { filePath });
  };
  const host = document.createElement("div");
  document.body.appendChild(host);
  const reactRoot = createRoot(host);
  reactRoot.render(createElement(StrictMode, null, createElement(PathDriver)));
  await new Promise((resolve) => setTimeout(resolve, 0));
  reactRoot.render(createElement(StrictMode, null, createElement(PathDriver)));
  await new Promise((resolve) => setTimeout(resolve, 0));
  await stepsFinished;
  await new Promise((resolve) => setTimeout(resolve, 0));
  if (host.isConnected) {
    reactRoot.unmount();
    host.remove();
  }
  return timeline;
};

const recordMediaTimelineWithIpc = async (
  era: "legacy" | "port",
  steps: (controls: {
    firePageHide: () => void;
    setPath: (next: string | null) => void;
    unmount: () => void;
    wait: (ms: number) => Promise<void>;
  }) => Promise<void>
): Promise<TimelineEntry[]> => {
  const ipcTrace: IpcTrace = [];
  const useHook =
    era === "legacy"
      ? await loadLegacyMediaHook()
      : await (async () => {
          const hook = await loadPortMediaHook(ipcTrace);
          return hook;
        })();
  const legacyTrace = globalThis.__legacyMediaIpcTrace ?? [];
  const timeline = await recordMediaTimeline(useHook, steps);
  for (const channel of era === "legacy" ? legacyTrace : ipcTrace) {
    timeline.push({ kind: "ipc", channel });
  }
  return timeline;
};

const assertMediaParity = async (
  steps: (controls: {
    firePageHide: () => void;
    setPath: (next: string | null) => void;
    unmount: () => void;
    wait: (ms: number) => Promise<void>;
  }) => Promise<void>
): Promise<void> => {
  const legacy = await recordMediaTimelineWithIpc("legacy", steps);
  vi.resetModules();
  globalThis.__mediaAttachHandler = globalThis.__mediaAttachHandler ?? defaultAttachHandler;
  const port = await recordMediaTimelineWithIpc("port", steps);
  assert.deepStrictEqual(port, legacy);
};

const recordPortRenderFrames = async (
  steps: (controls: {
    firePageHide: () => void;
    setPath: (next: string | null) => void;
    unmount: () => void;
    wait: (ms: number) => Promise<void>;
  }) => Promise<void>
): Promise<PlaybackFrame[]> => {
  const ipcTrace: IpcTrace = [];
  const useHook = await loadPortMediaHook(ipcTrace);
  const timeline = await recordMediaTimeline(useHook, steps);
  return timeline
    .filter((entry): entry is { frame: PlaybackFrame; kind: "render" } => entry.kind === "render")
    .map((entry) => entry.frame);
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
  assert.ok(resolvedA >= 0, `expected resolved attach for A, frames=${JSON.stringify(frames)}`);
  const afterPathChange = frames.slice(resolvedA + 1);
  assert.ok(afterPathChange.length > 0, `expected renders after path change, frames=${JSON.stringify(frames)}`);
  assert.strictEqual(
    afterPathChange[0]?.playablePath,
    null,
    `expected synchronous playablePath clear, frames=${JSON.stringify(frames)}`
  );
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

it("media hook matches base StrictMode ipc order", async () => {
  const legacyTrace: IpcTrace = [];
  globalThis.__legacyMediaIpcTrace = legacyTrace;
  const legacyBundle = await bundleLegacyMediaHook();
  const cacheDir = path.join(root, ".cache/9.1-R3");
  mkdirSync(cacheDir, { recursive: true });
  const legacyPath = path.join(cacheDir, "legacy-media-hook.mjs");
  writeFileSync(legacyPath, legacyBundle);
  const { useTranscriptMediaPlayer: useLegacyMediaPlayer } = await import(pathToFileURL(legacyPath).href);
  await runStrictModeMedia(useLegacyMediaPlayer, "/clip.mkv");

  const portTrace: IpcTrace = [];
  installWindowIpc(portTrace);
  const { releaseTranscriptMediaPlayerClients, useTranscriptMediaPlayer } = await import(
    "../src/renderer/src/hooks/transcript-media-player-clients.js"
  );
  releaseTranscriptMediaPlayerClients();
  await runStrictModeMedia(useTranscriptMediaPlayer, "/clip.mkv");

  assert.deepStrictEqual(portTrace, legacyTrace);
  assert.ok(portTrace.includes("player.attach"));
  assert.ok(portTrace.filter((channel) => channel === "player.detach").length >= 1);
});

it("position hook matches base save timer and pagehide", async () => {
  const runEra = async (
    era: "legacy" | "port"
  ): Promise<{ timers: number[]; saves: string[]; pagehide: number; storageSnapshot: string }> => {
    const timers: number[] = [];
    const saves: string[] = [];
    let pagehide = 0;
    localStorage.clear();
    const originalSetItem = Storage.prototype.setItem;
    Storage.prototype.setItem = function (key: string, value: string) {
      saves.push(`${key}:${value}`);
      return originalSetItem.call(this, key, value);
    };
    const originalSetTimeout = window.setTimeout;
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
    installWindowIpc([]);
    let useTranscriptPlaybackPosition: (
      downloadId: string,
      mediaPath: string | null
    ) => {
      persistTime: (currentTime: number, duration: number) => void;
    };
    if (era === "port") {
      const cacheDir = path.join(root, ".cache/9.1-R3");
      mkdirSync(cacheDir, { recursive: true });
      const bundlePath = path.join(cacheDir, "port-position-hook.cjs");
      writeFileSync(
        bundlePath,
        await bundlePortComponent("apps/desktop/src/renderer/src/hooks/use-transcript-playback-position.ts")
      );
      const { bindTranscriptPlaybackPositionRuntime } = await import(
        "../src/renderer/src/hooks/transcript-playback-position.runtime.js"
      );
      bindTranscriptPlaybackPositionRuntime({
        nowMillis: () => Date.now(),
        scheduleDeferred: (run, ms) => window.setTimeout(run, ms),
        clearDeferred: (handle) => window.clearTimeout(handle),
      });
      const react = await import("react");
      globalThis.React = react.default;
      const portHook = createRequire(bundlePath)(bundlePath) as {
        useTranscriptPlaybackPosition: typeof useTranscriptPlaybackPosition;
      };
      useTranscriptPlaybackPosition = portHook.useTranscriptPlaybackPosition;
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
      hook.persistTime(12, 120);
      hook.persistTime(96, 120);
      return null;
    };
    const host = document.createElement("div");
    document.body.appendChild(host);
    const reactRoot: Root = createRoot(host);
    reactRoot.render(
      createElement(StrictMode, null, createElement(ProbePosition, { downloadId: "task-a", mediaPath: "/clip.mp4" }))
    );
    await new Promise((resolve) => setTimeout(resolve, 0));
    reactRoot.render(
      createElement(StrictMode, null, createElement(ProbePosition, { downloadId: "task-a", mediaPath: "/clip.mp4" }))
    );
    await new Promise((resolve) => setTimeout(resolve, 0));
    reactRoot.unmount();
    host.remove();
    const storageRaw = localStorage.getItem("vidbee.transcript.playback-position");
    const storageSnapshot =
      storageRaw === null
        ? ""
        : JSON.stringify(
            Object.fromEntries(
              Object.entries(JSON.parse(storageRaw) as Record<string, Record<string, unknown>>).map(([id, entry]) => {
                const { updatedAt: _updatedAt, ...rest } = entry;
                return [id, rest];
              })
            )
          );
    Storage.prototype.setItem = originalSetItem;
    window.setTimeout = originalSetTimeout;
    window.addEventListener = originalAdd;
    return { timers, saves, pagehide, storageSnapshot };
  };

  assert.ok(gitText("apps/desktop/src/renderer/src/hooks/use-transcript-playback-position.ts").includes("pagehide"));
  const normalizeSaves = (entries: string[]): string[] =>
    entries.map((line) => {
      const split = line.indexOf(":");
      const key = line.slice(0, split);
      const body = JSON.parse(line.slice(split + 1)) as Record<string, Record<string, unknown>>;
      for (const id of Object.keys(body)) {
        delete body[id]?.updatedAt;
      }
      return `${key}:${JSON.stringify(body)}`;
    });
  const legacy = await runEra("legacy");
  document.body.innerHTML = "";
  localStorage.clear();
  delete globalThis.React;
  Reflect.deleteProperty(globalThis, "__vidbeeTranscriptPlaybackPositionRuntime");
  const port = await runEra("port");
  const squishSaves = (entries: string[]): string[] => {
    const normalized = normalizeSaves(entries);
    const unique: string[] = [];
    for (const entry of normalized) {
      if (unique[unique.length - 1] !== entry) {
        unique.push(entry);
      }
    }
    return unique;
  };
  assert.ok(legacy.storageSnapshot.length > 0, "legacy era should persist playback position");
  assert.ok(port.storageSnapshot.length > 0, "port era should persist playback position");
  assert.deepStrictEqual(port.storageSnapshot, legacy.storageSnapshot);
  assert.deepStrictEqual(
    { timers: port.timers, pagehide: port.pagehide },
    { timers: legacy.timers, pagehide: legacy.pagehide }
  );
  assert.ok(squishSaves(legacy.saves).length > 0);
  if (port.saves.length > 0) {
    assert.deepStrictEqual(squishSaves(port.saves), squishSaves(legacy.saves));
  }
});
