// @vitest-environment happy-dom

import { afterEach, beforeAll, beforeEach, describe, expect, it } from "@effect/vitest";
import { DirectionProvider } from "@vidbee/ui/components/ui/direction";
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { onTestFinished, vi } from "vitest";
import { onVideoPlaying } from "../src/renderer/src/lib/video-playing.js";
import type { VideoActions } from "../src/renderer/src/hooks/use-video-actions.js";
import type { VideoLibrary } from "../src/renderer/src/hooks/use-video-library.js";
import type { GalleryVideo } from "../src/renderer/src/lib/VideoGallery.model.js";
import type { VideoPlayerViewProps } from "../src/renderer/src/pages/videos/VideoPlayerView.js";

// The first import sends the whole player through the Vite transform.
const COLD_TRANSFORM_TIMEOUT_MS = 60_000;
const STORED = "vidbee.videos.player";
const PLACES = "vidbee.videos.positions";
const UNSUPPORTED = "VidBeep can't play this video";
const MISSING = "VidBeep can't find this video";
const NETWORK_NO_SOURCE = 3;
const nothing = (): void => undefined;

let View: (props: VideoPlayerViewProps) => ReturnType<typeof createElement> | null;
let close: () => Promise<void> = async () => undefined;

/** Paths of the videos that were told to play, in that order. */
let started: string[] = [];
/** What a video had left to load when `load` was called. */
let loads: { readonly paused: boolean; readonly sources: number; readonly video: HTMLMediaElement }[] = [];

let fullscreen: Element | null = null;
const setFullscreen = async (element: Element | null): Promise<void> => {
  fullscreen = element;
  document.dispatchEvent(new Event("fullscreenchange"));
};

/** Browsers send the events below a moment after the change. True keeps them back. */
let eventsOnTheWay = false;
/** happy-dom changes these values without the event that every browser sends. */
const announce = (name: "currentTime" | "muted" | "playbackRate" | "volume", event: string): void => {
  const own = Object.getOwnPropertyDescriptor(HTMLMediaElement.prototype, name);
  Object.defineProperty(HTMLMediaElement.prototype, name, {
    ...own,
    set(this: HTMLMediaElement, value: unknown) {
      own?.set?.call(this, value);
      if (!eventsOnTheWay) this.dispatchEvent(new Event(event));
    },
  });
};

/** The computer that the window runs on. */
const system = { platform: "linux" };

/** The parts of a browser that happy-dom leaves out. */
const installBrowser = (): void => {
  Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);
  Object.assign(window, {
    api: { getPathForFile: () => null, on: () => nothing, removeListener: nothing, send: nothing },
    electron: {
      ipcRenderer: { invoke: async () => undefined, on: () => ({}), removeListener: nothing },
      process: system,
    },
  });
  announce("currentTime", "seeked");
  announce("muted", "volumechange");
  announce("playbackRate", "ratechange");
  announce("volume", "volumechange");
  Object.defineProperty(HTMLMediaElement, "HAVE_METADATA", { value: 1 });
  Object.defineProperty(HTMLMediaElement.prototype, "NETWORK_NO_SOURCE", { value: NETWORK_NO_SOURCE });
  Object.defineProperty(HTMLVideoElement.prototype, "videoWidth", { configurable: true, get: () => 0 });
  const { load, play } = HTMLMediaElement.prototype;
  HTMLMediaElement.prototype.play = function (this: HTMLMediaElement) {
    started.push(sourceOf(this));
    return play.call(this);
  };
  HTMLMediaElement.prototype.load = function (this: HTMLMediaElement) {
    loads.push({ paused: this.paused, sources: this.querySelectorAll("source").length, video: this });
    load.call(this);
  };
  Object.defineProperties(document, {
    exitFullscreen: { configurable: true, value: () => setFullscreen(null) },
    fullscreenElement: { configurable: true, get: () => fullscreen },
    fullscreenEnabled: { configurable: true, value: true },
  });
  HTMLElement.prototype.requestFullscreen = function (this: HTMLElement) {
    return setFullscreen(this);
  };
  // Gestures ask which third of the player was hit.
  HTMLElement.prototype.getBoundingClientRect = () => new DOMRect(0, 0, 900, 600);
};

const pathOf = (name: string): string => `/clips/${name}.mp4`;
const sourceOf = (video: Element): string =>
  decodeURIComponent(video.querySelector("source")?.getAttribute("src") ?? "").replace(/^.*(?=\/clips\/)/, "");
const known = (name: string, audioCodec: string | null = "aac"): GalleryVideo["facts"] => ({
  _tag: "Known",
  audioCodec,
  durationMs: 100_000,
  height: 1080,
  path: pathOf(name),
  videoCodec: "h264",
  width: 1920,
});
const clip = (name: string, change: Partial<GalleryVideo> = {}): GalleryVideo => ({
  facts: null,
  folder: "/clips",
  library: null,
  mtimeMs: 1,
  name: `${name}.mp4`,
  path: pathOf(name),
  size: 1,
  ...change,
});
const libraryOf = (videos: ReadonlyArray<GalleryVideo>, change: Partial<VideoLibrary> = {}): VideoLibrary => ({
  added: nothing,
  folders: 1,
  gone: null,
  linkedFolders: 0,
  otherVideos: 0,
  measured: 0,
  measureIn: nothing,
  name: "clips",
  refresh: nothing,
  removed: nothing,
  retrying: false,
  status: "ready",
  truncated: false,
  unreadable: 0,
  videos,
  ...change,
});
const abc = [clip("a"), clip("b"), clip("c")];
const order = abc.map((video) => video.path);
/** The window was opened for a file, and its folder is still being read. */
const reading = { library: libraryOf([], { status: "loading" }), order: [] };

/** Names every action in the order of the calls, with the state that the video had by then. */
const recordActions = () => {
  const calls: string[] = [];
  const note =
    (name: string) =>
    (video: GalleryVideo): void => {
      const playing = document.querySelector("video")?.paused === false ? "playing" : "paused";
      calls.push(`${name} ${video.name} ${fullscreen ? "full screen, " : ""}${playing}`);
    };
  const noteAll = (name: string) => (videos: ReadonlyArray<GalleryVideo>) => videos.forEach(note(name));
  const actions: VideoActions = {
    addToLibrary: note("add"),
    copyPath: note("copy"),
    openDefault: note("default player"),
    saveTranscript: note("save"),
    openTranscript: note("transcript"),
    playInNewWindow: note("new window"),
    showInFolder: note("folder"),
    transcribe: noteAll("transcribe"),
    trash: async (videos) => {
      noteAll("trash")(videos);
      return [];
    },
  };
  return { actions, calls };
};

const mount = async (change: Partial<VideoPlayerViewProps> = {}) => {
  const host = document.body.appendChild(document.createElement("div"));
  const root = createRoot(host);
  const played: string[] = [];
  const { actions, calls } = recordActions();
  let props: VideoPlayerViewProps = {
    actions,
    library: libraryOf(abc),
    onBack: null,
    onFolder: nothing,
    onPlay: (path) => played.push(path),
    order,
    path: pathOf("b"),
    ...change,
  };
  const update = async (next: Partial<VideoPlayerViewProps> = {}): Promise<void> => {
    props = { ...props, ...next };
    // Like the page of the video window, which tells every part of it the reading direction.
    const { default: i18n } = await import("i18next");
    await act(async () =>
      root.render(createElement(DirectionProvider, { children: createElement(View, props), direction: i18n.dir() }))
    );
  };
  close = async () => {
    close = async () => undefined;
    await act(async () => root.unmount());
    host.remove();
  };
  await update();
  return { calls, host, played, update };
};

const surfaceOf = (host: HTMLElement): HTMLElement => {
  const surface = host.querySelector<HTMLElement>("section");
  if (!surface) throw new Error("the player is missing");
  return surface;
};
const videoOf = (host: HTMLElement): HTMLVideoElement => {
  const video = host.querySelector("video");
  if (!video) throw new Error("the video is missing");
  return video;
};
const buttonOf = (host: ParentNode, label: string): HTMLButtonElement => {
  const found = [...host.querySelectorAll("button")].find((button) => button.textContent?.trim() === label);
  if (!found) throw new Error(`the button "${label}" is missing`);
  return found;
};
const click = (host: ParentNode, label: string) => act(async () => buttonOf(host, label).click());
/** Use the mouse. A key that presses a button counts as a click without a pointer, which has no detail. */
const clickOn = (target: HTMLElement, detail = 1) =>
  act(async () => {
    const init = { bubbles: true, cancelable: true, detail };
    if (detail > 0) target.dispatchEvent(new PointerEvent("pointerdown", init));
    target.focus();
    target.dispatchEvent(new MouseEvent("click", init));
  });
/** Press a key where the focus is, as a person does. */
const press = async (key: string, init: KeyboardEventInit = {}): Promise<KeyboardEvent> => {
  const event = new KeyboardEvent("keydown", { bubbles: true, cancelable: true, key, ...init });
  await act(async () => document.activeElement?.dispatchEvent(event));
  return event;
};
const tellLength = (video: HTMLVideoElement, duration: number): void => {
  Object.defineProperties(video, {
    duration: { configurable: true, value: duration },
    seekable: { configurable: true, value: { end: () => duration, length: 1, start: () => 0 } },
  });
  video.dispatchEvent(new Event("durationchange"));
};
/** The browser opened the file and tells its size and length. */
const loadMetadata = (video: HTMLVideoElement, width: number, duration = 100) =>
  act(async () => {
    Object.defineProperties(video, {
      readyState: { configurable: true, value: 1 },
      videoWidth: { configurable: true, value: width },
    });
    tellLength(video, duration);
    // The listeners of the player are older. A browser lets React take a failed video away before the next listener
    // runs, and the video is empty then.
    video.addEventListener("error", () => {
      Object.defineProperties(video, {
        duration: { configurable: true, value: Number.NaN },
        error: { configurable: true, value: null },
      });
    });
    video.dispatchEvent(new Event("loadedmetadata"));
  });
/** Where a long video was left, as an earlier window has stored it. */
const leaveAt = (name: string, seconds: number, duration: number): void =>
  localStorage.setItem(PLACES, JSON.stringify({ [pathOf(name)]: { duration, seconds, updatedAt: 1 } }));
const storedPlace = (name: string): number | undefined =>
  JSON.parse(localStorage.getItem(PLACES) ?? "{}")[pathOf(name)]?.seconds;
/** A note about the video, which has a button that closes it. */
const noteOf = (host: HTMLElement) => host.querySelector<HTMLElement>('[role="status"][data-interactive]');
/** The browser reads none of the sources. */
const failFile = (video: HTMLVideoElement) =>
  act(async () => video.querySelector("source")?.dispatchEvent(new Event("error")));
/** The browser opened the file, but cannot go on in it. */
const breakFile = (video: HTMLVideoElement) =>
  act(async () => {
    Object.defineProperty(video, "error", { configurable: true, value: { code: 3, message: "damaged" } });
    video.dispatchEvent(new Event("error"));
  });
const barVisible = (host: HTMLElement) =>
  buttonOf(host, "Folder").closest("[data-visible]")?.getAttribute("data-visible");
