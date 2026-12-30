// @vitest-environment happy-dom

import { afterEach, beforeAll, beforeEach, describe, expect, it } from "@effect/vitest";
import { dedupe } from "effect/Array";
import { act, createElement, Profiler, StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { vi } from "vitest";
import type { useVideoActions, VideoActions } from "../src/renderer/src/hooks/use-video-actions.js";
import type { useVideoLibrary, VideoLibrary } from "../src/renderer/src/hooks/use-video-library.js";
import type { GalleryVideo } from "../src/renderer/src/lib/VideoGallery.model.js";
import type { VideoGalleryProps } from "../src/renderer/src/pages/videos/VideoGallery.js";
import type {
  LocalVideo,
  LocalVideoFacts,
  LocalVideoList,
  LocalVideoRevision,
  LocalVideoSource,
  LocalVideosTrashed,
} from "../src/shared/LocalVideos.model.js";
import type { VideoWindowOpen } from "../src/shared/VideoWindow.model.js";

// The first import sends the whole gallery through the Vite transform.
const COLD_TRANSFORM_TIMEOUT_MS = 60_000;
const STORED = "vidbee.videos.gallery";
/** The rest of the pointer that starts a video, and the pause that ends a scroll. */
const REST_MS = 200;
const SCROLL_END_MS = 120;
/** How long measuring leaves the disk to a video that starts to play. */
const PLAYER_START_MS = 1000;
const PADDING_PX = 4;
/** The room at the lower end that the bar of a selection covers. */
const SELECTION_BAR_PX = 72;
const nothing = (): void => undefined;

const posters = vi.hoisted(() => ({
  answer: async (path: string): Promise<string | null> => `vidbee://poster${path}`,
  asked: [] as string[],
}));
const files = vi.hoisted(() => ({ selectDirectory: vi.fn(async (): Promise<string | null> => null) }));
/** The files that the main process finds in the folder, newest first. Only the tests of a whole window use them. */
let disk: ReadonlyArray<LocalVideo> = [];
const listOf = (videos: ReadonlyArray<LocalVideo>): LocalVideoList => ({
  folders: 1,
  linkedFolders: 0,
  otherVideos: 0,
  name: "clips",
  truncated: false,
  unreadable: 0,
  videos,
});
const measure = ({ path }: LocalVideoRevision): LocalVideoFacts => ({
  _tag: "Known",
  audioCodec: "aac",
  durationMs: 1000,
  height: 1080,
  path,
  videoCodec: "h264",
  width: 1920,
});
const makeClient = () => ({
  list: vi.fn(async (_source: LocalVideoSource) => listOf(disk)),
  open: vi.fn(async (_window: VideoWindowOpen) => undefined),
  poster: (path: string) => {
    posters.asked.push(path);
    return posters.answer(path);
  },
  probe: vi.fn(
    async (videos: ReadonlyArray<LocalVideoRevision>): Promise<ReadonlyArray<LocalVideoFacts>> => videos.map(measure)
  ),
  trash: vi.fn(async (videos: ReadonlyArray<LocalVideoRevision>): Promise<LocalVideosTrashed> => {
    const isSame = (video: LocalVideoRevision) =>
      disk.some(({ mtimeMs, path, size }) => path === video.path && size === video.size && mtimeMs === video.mtimeMs);
    const trashed = videos.filter(isSame).map(({ path }) => path);
    disk = disk.filter(({ path }) => !trashed.includes(path));
    return {
      failed: videos
        .filter(({ path }) => !trashed.includes(path))
        .map(({ path }) => ({ path, reason: "changed" as const })),
      trashed,
    };
  }),
});
const client = makeClient();
vi.mock("../src/renderer/src/runtime/LocalVideosClient.entry.js", () => ({ localVideosClient: client }));
vi.mock("../src/renderer/src/lib/ipc.js", () => ({ ipcServices: { fs: files } }));
vi.mock("../src/renderer/src/lib/logger.js", () => ({ logger: { error: nothing, info: nothing, warn: nothing } }));

let Gallery: (props: VideoGalleryProps) => ReturnType<typeof createElement> | null;
let close: () => Promise<void> = async () => undefined;

const view = { height: 600, reducedMotion: false, scrollTop: 0, width: 800 };
let resized: Array<() => void> = [];
/** What a video element had when its decoder was given back. */
let released: { readonly paused: boolean; readonly src: string | null }[] = [];
let frames: ReadonlyArray<{ readonly run: () => void; readonly video: HTMLVideoElement }> = [];

const one = <E extends Element = HTMLElement>(selector: string): E => {
  const found = document.querySelector<E>(selector);
  if (!found) throw new Error(`${selector} is missing`);
  return found;
};
const scroller = () => one(".video-gallery-scroll");
const grid = () => one(".video-grid");
const numberOf = (value: string) => Number.parseFloat(value);

/** The computer that the window runs on. */
const system = { platform: "linux" };

/** happy-dom has no layout. These are the sizes and places that the gallery reads from the browser. */
const installBrowser = (): void => {
  Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);
  const measured = (selector: string, size: () => number) => ({
    configurable: true,
    get(this: Element) {
      return this.matches(selector) ? size() : 0;
    },
  });
  Object.defineProperties(HTMLElement.prototype, {
    clientHeight: measured(".video-gallery-scroll", () => view.height),
    clientWidth: measured(".video-grid", () => view.width),
    scrollTop: {
      configurable: true,
      get: () => view.scrollTop,
      set(this: Element, top: number) {
        const most = numberOf(grid().style.height) + 4 * PADDING_PX - view.height;
        view.scrollTop = Math.round(Math.max(0, Math.min(top, most)));
      },
    },
  });
  HTMLElement.prototype.getBoundingClientRect = function (this: HTMLElement) {
    return this.matches(".video-grid")
      ? new DOMRect(0, PADDING_PX - view.scrollTop, view.width, numberOf(this.style.height))
      : new DOMRect(0, 0, view.width, view.height);
  };
  Object.assign(window, { electron: { process: system } });
  document.elementFromPoint = (x, y) =>
    tiles().find((tile) => {
      const { height, left, top, width } = boxOf(tile);
      return x >= left && x < left + width && y >= top && y < top + height;
    }) ?? grid();
  window.ResizeObserver = class {
    readonly run: () => void;
    constructor(run: () => void) {
      this.run = run;
    }
    disconnect() {
      resized = resized.filter((run) => run !== this.run);
    }
    observe() {
      resized.push(this.run);
    }
    unobserve = nothing;
  } as typeof ResizeObserver;
  window.matchMedia = (query) =>
    Object.assign(new EventTarget(), {
      matches: view.reducedMotion && query.includes("reduced-motion"),
      media: query,
    }) as unknown as MediaQueryList;
  HTMLVideoElement.prototype.requestVideoFrameCallback = function (this: HTMLVideoElement, run) {
    frames = [{ run: () => run(0, {} as VideoFrameCallbackMetadata), video: this }];
    return 1;
  };
  HTMLVideoElement.prototype.cancelVideoFrameCallback = function (this: HTMLVideoElement) {
    frames = frames.filter(({ video }) => video !== this);
  };
  HTMLMediaElement.prototype.load = function (this: HTMLMediaElement) {
    released.push({ paused: this.paused, src: this.getAttribute("src") });
  };
};

const known = (width: number, height: number, durationMs: number): GalleryVideo["facts"] => ({
  _tag: "Known",
  audioCodec: "aac",
  durationMs,
  height,
  path: "",
  videoCodec: "h264",
  width,
});
const pathOf = (name: string): string => `/clips/${name}.mp4`;
const clip = (name: string, change: Partial<GalleryVideo> = {}): GalleryVideo => ({
  facts: known(1920, 1080, 65_000),
  folder: "/clips",
  library: null,
  mtimeMs: 1,
  name: `${name}.mp4`,
  path: pathOf(name),
  size: 1,
  ...change,
});
const inLibrary = (transcript: boolean) => ({ library: { downloadId: "1", transcript } }) as Partial<GalleryVideo>;
const named = (names: string): GalleryVideo[] =>
  // The gallery starts with the newest one, so the first name gets the latest time.
  [...names].map((name, index) => clip(name, { mtimeMs: 1000 - index }));
const many = (count: number): GalleryVideo[] =>
  Array.from({ length: count }, (_, index) =>
    clip(`v${index}`, {
      facts: known(index % 3 === 0 ? 1080 : 1920, index % 3 === 0 ? 1920 : 1080, 1000),
      mtimeMs: count - index,
    })
  );
