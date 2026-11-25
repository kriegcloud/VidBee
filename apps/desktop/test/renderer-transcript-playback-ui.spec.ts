// @vitest-environment happy-dom

import { strict as assert } from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { afterEach, beforeAll, it } from "@effect/vitest";
import * as esbuild from "esbuild";
import { Window } from "happy-dom";
import { createStore, Provider } from "jotai";
import { createElement, StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { vi } from "vitest";

vi.mock("@tanstack/react-router", () => ({
  useNavigate: () => () => undefined,
  useRouterState: (
    input?:
      | { select: (state: { location: { pathname: string } }) => unknown }
      | ((state: { location: { pathname: string } }) => unknown)
  ) => {
    const state = { location: { pathname: "/" } };
    if (input instanceof Function) {
      return input(state);
    }
    const options = input as { select?: (routerState: typeof state) => unknown } | undefined;
    if (options?.select instanceof Function) {
      return options.select(state);
    }
    return state;
  },
}));

import { renderToStaticMarkup } from "react-dom/server";
import {
  assertIpcTracesEqualWithAttachContract,
  assertLegacyAttachThenDetach,
  bundleLegacyComponent,
  bundleLegacyMediaHook,
  evaluateShareCaptureMainEntry,
  gitText,
  installWindowMediaIpc,
  loadCjs,
  resolveGitPath,
  same,
} from "./transcript-playback-bundle.js";
import type { MediaIpcTrace } from "./transcript-playback-bundle.js";

const root = process.cwd();

const installRendererWindow = (): void => {
  Object.assign(window, {
    electron: {
      ipcRenderer: {
        invoke: async () => undefined,
        on: () => ({}),
        removeListener: () => undefined,
      },
    },
    api: {
      on: () => () => undefined,
      removeListener: () => undefined,
      send: () => undefined,
      getPathForFile: () => null,
    },
  });
};

beforeAll(() => {
  installRendererWindow();
});

afterEach(() => {
  document.body.innerHTML = "";
  vi.resetModules();
  installRendererWindow();
  delete globalThis.React;
  delete globalThis.__videoJsTrace;
});

const sameTrace = (left: unknown, right: unknown): void => {
  assert.deepStrictEqual(left, right);
};

const reactStubs = `
  exports.createElement = (type, props, ...children) => ({
    type,
    props: { ...props, children: children.length <= 1 ? children[0] : children },
  });
  exports.Fragment = Symbol.for("react.fragment");
  exports.useState = (...args) => globalThis.__react.useState(...args);
  exports.useEffect = (...args) => globalThis.__react.useEffect(...args);
  exports.useCallback = (...args) => globalThis.__react.useCallback(...args);
  exports.useRef = (...args) => globalThis.__react.useRef(...args);
  exports.useMemo = (...args) => globalThis.__react.useMemo(...args);
  exports.useLayoutEffect = exports.useEffect;
`;

const bundleHook = async (entry: string, era: "legacy" | "port"): Promise<string> => {
  const buildInput =
    era === "legacy"
      ? {
          stdin: {
            contents: gitText(entry),
            resolveDir: path.join(root, path.dirname(entry)),
            sourcefile: entry,
            loader: "ts" as const,
          },
        }
      : { entryPoints: [path.join(root, entry)] };
  const built = await esbuild.build({
    absWorkingDir: root,
    ...buildInput,
    bundle: true,
    format: "cjs",
    platform: "node",
    write: false,
    logLevel: "silent",
    plugins: [
      {
        name: "hook-era",
        setup: (build) => {
          build.onResolve({ filter: /^react$/ }, () => ({ path: "react", namespace: "stub" }));
          build.onResolve({ filter: /^react-dom/ }, () => ({
            path: "react-dom",
            namespace: "stub",
          }));
          build.onResolve({ filter: /@renderer\// }, (args) => {
            if (era !== "legacy") {
              return null;
            }
            const fromRel = path.relative(root, args.resolveDir).replace(/\\/g, "/");
            const rel = resolveGitPath(fromRel, args.path);
            return { path: rel, namespace: "git" };
          });
          build.onResolve({ filter: /^\./ }, (args) => {
            if (era !== "legacy") {
              return null;
            }
            const fromRel = path.relative(root, args.resolveDir).replace(/\\/g, "/");
            const rel = resolveGitPath(fromRel, args.path);
            return { path: rel, namespace: "git" };
          });
          build.onLoad({ filter: /.*/, namespace: "stub" }, (loadArgs) => ({
            contents:
              loadArgs.path === "react-dom" ? "exports.createRoot = () => ({ render() {}, unmount() {} })" : reactStubs,
            loader: "js",
          }));
          build.onLoad({ filter: /.*/, namespace: "git" }, (args) => ({
            contents: gitText(args.path),
            loader: "ts",
            resolveDir: path.join(root, path.dirname(args.path)),
          }));
        },
      },
    ],
  });
  const output = built.outputFiles[0]?.text;
  if (output === undefined) {
    throw new Error(`no bundle for ${entry}`);
  }
  return output;
};

let baseFly: Record<string, unknown>;
let portFly: typeof import("../src/renderer/src/lib/transcript-playlist-fly.js");

beforeAll(async () => {
  baseFly = loadCjs(await bundleHook("apps/desktop/src/renderer/src/lib/transcript-playlist-fly.ts", "legacy"));
  portFly = await import("../src/renderer/src/lib/transcript-playlist-fly.js");
});

it("playback lane components export stable entrypoints", async () => {
  const modules = [
    {
      mod: () => import("../src/renderer/src/components/transcript/TranscriptPlaybackStandby.js"),
      name: "TranscriptPlaybackStandby",
    },
    {
      mod: () => import("../src/renderer/src/components/transcript/TranscriptPlaybackSlot.js"),
      name: "TranscriptPlaybackSlot",
    },
    {
      mod: () => import("../src/renderer/src/components/transcript/TranscriptPlayerNotice.js"),
      name: "TranscriptPlayerNotice",
    },
    {
      mod: () => import("../src/renderer/src/components/transcript/TranscriptPlaybackBarView.js"),
      name: "TranscriptPlaybackBarView",
    },
    {
      mod: () => import("../src/renderer/src/components/transcript/TranscriptAudioEqualizer.js"),
      name: "TranscriptAudioEqualizer",
    },
    {
      mod: () => import("../src/renderer/src/components/transcript/TranscriptPlaylistPopover.js"),
      name: "TranscriptPlaylistPopover",
    },
  ] as const;
  for (const entry of modules) {
    const loaded = (await entry.mod()) as Record<string, unknown>;
    const component = loaded[entry.name];
    assert.equal(typeof component, "function");
    createElement(component as () => null);
  }
});

it("TranscriptPlayerNotice keeps base markup behaviour", async () => {
  const { TranscriptPlayerNotice } = await import(
    "../src/renderer/src/components/transcript/TranscriptPlayerNotice.js"
  );
  const entry = "apps/desktop/src/renderer/src/components/transcript/TranscriptPlayerNotice.tsx";
  const baseBundle = loadCjs(await bundleLegacyComponent(entry));
  const LegacyNotice = baseBundle.TranscriptPlayerNotice as typeof TranscriptPlayerNotice;
  const props = { title: "Unable to play", variant: "video" as const };
  const baseMarkup = renderToStaticMarkup(createElement(LegacyNotice, props));
  const portMarkup = renderToStaticMarkup(createElement(TranscriptPlayerNotice, props));
  assert.equal(baseMarkup, portMarkup);
});

it("composition shells wire playback clients under StrictMode", async () => {
  const { TranscriptPlaybackHost } = await import(
    "../src/renderer/src/components/transcript/TranscriptPlaybackHost.js"
  );
  const hostShell = document.createElement("div");
  document.body.appendChild(hostShell);
  const hostRoot = createRoot(hostShell);
  const shellStore = createStore();
  hostRoot.render(
    createElement(
      Provider,
      { store: shellStore },
      createElement(StrictMode, null, createElement(TranscriptPlaybackHost))
    )
  );
  await new Promise((resolve) => setTimeout(resolve, 20));
  hostRoot.unmount();
  hostShell.remove();
  const cueChannels: string[] = [];
  const playbackMod = await import("../src/renderer/src/store/transcript-playback.js");
  const transcriptsMod = await import("../src/renderer/src/store/transcripts.js");
  const { useTranscriptPlaybackCues } = await import("../src/renderer/src/hooks/use-transcript-playback-cues.js");
  const { bindPlaybackCueSyncClients } = await import("../src/renderer/src/store/transcript-playback-cues.clients.js");
  bindPlaybackCueSyncClients({
    getPlaybackCues: async (downloadTaskId) => {
      cueChannels.push(downloadTaskId);
      return null;
    },
  });
  const store = createStore();
  store.set(playbackMod.playbackSessionAtom, {
    downloadId: "task-a",
    started: true,
    playWhenReady: false,
    seekTo: null,
    filePath: "/clip.mkv",
    isAudio: false,
    subtitle: null,
    thumbnail: null,
    title: "Clip",
  });
  store.set(playbackMod.playbackClockAtom, { currentTime: 0, duration: 120, playing: false });
  store.set(transcriptsMod.transcriptMapAtom, {
    "task-a": {
      downloadTaskId: "task-a",
      sourceKind: "asr",
      record: {
        id: "t1",
        sourceKind: "asr",
        language: null,
        updatedAt: 1,
        segmentsLoaded: false,
      },
    },
  });
  const Probe = () => {
    useTranscriptPlaybackCues();
    return null;
  };
  const host = document.createElement("div");
  document.body.appendChild(host);
  const reactRoot = createRoot(host);
  reactRoot.render(createElement(Provider, { store }, createElement(StrictMode, null, createElement(Probe))));
  await new Promise((resolve) => setTimeout(resolve, 20));
  reactRoot.unmount();
  host.remove();
  assert.ok(cueChannels.includes("task-a"));
});

it("share capture main entry does not bind transcript clients at import", async () => {
  const legacyTrace: string[] = [];
  const portTrace: string[] = [];
  await evaluateShareCaptureMainEntry("legacy", legacyTrace);
  await evaluateShareCaptureMainEntry("port", portTrace);
  sameTrace(legacyTrace, portTrace);
  assert.deepStrictEqual(legacyTrace, []);
  assert.deepStrictEqual(portTrace, []);
});

it("playlist fly DOM animation matches base under StrictMode", async () => {
  const strictFlyModel = await import("../src/renderer/src/lib/TranscriptPlaylistFly.model.js");
  const from = { left: 0, top: 0, width: 80, height: 80 };
  const to = { left: 10, top: 10, width: 40, height: 40 };
  const baseTransform = (baseFly.playlistFlyTransform as (a: typeof from, b: typeof to) => unknown)(from, to);
  const portTransform = strictFlyModel.playlistFlyTransform(from, to);
  same(baseTransform, portTransform);
  const window = new Window();
  const document = window.document;
  const globals = {
    document,
    window,
    HTMLElement: window.HTMLElement,
    requestAnimationFrame: (fn: () => void) => {
      fn();
      return 1;
    },
    cancelAnimationFrame: () => undefined,
    getComputedStyle: () => ({ opacity: "1", transform: "none" }),
  };
  for (const [key, value] of Object.entries(globals)) {
    (globalThis as Record<string, unknown>)[key] = value;
  }

  const runEra = (era: "legacy" | "port") => {
    const target = document.createElement("button");
    target.className = "playlist-target";
    document.body.appendChild(target);
    const mod =
      era === "legacy"
        ? baseFly
        : {
            resetPlaylistFlyForTests: portFly.resetPlaylistFlyForTests,
            setPlaylistFlyTarget: portFly.setPlaylistFlyTarget,
            flyCoverToPlaylistButton: portFly.flyCoverToPlaylistButton,
          };
    (mod.resetPlaylistFlyForTests as () => void)();
    const clips = document.querySelectorAll(".transcript-playlist-fly").length;
    (mod.setPlaylistFlyTarget as (el: HTMLElement) => void)(target);
    (mod.flyCoverToPlaylistButton as (req: unknown) => void)({
      from: { left: 0, top: 0, width: 80, height: 80 },
      src: "vidbee://thumb",
    });
    const afterFirst = document.querySelectorAll(".transcript-playlist-fly").length;
    (mod.setPlaylistFlyTarget as (el: HTMLElement) => void)(null);
    (mod.flyCoverToPlaylistButton as (req: unknown) => void)({
      from: { left: 0, top: 0, width: 80, height: 80 },
      src: "vidbee://thumb",
    });
    const pending = document.querySelectorAll(".transcript-playlist-fly").length;
    (mod.resetPlaylistFlyForTests as () => void)();
    document.body.innerHTML = "";
    return { clips, afterFirst, pending };
  };

  sameTrace(runEra("legacy"), runEra("port"));
});

it("media client shell wires production IPC at the hook boundary", async () => {
  const runStrictModeMedia = async (
    useHook: (input: { filePath: string | null }) => void,
    filePath: string
  ): Promise<void> => {
    const Probe = () => {
      useHook({ filePath });
      return null;
    };
    const host = document.createElement("div");
    document.body.appendChild(host);
    const reactRoot = createRoot(host);
    reactRoot.render(createElement(StrictMode, null, createElement(Probe)));
    await new Promise((resolve) => setTimeout(resolve, 0));
    reactRoot.render(createElement(StrictMode, null, createElement(Probe)));
    await new Promise((resolve) => setTimeout(resolve, 0));
    reactRoot.unmount();
    host.remove();
  };

  vi.resetModules();
  const legacyTrace: MediaIpcTrace = [];
  globalThis.__legacyMediaIpcTrace = legacyTrace;
  const legacyBundle = await bundleLegacyMediaHook();
  const cacheDir = path.join(root, ".cache/9.1-R3");
  mkdirSync(cacheDir, { recursive: true });
  const legacyPath = path.join(cacheDir, "legacy-media-hook-ui.mjs");
  writeFileSync(legacyPath, legacyBundle);
  const { useTranscriptMediaPlayer: useLegacyMediaPlayer } = await import(pathToFileURL(legacyPath).href);
  await runStrictModeMedia(useLegacyMediaPlayer, "/clip.mkv");

  vi.resetModules();
  const portTrace: MediaIpcTrace = [];
  installWindowMediaIpc(portTrace);
  const { releaseTranscriptMediaPlayerClients, useTranscriptMediaPlayer } = await import(
    "../src/renderer/src/hooks/transcript-media-player-clients.js"
  );
  releaseTranscriptMediaPlayerClients();
  await runStrictModeMedia(useTranscriptMediaPlayer, "/clip.mkv");

  assertIpcTracesEqualWithAttachContract(portTrace, legacyTrace);
  assertLegacyAttachThenDetach(legacyTrace);
});

it("media and position composition hooks bind on call site", async () => {
  const { bindTranscriptPlaybackPositionClients } = await import(
    "../src/renderer/src/hooks/transcript-playback-position.clients.js"
  );
  const { bindTranscriptMediaPlayerClients, releaseTranscriptMediaPlayerClients, transcriptMediaPlayerClients } =
    await import("../src/renderer/src/hooks/use-transcript-media-player.js");
  const { transcriptPlaybackPositionRuntime } = await import(
    "../src/renderer/src/hooks/transcript-playback-position.runtime.js"
  );
  releaseTranscriptMediaPlayerClients();
  assert.equal(transcriptMediaPlayerClients(), undefined);
  bindTranscriptMediaPlayerClients({
    prepare: async () => ({ error: null, playablePath: "/x" }),
    detach: async () => undefined,
  });
  bindTranscriptPlaybackPositionClients();
  assert.notEqual(transcriptMediaPlayerClients(), undefined);
  assert.notEqual(transcriptPlaybackPositionRuntime(), undefined);
});

type PlaybackShellTrace = {
  markup: string;
  timers: number[];
  ipc: string[];
  videoJs: string[];
  cleanups: number;
};

const minimalVideoProps = {
  captionsSrc: null,
  chrome: "mini" as const,
  currentSpeakerName: null,
  currentSpeakerSortIndex: null,
  isAudio: false,
  onAspectRatio: () => undefined,
  onControlsReady: () => undefined,
  onEnded: () => undefined,
  onPlaybackRate: () => undefined,
  onReady: () => undefined,
  onTimeUpdate: () => undefined,
  onVolume: () => undefined,
  playbackRate: 1,
  playablePath: "/clip.mp4",
  startAt: 0,
  volume: { muted: false, volume: 1 },
};

const runStrictPlaybackComponent = async (
  entry: string,
  era: "legacy" | "port",
  componentName: string,
  props: Record<string, unknown>
): Promise<PlaybackShellTrace> => {
  const timers: number[] = [];
  const ipc: string[] = [];
  const videoJs: string[] = [];
  let cleanups = 0;
  const originalSetTimeout = window.setTimeout;
  window.setTimeout = ((handler: TimerHandler, timeout?: number) => {
    timers.push(timeout ?? 0);
    const id = originalSetTimeout(handler, 0);
    return id;
  }) as typeof window.setTimeout;
  const originalClearTimeout = window.clearTimeout;
  window.clearTimeout = (() => {
    cleanups += 1;
  }) as typeof window.clearTimeout;
  Object.assign(window, {
    electron: {
      ipcRenderer: {
        invoke: async (channel: string) => {
          ipc.push(channel);
          return undefined;
        },
        on: () => () => undefined,
        removeListener: () => undefined,
      },
    },
  });
  globalThis.__videoJsTrace = videoJs;
  const cacheDir = path.join(root, ".cache/9.1-R3");
  mkdirSync(cacheDir, { recursive: true });
  let Component: (props: Record<string, unknown>) => unknown;
  if (era === "legacy") {
    const bundlePath = path.join(cacheDir, `${componentName}-legacy.cjs`);
    writeFileSync(bundlePath, await bundleLegacyComponent(entry));
    globalThis.__videoJsTrace = videoJs;
    const react = await import("react");
    globalThis.React = react.default;
    const legacyMod = createRequire(bundlePath)(bundlePath) as Record<string, unknown>;
    Component = legacyMod[componentName] as (props: Record<string, unknown>) => unknown;
  } else {
    const { bindTranscriptMediaPlayerClientsFromIpc, releaseTranscriptMediaPlayerClients } = await import(
      "../src/renderer/src/hooks/transcript-media-player-clients.js"
    );
    const { bindTranscriptPlaybackPositionClients } = await import(
      "../src/renderer/src/hooks/transcript-playback-position.clients.js"
    );
    releaseTranscriptMediaPlayerClients();
    bindTranscriptMediaPlayerClientsFromIpc();
    bindTranscriptPlaybackPositionClients();
    const portMod =
      componentName === "TranscriptVideoJsPlayer"
        ? await import("../src/renderer/src/components/transcript/TranscriptVideoJsPlayer.js")
        : componentName === "TranscriptPlaybackHost"
          ? await import("../src/renderer/src/components/transcript/TranscriptPlaybackHost.js")
          : await import("../src/renderer/src/components/transcript/TranscriptPlaybackBar.js");
    Component = portMod[componentName as keyof typeof portMod] as (props: Record<string, unknown>) => unknown;
  }
  const store = createStore();
  const host = document.createElement("div");
  document.body.appendChild(host);
  const reactRoot = createRoot(host);
  reactRoot.render(
    createElement(Provider, { store }, createElement(StrictMode, null, createElement(Component, props)))
  );
  await new Promise((resolve) => setTimeout(resolve, 20));
  const markup = host.innerHTML;
  reactRoot.unmount();
  host.remove();
  window.setTimeout = originalSetTimeout;
  window.clearTimeout = originalClearTimeout;
  globalThis.__videoJsTrace = undefined;
  globalThis.React = undefined;
  return { markup, timers, ipc, videoJs, cleanups };
};

it("TranscriptVideoJsPlayer StrictMode traces match base", async () => {
  const entry = "apps/desktop/src/renderer/src/components/transcript/TranscriptVideoJsPlayer.tsx";
  const legacy = await runStrictPlaybackComponent(entry, "legacy", "TranscriptVideoJsPlayer", minimalVideoProps);
  vi.resetModules();
  const port = await runStrictPlaybackComponent(entry, "port", "TranscriptVideoJsPlayer", minimalVideoProps);
  sameTrace(
    {
      markup: legacy.markup,
      timers: legacy.timers,
      ipc: legacy.ipc,
      videoJs: legacy.videoJs,
      cleanups: legacy.cleanups,
    },
    {
      markup: port.markup,
      timers: port.timers,
      ipc: port.ipc,
      videoJs: port.videoJs,
      cleanups: port.cleanups,
    }
  );
});

it("TranscriptPlaybackHost StrictMode traces match base", async () => {
  const entry = "apps/desktop/src/renderer/src/components/transcript/TranscriptPlaybackHost.tsx";
  const legacy = await runStrictPlaybackComponent(entry, "legacy", "TranscriptPlaybackHost", {});
  vi.resetModules();
  const port = await runStrictPlaybackComponent(entry, "port", "TranscriptPlaybackHost", {});
  assert.equal(legacy.markup, port.markup);
  sameTrace(
    { timers: legacy.timers, ipc: legacy.ipc, videoJs: legacy.videoJs, cleanups: legacy.cleanups },
    { timers: port.timers, ipc: port.ipc, videoJs: port.videoJs, cleanups: port.cleanups }
  );
});

it("TranscriptPlaybackBar StrictMode traces match base", async () => {
  const entry = "apps/desktop/src/renderer/src/components/transcript/TranscriptPlaybackBar.tsx";
  const legacy = await runStrictPlaybackComponent(entry, "legacy", "TranscriptPlaybackBar", {});
  vi.resetModules();
  const port = await runStrictPlaybackComponent(entry, "port", "TranscriptPlaybackBar", {});
  sameTrace(
    { markup: legacy.markup, timers: legacy.timers, ipc: legacy.ipc, cleanups: legacy.cleanups },
    { markup: port.markup, timers: port.timers, ipc: port.ipc, cleanups: port.cleanups }
  );
});