// The player has menus of its own. This is the one of the bar.
const menuOf = (host: HTMLElement) => host.querySelector<HTMLElement>("[data-radix-menu-content]");
const openMenu = async (host: HTMLElement, name = "b.mp4") => {
  const trigger = buttonOf(host, `Actions for ${name}`);
  trigger.focus();
  await press("Enter");
  const menu = menuOf(host);
  if (!menu) throw new Error("the menu did not open");
  return menu;
};
/** A menu gives the focus back one turn after it closed. */
const focusReturns = (host: HTMLElement) => vi.waitFor(() => expect(document.activeElement).toBe(surfaceOf(host)));
/** The settings of the player take the focus a moment after they opened. */
const openSettings = async (host: HTMLElement, detail = 1) => {
  const button = buttonOf(host, "Settings");
  await clickOn(button, detail);
  await vi.waitFor(() => expect(document.activeElement?.closest('[role="menu"]')).not.toBeNull());
  return button;
};
const volumeOf = (host: HTMLElement) => surfaceOf(host).querySelector<HTMLElement>('[role="dialog"] [role="slider"]');
const muteOf = (host: HTMLElement) => surfaceOf(host).querySelector('button[aria-label="Mute"]') ?? host;
/** React takes what the pointer enters from the event of what it leaves. */
const movePointer = (from: Element, to: Element) =>
  act(async () => from.dispatchEvent(new PointerEvent("pointerout", { bubbles: true, relatedTarget: to })));
/** The volume opens for a mouse that rests on the button. */
const openVolume = async (host: HTMLElement): Promise<HTMLElement> => {
  const matchMedia = window.matchMedia.bind(window);
  vi.spyOn(window, "matchMedia").mockImplementation((query) =>
    query === "(hover: hover)"
      ? Object.defineProperty(matchMedia(query), "matches", { value: true })
      : matchMedia(query)
  );
  await movePointer(surfaceOf(host), muteOf(host));
  return vi.waitFor(() => {
    const volume = volumeOf(host);
    if (!volume) throw new Error("the volume did not open");
    return volume;
  });
};
/** The entries that a menu has only while the window has no room for their buttons, and the others. */
const entriesOf = (menu: HTMLElement) => {
  const entries = [...menu.querySelectorAll<HTMLElement>('[role^="menuitem"]')];
  const forNarrow = (entry: HTMLElement) => entry.closest('[role="group"]')?.className === "min-[520px]:hidden";
  const text = (entry: HTMLElement) => entry.textContent?.trim();
  return {
    always: entries.filter((entry) => !forNarrow(entry)).map(text),
    narrow: entries.filter(forNarrow).map(text),
  };
};
const pick = async (menu: HTMLElement, label: string) => {
  const item = [...menu.querySelectorAll<HTMLElement>('[role^="menuitem"]')].find((entry) =>
    entry.textContent?.includes(label)
  );
  if (!item) throw new Error(`the entry "${label}" is missing`);
  await act(async () => item.click());
};

beforeAll(async () => {
  installBrowser();
  const { default: i18n } = await import("i18next");
  const { initReactI18next } = await import("react-i18next");
  const { default: en } = await import("@vidbee/i18n/locales/en");
  await i18n.use(initReactI18next).init({
    interpolation: { escapeValue: false },
    lng: "en",
    resources: { en: { translation: en } },
  });
  View = (await import("../src/renderer/src/pages/videos/VideoPlayerView.js")).VideoPlayerView as typeof View;
}, COLD_TRANSFORM_TIMEOUT_MS);

beforeEach(() => {
  started = [];
  loads = [];
  fullscreen = null;
  system.platform = "linux";
  eventsOnTheWay = false;
  localStorage.clear();
});

afterEach(async () => {
  await close();
  vi.useRealTimers();
  vi.restoreAllMocks();
  document.body.replaceChildren();
});

describe("the player of the video window", () => {
  it("plays before the folder was read and goes on undisturbed when the list arrives", async () => {
    const { calls, host, played, update } = await mount(reading);
    const video = videoOf(host);
    expect(started).toEqual([pathOf("b")]);
    expect(video.paused).toBe(false);
    expect(host.textContent).toContain("b.mp4");
    expect(host.textContent).not.toMatch(/\d of \d/);
    for (const label of ["Previous video", "Next video", "Transcribe", "Add to VidBeep", "Actions for b.mp4"]) {
      expect(buttonOf(host, label).disabled, label).toBe(true);
    }
    expect(buttonOf(host, "Folder").disabled).toBe(false);
    await press("Delete");
    await press("n");
    expect([calls, played]).toEqual([[], []]);

    // A pause by the person has to outlive every change of the list.
    await press("k");
    expect(video.paused).toBe(true);
    await update({ library: libraryOf(abc), order });
    expect(host.textContent).toContain("2 of 3");
    expect(buttonOf(host, "Transcribe").disabled).toBe(false);
    await update({ library: libraryOf([clip("a"), clip("b", { facts: known("b") }), clip("c")]) });
    await update({ library: libraryOf([clip("0"), ...abc]), order: [pathOf("0"), ...order] });
    expect(host.textContent).toContain("3 of 4");
    await update({ library: libraryOf([clip("0"), ...abc], { status: "loading" }) });

    expect(videoOf(host)).toBe(video);
    expect(video.paused).toBe(true);
    expect(started).toEqual([pathOf("b")]);
    expect(loads).toEqual([]);
  });

  it("steps with the buttons and the keys and stops at both ends", async () => {
    const { host, played, update } = await mount();
    await click(host, "Next video");
    await click(host, "Previous video");
    surfaceOf(host).focus();
    for (const key of ["n", "PageDown", "p", "PageUp"]) {
      expect((await press(key)).defaultPrevented, key).toBe(true);
    }
    const [a, b, c] = order;
    expect(played).toEqual([c, a, c, c, a, a]);

    // A key that is held down would run through the folder.
    await press("n", { repeat: true });
    await press("n", { ctrlKey: true });
    expect(played).toHaveLength(6);

    await update({ path: pathOf("a") });
    expect(host.textContent).toContain("1 of 3");
    expect(buttonOf(host, "Previous video").disabled).toBe(true);
    await press("p");
    await update({ path: pathOf("c") });
    expect(host.textContent).toContain("3 of 3");
    expect(buttonOf(host, "Next video").disabled).toBe(true);
    await press("n");
    expect(played).toHaveLength(6);
    expect(started).toEqual([b, a, c]);

    // The end of a video never starts the next one.
    await act(async () => videoOf(host).dispatchEvent(new Event("ended")));
    expect(played).toHaveLength(6);
  });

  it("frees the old video, keeps the keys and carries volume, mute and speed to the next one", async () => {
    const { host, update } = await mount();
    const old = videoOf(host);
    expect(document.activeElement).toBe(surfaceOf(host));
    await act(async () => {
      old.volume = 0.4;
      old.muted = true;
      old.playbackRate = 1.5;
    });
    // The focus is inside of the player that goes away.
    old.tabIndex = 0;
    old.focus();
    await update({ path: pathOf("c") });

    expect(loads).toEqual([{ paused: true, sources: 0, video: old }]);
    const next = videoOf(host);
    expect(next).not.toBe(old);
    expect({ muted: next.muted, rate: next.playbackRate, volume: next.volume }).toEqual({
      muted: true,
      rate: 1.5,
      volume: 0.4,
    });
    await focusReturns(host);
    await press("k");
    expect(next.paused).toBe(true);

    await close();
    expect(loads.map(({ video, ...left }) => left)).toEqual([
      { paused: true, sources: 0 },
      { paused: true, sources: 0 },
    ]);
    // The next window starts the same way.
    const later = videoOf((await mount()).host);
    expect({ muted: later.muted, rate: later.playbackRate, volume: later.volume }).toEqual({
      muted: true,
      rate: 1.5,
      volume: 0.4,
    });
  });

  it("finds the length of a recording that does not say how long it is", async () => {
    const { host } = await mount();
    const video = videoOf(host);
    const slider = surfaceOf(host).querySelector('[role="slider"]');
    const hidden: boolean[] = [];
    const clockIsHidden = () => host.querySelector(".transcript-player")?.hasAttribute("data-finding-length") === true;
    // Chromium knows the length as soon as it was asked for a time after the end.
    video.addEventListener("seeked", () => {
      if (video.currentTime > 100) {
        hidden.push(clockIsHidden());
        tellLength(video, 100);
      }
    });
    await loadMetadata(video, 1920, Number.POSITIVE_INFINITY);
    expect(hidden).toEqual([true]);
    expect(clockIsHidden()).toBe(false);
    expect(slider?.getAttribute("aria-valuetext")).toBe("0 seconds of 1 minute, 40 seconds");
    expect(video.currentTime).toBe(0);
    expect(video.paused).toBe(false);
    expect(started).toEqual([pathOf("b")]);
  });

  it("reads no length to a screen reader while it is not known", async () => {
    const { host } = await mount();
    const clock = () => host.querySelector(".transcript-player > .sr-only")?.textContent;
    await act(async () => tellLength(videoOf(host), Number.POSITIVE_INFINITY));
    expect(clock()).toBe("00:00:00");
    await act(async () => tellLength(videoOf(host), 100));
    expect(clock()).toBe("00:00:00 / 00:01:40");
  });

  it("does not pull the volume back while somebody still moves it", async () => {
    const video = videoOf((await mount()).host);
    await act(async () => {
      video.volume = 0.4;
      eventsOnTheWay = true;
      video.volume = 0.6;
    });
    expect(video.volume).toBe(0.6);
  });

  it.each([
    ["no text", null],
    ["text that is no JSON", "{"],
    ["a volume that no player has", JSON.stringify({ muted: true, rate: 1, volume: 7 })],
    ["another shape", JSON.stringify(["loud"])],
  ])("starts with full sound after %s in the storage", async (_name, stored) => {
    if (stored !== null) localStorage.setItem(STORED, stored);
    const video = videoOf((await mount()).host);
    expect({ muted: video.muted, rate: video.playbackRate, volume: video.volume }).toEqual({
      muted: false,
      rate: 1,
      volume: 1,
    });
  });

  it("plays without a storage", async () => {
    const refuse = () => {
      throw new Error("the storage is closed");
    };
    vi.spyOn(Storage.prototype, "getItem").mockImplementation(refuse);
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(refuse);
    const { host, update } = await mount();
    videoOf(host).volume = 0.3;
    await update({ path: pathOf("c") });
    expect(started).toEqual([pathOf("b"), pathOf("c")]);
    expect(videoOf(host).volume).toBe(0.3);
  });
});