const libraryOf = (videos: ReadonlyArray<GalleryVideo>, change: Partial<VideoLibrary> = {}): VideoLibrary => ({
  added: nothing,
  folders: 1,
  gone: null,
  linkedFolders: 0,
  otherVideos: 0,
  measureIn: nothing,
  measured: videos.filter((video) => video.facts !== null).length,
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

const recordActions = () => {
  const calls: string[] = [];
  const note = (name: string) => (video: GalleryVideo) => {
    calls.push(`${name} ${video.name}`);
  };
  const noteAll = (name: string) => (videos: ReadonlyArray<GalleryVideo>) => {
    calls.push(`${name} ${videos.map((video) => video.name).join(" ")}`);
  };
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

const mount = async (videos: ReadonlyArray<GalleryVideo>, change: Partial<VideoGalleryProps> = {}) => {
  const host = document.body.appendChild(document.createElement("div"));
  const root = createRoot(host);
  const played: { readonly order: readonly string[]; readonly path: string }[] = [];
  const { actions, calls } = recordActions();
  const renders = { count: 0 };
  let props: VideoGalleryProps = {
    actions,
    active: true,
    lastPlayed: null,
    library: libraryOf(videos),
    onPlay: (path, order) => played.push({ order, path }),
    onRecursive: (recursive) => calls.push(`recursive ${recursive}`),
    source: { _tag: "Folder", path: "/home/me/clips", recursive: true },
    ...change,
  };
  const update = async (next: Partial<VideoGalleryProps> = {}): Promise<void> => {
    props = { ...props, ...next };
    const gallery = createElement(Gallery, props);
    const onRender = () => {
      renders.count += 1;
    };
    await act(async () =>
      root.render(createElement(StrictMode, null, createElement(Profiler, { id: "gallery", onRender }, gallery)))
    );
  };
  close = async () => {
    close = async () => undefined;
    await act(async () => root.unmount());
    host.remove();
  };
  await update();
  return { actions, calls, host, played, renders, update };
};

const tiles = () => [...document.querySelectorAll<HTMLElement>("[data-video-path]")];
const boxOf = ({ style }: HTMLElement) => ({
  height: numberOf(style.height),
  left: numberOf(style.left),
  /** Below the upper edge of the view. */
  top: numberOf(style.top) + PADDING_PX - view.scrollTop,
  width: numberOf(style.width),
});
const names = () => tiles().map((tile) => tile.getAttribute("aria-label")?.replace(".mp4", "") ?? "");
const tileOf = (name: string): HTMLElement => {
  const found = tiles().find((tile) => tile.dataset.videoPath === pathOf(name));
  if (!found) throw new Error(`the tile ${name} is missing`);
  return found;
};
const selected = () =>
  tiles()
    .filter((tile) => tile.getAttribute("aria-selected") === "true")
    .map((tile) => tile.getAttribute("aria-label")?.replace(".mp4", ""))
    .join("");
const focused = () => document.activeElement?.getAttribute("aria-label")?.replace(".mp4", "");
const buttonOf = (label: string): HTMLButtonElement => {
  const found = [...document.querySelectorAll("button")].find(
    (button) => button.textContent?.trim() === label || button.getAttribute("aria-label") === label
  );
  if (!found) throw new Error(`the button "${label}" is missing`);
  return found;
};
const hasButton = (label: string) =>
  [...document.querySelectorAll("button")].some((button) => button.textContent?.trim() === label);
const click = (target: Element, init: MouseEventInit = {}) =>
  act(async () => target.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, ...init })));
/** Press a key where the focus is, as a person does. */
const press = async (key: string, init: KeyboardEventInit = {}): Promise<KeyboardEvent> => {
  const event = new KeyboardEvent("keydown", { bubbles: true, cancelable: true, key, ...init });
  await act(async () => (document.activeElement ?? document.body).dispatchEvent(event));
  return event;
};
const enter = async (field: HTMLInputElement, value: string) => {
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set?.call(field, value);
    field.dispatchEvent(new Event("input", { bubbles: true }));
  });
};
const filterField = () => one<HTMLInputElement>('input[aria-label="Filter by name"]');
const wait = (ms: number) => act(async () => vi.advanceTimersByTime(ms));

const pointer = (type: string, x: number, y: number, init: PointerEventInit = {}) =>
  act(async () =>
    (document.elementFromPoint(x, y) ?? grid()).dispatchEvent(
      new PointerEvent(type, {
        bubbles: true,
        cancelable: true,
        clientX: x,
        clientY: y,
        pointerId: 1,
        pointerType: "mouse",
        ...init,
      })
    )
  );
const middleOf = (name: string): [number, number] => {
  const { height, left, top, width } = boxOf(tileOf(name));
  return [left + width / 2, top + height / 2];
};
/** The tiles that are in view as a whole. */
const namesInView = () =>
  names().filter((name) => {
    const { height, top } = boxOf(tileOf(name));
    return top >= 0 && top + height <= view.height;
  });
const hover = (name: string) => pointer("pointermove", ...middleOf(name));
const leave = () =>
  act(async () =>
    grid().dispatchEvent(new PointerEvent("pointerout", { bubbles: true, relatedTarget: document.body }))
  );
/** A gallery that waits for the answer before the trash, and whose list is up to date then, as in the window. */
const mountAsking = async (videos: ReadonlyArray<GalleryVideo>) => {
  let inFolder = videos;
  let answer: (gone: readonly string[]) => void = nothing;
  let asked: readonly string[] = [];
  const { actions, update } = await mount(videos);
  const change = async (next: ReadonlyArray<GalleryVideo>) => {
    inFolder = next;
    await update({ library: libraryOf(next) });
  };
  await update({
    actions: {
      ...actions,
      trash: (gone) => {
        asked = gone.map((video) => video.path);
        return new Promise((resolve) => {
          answer = resolve;
        });
      },
    },
  });
  return {
    cancel: () => act(async () => answer([])),
    change,
    confirm: async () => {
      await change(inFolder.filter((video) => !asked.includes(video.path)));
      await act(async () => answer(asked));
    },
    without: (name: string) => change(inFolder.filter((video) => video.path !== pathOf(name))),
  };
};
/** The button goes down on one element and up on another one around it, which is where the browser sends the click. */
const clickWithMouse = async (target: Element, end = target) => {
  await act(async () => target.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, pointerType: "mouse" })));
  await click(end, { detail: 1 });
  // A menu waits a moment before it closes with a press beside it.
  await wait(50);
};
/** Draws a rectangle from one place to another. */
const drag = async ([x, y]: [number, number], end: [number, number], init: PointerEventInit = {}) => {
  await pointer("pointerdown", x, y, init);
  await pointer("pointermove", x + 20, y, init);
  expect(document.querySelector('[data-testid="list-marquee"]')).not.toBeNull();
  await pointer("pointermove", ...end, init);
  await wait(REST_MS);
  expect(playing()).toEqual([]);
  await pointer("pointerup", ...end, init);
  await click(document.elementFromPoint(...end) ?? grid(), init);
  expect(document.querySelector('[data-testid="list-marquee"]')).toBeNull();
};
/** Selects a tile in view with a rectangle that begins beside the tiles. */
const dragFromMargin = async (): Promise<string> => {
  const name = namesInView().find((entry) => boxOf(tileOf(entry)).left === 0);
  if (!name) throw new Error("no tile at the left is in view");
  const [x, y] = middleOf(name);
  await drag([-5, y], [x, y]);
  expect(selected()).toBe(name);
  expect(document.activeElement).toBe(grid());
  return name;
};
const scrollTo = (top: number) =>
  act(async () => {
    scroller().scrollTop = top;
    scroller().dispatchEvent(new Event("scroll"));
  });
const resize = (width: number, height = view.height) =>
  act(async () => {
    Object.assign(view, { height, width });
    for (const run of [...resized]) run();
  });

const playing = () => [...document.querySelectorAll("video")];
const playingName = () =>
  playing()
    .map((video) => video.getAttribute("src")?.replace(/^.*\/|\.mp4$/g, ""))
    .join(" ");
/** The browser put a frame of the video on the screen. */
const showFrame = (width: number) =>
  act(async () => {
    const video = one<HTMLVideoElement>("video");
    Object.defineProperty(video, "videoWidth", { configurable: true, value: width });
    frames.find((frame) => frame.video === video)?.run();
  });

const menu = () => document.querySelector<HTMLElement>('[role="menu"]');
const menuLabels = () =>
  [...(menu()?.querySelectorAll('[role="menuitem"]') ?? [])].map((item) => item.textContent?.trim());
const openMenu = async (name: string) => {
  const [clientX, clientY] = middleOf(name);
  await act(async () =>
    tileOf(name).dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX, clientY }))
  );
};
const pick = async (label: string) => {
  const item = [...document.querySelectorAll<HTMLElement>('[role="menuitem"], [role="menuitemradio"]')].find(
    (entry) => entry.textContent?.trim() === label
  );
  if (!item) throw new Error(`the entry "${label}" is missing`);
  await act(async () => item.click());
  // The menu gives the focus back a moment later.
  await wait(50);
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
  Gallery = (await import("../src/renderer/src/pages/videos/VideoGallery.js")).VideoGallery as typeof Gallery;
}, COLD_TRANSFORM_TIMEOUT_MS);

beforeEach(() => {
  Object.assign(view, { height: 600, reducedMotion: false, scrollTop: 0, width: 800 });
  released = [];
  frames = [];
  posters.asked.length = 0;
  system.platform = "linux";
  localStorage.clear();
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
});

afterEach(async () => {
  await close();
  vi.useRealTimers();
  vi.restoreAllMocks();
  document.body.replaceChildren();
});

