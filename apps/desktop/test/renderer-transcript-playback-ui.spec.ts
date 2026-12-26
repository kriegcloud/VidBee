// @vitest-environment happy-dom

import { strict as assert } from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { afterEach, beforeAll, it } from "@effect/vitest";
import * as esbuild from "esbuild";
import { Window } from "happy-dom";
import { createStore, Provider } from "jotai";
import { act, createElement, StrictMode } from "react";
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
  assertIpcTracesEqual,
  assertLegacyAttachThenDetach,
  bundleLegacyComponent,
  bundleLegacyMediaHook,
  bundlePortComponent,
  evaluateShareCaptureMainEntry,
  gitText,
  gitWorkspacePlugin,
  installWindowMediaIpc,
  loadCjs,
  resolveGitPath,
  same,
} from "./transcript-playback-bundle.js";
import type { MediaIpcTrace } from "./transcript-playback-bundle.js";

// The entrypoint check cold-imports six TSX components through the Vite transform; under shared-host load that exceeds 5 s.
const COLD_TRANSFORM_TEST_TIMEOUT_MS = 60_000;

const root = process.cwd();
Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);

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
      ...(era === "legacy" ? [gitWorkspacePlugin()] : []),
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
            loader: args.path.endsWith(".json") ? "json" : args.path.endsWith(".tsx") ? "tsx" : "ts",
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

it(
  "playback lane components export stable entrypoints",
  async () => {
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
  },
  COLD_TRANSFORM_TEST_TIMEOUT_MS
);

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