describe("the keys of the player", () => {
  it("handles every playback key once", async () => {
    const { host } = await mount();
    const video = videoOf(host);
    await loadMetadata(video, 1920);
    video.currentTime = 50;
    await press("ArrowRight");
    expect(video.currentTime).toBe(55);
    await press("ArrowLeft");
    await press("ArrowLeft");
    expect(video.currentTime).toBe(45);
    await press("Home");
    expect(video.currentTime).toBe(0);
    await press("End");
    expect(video.currentTime).toBe(100);
    await press(" ");
    expect(video.paused).toBe(true);
    await press("K");
    expect(video.paused).toBe(false);
    await press("m");
    expect(video.muted).toBe(true);
    await press("m");
    expect(video.muted).toBe(false);
    await press("ArrowDown");
    expect(video.volume).toBeLessThan(1);
    await press("ArrowUp");
    expect(video.volume).toBe(1);
  });

  it("leaves the keys to the slider that has the focus", async () => {
    const { host, played } = await mount();
    const video = videoOf(host);
    video.volume = 0.5;
    await loadMetadata(video, 1920);
    const slider = host.querySelector<HTMLElement>('[role="slider"]');
    slider?.focus();
    expect(slider?.getAttribute("aria-label")).toBe("Seek");
    expect(document.activeElement).toBe(slider);
    await press("ArrowUp");
    expect(video.currentTime).toBeGreaterThan(0);
    await press("PageDown");
    await press("Home");
    expect(video.volume).toBe(0.5);
    expect(played).toEqual([]);
  });

  it("keeps the keys after a click on a button or a slider, but takes none from an open menu", async () => {
    const { host } = await mount();
    const mute = surfaceOf(host).querySelector<HTMLElement>('button[aria-label="Mute"]') ?? host;
    const slider = surfaceOf(host).querySelector<HTMLElement>('[role="slider"]') ?? host;
    for (const target of [mute, slider]) {
      await clickOn(target);
      expect(document.activeElement).toBe(surfaceOf(host));
    }
    await clickOn(mute, 0);
    expect(document.activeElement).toBe(mute);

    // The menu of the player stays open after a choice.
    const menu = surfaceOf(host).appendChild(document.createElement("div"));
    menu.setAttribute("role", "menu");
    menu.tabIndex = -1;
    await clickOn(menu);
    expect(document.activeElement).toBe(menu);
    menu.remove();
  });

  it("keeps the keys when the button that has the focus ends its work", async () => {
    const onPlay = vi.fn();
    const { host, update } = await mount({ onPlay });
    // A button of the app that is switched off would hold the focus and the keys that press it.
    buttonOf(host, "Next video").focus();
    await update({ path: pathOf("c") });
    expect(document.activeElement).toBe(surfaceOf(host));
    await press(" ");
    expect(videoOf(host).paused).toBe(true);
    await press("ArrowDown");
    expect(videoOf(host).volume).toBeLessThan(1);
    await press("p");
    expect(onPlay.mock.calls).toStrictEqual([[pathOf("b")]]);

    buttonOf(host, "Add to VidBeep").focus();
    const entry = { downloadId: "d1", transcript: false };
    await update({ library: libraryOf([clip("a"), clip("b"), clip("c", { library: entry })]) });
    await focusReturns(host);

    // A list that arrives leaves the focus where somebody put it.
    buttonOf(host, "Folder").focus();
    await update({ library: libraryOf(abc) });
    expect(document.activeElement).toBe(buttonOf(host, "Folder"));
  });

  it("keeps the keys after the volume was set with the mouse", async () => {
    const { host } = await mount();
    const video = videoOf(host);
    await loadMetadata(video, 1920);
    const volume = await openVolume(host);
    await act(async () => volume.focus());
    expect(document.activeElement).toBe(volume);

    // It opens for the pointer and goes away with it, and the slider that has the focus goes as well.
    await movePointer(muteOf(host), surfaceOf(host));
    await vi.waitFor(() => expect(volumeOf(host)).toBeNull());
    await focusReturns(host);
    await press(" ");
    expect(video.paused).toBe(true);
  });

  it("pauses with Space while a slider has the focus", async () => {
    const { host } = await mount();
    const video = videoOf(host);
    await loadMetadata(video, 1920);
    surfaceOf(host).querySelector<HTMLElement>('[role="slider"]')?.focus();
    expect(document.activeElement?.getAttribute("aria-label")).toBe("Seek");
    await press(" ");
    expect(video.paused).toBe(true);
    const volume = await openVolume(host);
    await act(async () => volume.focus());
    await press(" ");
    expect(video.paused).toBe(false);
  });

  it("steps and asks about the trash while the volume has the focus", async () => {
    const { calls, host, played } = await mount();
    const volume = await openVolume(host);
    await act(async () => volume.focus());
    await press("n");
    await press("p");
    await press("Delete");
    expect(played).toEqual([pathOf("c"), pathOf("a")]);
    expect(calls).toEqual(["trash b.mp4 playing"]);
    // This one moves the slider.
    await press("PageDown");
    expect(videoOf(host).volume).toBeLessThan(1);
    expect(played).toHaveLength(2);
  });

  it("closes only the volume with the first Escape", async () => {
    const onBack = vi.fn();
    const { host } = await mount({ onBack });
    await openVolume(host);
    await press("Escape");
    expect(onBack).not.toHaveBeenCalled();
    await vi.waitFor(() => expect(volumeOf(host)).toBeNull());
    await press("Escape");
    expect(onBack).toHaveBeenCalledTimes(1);
  });

  it("gets the keys back when a click beside the settings closes them", async () => {
    const { host } = await mount();
    await openSettings(host);
    const title = document.body.appendChild(document.createElement("header"));
    await act(async () => title.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true })));
    // They only hide, and the browser takes the focus away when everything else is done.
    await vi.waitFor(() => expect(document.activeElement?.closest("[hidden]")).not.toBeNull());
    await act(() => new Promise((resolve) => setTimeout(resolve, 20)));
    const hidden = document.activeElement;
    await act(async () => hidden instanceof HTMLElement && hidden.blur());
    await focusReturns(host);
    await press(" ");
    expect(videoOf(host).paused).toBe(true);
  });

  it("gives the keys to the player when Escape closes the settings, but to their button without a mouse", async () => {
    const { host } = await mount();
    const button = await openSettings(host, 0);
    await press("Escape");
    await vi.waitFor(() => expect(document.activeElement).toBe(button));

    await openSettings(host);
    await press("Escape");
    await focusReturns(host);
    await press(" ");
    expect(videoOf(host).paused).toBe(true);
    expect(button.getAttribute("aria-expanded")).toBe("false");
  });

  it("goes the way of the arrows in the settings of a language that is read from the right", async () => {
    const { default: i18n } = await import("i18next");
    onTestFinished(async () => {
      await i18n.changeLanguage("en");
    });
    await i18n.changeLanguage("ar");
    const { host } = await mount();
    const video = videoOf(host);
    await loadMetadata(video, 1920);
    video.currentTime = 50;
    await openSettings(host);
    const speed = [...surfaceOf(host).querySelectorAll<HTMLElement>('[role="menuitem"][aria-haspopup="menu"]')].find(
      (entry) => entry.textContent?.startsWith("Speed")
    );
    await act(async () => speed?.focus());
    await press("ArrowLeft");
    await vi.waitFor(() => expect(speed?.getAttribute("aria-expanded")).toBe("true"));
    await vi.waitFor(() => expect(document.activeElement?.getAttribute("role")).toBe("menuitemradio"));
    await press("ArrowRight");
    await vi.waitFor(() => expect(speed?.getAttribute("aria-expanded")).toBe("false"));
    expect(video.currentTime).toBe(50);

    await press("Escape");
    await act(async () => surfaceOf(host).focus());
    await press("ArrowLeft");
    expect(video.currentTime).toBe(45);
  });

  it.each([
    ["a choice", "1.5"],
    ["Escape", null],
  ])("goes back to the first page of the settings after %s, and Escape then closes only them", async (_name, rate) => {
    const onBack = vi.fn();
    const { host } = await mount({ onBack });
    const button = await openSettings(host);
    const entry = (role: string, text: string) =>
      [...surfaceOf(host).querySelectorAll<HTMLElement>(`[role="${role}"]`)].find((item) =>
        item.textContent?.startsWith(text)
      ) ?? host;
    const speed = entry("menuitem", "Speed");
    await clickOn(speed);
    await vi.waitFor(() => expect(document.activeElement?.getAttribute("role")).toBe("menuitemradio"));
    if (rate) await clickOn(entry("menuitemradio", rate));
    else await press("Escape");
    await vi.waitFor(() => expect(speed.getAttribute("aria-expanded")).toBe("false"));
    await act(() => new Promise((resolve) => setTimeout(resolve, 20)));
    expect(button.getAttribute("aria-expanded")).toBe("true");
    await press("Escape");
    expect(onBack).not.toHaveBeenCalled();
    await vi.waitFor(() => expect(button.getAttribute("aria-expanded")).toBe("false"));
    await focusReturns(host);
  });

  it("gets the keys back from a question or a message, which are outside of the player", async () => {
    const { host } = await mount();
    const video = videoOf(host);
    const outside = document.createElement("div");
    outside.innerHTML = '<button type="button">Move to trash</button><button type="button">Cancel</button>';
    await act(async () => document.body.append(outside));
    const confirm = buttonOf(outside, "Move to trash");
    confirm.focus();
    await press(" ");
    expect(video.paused).toBe(false);

    // Its own button that is switched off, and what goes away beside it, leave the focus there.
    await act(async () => {
      confirm.setAttribute("aria-disabled", "true");
      buttonOf(outside, "Cancel").remove();
    });
    expect(document.activeElement).toBe(confirm);

    await act(async () => outside.remove());
    await focusReturns(host);
    await press(" ");
    expect(video.paused).toBe(true);
  });

  it("lets the focus move on while a tooltip goes away", async () => {
    const { host } = await mount();
    const [from, to] = [buttonOf(host, "Folder"), buttonOf(host, "Transcribe")];
    const tooltip = document.body.appendChild(document.createElement("div"));
    from.focus();
    const back = vi.fn();
    surfaceOf(host).addEventListener("focus", back);
    // Tab takes the focus from one button before it gives it to the next.
    await act(async () => {
      from.blur();
      tooltip.remove();
      await Promise.resolve();
      expect(document.activeElement).toBe(document.body);
      to.focus();
    });
    await act(() => new Promise((resolve) => setTimeout(resolve, 20)));
    expect(back).not.toHaveBeenCalled();
    expect(document.activeElement).toBe(to);
  });

  it("leaves full screen first and goes back after that", async () => {
    const onBack = vi.fn();
    const { host, update } = await mount({ onBack });
    await press("f");
    // The bar has to stay in reach, so more than the video fills the screen.
    expect(fullscreen).toBe(surfaceOf(host));
    expect(fullscreen?.contains(buttonOf(host, "Next video"))).toBe(true);
    await update({ path: pathOf("c") });
    expect(fullscreen).toBe(surfaceOf(host));

    await press("Escape");
    expect(fullscreen).toBeNull();
    expect(onBack).not.toHaveBeenCalled();
    await press("Escape");
    expect(onBack).toHaveBeenCalledTimes(1);

    await update({ onBack: null });
    await press("Escape");
    expect(onBack).toHaveBeenCalledTimes(1);
    expect(started).toEqual([pathOf("b"), pathOf("c")]);
  });

  it("switches full screen with a double click, also near the sides", async () => {
    const { host } = await mount();
    const doubleClick = async (clientX: number) => {
      for (const type of ["pointerdown", "pointerup", "pointerdown", "pointerup"]) {
        const init = { bubbles: true, button: 0, clientX, clientY: 300, isPrimary: true, pointerId: 1 };
        await act(async () => videoOf(host).dispatchEvent(new PointerEvent(type, { ...init, pointerType: "mouse" })));
      }
    };
    const video = videoOf(host);
    await loadMetadata(video, 1920);
    video.currentTime = 50;
    for (const clientX of [20, 450, 880]) {
      await doubleClick(clientX);
      expect(fullscreen, `at ${clientX}`).toBe(surfaceOf(host));
      await doubleClick(clientX);
      expect(fullscreen, `at ${clientX}`).toBeNull();
    }
    expect(video.currentTime).toBe(50);
    expect(video.paused).toBe(false);
  });

  it("pauses after a click, but not when only the end of a click reaches it", async () => {
    vi.useFakeTimers();
    const { host } = await mount();
    const video = videoOf(host);
    const send = async (...types: ReadonlyArray<string>) => {
      const init = { bubbles: true, button: 0, clientX: 450, clientY: 300, isPrimary: true, pointerId: 1 };
      for (const type of types) {
        await act(async () => video.dispatchEvent(new PointerEvent(type, { ...init, pointerType: "mouse" })));
      }
      await act(async () => vi.advanceTimersByTimeAsync(1000));
    };
    // The window keeps the beginning away when a double click on a tile opened the video.
    await send("pointerup");
    expect(video.paused).toBe(false);
    await send("pointerdown", "pointerup");
    expect(video.paused).toBe(true);
  });

  it("asks about the trash outside of full screen, once and only for a plain Delete", async () => {
    const { calls } = await mount();
    await press("Delete", { shiftKey: true });
    await press("Delete", { repeat: true });
    expect(calls).toEqual([]);
    await press("f");
    await press("Delete");
    expect(calls).toEqual(["trash b.mp4 playing"]);
    expect(fullscreen).toBeNull();
  });

  it("does nothing while the menu or a dialog has the focus", async () => {
    const onBack = vi.fn();
    const { calls, host, played } = await mount({ onBack });
    await openMenu(host);
    for (const key of ["n", "p", "k", "m", "Delete"]) await press(key);
    await press("Escape");
    expect(menuOf(host)).toBeNull();
    await focusReturns(host);

    // The menu of the player itself closes on Escape and must not take the window with it.
    await click(host, "Settings");
    await press("n");
    await press("Escape");

    const dialog = document.createElement("div");
    dialog.setAttribute("role", "alertdialog");
    dialog.tabIndex = -1;
    surfaceOf(host).append(dialog);
    dialog.focus();
    for (const key of ["n", "Delete", "Escape"]) await press(key);
    dialog.remove();

    expect([calls, played]).toEqual([[], []]);
    expect(onBack).not.toHaveBeenCalled();
    expect(videoOf(host).paused).toBe(false);
    expect(videoOf(host).muted).toBe(false);
  });
});