describe("the tiles", () => {
  it("show the whole picture, the length and what is known of the video", async () => {
    await mount([
      clip("wide", { ...inLibrary(true), mtimeMs: 3 }),
      clip("tall", { facts: known(1080, 1920, 3_725_000), mtimeMs: 2 }),
      clip("broken", { facts: { _tag: "Unreadable", path: pathOf("broken") }, mtimeMs: 1 }),
    ]);
    const wide = tileOf("wide");
    const tall = tileOf("tall");
    expect(boxOf(wide).width / boxOf(wide).height).toBeCloseTo(16 / 9, 1);
    expect(boxOf(tall).width / boxOf(tall).height).toBeCloseTo(9 / 16, 1);
    expect(wide.textContent).toContain("1:05");
    expect(tall.textContent).toContain("1:02:05");
    expect(wide.title).toBe("wide.mp4");
    expect(wide.querySelector("img")?.getAttribute("src")).toBe("vidbee://poster/clips/wide.mp4");
    expect(wide.querySelector('[aria-label="Has a transcript"]')).not.toBeNull();
    expect(tall.querySelector('[aria-label="Has a transcript"]')).toBeNull();
    const broken = tileOf("broken");
    expect(broken.textContent).toBe("This file can't be read as a video");
    expect(boxOf(broken).width / boxOf(broken).height).toBeCloseTo(16 / 9, 1);
    expect(posters.asked).not.toContain(pathOf("broken"));
  });

  it("have black bars only beside a video that is wider or taller than a tile can be", async () => {
    const shapes = { phone: [1080, 2400], square: [1000, 1000], strip: [3440, 1440], upright: [1080, 1920] } as const;
    await mount([
      ...Object.entries(shapes).map(([name, [width, height]]) => clip(name, { facts: known(width, height, 1000) })),
      clip("wide"),
      clip("broken", { facts: { _tag: "Unreadable", path: pathOf("broken") } }),
    ]);
    expect(tiles().filter((tile) => tile.hasAttribute("data-framed"))).toEqual([tileOf("phone"), tileOf("strip")]);
  });

  it("say when the person may not read the file", async () => {
    await mount([clip("locked", { facts: { _tag: "Denied", path: pathOf("locked") } })]);
    const locked = tileOf("locked");
    expect(locked.textContent).toBe("You do not have permission to read this file");
    expect(locked.getAttribute("aria-description")).toBe("You do not have permission to read this file");
  });

  it("tell a screen reader what is drawn on them", async () => {
    await mount([
      clip("both", { ...inLibrary(true), facts: known(1920, 1080, 119_600), mtimeMs: 5 }),
      clip("length", { ...inLibrary(false), mtimeMs: 4 }),
      clip("nothing", { facts: { ...known(1920, 1080, 0), durationMs: null } as GalleryVideo["facts"], mtimeMs: 3 }),
      clip("broken", { facts: { _tag: "Unreadable", path: pathOf("broken") }, mtimeMs: 2 }),
    ]);
    expect(names()).toEqual(["both", "length", "nothing", "broken"]);
    expect(tiles().map((tile) => tile.getAttribute("aria-description"))).toEqual([
      "2:00, Has a transcript",
      "1:05",
      null,
      "This file can't be read as a video",
    ]);
  });

  it("write the width before the height in every language", async () => {
    await mount(named("a"));
    const resolution = one(".video-tile-resolution");
    expect(resolution.textContent).toBe("1920×1080");
    expect(resolution.querySelector("bdi")?.dir).toBe("ltr");
  });

  it("begin at the right in a language that is read from there", async () => {
    await mount(named("abcd"));
    const { default: i18n } = await import("i18next");
    const lefts = () => ["a", "b", "c"].map((name) => boxOf(tileOf(name)).left);
    const [first, second, third] = lefts();
    expect(first).toBeLessThan(second);
    try {
      await act(async () => {
        await i18n.changeLanguage("ar");
      });
      expect(lefts()).toEqual([third, second, first]);
      await act(async () => tileOf("a").focus());
      await press("ArrowLeft");
      expect(focused()).toBe("b");
      await press("ArrowRight");
      expect(focused()).toBe("a");
    } finally {
      await act(async () => {
        await i18n.changeLanguage("en");
      });
    }
  });

  it("have a list with places and one stop for the Tab key", async () => {
    await mount(named("abc"));
    expect(grid().getAttribute("role")).toBe("listbox");
    expect(grid().getAttribute("aria-multiselectable")).toBe("true");
    expect(tiles().map((tile) => [tile.getAttribute("aria-posinset"), tile.getAttribute("aria-setsize")])).toEqual([
      ["1", "3"],
      ["2", "3"],
      ["3", "3"],
    ]);
    expect(tiles().map((tile) => tile.tabIndex)).toEqual([0, -1, -1]);
    expect(document.querySelectorAll('.video-grid [tabindex="0"], .video-grid button:not([tabindex])')).toHaveLength(1);
  });

  it("appear in the order of the list as far as it was measured", async () => {
    const videos = named("abcd").map((video) => (video.name === "c.mp4" ? { ...video, facts: null } : video));
    const { update } = await mount(videos);
    expect(names()).toEqual(["a", "b"]);
    expect(one("h1 + span").textContent).toBe("Reading videos: 3 of 4…");
    await update({ library: libraryOf(named("abcd")) });
    expect(names()).toEqual(["a", "b", "c", "d"]);
    expect(document.body.textContent).not.toContain("Reading");
  });

  it("stay mounted only around the view of a long list", async () => {
    await mount(many(3000));
    expect(tiles().length).toBeGreaterThan(10);
    expect(tiles().length).toBeLessThan(80);
    expect(tileOf("v0")).toBeDefined();
    await scrollTo(100_000);
    expect(tiles().length).toBeLessThan(80);
    expect(names()).not.toContain("v1");
    const inView = tiles().filter((tile) => {
      const { height, top } = boxOf(tile);
      return top < view.height && top + height > 0;
    });
    expect(inView.length).toBeGreaterThan(6);
    // Every place of the view is covered, apart from the gaps between the tiles.
    const area = inView.reduce((sum, tile) => {
      const { height, top, width } = boxOf(tile);
      return sum + width * (Math.min(top + height, view.height) - Math.max(top, 0));
    }, 0);
    expect(area / (view.width * view.height)).toBeGreaterThan(0.9);
  });

  it("do not render while the pointer moves", async () => {
    const { renders } = await mount(many(3000));
    await hover("v0");
    await hover("v1");
    const before = renders.count;
    for (let step = 0; step < 20; step += 1) {
      await pointer("pointermove", 5 + step * 30, 40);
    }
    expect(renders.count).toBe(before);
  });

  it("ask for the pictures around the view only", async () => {
    await mount(many(3000));
    expect(posters.asked.length).toBeLessThan(80);
    await scrollTo(100_000);
    expect(dedupe(posters.asked).length).toBeLessThan(160);
  });

  it("keep the first visible video in place when the window gets another width", async () => {
    await mount(many(3000));
    await scrollTo(50_000);
    const first = names().find((name) => {
      const { height, top } = boxOf(tileOf(name));
      return top + height > PADDING_PX && top <= PADDING_PX;
    });
    if (!first) throw new Error("nothing is in view");
    const { height, top } = boxOf(tileOf(first));
    await resize(1300);
    const after = boxOf(tileOf(first));
    expect((PADDING_PX - after.top) / after.height).toBeCloseTo((PADDING_PX - top) / height, 1);
    await resize(800);
    expect(boxOf(tileOf(first)).top).toBeCloseTo(top, -1);
  });
});

describe("a tile under the pointer", () => {
  it("plays after a short rest and shows the video with its first frame", async () => {
    await mount(named("abc"));
    await hover("b");
    await wait(REST_MS - 1);
    expect(playing()).toEqual([]);
    await wait(1);
    expect(playingName()).toBe("b");
    const [video] = playing();
    expect(video.muted).toBe(true);
    expect(video.loop).toBe(true);
    expect(video.dataset.shown).toBe("false");
    await showFrame(1920);
    expect(video.dataset.shown).toBe("true");
    // A line shows how far it is, on a track that stays.
    Object.defineProperty(video, "duration", { configurable: true, value: 20 });
    video.currentTime = 5;
    await showFrame(1920);
    expect(one(".video-tile-progress > span").style.transform).toBe("scaleX(0.25)");
    expect(one(".video-tile-progress").style.transform).toBe("");
  });

  it("keeps its still picture when the browser can not show the video", async () => {
    await mount(named("abc"));
    await hover("b");
    await wait(REST_MS);
    await showFrame(0);
    expect(playing()[0].dataset.shown).toBe("false");
    expect(tileOf("b").querySelector("img")).not.toBeNull();
  });

  it("is the only one that plays, and the one before gives its decoder back", async () => {
    await mount(named("abc"));
    await hover("a");
    await wait(REST_MS - 50);
    await hover("b");
    await wait(REST_MS - 50);
    expect(playing()).toEqual([]);
    await wait(50);
    expect(playingName()).toBe("b");
    released = [];
    await hover("c");
    expect(playing()).toEqual([]);
    expect(released).toEqual([{ paused: true, src: null }]);
    await wait(REST_MS);
    expect(playingName()).toBe("c");
    released = [];
    await leave();
    expect(playing()).toEqual([]);
    expect(released).toEqual([{ paused: true, src: null }]);
  });

  it("waits for the end of a scroll and stops when it leaves the pointer", async () => {
    await mount(many(300));
    await hover("v1");
    await wait(REST_MS);
    expect(playingName()).toBe("v1");
    const [x, y] = middleOf("v1");
    await scrollTo(5000);
    expect(playing()).toEqual([]);
    for (let step = 1; step <= 5; step += 1) {
      await wait(SCROLL_END_MS - 20);
      await scrollTo(5000 + step * 100);
    }
    expect(playing()).toEqual([]);
    const under = document.elementFromPoint(x, y)?.getAttribute("aria-label")?.replace(".mp4", "");
    await wait(SCROLL_END_MS + REST_MS);
    expect(playingName()).toBe(under);
  });

  it("is followed when a filter puts another video there", async () => {
    await mount(named("abc"));
    await hover("a");
    await wait(REST_MS);
    expect(playingName()).toBe("a");
    await enter(filterField(), "b");
    expect(playing()).toEqual([]);
    await wait(REST_MS);
    expect(playingName()).toBe("b");
    await enter(filterField(), "");
    expect(playing()).toEqual([]);
    await wait(REST_MS);
    expect(playingName()).toBe("a");
  });

  it("does not wait longer because other videos are still being measured", async () => {
    const { update } = await mount(named("ab"));
    await hover("a");
    await wait(REST_MS - 50);
    await update({ library: libraryOf(named("abc")) });
    expect(names()).toEqual(["a", "b", "c"]);
    await wait(50);
    expect(playingName()).toBe("a");
  });

  it("does not play while a menu is open, the player is shown or the window is hidden", async () => {
    const { update } = await mount(named("abc"));
    const startB = async () => {
      await leave();
      await hover("b");
      await wait(REST_MS);
      expect(playingName()).toBe("b");
    };
    await startB();
    await openMenu("b");
    expect(menu()).not.toBeNull();
    expect(playing()).toEqual([]);
    await hover("a");
    await wait(REST_MS);
    expect(playing()).toEqual([]);
    await press("Escape");
    await wait(50);
    expect(menu()).toBeNull();

    await startB();
    await update({ active: false });
    expect(playing()).toEqual([]);
    await hover("a");
    await wait(REST_MS);
    expect(playing()).toEqual([]);
    await update({ active: true });

    await startB();
    const hidden = vi.spyOn(document, "hidden", "get").mockReturnValue(true);
    await act(async () => document.dispatchEvent(new Event("visibilitychange")));
    expect(playing()).toEqual([]);
    hidden.mockRestore();
    await startB();
  });

  it("does not play for a person who wants less motion", async () => {
    view.reducedMotion = true;
    await mount(named("abc"));
    await hover("b");
    await wait(REST_MS * 2);
    expect(playing()).toEqual([]);
  });

  it("does not play a file that could not be read", async () => {
    await mount([clip("a", { facts: { _tag: "Unreadable", path: pathOf("a") } })]);
    await hover("a");
    await wait(REST_MS);
    expect(playing()).toEqual([]);
  });
});