it("entry binding side effects: share capture import does not bind transcript clients", async () => {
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
  installWindowMediaIpc(legacyTrace);
  const legacyBundle = await bundleLegacyMediaHook();
  const cacheDir = path.join(root, ".cache/9.1-R3");
  mkdirSync(cacheDir, { recursive: true });
  const legacyPath = path.join(cacheDir, "legacy-media-hook-ui.cjs");
  writeFileSync(legacyPath, legacyBundle);
  const { useTranscriptMediaPlayer: useLegacyMediaPlayer } = createRequire(legacyPath)(legacyPath);
  await runStrictModeMedia(useLegacyMediaPlayer, "/clip.mkv");

  vi.resetModules();
  const portTrace: MediaIpcTrace = [];
  installWindowMediaIpc(portTrace);
  const { releaseTranscriptMediaPlayerClients, useTranscriptMediaPlayer } = await import(
    "../src/renderer/src/hooks/transcript-media-player-clients.js"
  );
  releaseTranscriptMediaPlayerClients();
  await runStrictModeMedia(useTranscriptMediaPlayer, "/clip.mkv");

  assertIpcTracesEqual(portTrace, legacyTrace);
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

const componentStateExports = `
export * from "@renderer/store/transcript-playback";
export * from "@renderer/store/transcript-playlist";
`;

const runActiveComponent = async (componentName: string, era: "legacy" | "port") => {
  const trace: unknown[] = [];
  const frames: unknown[] = [];
  const ipc: MediaIpcTrace = [];
  const originalNow = Date.now;
  Date.now = () => 1_700_000_123_000;
  localStorage.clear();
  installWindowMediaIpc(ipc);
  const media = document.createElement("video");
  let paused = true;
  let dimensions = [640, 480];
  Object.defineProperties(media, {
    paused: { get: () => paused },
    duration: { get: () => 120 },
    videoWidth: { get: () => dimensions[0] },
    videoHeight: { get: () => dimensions[1] },
    play: {
      value: () => {
        paused = false;
        trace.push(["play"]);
        media.dispatchEvent(new Event("play"));
        return Promise.resolve();
      },
    },
    pause: {
      value: () => {
        paused = true;
        trace.push(["pause"]);
        media.dispatchEvent(new Event("pause"));
      },
    },
  });
  const playerState = {
    currentTime: 0,
    duration: 120,
    error: null,
    seek: (s: number) => trace.push(["store.seek", s]),
  };
  Reflect.set(globalThis, "__activeMedia", media);
  Reflect.set(globalThis, "__activePlayerState", playerState);
  const cacheDir = path.join(root, ".cache/9.1-R3");
  mkdirSync(cacheDir, { recursive: true });
  const entry = `apps/desktop/src/renderer/src/components/transcript/${componentName}.tsx`;
  const bundlePath = path.join(cacheDir, `${componentName}-active-${era}.cjs`);
  writeFileSync(
    bundlePath,
    await (era === "legacy"
      ? bundleLegacyComponent(entry, componentStateExports)
      : bundlePortComponent(entry, componentStateExports))
  );
  const react = await import("react");
  globalThis.React = react.default;
  const mod = createRequire(bundlePath)(bundlePath);
  const store = createStore();
  const session = {
    downloadId: "task-a",
    filePath: "/clip.mp4",
    isAudio: false,
    playWhenReady: false,
    seekTo: componentName === "TranscriptPlaybackHost" ? 19 : null,
    started: componentName !== "TranscriptPlaybackHost",
    subtitle: null,
    thumbnail: null,
    title: "Active clip",
  };
  store.set(mod.playbackSessionAtom, session);
  store.set(mod.playbackPlaylistAtom, ["task-a", "task-b"]);
  store.set(mod.playbackClockAtom, { currentTime: 24, duration: 120, playing: false });
  const controls = {
    play: () => {
      void media.play();
    },
    pause: () => media.pause(),
    toggle: () => {
      trace.push(["toggle"]);
    },
    seek: (s: number) => trace.push(["seek", s]),
    setVolume: (s: number) => {
      trace.push(["volume", s]);
      store.set(mod.playbackVolumeAtom, { volume: s, muted: s === 0 });
    },
    setPlaybackRate: (s: number) => trace.push(["rate", s]),
    toggleMute: () => trace.push(["mute"]),
  };
  store.set(mod.playbackControlsAtom, controls);
  let seek = (_s: number) => {};
  let liveControls = controls;
  const props = {
    captionsSrc: null,
    chrome: "full",
    isAudio: false,
    src: "/clip.mp4",
    title: "Active clip",
    onSeekReady: (next: typeof seek) => {
      seek = next;
      trace.push(["seekReady"]);
    },
    onControlsReady: (next: typeof controls) => {
      liveControls = next;
      trace.push(["controlsReady"]);
    },
    onTime: (time: number, duration: number) => trace.push(["time", time, duration]),
    onPlaying: (value: boolean) => trace.push(["playing", value]),
    onEnded: () => trace.push(["ended"]),
    onAspectRatio: (n: number) => trace.push(["aspect", n]),
    onVolume: (value: unknown) => trace.push(["volumeState", value]),
    onPlaybackRate: (n: number) => trace.push(["playbackRate", n]),
  };
  const host = document.createElement("div");
  document.body.appendChild(host);
  const reactRoot = createRoot(host);
  const render = (src = "/clip.mp4") =>
    reactRoot.render(
      createElement(
        Provider,
        { store },
        createElement(StrictMode, null, createElement(mod[componentName], { ...props, src }))
      )
    );
  const observe = () =>
    frames.push({
      markup: host.innerHTML,
      session: store.get(mod.playbackSessionAtom),
      clock: store.get(mod.playbackClockAtom),
      playlist: store.get(mod.playbackPlaylistAtom),
      progress: store.get(mod.playlistPlaybackProgressAtom),
      storage: localStorage.getItem("vidbee.transcript.playback-position"),
      mediaTime: media.currentTime,
      mediaVolume: media.volume,
      mediaMuted: media.muted,
      volumeState: store.get(mod.playbackVolumeAtom),
      aspectRatio: store.get(mod.playbackAspectRatioAtom),
      rateState: store.get(mod.playbackRateAtom),
      playbackRate: media.playbackRate,
      defaultPlaybackRate: media.defaultPlaybackRate,
    });
  try {
    await act(async () => render());
    observe();
    if (componentName === "TranscriptPlaybackHost") {
      await act(async () => media.dispatchEvent(new Event("loadedmetadata")));
      observe();
    }
    if (componentName === "TranscriptVideoJsPlayer") {
      for (const volume of [0.4, 0.8, 1]) {
        await act(async () => {
          media.muted = true;
          liveControls.setVolume(volume);
          media.dispatchEvent(new Event("volumechange"));
        });
        observe();
      }
    }
    if (componentName !== "TranscriptPlaybackBar") {
      for (const muted of [true, false]) {
        await act(async () => {
          media.muted = muted;
          media.dispatchEvent(new Event("volumechange"));
        });
        observe();
        await act(async () => render());
        observe();
        for (let toggle = 0; toggle < 2; toggle++) {
          await act(async () => {
            const published =
              componentName === "TranscriptPlaybackHost" ? store.get(mod.playbackControlsAtom) : liveControls;
            published?.toggleMute();
            media.dispatchEvent(new Event("volumechange"));
          });
          observe();
        }
      }
      await act(async () => {
        const published =
          componentName === "TranscriptPlaybackHost" ? store.get(mod.playbackControlsAtom) : liveControls;
        published?.setPlaybackRate(1.5);
        media.dispatchEvent(new Event("ratechange"));
      });
      observe();
      for (const size of [
        [480, 800],
        [800, 600],
      ]) {
        await act(async () => {
          dimensions = size;
          media.dispatchEvent(new Event("resize"));
        });
        observe();
      }
    }
    if (componentName === "TranscriptPlaybackBar") {
      assert.ok(host.innerHTML.includes("Active clip"), "active bar must render");
      await act(async () => {
        store.set(mod.playbackVolumeAtom, { volume: 0.7, muted: true });
      });
      observe();
      for (const rate of [1.5, 2]) {
        const trigger = host.querySelector<HTMLButtonElement>('[data-testid="transcript-playback-bar-rate"]');
        assert.ok(trigger, "real rate menu trigger");
        await act(async () => trigger.click());
        const option = document.querySelector<HTMLButtonElement>(
          `[data-testid="transcript-playback-bar-rate-${rate}"]`
        );
        assert.ok(option, `real non-default rate option ${rate}`);
        const before = trace.length;
        await act(async () => option.click());
        assert.deepStrictEqual(
          trace.slice(before),
          [["rate", rate]],
          "rate menu must forward the selected rate exactly"
        );
        assert.equal(store.get(mod.playbackRateAtom), rate, "selected rate must reach the rate atom");
        observe();
        await act(async () => {
          await new Promise((resolve) => setTimeout(resolve, 0));
        });
      }
      const volumeTrigger = host.querySelector<HTMLButtonElement>(
        '[data-testid="transcript-playback-bar-volume-trigger"]'
      );
      assert.ok(volumeTrigger, "real volume popover trigger");
      await act(async () => volumeTrigger.click());
      for (const value of ["0.4", "0", "0.8"]) {
        const volumeInput = document.querySelector<HTMLInputElement>('[data-testid="transcript-playback-bar-volume"]');
        assert.ok(volumeInput, "real Bar volume input must mount");
        const before = trace.length;
        await act(async () => {
          Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, "value")?.set?.call(volumeInput, value);
          volumeInput.dispatchEvent(new Event("input", { bubbles: true }));
          volumeInput.dispatchEvent(new Event("change", { bubbles: true }));
        });
        assert.ok(trace.length > before, "volume input must forward a control call");
        // Observe the real volume subtree and reported state. React-generated dialog IDs
        // belong to separate roots, so the full closed Bar is observed after closing it.
        frames.push({
          volumeInput: volumeInput.value,
          volumeMarkup: volumeInput.outerHTML,
          volumeState: store.get(mod.playbackVolumeAtom),
        });
      }
      await act(async () => volumeTrigger.click());
      const toggle =
        host.querySelector('[aria-label="transcript.player.play"]') ??
        host.querySelector('button[data-testid="transcript-playback-toggle"]');
      const buttons = [...host.querySelectorAll("button")];
      const play = toggle ?? buttons.find((button) => button.innerHTML.includes('data-icon="play"'));
      assert.ok(play, "visible toggle");
      await act(async () => play.click());
      observe();
      const slider = host.querySelector('input[type="range"]');
      assert.ok(slider, "visible seek slider");
      slider.getBoundingClientRect = () => ({
        left: 0,
        width: 200,
        top: 0,
        bottom: 10,
        right: 200,
        height: 10,
        x: 0,
        y: 0,
        toJSON: () => ({}),
      });
      await act(async () => {
        Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, "value")?.set?.call(slider, "60");
        slider.dispatchEvent(new Event("input", { bubbles: true }));
        slider.dispatchEvent(new Event("change", { bubbles: true }));
      });
      observe();
    } else {
      await act(async () => {
        void media.play();
      });
      observe();
      await act(async () => {
        media.currentTime = 24;
        media.dispatchEvent(new Event("timeupdate"));
      });
      observe();
      await act(async () => {
        window.dispatchEvent(new Event("pagehide"));
      });
      observe();
      await act(async () => media.pause());
      observe();
      await act(async () => {
        if (componentName === "TranscriptPlaybackHost") store.get(mod.playbackControlsAtom)?.seek(37);
        else {
          seek(37);
          liveControls.toggle();
          liveControls.pause();
          liveControls.play();
        }
      });
      observe();
      await act(async () => media.dispatchEvent(new Event("ended")));
      observe();
      await act(async () => render("/changed.mp4"));
      observe();
    }
    await act(async () => reactRoot.unmount());
    observe();
    trace.push(["post-unmount"]);
    media.dispatchEvent(new Event("play"));
    media.dispatchEvent(new Event("timeupdate"));
    media.dispatchEvent(new Event("ended"));
    return { trace, frames, ipc };
  } finally {
    host.remove();
    Date.now = originalNow;
    Reflect.deleteProperty(globalThis, "__activeMedia");
    Reflect.deleteProperty(globalThis, "__activePlayerState");
  }
};