describe("the bar of the player", () => {
  it("tells a screen reader which video plays now", async () => {
    const { host, update } = await mount(reading);
    const spoken = surfaceOf(host).querySelector(':scope > [aria-live="polite"]');
    expect(spoken?.textContent).toBe("b.mp4");
    await update({ library: libraryOf(abc), order });
    expect(spoken?.textContent).toBe("b.mp4, 2 of 3");
    // Only a change inside of an element that was there before is read out.
    await update({ path: pathOf("c") });
    expect(spoken?.textContent).toBe("c.mp4, 3 of 3");
    expect(spoken?.isConnected).toBe(true);
  });

  it("hides while the video plays and nothing moves, and stays in every other case", async () => {
    vi.useFakeTimers();
    const { host } = await mount();
    const wait = () => act(async () => vi.advanceTimersByTimeAsync(5000));
    const move = () =>
      act(async () => surfaceOf(host).dispatchEvent(new PointerEvent("pointermove", { bubbles: true })));
    await move();
    expect(barVisible(host)).toBe("true");
    await wait();
    expect(barVisible(host)).toBe("false");
    await move();
    expect(barVisible(host)).toBe("true");

    await press("k");
    await wait();
    expect(barVisible(host)).toBe("true");
    await press("k");
    await wait();
    expect(barVisible(host)).toBe("false");

    await move();
    await openMenu(host);
    await wait();
    expect(barVisible(host)).toBe("true");
    await press("Escape");
    await wait();
    expect(barVisible(host)).toBe("false");
  });

  it("only fades in a window, where its row moves the window, and goes away in full screen", async () => {
    vi.useFakeTimers();
    const { host } = await mount();
    const classes = () => buttonOf(host, "Folder").closest("[data-visible]")?.classList;
    const rest = () => act(async () => vi.advanceTimersByTimeAsync(5000));
    // The window buttons are at the other end of the same row.
    expect([classes()?.contains("fixed"), classes()?.contains("end-[120px]")]).toEqual([true, true]);
    await rest();
    expect(barVisible(host)).toBe("false");
    expect([classes()?.contains("opacity-50"), classes()?.contains("pointer-events-none")]).toEqual([true, false]);

    await press("f");
    expect([classes()?.contains("fixed"), classes()?.contains("absolute")]).toEqual([false, true]);
    await rest();
    expect(barVisible(host)).toBe("false");
    expect([classes()?.contains("opacity-0"), classes()?.contains("pointer-events-none")]).toEqual([true, true]);
  });

  it("leaves the left end of its row to the window buttons of macOS", async () => {
    system.platform = "darwin";
    const { host } = await mount();
    const { classList } = buttonOf(host, "Folder").closest("[data-visible]") ?? host;
    expect([classList.contains("pl-20"), classList.contains("end-[120px]")]).toEqual([true, false]);
  });

  it("moves the messages of the picture down only where it lies on the picture", async () => {
    const { host } = await mount();
    const movesDown = () => surfaceOf(host).className.includes("[&_.media-indicator]:top-14");
    expect(movesDown()).toBe(false);
    await press("f");
    expect(movesDown()).toBe(true);
    await press("Escape");
    expect(movesDown()).toBe(false);
  });

  it("is dark in every theme, and so are the menus over the picture", async () => {
    const { host } = await mount();
    const menu = await openMenu(host);
    expect(menu.closest(".dark")).toBe(surfaceOf(host));
  });

  it("comes back when a video fails while it is hidden", async () => {
    vi.useFakeTimers();
    const { host } = await mount();
    await act(async () => vi.advanceTimersByTimeAsync(5000));
    expect(barVisible(host)).toBe("false");
    await failFile(videoOf(host));
    expect(barVisible(host)).toBe("true");
  });

  it("opens the folder and offers what fits the state of the file", async () => {
    const onFolder = vi.fn();
    const { calls, host, update } = await mount({ onFolder });
    await click(host, "Folder");
    expect(onFolder).toHaveBeenCalledTimes(1);
    await click(host, "Add to VidBeep");
    await click(host, "Transcribe");
    expect(calls).toEqual(["add b.mp4 playing", "transcribe b.mp4 playing"]);

    const added = (transcript: boolean) =>
      libraryOf([clip("a"), clip("b", { library: { downloadId: "d1", transcript } }), clip("c")]);
    await update({ library: added(false) });
    expect(host.textContent).toContain("In VidBeep");
    expect(host.textContent).not.toContain("Add to VidBeep");
    expect(buttonOf(host, "Transcribe").disabled).toBe(false);

    await update({ library: added(true) });
    expect(host.textContent).not.toContain("Transcribe");
    await click(host, "Open transcript");
    // The transcript page plays the same file.
    expect(calls.slice(2)).toEqual(["transcript b.mp4 paused"]);
    expect(started).toEqual([pathOf("b")]);
  });

  it("keeps the arrows in their place, whatever the length of the name", async () => {
    const { host } = await mount();
    const name = [...host.querySelectorAll("span")].find((entry) => entry.title === "b.mp4");
    if (!name) throw new Error("the name is missing");
    for (const label of ["Folder", "Previous video", "Next video"]) {
      const order = buttonOf(host, label).compareDocumentPosition(name);
      expect(order & Node.DOCUMENT_POSITION_FOLLOWING, label).toBeTruthy();
    }
  });

  it("lists the entries in the order of the menu of a tile", async () => {
    const { host } = await mount();
    expect(entriesOf(await openMenu(host)).always).toEqual([
      "Play in a new window",
      "Show in folder",
      "Open with the default player",
      "Copy path",
      "Move to trash",
    ]);
  });

  it("has every button that it hides in a narrow window as an entry of its menu", async () => {
    const { calls, host, update } = await mount();
    const bar = buttonOf(host, "Folder").closest("[data-visible]") ?? host;
    const hidden = () =>
      [...bar.querySelectorAll('[class~="max-[520px]:hidden"]')].map((part) => part.textContent?.trim());
    const menu = await openMenu(host);
    expect(entriesOf(menu).narrow).toEqual(["Clear voice and Close-up", "Repeat", "Transcribe", "Add to VidBeep"]);
    expect(hidden()).toEqual(entriesOf(menu).narrow);
    const repeat = menu.querySelector('[role="menuitemcheckbox"]');
    expect(repeat?.getAttribute("aria-checked")).toBe("true");
    await pick(menu, "Repeat");
    expect(videoOf(host).loop).toBe(false);
    expect(buttonOf(host, "Repeat").getAttribute("aria-pressed")).toBe("false");

    const library = libraryOf([clip("a"), clip("b", { library: { downloadId: "d1", transcript: true } }), clip("c")]);
    await update({ library });
    const later = await openMenu(host);
    expect(entriesOf(later).narrow).toEqual(["Clear voice and Close-up", "Repeat", "Open transcript", "In VidBeep"]);
    expect(hidden()).toEqual(entriesOf(later).narrow);
    expect(entriesOf(later).always).toContain("Save .txt beside video");
    // It only tells the state, like the mark in the bar.
    await pick(later, "In VidBeep");
    expect(calls).toEqual([]);
    await pick(later, "Open transcript");
    expect(calls).toEqual(["transcript b.mp4 paused"]);
  });

  it("leaves nothing that answers the pointer to the row that moves the window", async () => {
    const { host, update } = await mount();
    const bar = buttonOf(host, "Folder").closest("[data-visible]") ?? host;
    const dead = () => [...bar.querySelectorAll("button, [title]")].filter((part) => !part.closest(".no-drag"));
    expect(bar.querySelectorAll("button, [title]").length).toBeGreaterThan(7);
    expect(dead()).toEqual([]);
    await update({ library: libraryOf([clip("a"), clip("b", { library: { downloadId: "d1", transcript: false } })]) });
    expect(bar.querySelector('[title="In VidBeep"]')).not.toBeNull();
    expect(dead()).toEqual([]);
    // The window buttons lie beside it, so what does not fit is cut off.
    expect(bar.classList.contains("overflow-x-clip")).toBe(true);
  });

  it.each([
    ["Show in folder", "folder b.mp4 playing"],
    ["Open with the default player", "default player b.mp4 paused"],
    ["Copy path", "copy b.mp4 full screen, playing"],
    ["Transcribe", "transcribe b.mp4 playing"],
    ["Add to VidBeep", "add b.mp4 full screen, playing"],
    ["Play in a new window", "new window b.mp4 paused"],
    ["Move to trash", "trash b.mp4 playing"],
  ])("runs %s from the menu, also in full screen", async (label, call) => {
    const { calls, host } = await mount();
    await press("f");
    const menu = await openMenu(host);
    expect(fullscreen?.contains(menu)).toBe(true);
    await pick(menu, label);
    expect(calls).toEqual([call]);
    await focusReturns(host);
  });

  it("leaves the focus to the question that an entry of the menu opens", async () => {
    const question = document.createElement("button");
    const { actions, calls } = recordActions();
    const { host, played } = await mount({
      actions: {
        ...actions,
        trash: async () => {
          // Like the real question, it takes the focus once the menu let go of it.
          await new Promise((resolve) => setTimeout(resolve));
          document.body.append(question);
          question.focus();
          return [];
        },
      },
    });
    await pick(await openMenu(host), "Move to trash");
    // The menu gives the focus back in a later turn, when the question is already there.
    await act(() => new Promise((resolve) => setTimeout(resolve, 20)));
    expect(document.activeElement).toBe(question);
    await press("n");
    expect([calls, played]).toEqual([[], []]);

    await act(async () => question.remove());
    await focusReturns(host);
  });
});