describe("selecting videos", () => {
  it("starts with a checkbox, and then a click selects instead of playing", async () => {
    const { played } = await mount(named("abcd"));
    await click(tileOf("b"));
    expect(played).toEqual([{ order: ["a", "b", "c", "d"].map(pathOf), path: pathOf("b") }]);
    await click(buttonOf("Select b.mp4"));
    expect(selected()).toBe("b");
    await click(tileOf("d"));
    expect(selected()).toBe("bd");
    await click(tileOf("b"));
    await click(tileOf("d"));
    expect(selected()).toBe("");
    expect(played).toHaveLength(1);
    await click(tileOf("d"));
    expect(played).toHaveLength(2);
  });

  it("does nothing when the mouse slips off a button of a tile", async () => {
    const { played } = await mount(named("abc"));
    await clickWithMouse(buttonOf("Select a.mp4"), tileOf("a"));
    await clickWithMouse(buttonOf("Actions for a.mp4"), tileOf("a"));
    expect(played).toEqual([]);
    expect(selected()).toBe("");
    expect(menu()).toBeNull();
    await clickWithMouse(buttonOf("Select a.mp4"));
    expect(selected()).toBe("a");
  });

  it("plays in the order of the whole list, also when some videos have no tile yet", async () => {
    const videos = named("abcd").map((video) => (video.name === "c.mp4" ? { ...video, facts: null } : video));
    const { played } = await mount(videos);
    expect(names()).toEqual(["a", "b"]);
    await click(tileOf("a"));
    expect(played).toEqual([{ order: ["a", "b", "c", "d"].map(pathOf), path: pathOf("a") }]);
  });

  it("takes single videos with Ctrl and a range with Shift", async () => {
    const { played } = await mount(named("abcdef"));
    await click(tileOf("b"), { ctrlKey: true });
    await click(tileOf("e"), { shiftKey: true });
    expect(selected()).toBe("bcde");
    await click(tileOf("c"), { ctrlKey: true });
    expect(selected()).toBe("bde");
    expect(played).toEqual([]);
    await click(grid());
    expect(selected()).toBe("");
  });

  it("takes all or none with Ctrl+A and none with Escape", async () => {
    await mount(named("abc"));
    expect((await press("a", { ctrlKey: true })).defaultPrevented).toBe(true);
    expect(selected()).toBe("abc");
    expect(one("output").textContent).toBe("3 selected");
    await press("a", { ctrlKey: true });
    expect(selected()).toBe("");
    await press("a", { ctrlKey: true });
    await press("Escape");
    expect(selected()).toBe("");
    expect(one("output").textContent).toBe("");
  });

  it("follows a rectangle, and Ctrl keeps what was selected before", async () => {
    const { played } = await mount(named("abcdef"));
    await drag(middleOf("a"), middleOf("b"));
    expect(selected()).toBe("ab");
    await drag(middleOf("c"), middleOf("c"), { ctrlKey: true });
    expect(selected()).toBe("abc");
    await drag(middleOf("b"), middleOf("c"));
    expect(selected()).toBe("bc");
    expect(played).toEqual([]);
  });

  it("offers the actions for all selected videos", async () => {
    const { calls } = await mount(named("abc"));
    await click(buttonOf("Select a.mp4"));
    // A narrow window shows only their icons.
    for (const label of ["Transcribe", "Show in folder"]) expect(buttonOf(label).title).toBe(label);
    await click(buttonOf("Show in folder"));
    await click(tileOf("c"));
    expect(hasButton("Show in folder")).toBe(false);
    await click(buttonOf("Transcribe"));
    await click(buttonOf("Move to trash"));
    expect(calls).toEqual(["folder a.mp4", "transcribe a.mp4 c.mp4", "trash a.mp4 c.mp4"]);
    await click(buttonOf("Clear Selection"));
    expect(selected()).toBe("");
    expect(document.querySelector('[role="toolbar"]')).toBeNull();
  });

  it("keeps the videos that a filter still shows", async () => {
    await mount([clip("beach one", { mtimeMs: 3 }), clip("Beach two", { mtimeMs: 2 }), clip("forest", { mtimeMs: 1 })]);
    await press("a", { ctrlKey: true });
    await enter(filterField(), "beach");
    expect(selected()).toBe("beach oneBeach two");
    expect(one("output").textContent).toBe("2 selected");
    expect(document.body.textContent).toContain("2 of 3");
    await enter(filterField(), "");
    expect(one("output").textContent).toBe("2 selected");
  });
});

describe("the keyboard", () => {
  it("moves through the tiles, plays and selects", async () => {
    const { played } = await mount(named("abcdefgh"));
    await press("ArrowDown");
    expect(focused()).toBe("a");
    await press("ArrowRight");
    expect(focused()).toBe("b");
    expect(tiles().filter((tile) => tile.tabIndex === 0)).toEqual([tileOf("b")]);
    await press("End");
    expect(focused()).toBe("h");
    await press("Home");
    expect(focused()).toBe("a");
    await press("ArrowDown");
    expect(boxOf(tileOf(focused() ?? "")).left).toBe(boxOf(tileOf("a")).left);
    await press("Home");
    await press(" ");
    expect(selected()).toBe("a");
    await press("ArrowRight");
    await press("Enter");
    expect(played.map(({ path }) => path)).toEqual([pathOf("b")]);
  });

  it("goes to the ends with one key when no tile has the focus", async () => {
    await mount(many(300));
    await press("End");
    expect(focused()).toBe("v299");
    await close();
    view.scrollTop = 0;
    await mount(many(300));
    await scrollTo(5000);
    await press("Home");
    expect(focused()).toBe("v0");
    expect(view.scrollTop).toBe(0);
  });

  it("goes to the top from every high tile of the top row", async () => {
    await mount(many(30).map((video) => ({ ...video, facts: known(1080, 1920, 1000) })));
    await resize(800, Math.round(boxOf(tileOf("v0")).height) - 100);
    for (const key of ["ArrowUp", "PageUp"]) {
      for (const name of ["v0", "v1", "v2"]) {
        expect(boxOf(tileOf(name)).height).toBeGreaterThan(view.height);
        await act(async () => tileOf(name).focus());
        await scrollTo(50);
        await press(key);
        expect(focused()).toBe(name);
        expect(view.scrollTop, `${key} on ${name}`).toBe(0);
      }
    }
  });

  it("starts at a tile in view after a scroll, and the view stays", async () => {
    for (const top of [250, 330, 420, 510, 586]) {
      await mount(many(300));
      await scrollTo(top);
      const [stop] = tiles().filter((tile) => tile.tabIndex === 0);
      expect(namesInView().map(tileOf), `the stop of the Tab key at ${top}`).toContain(stop);
      await press("ArrowDown");
      expect(focused(), `the first tile in view at ${top}`).toBe(namesInView()[0]);
      expect(view.scrollTop).toBe(top);
      await close();
      view.scrollTop = 0;
    }
  });

  it("forgets a tile out of view when the mouse is used beside the tiles", async () => {
    const { calls, played } = await mount(many(300));
    await press("ArrowDown");
    await scrollTo(4900);
    await dragFromMargin();
    await press(" ");
    await press("Enter");
    expect(one("output").textContent).toBe("1 selected");
    expect(played.map(({ path }) => path)).toEqual([]);
    await click(grid());
    await press("Delete");
    expect(calls).toEqual([]);
    await press("ArrowDown");
    expect(namesInView()).toContain(focused());
    expect(view.scrollTop).toBe(4900);
  });

  it("does not play with an Enter that is still held down", async () => {
    const { played } = await mount(named("abc"));
    await press("ArrowDown");
    expect((await press("Enter", { repeat: true })).defaultPrevented).toBe(true);
    expect(played).toEqual([]);
    await press("Enter");
    expect(played).toHaveLength(1);
  });

  it("brings the focused tile into view and plays it", async () => {
    await mount(many(3000));
    await press("ArrowDown");
    await press("End");
    expect(focused()).toBe("v2999");
    const { height, top } = boxOf(tileOf("v2999"));
    expect(top).toBeGreaterThanOrEqual(0);
    expect(top + height).toBeLessThanOrEqual(view.height);
    await wait(REST_MS + SCROLL_END_MS);
    expect(playingName()).toBe("v2999");
    const before = view.scrollTop;
    await press("PageUp");
    expect(before - view.scrollTop).toBeGreaterThan(100);
    expect(playing()).toEqual([]);
  });

  it("shows the whole tile above the bar of a selection", async () => {
    await mount(many(300));
    const bottomOf = (name: string) => boxOf(tileOf(name)).top + boxOf(tileOf(name)).height;
    const goDown = async () => {
      const before = view.scrollTop;
      while (view.scrollTop === before) await press("ArrowDown");
      return bottomOf(focused() ?? "");
    };
    await press("ArrowDown");
    expect(await goDown()).toBeGreaterThan(view.height - SELECTION_BAR_PX);
    await press(" ");
    expect(await goDown()).toBeLessThanOrEqual(view.height - SELECTION_BAR_PX);
  });

  it("keeps the focus when its tile scrolls away", async () => {
    await mount(many(3000));
    await press("ArrowDown");
    await scrollTo(100_000);
    expect(focused()).toBe("v0");
    await press("ArrowRight");
    // The first video is upright, so the tile beside its middle is the second one of the next column.
    expect(focused()).toBe("v3");
    const { height, top } = boxOf(tileOf("v3"));
    expect(top).toBeGreaterThanOrEqual(0);
    expect(top + height).toBeLessThanOrEqual(view.height);
  });

  it("finds the filter field, which keeps its keys", async () => {
    const { played } = await mount(named("abc"));
    await press("/");
    expect(document.activeElement).toBe(filterField());
    for (const key of ["Enter", " ", "Delete", "ArrowDown", "a", "/"]) {
      expect((await press(key)).defaultPrevented).toBe(false);
    }
    expect((await press("a", { ctrlKey: true })).defaultPrevented).toBe(false);
    expect(selected()).toBe("");
    expect(played).toEqual([]);
    await enter(filterField(), "b");
    expect(names()).toEqual(["b"]);
    await press("Escape");
    expect(names()).toEqual(["a", "b", "c"]);
    filterField().blur();
    await press("f", { ctrlKey: true });
    expect(document.activeElement).toBe(filterField());
  });

  it("leaves an empty filter field with Escape", async () => {
    await mount(named("abc"));
    await press("a", { ctrlKey: true });
    await press("/");
    await enter(filterField(), "b");
    await press("Escape");
    expect(filterField().value).toBe("");
    expect(document.activeElement).toBe(filterField());
    await press("Escape");
    expect(document.activeElement).toBe(document.body);
    // It left the field only. The next one belongs to the videos.
    expect(selected()).toBe("b");
    await press("ArrowDown");
    expect(focused()).toBe("a");
  });

  it("does nothing while the player covers the gallery", async () => {
    await mount(named("abc"), { active: false });
    await press("a", { ctrlKey: true });
    await press("/");
    expect(selected()).toBe("");
    expect(document.activeElement).toBe(document.body);
  });
});