// The media element now lives in a host of its own, so it survives a chrome change. The mini
// preview has no skin around it, and the seek slider reads out the formatted time. The clock for
// screen readers has a name, because a video window hides it while it finds out the length.
const MEDIA = /<div>(<div><source [^>]*><\/div>)<\/div>/;
const CLOCK = '<span class="sr-only">';
const changedMarkup: Record<string, (markup: string) => string> = {
  TranscriptVideoJsPlayer: (markup) =>
    markup
      .replace(MEDIA, '<div><div class="contents"><div class="contents">$1</div></div></div>')
      .replace(CLOCK, '<span class="transcript-clock sr-only">'),
  TranscriptPlaybackHost: (markup) =>
    markup
      .replace(MEDIA, '<div class="contents"><div class="contents">$1</div></div>')
      .replace(CLOCK, '<span class="transcript-clock sr-only">'),
  TranscriptPlaybackBar: (markup) =>
    markup
      .replace(
        /(aria-valuenow="[^"]*")( class="transcript-playback-bar-seek")/,
        '$1 aria-valuetext="transcript.player.time"$2'
      )
      // The title and the caption line choose their own reading direction, and the times stay left to right.
      .replace(/(<p class="truncate (?:font-medium )?text-\[1[35]px\][^"]*")/g, '$1 dir="auto"')
      .replace(/(<(?:div|span) [^>]*>)(\d+:\d\d(?::\d\d)? \/ \d+:\d\d(?::\d\d)?)(<)/g, "$1<bdi>$2</bdi>$3")
      // The title starts where the lines of the page start.
      .replaceAll("cursor-pointer text-left", "cursor-pointer text-start"),
};

for (const component of ["TranscriptVideoJsPlayer", "TranscriptPlaybackHost", "TranscriptPlaybackBar"]) {
  it(`${component} active StrictMode behavior matches base`, async () => {
    const legacy = await runActiveComponent(component, "legacy");
    vi.resetModules();
    const port = await runActiveComponent(component, "port");
    const expected = {
      ...legacy,
      frames: legacy.frames.map((frame) => {
        const markup: unknown = Reflect.get(Object(frame), "markup");
        return typeof markup === "string" ? { ...Object(frame), markup: changedMarkup[component]?.(markup) } : frame;
      }),
    };
    same(port, expected);
  });
}

// An earlier test in this file puts another window and stubs in the globals.
const browserGlobals = {
  HTMLElement,
  cancelAnimationFrame,
  document,
  getComputedStyle,
  requestAnimationFrame,
  window,
};
const mountPlayer = async (isAudio = false, key?: string) => {
  Object.assign(globalThis, browserGlobals);
  const { TranscriptVideoJsPlayer } = await import(
    "../src/renderer/src/components/transcript/TranscriptVideoJsPlayer.js"
  );
  const host = document.createElement("div");
  document.body.append(host);
  const reactRoot = createRoot(host);
  const failures: string[] = [];
  const reported = { failed: false };
  const render = async (src: string | null): Promise<void> =>
    act(async () =>
      reactRoot.render(
        src === null
          ? null
          : createElement(TranscriptVideoJsPlayer, {
              captionsSrc: "/captions.vtt",
              isAudio,
              // The viewer gives every file its own player. The transcript page keeps one for all.
              key: key ?? src,
              onPlaybackFailed: (failed) => {
                reported.failed = failed;
                if (failed) {
                  failures.push(src);
                }
              },
              onSeekReady: () => undefined,
              onTime: () => undefined,
              src,
              title: "Clip",
            })
      )
    );
  await render("/first.mp4");
  const find = (selector: string): Element => {
    const node = host.querySelector(selector);
    assert.ok(node, selector);
    return node;
  };
  return { failures, find, host, render, reported, unmount: () => act(async () => reactRoot.unmount()) };
};

for (const isAudio of [false, true]) {
  it(
    `reports a ${isAudio ? "audio" : "video"} file that its source element cannot read`,
    async () => {
      const player = await mountPlayer(isAudio);
      const notice = isAudio ? "transcript.player.failedAudioTitle" : "transcript.player.failedTitle";
      // Captions that cannot be read do not stop the file.
      await act(async () => player.find("track").dispatchEvent(new Event("error")));
      assert.ok(!player.host.textContent?.includes(notice));
      assert.deepStrictEqual(player.failures, []);
      const source = player.find("source");
      // The browser sends this event to the source element and it does not bubble.
      await act(async () => source.dispatchEvent(new Event("error")));
      assert.ok(player.host.textContent?.includes(notice));
      assert.deepStrictEqual(player.failures, ["/first.mp4"]);
      const retry = [...player.host.querySelectorAll("button")].find(
        (button) => button.textContent === "transcript.player.retry"
      );
      assert.ok(retry);
      assert.equal(player.reported.failed, true);
      await act(async () => retry.click());
      assert.ok(!player.host.textContent?.includes(notice));
      // The playback bar and the page follow this answer, so it has to be taken back as well.
      assert.equal(player.reported.failed, false);
      assert.notEqual(player.find("source"), source);
      await player.unmount();
    },
    COLD_TRANSFORM_TEST_TIMEOUT_MS
  );
}

it(
  "forgets a file that cannot be read when the same player gets a good one",
  async () => {
    const player = await mountPlayer(false, "page");
    const notice = "transcript.player.failedTitle";
    const first = player.find("source");
    await act(async () => first.dispatchEvent(new Event("error")));
    await act(async () =>
      [...player.host.querySelectorAll("button")]
        .find((button) => button.textContent === "transcript.player.retry")
        ?.click()
    );
    const second = player.find("source");
    await act(async () => second.dispatchEvent(new Event("error")));
    assert.ok(player.host.textContent?.includes(notice));
    await player.render("/second.mp4");
    // The browser can report the earlier file late.
    await act(async () => {
      first.dispatchEvent(new Event("error"));
      second.dispatchEvent(new Event("error"));
    });
    assert.ok(!player.host.textContent?.includes(notice));
    assert.ok(!player.failures.includes("/second.mp4"));
    await player.unmount();
  },
  COLD_TRANSFORM_TEST_TIMEOUT_MS
);

for (const [name, next] of [
  ["gets another file", "/second.mp4"],
  ["closes", null],
] as const) {
  it(
    `ends its own picture-in-picture, and no other, when the player ${name}`,
    async () => {
      const exit = vi.fn(async () => undefined);
      const other = document.createElement("video");
      let owner: Element | null = null;
      Object.defineProperty(document, "pictureInPictureElement", { configurable: true, get: () => owner });
      Object.defineProperty(document, "exitPictureInPicture", { configurable: true, value: exit });
      try {
        const foreign = await mountPlayer();
        owner = other;
        await foreign.render(next);
        assert.equal(exit.mock.calls.length, 0);
        await foreign.unmount();
        const player = await mountPlayer();
        owner = player.find("video");
        await player.render("/first.mp4");
        assert.equal(exit.mock.calls.length, 0);
        await player.render(next);
        assert.equal(exit.mock.calls.length, 1);
        owner = null;
        await player.unmount();
      } finally {
        Reflect.deleteProperty(document, "pictureInPictureElement");
        Reflect.deleteProperty(document, "exitPictureInPicture");
      }
    },
    COLD_TRANSFORM_TEST_TIMEOUT_MS
  );
}