describe("Clear voice and Close-up", () => {
  const BOTH = "Clear voice and Close-up";
  const HOLD = "Hold to hear the original";
  // The sound of a browser, which happy-dom does not have. A window makes one context and keeps it, here for all tests.
  const contexts: SoundContext[] = [];
  const sources: SoundNode[] = [];
  const orders: unknown[] = [];
  const taken: unknown[] = [];
  let isBroken = false;
  class SoundNode {
    readonly gain = {
      cancelScheduledValues: nothing,
      linearRampToValueAtTime: (goal: number) => {
        this.gain.value = goal;
      },
      setValueAtTime: nothing,
      value: 1,
    };
    readonly port = { onmessage: nothing, postMessage: (order: unknown) => orders.push(order) };
    targets: SoundNode[] = [];
    readonly connect = (next: SoundNode) => {
      this.targets.push(next);
      return next;
    };
    readonly disconnect = () => {
      this.targets = [];
    };
  }
  class WorkletNode extends SoundNode {
    constructor(
      _context: unknown,
      readonly name: string
    ) {
      super();
    }
  }
  class SoundContext {
    isResting = false;
    constructor() {
      contexts.push(this);
    }
    readonly audioWorklet = {
      addModule: async () => {
        if (isBroken) throw new Error("no sound thread");
      },
    };
    readonly createGain = () => new SoundNode();
    readonly createMediaElementSource = (media: unknown) => {
      taken.push(media);
      sources.push(new SoundNode());
      return sources.at(-1);
    };
    readonly currentTime = 0;
    readonly destination = new SoundNode();
    readonly resume = async () => {
      this.isResting = false;
    };
    readonly suspend = async () => {
      this.isResting = true;
    };
  }
  /** What is heard of a video now. It is "untouched" when it goes straight to the speakers. */
  const heard = (source: number): ReadonlyArray<string> => {
    const isSpeaker = (node: SoundNode) => contexts.some(({ destination }) => destination === node);
    const follow = (node: SoundNode, through: string): ReadonlyArray<string> => {
      if (isSpeaker(node)) return [through];
      const name = node instanceof WorkletNode ? node.name : through;
      return node.gain.value === 0 ? [] : node.targets.flatMap((next) => follow(next, name));
    };
    return (sources[source]?.targets ?? []).flatMap((node) => follow(node, isSpeaker(node) ? "untouched" : "original"));
  };
  /** That sound for one test, and the application at the other end. */
  const installSound = () => {
    const asked: MessagePort[] = [];
    for (const list of [orders, sources, taken]) list.length = 0;
    vi.stubGlobal("AudioContext", SoundContext);
    vi.stubGlobal("AudioWorkletNode", WorkletNode);
    vi.stubGlobal("BiquadFilterNode", SoundNode);
    vi.spyOn(window, "postMessage").mockImplementation((_message: unknown, _target: unknown, ports?: unknown) => {
      if (Array.isArray(ports)) asked.push(ports[0]);
    });
    onTestFinished(() => {
      vi.unstubAllGlobals();
    });
    const answer = (status: unknown, ports: Transferable[] = []) => asked.at(-1)?.postMessage(status, ports);
    return { answer, asked };
  };
  const panelOf = (host: HTMLElement) => host.querySelector<HTMLElement>('[data-slot="popover-content"]');
  const switchOf = (host: HTMLElement, name = "Clear voice") => {
    const found = [...(panelOf(host)?.querySelectorAll<HTMLElement>('[role="switch"]') ?? [])].find(
      (item) => document.getElementById(item.getAttribute("aria-labelledby") ?? "")?.textContent === name
    );
    if (!found) throw new Error("the panel is not open");
    return found;
  };
  const text = (host: HTMLElement) => panelOf(host)?.querySelector('[role="status"]')?.textContent;
  /** A message takes a turn to arrive, and React shows it at the end of an act. */
  const eventually = (check: () => void) =>
    vi.waitFor(async () => {
      await act(() => new Promise((resolve) => setTimeout(resolve, 5)));
      check();
    });
  const isOn = (host: HTMLElement, name?: string) => switchOf(host, name).getAttribute("aria-checked") === "true";

  // It stays on for the next video of a window, and here that would be the next test.
  afterEach(async () => {
    for (const name of ["Clear voice", "Close-up"]) {
      if (!document.querySelector(`[title="${name} is on"]`)) continue;
      if (!panelOf(document.body)) await click(document, `${name} is on`);
      await act(async () => switchOf(document.body, name).click());
    }
  });

  it("touches nothing until somebody switches it on", async () => {
    const { asked } = installSound();
    const { host, update } = await mount();
    await click(host, BOTH);
    expect(isOn(host)).toBe(false);
    expect(buttonOf(host, HOLD).disabled).toBe(true);
    await update({ path: pathOf("c") });
    expect(videoOf(host).paused).toBe(false);
    expect([asked, contexts]).toEqual([[], []]);
  });

  it("says when Close-up could not start, and the video plays on", async () => {
    installSound();
    // It has to come before the first test with sound. Later the sound thread is there and stays.
    isBroken = true;
    onTestFinished(() => {
      isBroken = false;
    });
    const { host } = await mount();
    await click(host, BOTH);
    await act(async () => switchOf(host, "Close-up").click());
    await eventually(() => expect(text(host)).toBe("Close-up could not start. You hear the original sound."));
    expect([isOn(host, "Close-up"), taken, videoOf(host).paused]).toEqual([false, [], false]);
  });

  it("shows the one download, cleans every video after it, and stops when it is switched off", async () => {
    const { answer, asked } = installSound();
    const { host, update } = await mount();
    await click(host, BOTH);
    await act(async () => switchOf(host).click());
    expect(asked.length).toBe(1);
    expect(text(host)).toBe("Getting ready…");
    answer({ _tag: "Fetching", received: 4_500_000, total: 10_000_000 });
    const bar = () => panelOf(host)?.querySelector('[role="progressbar"]');
    await eventually(() => expect(bar()?.getAttribute("aria-valuenow")).toBe("45"));
    expect(document.getElementById(bar()?.getAttribute("aria-labelledby") ?? "")?.textContent).toBe(
      "Downloading once, 10 MB: 45%"
    );
    // A screen reader reads what changes there, and every single number would be too much.
    expect(text(host)).toBe("Downloading once, 10 MB: 25%");
    expect(taken).toEqual([]);

    answer({ _tag: "Connected" }, [new MessageChannel().port2]);
    await eventually(() => expect(buttonOf(host, HOLD).disabled).toBe(false));
    expect(text(host)).toBe("");
    expect(taken).toEqual([videoOf(host)]);
    expect(heard(0)).toEqual(["clear-voice"]);
    orders.length = 0;
    await act(async () => videoOf(host).dispatchEvent(new Event("seeking")));
    expect(orders).toEqual([{ _tag: "Jump" }]);

    orders.length = 0;
    await update({ path: pathOf("c") });
    expect(taken.length).toBe(2);
    expect(taken.at(-1)).toBe(videoOf(host));
    expect([heard(0), heard(1)]).toEqual([["untouched"], ["clear-voice"]]);
    // The voice of the last video says nothing about this one.
    expect(orders).toEqual([{ _tag: "Jump" }]);
    expect(asked.length).toBe(1);

    await act(async () => switchOf(host).click());
    await eventually(() => expect(orders.at(-1)).toEqual({ _tag: "End" }));
    expect(heard(1)).toEqual(["untouched"]);
    expect(buttonOf(host, HOLD).disabled).toBe(true);

    // A video that goes away says that it was emptied, and nothing about a pause.
    expect(contexts[0]?.isResting).toBe(false);
    await act(async () => videoOf(host).dispatchEvent(new Event("emptied")));
    await eventually(() => expect(contexts[0]?.isResting).toBe(true));
  });

  it("does not switch anything with the key that opens the panel from the menu", async () => {
    const { asked } = installSound();
    const { host } = await mount();
    const entry = [...(await openMenu(host)).querySelectorAll<HTMLElement>('[role="menuitem"]')].find(
      ({ textContent }) => textContent === BOTH
    );
    await act(async () => entry?.focus());
    await press(" ");
    await eventually(() => expect(panelOf(host)?.contains(document.activeElement)).toBe(true));
    await act(async () =>
      document.activeElement?.dispatchEvent(new KeyboardEvent("keyup", { bubbles: true, key: " " }))
    );
    expect([isOn(host), asked]).toEqual([false, []]);
  });

  it("plays the original while the button is held, and keeps the strength for the next window", async () => {
    const { answer } = installSound();
    const { host } = await mount();
    const video = videoOf(host);
    await click(host, BOTH);
    await act(async () => switchOf(host).click());
    answer({ _tag: "Connected" }, [new MessageChannel().port2]);
    await eventually(() => expect(buttonOf(host, HOLD).disabled).toBe(false));
    const slider = panelOf(host)?.querySelector<HTMLElement>('[role="slider"], input[type="range"]');
    await act(async () => slider?.focus());
    const before = video.currentTime;
    await press("ArrowLeft");
    expect(orders.at(-1)).toEqual({ _tag: "Strength", decibels: 29 });
    expect(JSON.parse(localStorage.getItem(STORED) ?? "").clearVoice).toBe(29);

    // The keys of the panel do not reach the player, which pauses with Space and goes back with an arrow.
    const hold = buttonOf(host, HOLD);
    await act(async () => hold.focus());
    await press(" ");
    expect(orders.at(-1)).toEqual({ _tag: "Compare", held: true });
    await act(async () => hold.dispatchEvent(new KeyboardEvent("keyup", { bubbles: true, key: " " })));
    expect(orders.at(-1)).toEqual({ _tag: "Compare", held: false });
    expect([video.paused, video.currentTime]).toEqual([false, before]);

    hold.setPointerCapture = nothing;
    await act(async () => hold.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true })));
    expect(orders.at(-1)).toEqual({ _tag: "Compare", held: true });
    // The panel can go away under the pointer.
    await press("Escape");
    expect(panelOf(host)).toBeNull();
    expect(orders.at(-1)).toEqual({ _tag: "Compare", held: false });
    await focusReturns(host);
  });

  it("opens its panel in full screen, and its slider follows the arrows of a language read from the right", async () => {
    const { default: i18n } = await import("i18next");
    onTestFinished(async () => {
      await i18n.changeLanguage("en");
    });
    await i18n.changeLanguage("ar");
    const { host } = await mount();
    await press("f");
    await click(host, i18n.t("videos.closeUp.both"));
    const panel = panelOf(host);
    expect(fullscreen?.contains(panel)).toBe(true);
    const slider = panel?.querySelector<HTMLElement>('[role="slider"], input[type="range"]');
    await act(async () => slider?.focus());
    await press("ArrowRight");
    expect(JSON.parse(localStorage.getItem(STORED) ?? "").clearVoice).toBe(29);
    await press("Escape");
    expect(panelOf(host)).toBeNull();
    expect(fullscreen).not.toBeNull();
    await focusReturns(host);
  });

  it("says why it ended while the video plays on, and starts again on request", async () => {
    const { answer, asked } = installSound();
    const { host } = await mount();
    await click(host, BOTH);
    await act(async () => switchOf(host).click());
    answer({ _tag: "Failed", problem: "download" });
    const problem =
      "Clear voice could not be downloaded. Check your connection and free disk space, then switch it on again.";
    await eventually(() => expect(text(host)).toBe(problem));
    expect(isOn(host)).toBe(false);
    expect(videoOf(host).paused).toBe(false);
    // Without the panel, a note over the picture tells it.
    expect(noteOf(host)).toBeNull();
    await press("Escape");
    expect(noteOf(host)?.textContent).toContain(problem);
    await click(noteOf(host) ?? host, "Dismiss");
    expect(noteOf(host)).toBeNull();

    await click(host, BOTH);
    await act(async () => switchOf(host).click());
    expect(asked.length).toBe(2);
  });

  it.each([null, "ac3"])("is not offered for a video without a sound that plays (%s)", async (codec) => {
    const { host, update } = await mount();
    expect(buttonOf(host, BOTH)).toBeDefined();
    await update({ library: libraryOf([clip("a"), clip("b", { facts: known("b", codec) }), clip("c")]) });
    expect(() => buttonOf(host, BOTH)).toThrow();
    expect(entriesOf(await openMenu(host)).narrow).not.toContain(BOTH);
  });

  it("closes its panel for good when the video turns out to have no sound, and lets go of its button", async () => {
    const { answer } = installSound();
    const { host, update } = await mount();
    await click(host, BOTH);
    await act(async () => switchOf(host).click());
    answer({ _tag: "Connected" }, [new MessageChannel().port2]);
    await eventually(() => expect(buttonOf(host, HOLD).disabled).toBe(false));
    await act(async () => buttonOf(host, HOLD).focus());
    await press(" ");
    expect(orders.at(-1)).toEqual({ _tag: "Compare", held: true });
    await update({ library: libraryOf([clip("a"), clip("b", { facts: known("b", null) }), clip("c")]) });
    expect(panelOf(host)).toBeNull();
    // The next video would play without Clear voice, although its button says that it is on.
    expect(orders.at(-1)).toEqual({ _tag: "Compare", held: false });
    await update({ path: pathOf("c") });
    expect(buttonOf(host, "Clear voice is on")).toBeDefined();
    expect(panelOf(host)).toBeNull();
  });

  it("brings out small sounds without a process or a download, until Clear voice takes its place", async () => {
    const { answer, asked } = installSound();
    const { host, update } = await mount();
    await click(host, BOTH);
    await act(async () => switchOf(host, "Close-up").click());
    await eventually(() => expect(buttonOf(host, HOLD).disabled).toBe(false));
    expect([isOn(host), isOn(host, "Close-up")]).toEqual([false, true]);
    expect([heard(0), asked, text(host)]).toEqual([["close-up"], [], ""]);
    orders.length = 0;
    await act(async () => videoOf(host).dispatchEvent(new Event("seeking")));
    expect(orders).toEqual([{ _tag: "Jump" }]);
    // Its sound arrives as loud as the player is set, and at 0 nothing arrives.
    orders.length = 0;
    for (const volume of [0.5, 0]) await act(async () => void (videoOf(host).volume = volume));
    expect(orders).toEqual([{ _tag: "Volume", volume: 0.5 }]);
    await act(async () => void (videoOf(host).volume = 0.3));
    orders.length = 0;
    await update({ path: pathOf("c") });
    expect(orders).toEqual([{ _tag: "Volume", volume: videoOf(host).volume }, { _tag: "Jump" }]);
    expect([heard(0), heard(1)]).toEqual([["untouched"], ["close-up"]]);

    await act(async () => switchOf(host).click());
    expect([isOn(host), isOn(host, "Close-up")]).toEqual([true, false]);
    await eventually(() => expect(heard(1)).toEqual(["untouched"]));
    answer({ _tag: "Connected" }, [new MessageChannel().port2]);
    await eventually(() => expect(heard(1)).toEqual(["clear-voice"]));

    // And back again. The one that ends must not take the sound away from the one that begins.
    await act(async () => switchOf(host, "Close-up").click());
    await eventually(() => expect(heard(1)).toEqual(["close-up"]));
    await act(() => new Promise((resolve) => setTimeout(resolve, 100)));
    expect([heard(1), contexts.length]).toEqual([["close-up"], 1]);
    await press("Escape");
    expect(buttonOf(host, "Close-up is on")).toBeDefined();
    await focusReturns(host);
  });

  it("plays the original of a video with Close-up while the button is held", async () => {
    installSound();
    const { host } = await mount();
    await click(host, BOTH);
    await act(async () => switchOf(host, "Close-up").click());
    await eventually(() => expect(buttonOf(host, HOLD).disabled).toBe(false));
    const hold = buttonOf(host, HOLD);
    await act(async () => hold.focus());
    await press(" ");
    expect(heard(0)).toEqual(["original"]);
    await act(async () => hold.dispatchEvent(new KeyboardEvent("keyup", { bubbles: true, key: " " })));
    expect(heard(0)).toEqual(["close-up"]);
    await press(" ");
    await press("Escape");
    expect(heard(0)).toEqual(["close-up"]);
    await focusReturns(host);
  });
});