describe("moving videos to the trash", () => {
  it("puts the focus on the video that takes the place", async () => {
    let answer: (gone: readonly string[]) => void = nothing;
    const videos = named("abcd");
    const { actions, calls, update } = await mount(videos);
    await update({
      actions: {
        ...actions,
        trash: async (gone) => {
          await actions.trash(gone);
          return new Promise((resolve) => {
            answer = resolve;
          });
        },
      },
    });
    await press("ArrowDown");
    await press("ArrowRight");
    await press("Delete");
    expect(calls).toEqual(["trash b.mp4"]);
    // The library loses the video before the action reports it.
    await update({ library: libraryOf(videos.filter((video) => video.path !== pathOf("b"))) });
    await act(async () => answer([pathOf("b")]));
    expect(names()).toEqual(["a", "c", "d"]);
    expect(focused()).toBe("c");
  });

  it("takes the one before when the last video goes, and stays after Cancel", async () => {
    const { actions, update } = await mount(named("abc"));
    await press("ArrowDown");
    await press("End");
    await press("Delete");
    expect(focused()).toBe("c");
    await update({ actions: { ...actions, trash: async (gone) => gone.map((video) => video.path) } });
    await press("Delete");
    expect(focused()).toBe("b");
  });

  it("takes a selection without a focused tile, and keeps the place after Cancel", async () => {
    const { calls } = await mount(many(300));
    await press("Delete");
    expect(calls).toEqual([]);
    await scrollTo(5000);
    await press("a", { ctrlKey: true });
    expect(document.activeElement).toBe(document.body);
    await press("Delete");
    expect(calls).toHaveLength(1);
    expect(calls[0]).toContain("v0.mp4");
    expect(calls[0]).toContain("v299.mp4");
    expect(Math.abs(view.scrollTop - 5000)).toBeLessThan(view.height);
    expect(tiles()).toContain(document.activeElement);
  });

  it("keeps the view on a selection that was dragged from beside the tiles", async () => {
    const { actions, calls, update } = await mount(many(300));
    await press("ArrowDown");
    await scrollTo(4900);
    const kept = await dragFromMargin();
    await press("Delete");
    expect(calls).toEqual([`trash ${kept}.mp4`]);
    expect(focused()).toBe(kept);
    expect(view.scrollTop).toBe(4900);

    await update({ actions: { ...actions, trash: async (gone) => gone.map((video) => video.path) } });
    await scrollTo(8000);
    const gone = await dragFromMargin();
    await press("Delete");
    expect(focused()).toBe(`v${Number(gone.slice(1)) + 1}`);
    expect(view.scrollTop).toBe(8000);
  });

  it("keeps the place when the focused tile is far away", async () => {
    await mount(many(300));
    await press("ArrowDown");
    await scrollTo(5000);
    await press("a", { ctrlKey: true });
    await press("Delete");
    expect(view.scrollTop).toBe(5000);
    expect(namesInView()).toContain(focused());
  });

  it("keeps the place when the whole selection is far away", async () => {
    const { actions, calls, update } = await mount(many(300));
    await press("ArrowDown");
    const name = focused();
    await press(" ");
    await scrollTo(5000);
    await click(buttonOf("Move to trash"));
    expect(calls).toEqual([`trash ${name}.mp4`]);
    expect(view.scrollTop).toBe(5000);
    expect(namesInView()).toContain(focused());

    await update({ actions: { ...actions, trash: async (gone) => gone.map((video) => video.path) } });
    await click(buttonOf("Move to trash"));
    expect(view.scrollTop).toBe(5000);
    expect(namesInView()).toContain(focused());
  });

  it("stays at a selected tile that is only partly in view", async () => {
    const { calls } = await mount(many(300));
    await scrollTo(4900);
    const kept = await dragFromMargin();
    const { height, top } = boxOf(tileOf(kept));
    await scrollTo(4900 + top + height / 2);
    expect(namesInView()).not.toContain(kept);
    await press("Delete");
    expect(calls).toEqual([`trash ${kept}.mp4`]);
    expect(focused()).toBe(kept);
    expect(boxOf(tileOf(kept)).top).toBeGreaterThanOrEqual(0);
  });

  it("stays where it is when one column is cleaned up video by video", async () => {
    const { confirm } = await mountAsking(many(300).map((video) => ({ ...video, facts: known(1920, 1080, 1000) })));
    await scrollTo(3000);
    for (let step = 0; step < 9; step += 1) {
      const before = view.scrollTop;
      const name = namesInView().find((entry) => boxOf(tileOf(entry)).left === 0);
      if (!name) throw new Error("no tile at the left is in view");
      const { height } = boxOf(tileOf(name));
      await act(async () => tileOf(name).focus());
      await press("Delete");
      await confirm();
      expect(names()).not.toContain(name);
      expect(namesInView()).toContain(focused());
      expect(Math.abs(view.scrollTop - before)).toBeLessThan(height);
    }
  });

  it("goes on with the video that slides into the free place", async () => {
    const { confirm } = await mountAsking(many(300).map((video) => ({ ...video, facts: known(1920, 1080, 1000) })));
    const place = () => Number(focused()?.slice(1));
    const goDown = async () => {
      const before = view.scrollTop;
      while (view.scrollTop < before + view.height) await press("ArrowDown");
    };
    const trashFocused = async () => {
      const [name, top] = [place(), view.scrollTop];
      await press("Delete");
      await confirm();
      expect(view.scrollTop).toBe(top);
      return place() - name;
    };
    // In one column the arrow leaves the tile at the lower end of the view, with nothing after it.
    await resize(300);
    await press("ArrowDown");
    await goDown();
    for (let step = 0; step < 4; step += 1) expect(await trashFocused()).toBe(1);

    // After the last tile of a row the next one by order is out of view, but the column moves up.
    await resize(800);
    await press("Home");
    await press("ArrowRight");
    await press("ArrowRight");
    await goDown();
    const { left } = boxOf(tileOf(focused() ?? ""));
    expect(left).toBe(Math.max(...names().map((name) => boxOf(tileOf(name)).left)));
    for (let step = 0; step < 4; step += 1) {
      expect(await trashFocused()).toBeGreaterThan(0);
      expect(boxOf(tileOf(focused() ?? "")).left).toBe(left);
    }
  });

  it("goes on after a selection that filled the view", async () => {
    const { confirm } = await mountAsking(many(300).map((video) => ({ ...video, facts: known(1920, 1080, 1000) })));
    await press("ArrowDown");
    while (view.scrollTop < 1000) await press("ArrowDown");
    const gone = namesInView();
    await click(tileOf(gone[0]), { ctrlKey: true });
    await click(tileOf(gone.at(-1) ?? ""), { shiftKey: true });
    const before = view.scrollTop;
    await press("Delete");
    await confirm();
    expect(names()).not.toContain(gone[0]);
    expect(focused()).toBe(`v${Number(gone.at(-1)?.slice(1)) + 1}`);
    expect(view.scrollTop).toBe(before);
  });

  it("stays at the videos that fill the view when they are higher than it", async () => {
    const { cancel } = await mountAsking(many(60).map((video) => ({ ...video, facts: known(1080, 1920, 1000) })));
    const heightInView = (name: string) => {
      const { height, top } = boxOf(tileOf(name));
      return Math.min(top + height, view.height) - Math.max(top, 0);
    };
    const mostInView = () => names().reduce((most, name) => (heightInView(name) > heightInView(most) ? name : most));
    // One column and several, of tiles that are higher than the view.
    for (const width of [300, 800]) {
      await resize(width);
      await resize(width, Math.round(boxOf(tileOf(names()[0])).height) - 60);
      // A strip of the row before is above the tile, or the tile fills the view.
      for (const above of [30, -30]) {
        await scrollTo(2000);
        const shown = mostInView();
        await scrollTo(view.scrollTop + boxOf(tileOf(shown)).top - above);
        const before = view.scrollTop;
        expect(names().filter((name) => heightInView(name) > 0 && boxOf(tileOf(name)).top < 0)).not.toEqual([]);
        await press("a", { ctrlKey: true });
        await press("Delete");
        await cancel();
        await press("Escape");
        expect(focused()).toBe(shown);
        expect(Math.abs(view.scrollTop - before)).toBeLessThanOrEqual(Math.max(above, 0));
        await act(async () => (document.activeElement as HTMLElement).blur());
      }
    }
  });

  it("gives the focus to a video that is still there after a change of the folder", async () => {
    const { cancel, change, confirm, without } = await mountAsking(many(30));
    const ask = async (name: string) => {
      await act(async () => tileOf(name).focus());
      await press("Delete");
    };
    await ask("v3");
    await without("v4");
    await confirm();
    expect(focused()).toBe("v5");
    await ask("v5");
    await without("v5");
    await cancel();
    expect(focused()).toBe("v6");
    // Nothing of the folder is left, but a new recording came.
    await press("a", { ctrlKey: true });
    await press("Delete");
    await change([clip("new")]);
    await confirm();
    expect(focused()).toBe("new");
  });

  it("means the whole selection and stops the tile while it asks", async () => {
    let answer: (gone: readonly string[]) => void = nothing;
    const { actions, calls, update } = await mount(named("abc"));
    await update({
      actions: {
        ...actions,
        trash: async (gone) => {
          await actions.trash(gone);
          return new Promise((resolve) => {
            answer = resolve;
          });
        },
      },
    });
    await click(buttonOf("Select a.mp4"));
    await click(tileOf("b"));
    await hover("b");
    await wait(REST_MS);
    expect(playingName()).toBe("b");
    await press("ArrowDown");
    await press("Delete");
    expect(calls).toEqual(["trash a.mp4 b.mp4"]);
    expect(playing()).toEqual([]);
    await hover("c");
    await wait(REST_MS);
    expect(playing()).toEqual([]);
    await act(async () => answer([]));
    await leave();
    await hover("c");
    await wait(REST_MS);
    expect(playingName()).toBe("c");
  });
});