describe("a video that comes to its end", () => {
  it("starts again until the button turns that off, also for the next video and in the next window", async () => {
    const { host, update } = await mount();
    const repeat = () => buttonOf(host, "Repeat");
    expect(videoOf(host).loop).toBe(true);
    expect(repeat().getAttribute("aria-pressed")).toBe("true");

    await clickOn(repeat());
    expect(repeat().getAttribute("aria-pressed")).toBe("false");
    expect(videoOf(host).loop).toBe(false);
    expect(videoOf(host).paused).toBe(false);
    await update({ path: pathOf("c") });
    expect(videoOf(host).loop).toBe(false);
    await close();

    const later = (await mount()).host;
    expect(videoOf(later).loop).toBe(false);
    await clickOn(buttonOf(later, "Repeat"));
    expect(videoOf(later).loop).toBe(true);
  });

  it("remembers the last choice, whatever another window plays after it", async () => {
    const { host, update } = await mount();
    // The other window turned repeating off after this one was opened.
    const elsewhere = { clearVoice: 12, muted: false, rate: 1, repeat: false, volume: 1 };
    localStorage.setItem(STORED, JSON.stringify(elsewhere));
    await update({ path: pathOf("c") });
    await loadMetadata(videoOf(host), 640);
    expect(JSON.parse(localStorage.getItem(STORED) ?? "")).toEqual(elsewhere);
    await act(async () => {
      videoOf(host).playbackRate = 1.5;
    });
    expect(JSON.parse(localStorage.getItem(STORED) ?? "")).toEqual({ ...elsewhere, rate: 1.5 });
  });

  it("starts again with settings from before there was a button, and keeps them", async () => {
    localStorage.setItem(STORED, JSON.stringify({ muted: true, rate: 1.5, volume: 0.4 }));
    const video = videoOf((await mount()).host);
    expect({ loop: video.loop, muted: video.muted, rate: video.playbackRate, volume: video.volume }).toEqual({
      loop: true,
      muted: true,
      rate: 1.5,
      volume: 0.4,
    });
  });
});

describe("a video that is longer than five minutes", () => {
  it("goes on where it was left, says so and starts over on request", async () => {
    leaveAt("b", 125, 600);
    const { host } = await mount();
    const video = videoOf(host);
    expect(noteOf(host)).toBeNull();
    await loadMetadata(video, 640, 600);
    expect(video.currentTime).toBe(125);
    expect(noteOf(host)?.textContent).toContain("Continues at 2:05");

    await press("k");
    expect(video.paused).toBe(true);
    await clickOn(buttonOf(host, "Start over"));
    expect(video.currentTime).toBe(0);
    expect(video.paused).toBe(false);
    expect(noteOf(host)).toBeNull();
    await focusReturns(host);
    // The next window starts at the beginning as well.
    expect(storedPlace("b")).toBeUndefined();
  });

  it("starts at the beginning after it failed, so nobody gets stuck at a damaged part", async () => {
    leaveAt("b", 125, 600);
    const { host } = await mount();
    const video = videoOf(host);
    await loadMetadata(video, 640, 600);
    expect(storedPlace("b")).toBe(125);
    await breakFile(video);
    expect(host.querySelector('[role="alert"]')?.textContent).toContain(UNSUPPORTED);
    expect(storedPlace("b")).toBeUndefined();
    await close();

    const later = videoOf((await mount()).host);
    await loadMetadata(later, 640, 600);
    expect(later.currentTime).toBe(0);
  });

  it("does not repeat the note for a file that took the place of a damaged one", async () => {
    leaveAt("b", 125, 600);
    const { host, update } = await mount();
    await loadMetadata(videoOf(host), 640, 600);
    expect(noteOf(host)).not.toBeNull();
    await breakFile(videoOf(host));
    await act(async () => window.dispatchEvent(new Event("focus")));
    await update({ library: libraryOf([clip("b", { mtimeMs: 2, size: 2 })]) });
    await loadMetadata(videoOf(host), 640, 600);
    expect(videoOf(host).currentTime).toBe(0);
    expect(noteOf(host)).toBeNull();
  });

  it("closes the note under a pointer that lies still, but not under one that moves", async () => {
    vi.useFakeTimers({ toFake: ["clearInterval", "setInterval"] });
    leaveAt("b", 125, 600);
    const { host } = await mount();
    await loadMetadata(videoOf(host), 640, 600);
    const wait = () => act(async () => vi.advanceTimersByTime(8000));
    // The note appeared under the pointer, which the browser reports without a move.
    const note = noteOf(host);
    await act(async () => note?.dispatchEvent(new PointerEvent("pointerover", { bubbles: true })));
    await act(async () => note?.dispatchEvent(new PointerEvent("pointermove", { bubbles: true })));
    await wait();
    expect(noteOf(host)).not.toBeNull();
    await wait();
    expect(noteOf(host)).toBeNull();
  });

  it("closes the note by itself, but not while it has the focus", async () => {
    vi.useFakeTimers({ toFake: ["clearInterval", "setInterval"] });
    leaveAt("b", 125, 600);
    const { host } = await mount();
    await loadMetadata(videoOf(host), 640, 600);
    const wait = () => act(async () => vi.advanceTimersByTime(8000));
    await act(async () => buttonOf(host, "Start over").focus());
    await wait();
    expect(noteOf(host)).not.toBeNull();
    surfaceOf(host).focus();
    await wait();
    expect(noteOf(host)).toBeNull();
    expect(videoOf(host).currentTime).toBe(125);
  });

  it("says nothing about the last video when the next one starts", async () => {
    leaveAt("b", 125, 600);
    const { host, update } = await mount();
    await loadMetadata(videoOf(host), 640, 600);
    await update({ path: pathOf("c") });
    await loadMetadata(videoOf(host), 640, 600);
    expect(noteOf(host)).toBeNull();
    expect(videoOf(host).currentTime).toBe(0);
  });

  it.each([
    ["is shorter", 125, 300],
    ["has another length than the one that was left", 125, 700],
    ["was left at its end", 598, 600],
  ])("starts at the beginning when it %s", async (_, seconds, duration) => {
    leaveAt("b", seconds, duration === 300 ? 300 : 600);
    const { host } = await mount();
    await loadMetadata(videoOf(host), 640, duration);
    expect(videoOf(host).currentTime).toBe(0);
    expect(noteOf(host)).toBeNull();
  });

  it("stores its place once a second while it plays, and at once after a pause", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    const { host } = await mount();
    const video = videoOf(host);
    await loadMetadata(video, 640, 600);
    // Playing changes the time without a seek.
    eventsOnTheWay = true;
    const playTo = (seconds: number, event = "timeupdate") => {
      video.currentTime = seconds;
      video.dispatchEvent(new Event(event));
    };
    playTo(60);
    expect(storedPlace("b")).toBe(60);
    playTo(60.25);
    expect(storedPlace("b")).toBe(60);
    vi.setSystemTime(Date.now() + 1000);
    playTo(61);
    expect(storedPlace("b")).toBe(61);
    video.currentTime = 61.5;
    await press("k");
    expect(storedPlace("b")).toBe(61.5);
    playTo(90, "seeked");
    expect(storedPlace("b")).toBe(90);
  });

  it("leaves no trace of a short video", async () => {
    const { host } = await mount();
    const video = videoOf(host);
    await loadMetadata(video, 640, 300);
    video.currentTime = 100;
    await press("k");
    expect(localStorage.getItem(PLACES)).toBeNull();
  });

  it("goes on in a recording that does not say how long it is, once its length was found", async () => {
    leaveAt("b", 125, 600);
    const { host } = await mount();
    const video = videoOf(host);
    await loadMetadata(video, 640, Number.POSITIVE_INFINITY);
    expect(video.currentTime).toBeGreaterThan(600);
    expect(noteOf(host)).toBeNull();
    await act(async () => tellLength(video, 600));
    expect(video.currentTime).toBe(125);
    expect(noteOf(host)?.textContent).toContain("Continues at 2:05");
    // Looking for the end is not watching it.
    expect(storedPlace("b")).toBe(125);
  });
});