describe("the menu of a video", () => {
  it("offers what fits the video", async () => {
    await mount([clip("new", { mtimeMs: 2 }), clip("known", { ...inLibrary(true) })]);
    await openMenu("new");
    expect(menuLabels()).toEqual([
      "Play",
      "Play in a new window",
      "Transcribe",
      "Add to VidBeep",
      "Show in folder",
      "Open with the default player",
      "Copy path",
      "Move to trash",
    ]);
    await press("Escape");
    await wait(50);
    await click(buttonOf("Actions for known.mp4"));
    expect(menuLabels()).toEqual([
      "Play",
      "Play in a new window",
      "Open transcript",
      "Save .txt beside video",
      "Show in folder",
      "Open with the default player",
      "Copy path",
      "Move to trash",
    ]);
  });

  it("runs every entry for its own video", async () => {
    const { calls, played } = await mount([clip("a", { mtimeMs: 2 }), clip("b", { ...inLibrary(true) })]);
    const run = async (name: string, label: string) => {
      await openMenu(name);
      await pick(label);
    };
    await run("a", "Play");
    expect(played).toEqual([{ order: [pathOf("a"), pathOf("b")], path: pathOf("a") }]);
    await run("a", "Play in a new window");
    await run("a", "Transcribe");
    await run("b", "Open transcript");
    await run("b", "Save .txt beside video");
    await run("a", "Add to VidBeep");
    await run("b", "Show in folder");
    await run("a", "Open with the default player");
    await run("a", "Copy path");
    await run("b", "Move to trash");
    expect(calls).toEqual([
      "new window a.mp4",
      "transcribe a.mp4",
      "transcript b.mp4",
      "save b.mp4",
      "add a.mp4",
      "folder b.mp4",
      "default player a.mp4",
      "copy a.mp4",
      "trash b.mp4",
    ]);
  });

  it("is for all selected videos when it opens on one of them", async () => {
    const { calls } = await mount(named("abc"));
    await click(buttonOf("Select a.mp4"));
    await click(tileOf("b"));
    await openMenu("c");
    expect(menuLabels()).toContain("Play");
    await press("Escape");
    await wait(50);
    await openMenu("a");
    expect(menuLabels()).toEqual(["Transcribe", "Clear Selection", "Move to trash"]);
    expect(menu()?.textContent).toContain("2 selected");
    await pick("Transcribe");
    await openMenu("b");
    await pick("Move to trash");
    expect(calls).toEqual(["transcribe a.mp4 b.mp4", "trash a.mp4 b.mp4"]);
    await openMenu("b");
    await pick("Clear Selection");
    expect(selected()).toBe("");
  });

  it("closes with a click on a tile that does nothing else, and so does the menu of the order", async () => {
    const { played } = await mount(named("abc"));
    await openMenu("a");
    await wait(50);
    await clickWithMouse(tileOf("b"));
    expect(menu()).toBeNull();
    expect(played).toEqual([]);

    await act(async () => one(`button[title="Sort by"]`).focus());
    await press("Enter");
    await wait(50);
    expect(menu()).not.toBeNull();
    await clickWithMouse(tileOf("b"));
    expect(menu()).toBeNull();
    expect(played).toEqual([]);

    await clickWithMouse(tileOf("b"));
    expect(played).toHaveLength(1);
  });

  it("closes with a second click on the three dots", async () => {
    const { calls } = await mount(named("abc"));
    await clickWithMouse(buttonOf("Actions for a.mp4"));
    expect(menu()).not.toBeNull();
    await clickWithMouse(buttonOf("Actions for a.mp4"));
    expect(menu()).toBeNull();
    await clickWithMouse(buttonOf("Actions for a.mp4"));
    await clickWithMouse(buttonOf("Actions for b.mp4"));
    await pick("Copy path");
    expect(calls).toEqual(["copy b.mp4"]);
  });

  it("takes the keys also when it opens while the last one fades out", async () => {
    const style = document.body.appendChild(document.createElement("style"));
    style.textContent = '[role="menu"][data-state="closed"] { animation-name: exit; }';
    const { played } = await mount(named("abc"));
    const rightClick = async (name: string) => {
      // The press closes the menu that is open and gives the focus to the tile.
      await pointer("pointerdown", ...middleOf(name), { button: 2 });
      await act(async () => tileOf(name).focus());
      await openMenu(name);
      await wait(50);
    };
    await rightClick("a");
    for (const name of ["b", "b"]) {
      await rightClick(name);
      await press("ArrowDown");
      expect(document.activeElement?.textContent).toBe("Play");
    }
    await press("Enter");
    expect(played.map(({ path }) => path)).toEqual([pathOf("b")]);
  });

  it("keeps its entries when the video disappears from the folder", async () => {
    const { calls, update } = await mount(named("abc"));
    await openMenu("b");
    const labels = menuLabels();
    await update({ library: libraryOf(named("ac")) });
    expect(names()).toEqual(["a", "c"]);
    expect(menuLabels()).toEqual(labels);
    await pick("Copy path");
    expect(calls).toEqual(["copy b.mp4"]);
    expect(menu()).toBeNull();
  });

  it("plays a video that has disappeared in the place that its tile had", async () => {
    const { played, update } = await mount(named("abcd"));
    await enter(filterField(), "mp4");
    await openMenu("b");
    await update({ library: libraryOf(named("acd")) });
    await pick("Play");
    expect(played).toEqual([{ order: ["a", "b", "c", "d"].map(pathOf), path: pathOf("b") }]);
  });

  it("stays the menu of the selection when selected videos disappear", async () => {
    const { calls, update } = await mount(named("abcd"));
    const entries = ["Transcribe", "Clear Selection", "Move to trash"];
    await click(buttonOf("Select a.mp4"));
    await click(tileOf("b"));
    await openMenu("b");
    await press("ArrowDown");
    expect(document.activeElement?.textContent).toBe("Transcribe");
    // Its own video goes. The other one is still there and still selected.
    await update({ library: libraryOf(named("acd")) });
    expect(menuLabels()).toEqual(entries);
    expect(menu()?.textContent).toContain("1 selected");
    expect(document.activeElement?.textContent).toBe("Transcribe");
    await press("Enter");
    expect(calls).toEqual(["transcribe a.mp4"]);

    await click(tileOf("c"));
    await openMenu("a");
    await update({ library: libraryOf(named("d")) });
    expect(menuLabels()).toEqual(entries);
  });

  it("does not open on the background", async () => {
    await mount(named("abc"));
    await act(async () => grid().dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true })));
    expect(menu()).toBeNull();
  });
});