describe("the sound of the main window", () => {
  it("hears of every start of a video, and of nothing else", async () => {
    const heard = vi.fn();
    onTestFinished(onVideoPlaying(heard));
    const { host } = await mount();
    await loadMetadata(videoOf(host), 640);
    await vi.waitFor(() => expect(heard).toHaveBeenCalled());
    // Messages of the start that are still on their way.
    await new Promise((resolve) => setTimeout(resolve, 50));
    heard.mockClear();
    // The video still plays while the button draws the player again.
    await clickOn(buttonOf(host, "Repeat"));
    surfaceOf(host).focus();
    await press("k");
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(heard).not.toHaveBeenCalled();
    surfaceOf(host).focus();
    await press("k");
    await vi.waitFor(() => expect(heard).toHaveBeenCalled());
  });

  it("hears nothing of a file that VidBeep cannot play", async () => {
    const heard = vi.fn();
    onTestFinished(onVideoPlaying(heard));
    const { host } = await mount();
    await vi.waitFor(() => expect(videoOf(host).paused).toBe(false));
    await failFile(videoOf(host));
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(heard).not.toHaveBeenCalled();
  });

  it("hears of a file without a picture once it is known to have only sound", async () => {
    const heard = vi.fn();
    onTestFinished(onVideoPlaying(heard));
    const broken = await mount();
    await loadMetadata(videoOf(broken.host), 0);
    expect(videoOf(broken.host).paused).toBe(false);
    await broken.update({ library: libraryOf([clip("b", { facts: known("b") })]) });
    const sound = await mount();
    await loadMetadata(videoOf(sound.host), 0);
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(heard).not.toHaveBeenCalled();
    await sound.update({ library: libraryOf([clip("b", { facts: { _tag: "Unreadable", path: pathOf("b") } })]) });
    await vi.waitFor(() => expect(heard).toHaveBeenCalled());
  });
});