describe("coming back from the player", () => {
  it("leaves the gallery where it was and focuses the video that was played", async () => {
    const { update } = await mount(many(3000));
    await scrollTo(50_000);
    const inView = names().find((name) => {
      const { height, top } = boxOf(tileOf(name));
      return top > 0 && top + height < view.height;
    });
    if (!inView) throw new Error("nothing is in view");
    await update({ active: false, lastPlayed: pathOf(inView) });
    // The browser reports no place for an element that is not displayed.
    view.scrollTop = 0;
    await update({ active: true });
    expect(view.scrollTop).toBe(50_000);
    expect(focused()).toBe(inView);
  });

  it("scrolls to the video when the player went on to another one", async () => {
    const { update } = await mount(many(3000));
    await update({ active: false, lastPlayed: pathOf("v1500") });
    expect(names()).not.toContain("v1500");
    await update({ active: true });
    expect(focused()).toBe("v1500");
    const { height, top } = boxOf(tileOf("v1500"));
    expect(top).toBeGreaterThanOrEqual(0);
    expect(top + height).toBeLessThanOrEqual(view.height);
  });

  it("shows the video of a window that started with it, once, when its list is there", async () => {
    const { update } = await mount([], { lastPlayed: pathOf("v1500") });
    expect(document.activeElement).toBe(document.body);
    await update({ library: libraryOf(many(3000)) });
    expect(focused()).toBe("v1500");
    await scrollTo(0);
    await press("/");
    await update({ library: libraryOf(many(3000)) });
    expect(document.activeElement).toBe(filterField());
    expect(view.scrollTop).toBe(0);
  });

  describe("before its tile is there", () => {
    const videos = many(300);
    /** Only the first videos were measured so far. */
    const early = libraryOf(videos.map((video, index) => (index < 40 ? video : { ...video, facts: null })));
    const comeBack = async () => {
      const mounted = await mount(videos, { active: false, lastPlayed: pathOf("v200"), library: early });
      await mounted.update({ active: true });
      expect(names()).toContain("v0");
      expect(document.activeElement).toBe(document.body);
      return mounted;
    };

    it("goes to the video as soon as it was measured", async () => {
      const { update } = await comeBack();
      // The browser reports the moves of the gallery itself too. They are not the choice of a person.
      await scrollTo(view.scrollTop);
      await update({ library: libraryOf(videos) });
      expect(focused()).toBe("v200");
      const { height, top } = boxOf(tileOf("v200"));
      expect(top).toBeGreaterThanOrEqual(0);
      expect(top + height).toBeLessThanOrEqual(view.height);
    });

    it("stays with a person who scrolls, uses the keyboard or goes to another element", async () => {
      const others: readonly (() => Promise<unknown>)[] = [
        () => scrollTo(300),
        () => press("Shift"),
        () => act(async () => buttonOf("Subfolders").focus()),
      ];
      for (const doSomethingElse of others) {
        const { update } = await comeBack();
        await doSomethingElse();
        const { activeElement } = document;
        const { scrollTop } = view;
        await update({ library: libraryOf(videos) });
        expect(document.activeElement).toBe(activeElement);
        expect(view.scrollTop).toBe(scrollTop);
        await close();
        view.scrollTop = 0;
      }
    });

    it("does not take the focus from a field when the first tiles come late", async () => {
      const { update } = await mount([], { lastPlayed: pathOf("v2"), library: libraryOf([], { status: "loading" }) });
      await act(async () => filterField().focus());
      await update({ library: libraryOf(videos) });
      expect(document.activeElement).toBe(filterField());
    });
  });
});

describe("the bar of the gallery", () => {
  it("names the folder and counts its videos", async () => {
    const { update } = await mount(named("abc"), { library: libraryOf(named("abc"), { folders: 2 }) });
    expect(one("h1").textContent).toBe("clips");
    expect(one("h1").title).toBe("/home/me/clips");
    const count = one("h1 + span");
    expect([count.textContent, count.title]).toEqual(["3 videos in 2 folders", "3 videos in 2 folders"]);
    // It says one thing at a time, so it stays short.
    const reading = named("abc").map((video) => (video.name === "c.mp4" ? { ...video, facts: null } : video));
    await update({ library: libraryOf(reading, { folders: 2 }) });
    expect([count.textContent, count.title]).toEqual(["Reading videos: 2 of 3…", "Reading videos: 2 of 3…"]);
    await enter(filterField(), "b");
    expect([count.textContent, count.title]).toEqual(["1 of 3", "1 of 3"]);
    await enter(filterField(), "");
    await update({ library: libraryOf(named("a")) });
    expect(document.body.textContent).toContain("1 video");
    expect(document.body.textContent).not.toContain("video in ");
  });

  it("has no empty heading when files of several folders have no common name", async () => {
    await mount(named("abc"), {
      library: libraryOf(named("abc"), { name: "" }),
      source: { _tag: "Files", paths: named("abc").map((video) => video.path) },
    });
    expect(document.querySelector("h1")).toBeNull();
    expect(grid().getAttribute("aria-label")).toBe("3 videos");
  });

  it("offers another folder, also for files without a common name", async () => {
    const openMore = { newWindow: false, play: null, source: { _tag: "Folder", path: "/more", recursive: true } };
    client.open.mockClear();
    const { update } = await mount(named("abc"));
    await click(buttonOf("Open video folder"));
    expect(client.open).not.toHaveBeenCalled();
    files.selectDirectory.mockResolvedValue("/more");
    await click(buttonOf("Open video folder"));
    await update({
      library: libraryOf(named("abc"), { name: "" }),
      source: { _tag: "Files", paths: named("abc").map((video) => video.path) },
    });
    await click(buttonOf("Open video folder"));
    files.selectDirectory.mockResolvedValue(null);
    expect(client.open.mock.calls).toEqual([[openMore], [openMore]]);
  });

  it("leaves the keys to the tiles when its button for another folder is clicked", async () => {
    await mount(named("abc"));
    const down = new MouseEvent("mousedown", { bubbles: true, cancelable: true });
    await act(async () => buttonOf("Open video folder").dispatchEvent(down));
    // The browser moves the focus unless this is prevented.
    expect(down.defaultPrevented).toBe(true);
  });

  it.each([
    ["linux", "min-[900px]:pe-[132px]", "pl-20"],
    ["win32", "min-[900px]:pe-[132px]", "pl-20"],
    ["darwin", "pl-20", "min-[900px]:pe-[132px]"],
  ])("leaves room for the window buttons of %s", async (platform, room, other) => {
    system.platform = platform;
    await mount(named("abc"));
    const title = one("h1").parentElement;
    const classes = [...(title?.classList ?? []), ...(title?.parentElement?.classList ?? [])];
    expect(classes).toContain(room);
    expect(classes).not.toContain(other);
  });

  it.each([
    ["linux", ["-mt-11"], ["basis-[360px]", "max-[900px]:me-[120px]", "max-[900px]:basis-full"]],
    ["darwin", ["-mt-10"], ["basis-[440px]", "rtl:basis-full"]],
  ])("lies in the row of the window buttons of %s without covering them", async (platform, bar, group) => {
    system.platform = platform;
    await mount(named("abc"));
    const first = one("h1").parentElement;
    const toolbar = first?.parentElement;
    // The window buttons are under its free parts.
    const free = ["pointer-events-none", "*:pointer-events-auto"];
    expect([...(toolbar?.classList ?? [])]).toEqual(expect.arrayContaining([...bar, ...free]));
    // The first group asks for the same room whatever it says, or else the tools would change their row.
    expect([...(first?.classList ?? [])]).toEqual(expect.arrayContaining(group));
    const parts = [...(toolbar?.querySelectorAll("button, input, [title]") ?? [])];
    expect(parts.length).toBeGreaterThan(7);
    expect(parts.filter((part) => !part.closest(".no-drag"))).toEqual([]);
  });

  it("turns the folders inside on and off, but only for a folder", async () => {
    const { calls, update } = await mount(named("abc"));
    expect(buttonOf("Subfolders").getAttribute("aria-pressed")).toBe("true");
    await click(buttonOf("Subfolders"));
    expect(calls).toEqual(["recursive false"]);
    await update({ source: { _tag: "Files", paths: named("abc").map((video) => video.path) } });
    expect(hasButton("Subfolders")).toBe(false);
  });

  it("sorts, changes the size and remembers both", async () => {
    const videos = [
      clip("b", { facts: known(1920, 1080, 1000), mtimeMs: 3 }),
      clip("a", { facts: known(1920, 1080, 3000), mtimeMs: 2 }),
      clip("c", { facts: known(1920, 1080, 2000), mtimeMs: 1 }),
    ];
    const { update } = await mount(videos);
    expect(names()).toEqual(["b", "a", "c"]);
    const sort = async (label: string) => {
      one(`button[title="Sort by"]`).focus();
      await press("Enter");
      await pick(label);
    };
    await sort("Name");
    expect(names()).toEqual(["a", "b", "c"]);
    // One video without a length could still belong to the start.
    await update({
      library: libraryOf(videos.map((video) => (video.name === "b.mp4" ? { ...video, facts: null } : video))),
    });
    await sort("Longest first");
    expect(names()).toEqual([]);
    expect(one('[role="status"]').textContent).toBe("Reading videos: 2 of 3…");
    await update({ library: libraryOf(videos) });
    expect(names()).toEqual(["a", "c", "b"]);

    const { width } = boxOf(tileOf("a"));
    await enter(one<HTMLInputElement>('input[type="range"]'), "300");
    expect(boxOf(tileOf("a")).width).toBeGreaterThan(width);
    expect(JSON.parse(localStorage.getItem(STORED) ?? "null")).toEqual({ sort: "longest", tileWidth: 300 });
    await close();
    await mount(videos);
    expect(names()).toEqual(["a", "c", "b"]);
    expect(one<HTMLInputElement>('input[type="range"]').value).toBe("300");
  });

  it("tells a screen reader how many videos a filter leaves", async () => {
    await mount(named("abc"));
    const told = one("output");
    expect(told.textContent).toBe("");
    await enter(filterField(), "b");
    expect(told.textContent).toBe("1 of 3");
    await enter(filterField(), "xyz");
    expect(told.textContent).toBe("0 of 3");
    await enter(filterField(), " ");
    expect(told.textContent).toBe("");
    expect(one("output")).toBe(told);
  });

  it("starts with its own settings when the stored ones are broken", async () => {
    localStorage.setItem(STORED, "{");
    await mount(named("ab"));
    expect(names()).toEqual(["a", "b"]);
  });

  it("tells what is missing from the list", async () => {
    await mount([], { library: libraryOf(named("abc"), { truncated: true, unreadable: 2 }) });
    expect(document.body.textContent).toContain("These are 3 of its videos.");
    expect(document.body.textContent).toContain("2 folders could not be read");
  });
});

describe("a gallery without tiles", () => {
  const message = () => one('[role="status"]').textContent;

  it("says why", async () => {
    const { update } = await mount([], { library: libraryOf([], { status: "loading" }) });
    expect(message()).toBe("Looking for videos…");
    await update({ library: libraryOf([]) });
    expect(message()).toBe("No videos in this folder or the folders inside it");
    await update({ source: { _tag: "Folder", path: "/clips", recursive: false } });
    expect(message()).toBe("No videos in this folder");
    await update({ source: { _tag: "Files", paths: [pathOf("a")] } });
    expect(message()).toBe("No videos left here");
  });

  it("does not call a folder empty when it passed something over", async () => {
    const { update } = await mount([], { library: libraryOf([], { otherVideos: 3 }) });
    expect(message()).toBe("No videos here that VidBeep can show");
    await update({ library: libraryOf([], { linkedFolders: 1 }) });
    expect(message()).toBe("No videos in this folder or the folders inside it");
    expect(document.body.textContent).toContain("1 linked folder was not searched");
  });

  it("reads a folder again that could not be opened", async () => {
    const refresh = vi.fn();
    await mount([], { library: libraryOf([], { refresh, status: "failed" }) });
    expect(message()).toContain("This folder could not be opened");
    await click(buttonOf("Try again"));
    expect(refresh).toHaveBeenCalledTimes(1);
  });

  it("drops a filter that nothing matches", async () => {
    await mount(named("abc"));
    await enter(filterField(), " xyz ");
    expect(names()).toEqual([]);
    expect(message()).toContain("No video name contains “xyz”");
    await click(buttonOf("Clear the filter"));
    expect(names()).toEqual(["a", "b", "c"]);
    expect(filterField().value).toBe("");
  });
});

describe("the gallery with the list of its window", () => {
  let hooks: { readonly useVideoActions: typeof useVideoActions; readonly useVideoLibrary: typeof useVideoLibrary };
  let actions: VideoActions;
  let library: VideoLibrary;
  let trashDialog: ReturnType<typeof useVideoActions>["trashDialog"];

  const Page = ({ first, source }: { readonly first: string | null; readonly source: LocalVideoSource }) => {
    library = hooks.useVideoLibrary(source, first);
    ({ actions, trashDialog } = hooks.useVideoActions({ library, onTrashed: nothing, source }));
    return createElement(Gallery, {
      actions,
      active: true,
      lastPlayed: null,
      library,
      onPlay: nothing,
      onRecursive: nothing,
      source,
    });
  };
  /** The answers of the client need no time, so everything that follows from them is done before the next task. */
  const settled = () => act(() => new Promise<void>((resolve) => setImmediate(resolve)));
  const folder: LocalVideoSource = { _tag: "Folder", path: "/home/me/clips", recursive: true };
  const open = async (source: LocalVideoSource = folder, first: string | null = null) => {
    const host = document.body.appendChild(document.createElement("div"));
    const root = createRoot(host);
    close = async () => {
      close = async () => undefined;
      await act(async () => root.unmount());
      host.remove();
    };
    await act(async () => root.render(createElement(Page, { first, source })));
    await settled();
  };
  const refresh = async () => {
    await act(async () => library.refresh());
    await settled();
  };
  const file = (name: string, change: Partial<LocalVideo> = {}): LocalVideo => {
    const { facts: _facts, ...video } = clip(name);
    return { ...video, ...change };
  };
  const listed = () => library.videos.map(({ name }) => name.replace(".mp4", "")).join("");
  const waitForever = () => new Promise<never>(nothing);

  beforeAll(async () => {
    hooks = {
      ...(await import("../src/renderer/src/hooks/use-video-actions.js")),
      ...(await import("../src/renderer/src/hooks/use-video-library.js")),
    };
  }, COLD_TRANSFORM_TIMEOUT_MS);

  beforeEach(() => {
    Object.assign(client, makeClient());
    disk = [file("a"), file("b"), file("c")];
  });

  describe("while a folder is being measured", () => {
    /** The newest video is the last one by name and the smallest. */
    const nameOf = (index: number) => `v${String(99 - index).padStart(2, "0")}`;
    /** Two requests run at once. The first one is answered, and the others wait. */
    const answerOnce = () =>
      vi.fn<typeof client.probe>(waitForever).mockImplementationOnce(async (videos) => videos.map(measure));
    const batches = () => client.probe.mock.calls.map(([videos]) => videos.map(({ path }) => path));
    beforeEach(() => {
      disk = Array.from({ length: 100 }, (_, index) => file(nameOf(index), { mtimeMs: 100 - index, size: index + 1 }));
    });

    it("shows videos after the first answer in every order", async () => {
      for (const sort of ["newest", "oldest", "name", "largest"]) {
        client.probe = answerOnce();
        localStorage.setItem(STORED, JSON.stringify({ sort, tileWidth: 100 }));
        await open();
        const isNewest = sort === "newest";
        expect(library.measured, sort).toBe(32);
        expect(names()[0], sort).toBe(isNewest ? "v99" : "v00");
        expect(names().length, sort).toBeGreaterThan(20);
        expect(batches()[1]?.[0], sort).toBe(pathOf(isNewest ? "v67" : "v32"));
        await close();
      }
    });

    it("measures next what a filter shows", async () => {
      const answers: (() => void)[] = [];
      client.probe = vi.fn((videos) => new Promise((resolve) => answers.push(() => resolve(videos.map(measure)))));
      await open();
      await enter(filterField(), "v0");
      expect(names()).toEqual([]);
      answers[0]?.();
      await settled();
      expect(batches()[2]?.slice(0, 11)).toEqual(
        [...Array.from({ length: 10 }, (_, index) => nameOf(90 + index)), nameOf(64)].map(pathOf)
      );
      answers[2]?.();
      await settled();
      expect(names()).toHaveLength(10);
    });

    it("measures the rest also when the folder can not be read again", async () => {
      client.probe = answerOnce();
      await open();
      expect(library.measured).toBe(32);
      client.probe = vi.fn(async (videos) => videos.map(measure));
      client.list.mockRejectedValueOnce(new Error("The disk sleeps."));
      await refresh();
      expect(library).toMatchObject({ measured: 100, status: "ready" });
      expect(batches().flat()).toHaveLength(68);
    });
  });

  describe("with a video that the window was opened for", () => {
    const hidden = file(".hidden");
    const files: LocalVideoSource = { _tag: "Files", paths: [hidden.path] };
    /** A folder leaves out hidden files, but a request that names one finds it. */
    const answer = async (source: LocalVideoSource) => listOf(source._tag === "Files" ? [hidden] : disk);

    it("asks for it when the folder leaves it out", async () => {
      client.list = vi.fn(answer);
      await open(folder, hidden.path);
      expect(client.list.mock.calls).toEqual([[folder], [files]]);
      expect(listed()).toBe(".hiddenabc");
      await wait(PLAYER_START_MS);
      await settled();
      expect(library).toMatchObject({ measured: 4, name: "clips", status: "ready" });
      expect(client.probe.mock.calls[0]?.[0][0]?.path).toBe(hidden.path);
    });

    it("takes the folder as it is when the video is there, or is gone", async () => {
      await open(folder, pathOf("b"));
      expect(client.list.mock.calls).toEqual([[folder]]);
      await close();

      client.list = vi.fn(async (source) => {
        if (source._tag === "Files") throw new Error("There is no such file.");
        return listOf(disk);
      });
      await open(folder, hidden.path);
      expect(client.list.mock.calls).toEqual([[folder], [files]]);
      expect(listed()).toBe("abc");
      expect(library.status).toBe("ready");
    });

    it("forgets a late answer about the video after the folder was read again", async () => {
      let answerLate: () => void = nothing;
      client.list = vi.fn(answer);
      client.list.mockImplementationOnce(answer).mockImplementationOnce(
        (source) =>
          new Promise((resolve) => {
            answerLate = () => resolve(answer(source));
          })
      );
      await open(folder, hidden.path);
      expect(library.status).toBe("loading");
      disk = [file("a")];
      await refresh();
      expect(listed()).toBe(".hiddena");
      answerLate();
      await settled();
      await wait(PLAYER_START_MS);
      await settled();
      expect(library.measured).toBe(2);
      expect(listed()).toBe(".hiddena");
      expect(client.list).toHaveBeenCalledTimes(4);
    });
  });

  it("names the folder also while it is read and when it can not be opened", async () => {
    let fail: () => void = nothing;
    client.list = vi.fn(
      () =>
        new Promise((_resolve, reject) => {
          fail = () => reject(new Error("The disk is gone."));
        })
    );
    await open({ _tag: "Folder", path: "/home/me/holiday", recursive: true });
    expect(library.status).toBe("loading");
    expect(one("h1").textContent).toBe("holiday");
    fail();
    await settled();
    expect(library.status).toBe("failed");
    expect(one("h1").textContent).toBe("holiday");
    expect(one("h1").title).toBe("/home/me/holiday");
    await close();

    client.list = vi.fn(async () => ({ ...listOf(disk), name: "" }));
    await open({ _tag: "Files", paths: disk.map(({ path }) => path) });
    expect(library.name).toBe("");
  });

  it("tells what the search of the folder passed over", async () => {
    client.list = vi.fn(async () => ({ ...listOf(disk), linkedFolders: 2, otherVideos: 1 }));
    await open();
    expect(names()).toEqual(["a", "b", "c"]);
    expect(document.body.textContent).toContain("2 linked folders were not searched");
    expect(document.body.textContent).toContain("1 video of a kind VidBeep does not show");
  });

  it("can move a video to the trash that changed after it was listed", async () => {
    await open();
    disk = disk.map((video) => (video.name === "b.mp4" ? { ...video, mtimeMs: 2, size: 7 } : video));
    const trash = async (name: string) => {
      const video = library.videos.find(({ path }) => path === pathOf(name));
      if (!video) throw new Error(`the video ${name} is missing`);
      let gone: readonly string[] | null = null;
      await act(async () => {
        void actions.trash([video]).then((paths) => {
          gone = paths;
        });
      });
      await act(async () => trashDialog.onConfirm());
      await settled();
      return gone;
    };
    expect(await trash("b")).toEqual([]);
    expect(listed()).toBe("abc");
    expect(await trash("b")).toEqual([pathOf("b")]);
    expect(client.trash.mock.calls.map(([[video]]) => video?.size)).toEqual([1, 7]);
    expect(listed()).toBe("ac");
  });
});