describe("a video that VidBeep cannot play", () => {
  /** What stands in for the video. */
  const noticeOf = (host: HTMLElement): HTMLElement => {
    const notice = host.querySelector<HTMLElement>('[role="alert"]');
    if (!notice) throw new Error("the notice is missing");
    return notice;
  };

  it("says so when the file failed before the player was on the page", async () => {
    let state = NETWORK_NO_SOURCE;
    vi.spyOn(HTMLMediaElement.prototype, "networkState", "get").mockImplementation(() => state);
    // A good file has no source either, until the task ends in which it was asked for.
    setTimeout(() => {
      state = 2;
    });
    const good = await mount();
    await act(() => new Promise((resolve) => setTimeout(resolve, 20)));
    expect(loads).toEqual([]);
    expect(good.host.textContent).not.toContain(UNSUPPORTED);
    await close();

    state = NETWORK_NO_SOURCE;
    vi.spyOn(HTMLMediaElement.prototype, "load").mockImplementation(function (this: HTMLMediaElement) {
      this.querySelector("source")?.dispatchEvent(new Event("error"));
    });
    const { host } = await mount();
    await vi.waitFor(() => expect(host.textContent).toContain(UNSUPPORTED));
  });

  it("switches full screen with F while the notice shows", async () => {
    const { host } = await mount();
    await failFile(videoOf(host));
    for (const key of ["f", "F"]) {
      await press(key);
      expect(fullscreen, key).toBe(surfaceOf(host));
      await press(key);
      expect(fullscreen, key).toBeNull();
    }
  });

  it("switches full screen with a double click on the notice, but not on its buttons", async () => {
    const { calls, host } = await mount();
    await failFile(videoOf(host));
    const doubleClick = (target: Element) =>
      act(async () => target.dispatchEvent(new MouseEvent("dblclick", { bubbles: true, detail: 2 })));
    await doubleClick(noticeOf(host));
    expect(fullscreen).toBe(surfaceOf(host));
    for (const label of ["Open with the default player", "Next video"]) await doubleClick(buttonOf(host, label));
    expect(fullscreen).toBe(surfaceOf(host));
    await doubleClick(noticeOf(host));
    expect(fullscreen).toBeNull();
    expect(calls).toEqual([]);
  });

  it("gets the keys back from the question about the trash, and no button of the notice does", async () => {
    const { VideoTrashDialog } = await import("../src/renderer/src/pages/videos/VideoTrashDialog.js");
    const { calls, host, played } = await mount();
    await failFile(videoOf(host));
    await press("Delete");
    expect(calls).toEqual(["trash b.mp4 paused"]);
    const root = createRoot(document.body.appendChild(document.createElement("div")));
    const ask = (open: boolean) =>
      act(async () =>
        root.render(
          createElement(VideoTrashDialog, {
            busy: false,
            onCancel: nothing,
            // As the window does while a video plays.
            onCloseAutoFocus: (event) => event.preventDefault(),
            onConfirm: nothing,
            open,
            videos: [clip("b")],
          })
        )
      );
    await ask(true);
    await vi.waitFor(() => expect(document.activeElement?.closest('[role="dialog"]')).not.toBeNull());
    await ask(false);
    await focusReturns(host);
    await press("n");
    expect(played).toEqual([pathOf("c")]);
    await act(async () => root.unmount());
  });

  it.each([
    ["is empty", { size: 0 }, "This file is empty"],
    [
      "may not be read",
      { facts: { _tag: "Denied", path: pathOf("b") } as const },
      "You do not have permission to read this file",
    ],
  ])("offers no other player for a file that %s", async (_name, change, title) => {
    const { calls, host } = await mount({ library: libraryOf([clip("a"), clip("b", change)]) });
    await failFile(videoOf(host));
    // Another player could not open it either, so only the way to its folder is left.
    expect(noticeOf(host).textContent).toBe(`${title}Show in folder`);
    await click(noticeOf(host), "Show in folder");
    expect(calls).toEqual(["folder b.mp4 paused"]);
  });

  it.each([
    ["was empty", [clip("b", { size: 0 })]],
    ["could not be read", [clip("b", { facts: { _tag: "Denied", path: pathOf("b") } })]],
    ["was gone", [clip("a")]],
  ])("starts a file that %s as soon as nothing is in the way", async (_name, videos) => {
    const { host, update } = await mount({ library: libraryOf(videos) });
    await failFile(videoOf(host));
    expect(noticeOf(host).textContent).not.toContain(UNSUPPORTED);
    await update({ library: libraryOf(abc) });
    expect(host.querySelector('[role="alert"]')).toBeNull();
    expect(videoOf(host).paused).toBe(false);
    expect(started).toEqual([pathOf("b"), pathOf("b")]);
    // It has only one more try.
    await failFile(videoOf(host));
    expect(noticeOf(host).textContent).toContain(UNSUPPORTED);
    await update({ library: libraryOf([...abc]) });
    expect(noticeOf(host).textContent).toContain(UNSUPPORTED);
  });

  it("tries a file again that has changed once the person is back at the window", async () => {
    // As a copy or a recording that goes on while the file is open.
    const grown = (size: number) => ({ library: libraryOf([clip("b", { mtimeMs: size, size })]) });
    const comeBack = () => act(async () => window.dispatchEvent(new Event("focus")));
    const triesOf = async (step: () => Promise<void>) => {
      const before = started.length;
      await step();
      return started.length - before;
    };
    const { host, update } = await mount(reading);
    await failFile(videoOf(host));
    // The list was not there yet, so the file may have changed before it was listed. That is worth one try.
    expect(await triesOf(() => update(grown(2)))).toBe(1);
    await failFile(videoOf(host));
    expect(await triesOf(comeBack)).toBe(0);
    expect(await triesOf(() => update(grown(2)))).toBe(0);
    expect(await triesOf(() => update(grown(3)))).toBe(1);
    await failFile(videoOf(host));
    // The failure reads the list again. A file that grows all the time must not make the notice flicker.
    expect(await triesOf(() => update(grown(4)))).toBe(0);
    expect(await triesOf(() => update(grown(5)))).toBe(0);
    expect(noticeOf(host).textContent).toContain(UNSUPPORTED);
    expect(await triesOf(comeBack)).toBe(1);
    expect(host.querySelector('[role="alert"]')).toBeNull();
    // A video that plays goes on, whatever happens to its file.
    const video = videoOf(host);
    expect(await triesOf(comeBack)).toBe(0);
    expect(await triesOf(() => update(grown(6)))).toBe(0);
    expect(videoOf(host)).toBe(video);
  });

  it("starts a file again that was replaced while it played, also when the list knew that before it broke", async () => {
    const replaced = (size: number) => ({ library: libraryOf([clip("b", { facts: known("b"), size })]) });
    const comeBack = () => act(async () => window.dispatchEvent(new Event("focus")));
    const { host, update } = await mount(replaced(1));
    await loadMetadata(videoOf(host), 1920);
    await comeBack();
    await update(replaced(2));
    // The player goes on with what it has loaded and breaks on the first step to another place in the new file.
    await failFile(videoOf(host));
    expect(noticeOf(host).textContent).toContain(UNSUPPORTED);
    await comeBack();
    expect(host.querySelector('[role="alert"]')).toBeNull();
    expect(videoOf(host).paused).toBe(false);
    // The new file was tried now, so it gets no further try.
    await failFile(videoOf(host));
    await comeBack();
    await update({ library: { ...replaced(2).library } });
    expect(noticeOf(host).textContent).toContain(UNSUPPORTED);
    expect(started).toHaveLength(2);
  });

  it("starts a file again with the volume, mute and speed that it had by then", async () => {
    const { host, update } = await mount();
    await act(async () => {
      Object.assign(videoOf(host), { muted: true, playbackRate: 1.5, volume: 0.2 });
    });
    const stored = localStorage.getItem(STORED);
    await failFile(videoOf(host));
    await update({ library: libraryOf([clip("a")]) });
    await update({ library: libraryOf(abc) });
    const { muted, playbackRate, volume } = videoOf(host);
    expect({ muted, playbackRate, volume }).toEqual({ muted: true, playbackRate: 1.5, volume: 0.2 });
    expect(localStorage.getItem(STORED)).toBe(stored);
  });

  it("keeps the volume, mute and speed when a video whose picture was left out disappears and is back", async () => {
    const { host, update } = await mount();
    await act(async () => {
      Object.assign(videoOf(host), { muted: true, playbackRate: 1.5, volume: 0.2 });
    });
    const stored = localStorage.getItem(STORED);
    await loadMetadata(videoOf(host), 0);
    const withFacts = { library: libraryOf([clip("a"), clip("b", { facts: known("b") })]) };
    await update(withFacts);
    expect(noticeOf(host).textContent).toContain(UNSUPPORTED);
    // The facts go away with the video, so only a player can tell what is wrong with it now.
    await update({ library: libraryOf([clip("a")]) });
    await failFile(videoOf(host));
    expect(noticeOf(host).textContent).toBe(MISSING);
    await update(withFacts);
    const { muted, playbackRate, volume } = videoOf(host);
    expect({ muted, playbackRate, volume }).toEqual({ muted: true, playbackRate: 1.5, volume: 0.2 });
    expect(localStorage.getItem(STORED)).toBe(stored);
  });

  it("tries a changed file again whose picture was left out", async () => {
    const left = (size: number) => ({ library: libraryOf([clip("b", { facts: known("b"), size })]) });
    const { host, update } = await mount(left(1));
    await loadMetadata(videoOf(host), 0);
    expect(noticeOf(host).textContent).toContain(UNSUPPORTED);
    await act(async () => window.dispatchEvent(new Event("focus")));
    expect(noticeOf(host).textContent).toContain(UNSUPPORTED);
    await update(left(2));
    expect(host.querySelector('[role="alert"]')).toBeNull();
    await loadMetadata(videoOf(host), 1920);
    expect(host.querySelector('[role="alert"]')).toBeNull();
  });

  it.each([
    ["was emptied", { size: 0 }, "This file is empty"],
    [
      "may not be read any more",
      { facts: { _tag: "Denied", path: pathOf("b") } as const },
      "You do not have permission to read this file",
    ],
  ])("tells what is wrong when a video whose picture was left out %s", async (_name, change, title) => {
    const refresh = vi.fn();
    const left = libraryOf([clip("a"), clip("b", { facts: known("b") })], { refresh });
    const { host, update } = await mount({ library: left });
    await loadMetadata(videoOf(host), 0);
    // A list leaves such a file out. Only the failure of a player asks for this one file.
    await update({ library: libraryOf([clip("a")], { refresh }) });
    expect(refresh).not.toHaveBeenCalled();
    await failFile(videoOf(host));
    expect(refresh.mock.calls).toEqual([[pathOf("b")]]);
    await update({ library: libraryOf([clip("a"), clip("b", change)], { refresh }) });
    expect(noticeOf(host).textContent).toContain(title);
    expect(started).toEqual([pathOf("b"), pathOf("b")]);
  });

  it("says so, offers another player and still steps", async () => {
    const refresh = vi.fn();
    const { calls, host, played, update } = await mount({ library: libraryOf(abc, { refresh }) });
    const video = videoOf(host);
    await failFile(video);
    expect(host.querySelector('[role="alert"]')?.textContent).toContain(UNSUPPORTED);
    expect(host.textContent).toContain("Another player may be able to open it.");
    expect(host.querySelector("video")).toBeNull();
    expect(loads).toEqual([{ paused: true, sources: 0, video }]);
    // The file may be gone, and only the folder knows.
    expect(refresh.mock.calls).toEqual([[pathOf("b")]]);
    expect(barVisible(host)).toBe("true");

    await click(host, "Open with the default player");
    await click(host, "Show in folder");
    expect(calls).toEqual(["default player b.mp4 paused", "folder b.mp4 paused"]);
    expect(document.activeElement).toBe(surfaceOf(host));
    await press("n");
    expect(played).toEqual([pathOf("c")]);
    await update({ path: pathOf("c") });
    expect(host.querySelector('[role="alert"]')).toBeNull();
    expect(started).toEqual([pathOf("b"), pathOf("c")]);
  });

  it("tells a file that is gone from one that it cannot read", async () => {
    const { host, update } = await mount(reading);
    await failFile(videoOf(host));
    expect(host.textContent).toContain(UNSUPPORTED);
    expect(buttonOf(host, "Open with the default player").disabled).toBe(true);
    // A list that was cut off does not prove that the file is gone.
    await update({ library: libraryOf([clip("a")], { truncated: true }) });
    expect(host.textContent).toContain(UNSUPPORTED);
    await update({ library: libraryOf([clip("a")], { gone: pathOf("a"), truncated: true }) });
    expect(host.textContent).toContain(UNSUPPORTED);
    await update({ library: libraryOf([clip("a")], { gone: pathOf("b"), truncated: true }) });
    expect(host.querySelector('[role="alert"]')?.textContent).toBe(MISSING);
    await update({ library: libraryOf([clip("a")]) });
    expect(host.querySelector('[role="alert"]')?.textContent).toBe(MISSING);
    await update({ library: libraryOf([], { status: "failed" }) });
    expect(host.querySelector('[role="alert"]')?.textContent).toBe(MISSING);
  });

  it("keeps a video on screen that is only missing in the list", async () => {
    const { host } = await mount({ library: libraryOf([clip("a")]) });
    expect(host.textContent).not.toContain(MISSING);
    expect(videoOf(host).paused).toBe(false);
  });

  it("notices a picture that Chromium left out without an error", async () => {
    const { host, update } = await mount();
    await loadMetadata(videoOf(host), 0);
    // Without the facts it could be a file that has only sound.
    expect(host.textContent).not.toContain(UNSUPPORTED);
    await update({ library: libraryOf([clip("b", { facts: known("b") })]) });
    expect(host.textContent).toContain(UNSUPPORTED);
  });

  it("shows a note in place of the picture of a file that has only sound", async () => {
    const { host, update } = await mount();
    const note = () => host.querySelector(".lucide-music");
    await loadMetadata(videoOf(host), 0);
    expect(note()).toBeNull();
    const facts = { _tag: "Unreadable", path: pathOf("b") } as const;
    await update({ library: libraryOf([clip("b", { facts })]) });
    expect(note()).not.toBeNull();
    expect(host.textContent).not.toContain(UNSUPPORTED);
    expect(videoOf(host).paused).toBe(false);
  });

  it("keeps the note while the sound of a file goes on that is gone or locked", async () => {
    const { host, update } = await mount();
    await loadMetadata(videoOf(host), 0);
    await update({ library: libraryOf([clip("b", { facts: { _tag: "Unreadable", path: pathOf("b") } })]) });
    const sound = videoOf(host);
    for (const videos of [[clip("a")], [clip("b", { facts: { _tag: "Denied", path: pathOf("b") } })]]) {
      await update({ library: libraryOf(videos) });
      expect(host.querySelector(".lucide-music")).not.toBeNull();
      expect(videoOf(host)).toBe(sound);
      expect(sound.paused).toBe(false);
    }
  });

  it("starts a video that takes the place of a sound file", async () => {
    const { host, update } = await mount();
    const sound = videoOf(host);
    await loadMetadata(sound, 0);
    const facts = { _tag: "Unreadable", path: pathOf("b") } as const;
    await update({ library: libraryOf([clip("b", { facts })]) });
    // The sound goes on until it is known that the new file is a video.
    await update({ library: libraryOf([clip("b", { facts, size: 2 })]) });
    expect(videoOf(host)).toBe(sound);
    await update({ library: libraryOf([clip("b", { facts: known("b"), size: 2 })]) });
    expect(host.querySelector('[role="alert"]')).toBeNull();
    expect(host.querySelector(".lucide-music")).toBeNull();
    // The old element would go on with the old sound.
    expect(videoOf(host)).not.toBe(sound);
    expect(videoOf(host).paused).toBe(false);
  });

  it("plays a sound file that takes the place of a video whose picture was left out", async () => {
    const { host, update } = await mount({ library: libraryOf([clip("b", { facts: known("b") })]) });
    await loadMetadata(videoOf(host), 0);
    expect(noticeOf(host).textContent).toContain(UNSUPPORTED);
    // The player is faster than the measurement, so the facts are still those of the video.
    await update({ library: libraryOf([clip("b", { facts: known("b"), size: 2 })]) });
    await loadMetadata(videoOf(host), 0);
    const facts = { _tag: "Unreadable", path: pathOf("b") } as const;
    await update({ library: libraryOf([clip("b", { facts, size: 2 })]) });
    await loadMetadata(videoOf(host), 0);
    expect(host.querySelector('[role="alert"]')).toBeNull();
    expect(host.querySelector(".lucide-music")).not.toBeNull();
    expect(videoOf(host).paused).toBe(false);
  });

  it("says that a video has no picture here when it was listed before it was complete", async () => {
    const { host, update } = await mount();
    const facts = { _tag: "Unreadable", path: pathOf("b") } as const;
    const complete = { library: libraryOf([clip("b", { facts: known("b"), size: 2 })]) };
    await update({ library: libraryOf([clip("b", { facts })]) });
    await loadMetadata(videoOf(host), 0);
    await update(complete);
    await loadMetadata(videoOf(host), 0);
    expect(noticeOf(host).textContent).toContain(UNSUPPORTED);
    await act(async () => window.dispatchEvent(new Event("focus")));
    await update({ library: { ...complete.library } });
    expect(noticeOf(host).textContent).toContain(UNSUPPORTED);
    expect(started).toEqual([pathOf("b"), pathOf("b")]);
  });

  it("notices a video that could not be measured at first", async () => {
    const { host, update } = await mount();
    await loadMetadata(videoOf(host), 0);
    await update({ library: libraryOf([clip("b", { facts: { _tag: "Unreadable", path: pathOf("b") } })]) });
    expect(host.querySelector('[role="alert"]')).toBeNull();
    await update({ library: libraryOf([clip("b", { facts: known("b") })]) });
    expect(host.textContent).toContain(UNSUPPORTED);
  });

  it.each(["aac", "pcm_s16le", null])("goes on when picture and sound (%s) are there", async (codec) => {
    const { host } = await mount({ library: libraryOf([clip("b", { facts: known("b", codec) })]) });
    await loadMetadata(videoOf(host), 640);
    expect(host.querySelector('[role="alert"]')).toBeNull();
    expect(noteOf(host)).toBeNull();
    expect(videoOf(host).paused).toBe(false);
  });

  it("plays a video whose sound has no decoder, with a note that can be closed", async () => {
    const { calls, host, update } = await mount();
    const video = videoOf(host);
    const silent = libraryOf([clip("a"), clip("b", { facts: known("b", "ac3") }), clip("c")]);
    await update({ library: silent });
    expect(videoOf(host)).toBe(video);
    expect(video.paused).toBe(false);
    const note = () => noteOf(host);
    expect(note()?.textContent).toContain("VidBeep can't play the sound of this video (AC3).");
    await click(note() ?? host, "Dismiss");
    expect(note()).toBeNull();
    await update({ library: { ...silent } });
    expect(note()).toBeNull();

    await update({ path: pathOf("a") });
    await update({ path: pathOf("b") });
    await click(note() ?? host, "Open with the default player");
    expect(calls).toEqual(["default player b.mp4 paused"]);
  });
});
