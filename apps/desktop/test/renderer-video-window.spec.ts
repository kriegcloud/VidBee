// @vitest-environment happy-dom

import { afterEach, beforeAll, beforeEach, describe, expect, it, onTestFinished } from "@effect/vitest";
import { atom, getDefaultStore } from "jotai";
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { toast } from "sonner";
import { vi } from "vitest";
import { showTranscriptChannel, videoWindowHash } from "../src/shared/VideoWindow.model.js";
import type { ReactNode } from "react";
import type { VideoLibrary } from "../src/renderer/src/hooks/use-video-library.js";
import type { GalleryVideo } from "../src/renderer/src/lib/VideoGallery.model.js";
import type { VideoGalleryProps } from "../src/renderer/src/pages/videos/VideoGallery.js";
import type { VideoPlayerViewProps } from "../src/renderer/src/pages/videos/VideoPlayerView.js";
import type {
  LocalVideo,
  LocalVideoFacts,
  LocalVideoList,
  LocalVideoRevision,
  LocalVideoSource,
  LocalVideosTrashed,
} from "../src/shared/LocalVideos.model.js";
import type { VideoWindowOpen } from "../src/shared/VideoWindow.model.js";

// The first import sends the page or the whole layout through the Vite transform.
const COLD_TRANSFORM_TIMEOUT_MS = 60_000;
const nothing = (): void => undefined;

/** Events from the main process, sent by the test. */
const makeEvents = () => {
  type Listener = (...args: ReadonlyArray<unknown>) => void;
  let listeners: { readonly channel: string; readonly listener: Listener }[] = [];
  return {
    channels: () => listeners.map(({ channel }) => channel).sort(),
    emit: (channel: string, ...args: ReadonlyArray<unknown>) =>
      act(async () => {
        for (const entry of listeners) if (entry.channel === channel) entry.listener(...args);
      }),
    on: (channel: string, listener: Listener) => {
      listeners.push({ channel, listener });
      return listener;
    },
    removeListener: (channel: string, listener: Listener) => {
      listeners = listeners.filter((entry) => !(entry.channel === channel && entry.listener === listener));
    },
  };
};
const ipcEvents = makeEvents();
const foundationEvents = makeEvents();

const folder = "/clips";
const pathOf = (name: string): string => `${folder}/${name}.mp4`;
const clip = (name: string, change: Partial<LocalVideo> = {}): LocalVideo => ({
  folder,
  library: null,
  mtimeMs: 1,
  name: `${name}.mp4`,
  path: pathOf(name),
  size: 1,
  ...change,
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
/** The videos of the folder, in the order in which the main process finds them. */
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

/** The main process. Every call is noted and answered at once, unless a test holds its answers. */
const makeClient = () => ({
  addToLibrary: vi.fn(async (_path: string) => ({ downloadId: "new-id" })),
  list: vi.fn(async (_source: LocalVideoSource) => listOf(disk)),
  open: vi.fn(async (_request: VideoWindowOpen) => undefined),
  poster: vi.fn(async (_path: string) => null),
  probe: vi.fn(
    async (videos: ReadonlyArray<LocalVideoRevision>): Promise<ReadonlyArray<LocalVideoFacts>> => videos.map(measure)
  ),
  saveTranscript: vi.fn(async (_request: { downloadId: string; video: LocalVideoRevision }) => "/clips/a (2).txt"),
  showTranscript: vi.fn(async (_downloadId: string) => undefined),
  transcribe: vi.fn(async (_paths: ReadonlyArray<string>) => undefined),
  trash: vi.fn(async (videos: ReadonlyArray<LocalVideoRevision>): Promise<LocalVideosTrashed> => {
    const gone = videos.map(({ path }) => path);
    disk = disk.filter(({ path }) => !gone.includes(path));
    return { failed: [], trashed: gone };
  }),
});
const client = makeClient();
const makeFiles = () => ({
  openFile: vi.fn(async (_path: string) => true),
  openFileLocation: vi.fn(async (_path: string) => true),
  selectDirectory: vi.fn(async (): Promise<string | null> => null),
});
const files = makeFiles();

/** Answers that wait until the test gives them, in any order. */
const hold = <A>() => {
  const waiting: { readonly reject: (error: Error) => void; readonly resolve: (answer: A) => void }[] = [];
  const settle = (index: number, run: (answer: (typeof waiting)[number]) => void) =>
    act(async () => {
      const [answer] = waiting.splice(index, 1);
      if (!answer) throw new Error(`request ${index} is missing`);
      run(answer);
      await everythingDone();
    });
  return {
    ask: () => new Promise<A>((resolve, reject) => waiting.push({ reject, resolve })),
    fail: (index: number, message: string) => settle(index, ({ reject }) => reject(new Error(message))),
    give: (index: number, answer: A) => settle(index, ({ resolve }) => resolve(answer)),
    waiting,
  };
};

const settingsAtom = atom({ theme: "light" });
const settingsLoadedAtom = atom(false);
let storedTheme = "light";
let settingsAnswer: Promise<void> = Promise.resolve();
const loadSettingsAtom = atom(null, async (_get, set) => {
  await settingsAnswer;
  set(settingsAtom, { theme: storedTheme });
  set(settingsLoadedAtom, true);
});

let gallery: VideoGalleryProps | null = null;
/** The gallery itself, for a test that needs what it draws. */
let realGallery: ((props: VideoGalleryProps) => ReactNode) | null = null;
/** An error that the gallery throws while it draws. */
let galleryError: Error | null = null;
let player: VideoPlayerViewProps | null = null;

vi.mock("../src/renderer/src/runtime/LocalVideosClient.entry.js", () => ({ localVideosClient: client }));
vi.mock("../src/renderer/src/lib/ipc.js", () => ({
  ipcEvents,
  ipcServices: { ai: { takeAgentNotificationTarget: async () => null }, fs: files, history: {} },
  publishVisibleIpc: () => nothing,
  visibleLegacyPorts: () => ({}),
}));
vi.mock("../src/renderer/src/lib/foundation.js", () => ({
  foundationClients: { app: { getVersion: async () => "1.0.0" } },
  foundationEvents,
}));
vi.mock("../src/renderer/src/lib/logger.js", () => ({
  logger: { error: nothing, info: nothing, warn: nothing },
}));
vi.mock("../src/renderer/src/store/settings.js", () => ({ loadSettingsAtom, settingsAtom, settingsLoadedAtom }));
vi.mock("../src/renderer/src/pages/videos/VideoGallery.js", () => ({
  VideoGallery: (props: VideoGalleryProps) => {
    if (galleryError) throw galleryError;
    gallery = props;
    return realGallery ? createElement(realGallery, props) : createElement("ul", { "aria-label": "gallery" });
  },
}));
vi.mock("../src/renderer/src/pages/videos/VideoPlayerView.js", () => ({
  VideoPlayerView: (props: VideoPlayerViewProps) => {
    player = props;
    return createElement("section", { "aria-label": "player" });
  },
}));

// The icons of these two come from a build plugin that the tests run without.
vi.mock("@vidbee/ui/components/ui/app-sidebar-icons", () => {
  const icon = { active: () => null, inactive: () => null };
  return { appSidebarIcons: { about: icon, chat: icon, home: icon, settings: icon, subscriptions: icon, tools: icon } };
});
vi.mock("../src/renderer/src/components/ui/title-bar.js", () => ({
  TitleBar: ({ children, className }: { readonly children?: ReactNode; readonly className?: string }) =>
    createElement("header", { className }, children),
}));

let useVideoLibrary: (source: LocalVideoSource, first?: string | null) => VideoLibrary;
let Page: () => ReactNode;

/** The answers above need no time, so everything that follows from them is done before the next task. */
const everythingDone = () =>
  new Promise<void>((resolve) => {
    setImmediate(resolve);
  });
const settled = () => act(everythingDone);
const pass = (milliseconds: number) =>
  act(async () => {
    await vi.advanceTimersByTimeAsync(milliseconds);
    await everythingDone();
  });
/** A window reads its folder again after some seconds, so a slow machine must not move the clock. Promises go on. */
const stopClock = () => {
  vi.useFakeTimers({ toFake: ["Date", "performance", "setTimeout", "clearTimeout"] });
};

/** A notice needs a moment until it is on the screen. */
const expectNotices = (...texts: ReadonlyArray<string>) =>
  vi.waitFor(
    async () => {
      await settled();
      const notices = [...document.querySelectorAll("[data-sonner-toast]")].map((notice) => notice.textContent);
      expect(notices.sort()).toEqual([...texts].sort());
    },
    { interval: 5, timeout: 3000 }
  );

let closers: (() => Promise<void>)[] = [];
const mount = async (element: ReactNode) => {
  const host = document.body.appendChild(document.createElement("div"));
  const root = createRoot(host);
  let open = true;
  const close = async () => {
    if (open) {
      open = false;
      await act(async () => root.unmount());
      host.remove();
    }
  };
  closers.push(close);
  const show = async (next: ReactNode) => {
    await act(async () => root.render(next));
    await settled();
  };
  await show(element);
  return { close, host, show };
};

beforeAll(async () => {
  Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);
  Object.assign(window, {
    api: { getPathForFile: () => null, on: () => nothing, removeListener: nothing, send: nothing },
    electron: {
      ipcRenderer: { invoke: async () => undefined, on: () => ({}), removeListener: nothing },
      process: { platform: "linux" },
    },
  });
  const { default: i18n } = await import("i18next");
  const { initReactI18next } = await import("react-i18next");
  const { default: en } = await import("@vidbee/i18n/locales/en");
  await i18n.use(initReactI18next).init({
    interpolation: { escapeValue: false },
    lng: "en",
    resources: { en: { translation: en } },
  });
  ({ useVideoLibrary } = await import("../src/renderer/src/hooks/use-video-library.js"));
  ({ VideoWindowPage: Page } = await import("../src/renderer/src/pages/videos/VideoWindowPage.js"));
}, COLD_TRANSFORM_TIMEOUT_MS);

beforeEach(() => {
  Object.assign(client, makeClient());
  Object.assign(files, makeFiles());
  disk = [clip("b"), clip("c"), clip("a")];
  storedTheme = "light";
  settingsAnswer = Promise.resolve();
  getDefaultStore().set(settingsLoadedAtom, false);
  gallery = null;
  galleryError = null;
  player = null;
  realGallery = null;
});

afterEach(async () => {
  for (const close of closers) await close();
  closers = [];
  // The next window would show them again.
  toast.dismiss();
  vi.useRealTimers();
  localStorage.clear();
  document.body.replaceChildren();
  expect([...ipcEvents.channels(), ...foundationEvents.channels()]).toEqual([]);
});

const folderSource = (path = folder): LocalVideoSource => ({ _tag: "Folder", path, recursive: true });

describe("the list of a video window", () => {
  beforeEach(stopClock);

  let library: VideoLibrary;
  /** Every state that reached the screen. */
  let shown: VideoLibrary[] = [];
  const Reader = ({ first, source }: { readonly first: string | null; readonly source: LocalVideoSource }) => {
    library = useVideoLibrary(source, first);
    if (shown.at(-1) !== library) shown.push(library);
    return null;
  };
  const read = async (source: LocalVideoSource, first: string | null = null) => {
    shown = [];
    const reader = await mount(createElement(Reader, { first, source }));
    return {
      ...reader,
      read: (next: LocalVideoSource) => reader.show(createElement(Reader, { first: null, source: next })),
    };
  };
  const names = () => library.videos.map((video) => video.name.replace(".mp4", "")).join(" ");
  const measured = () => library.videos.filter((video) => video.facts !== null).map((video) => video.name[0]);
  const videoOf = (name: string): GalleryVideo => {
    const video = library.videos.find((one) => one.path === pathOf(name));
    if (!video) throw new Error(`the video ${name} is missing`);
    return video;
  };
  const probed = () => client.probe.mock.calls.map(([videos]) => videos.map(({ path }) => path));

  it("measures 32 videos per request, two requests at a time, and shows whole batches", async () => {
    disk = Array.from({ length: 100 }, (_, index) => clip(`v${index}`));
    const answers = hold<ReadonlyArray<LocalVideoFacts>>();
    client.probe = vi.fn(answers.ask);
    await read(folderSource());

    expect(library).toMatchObject({ folders: 1, measured: 0, name: "clips", status: "ready" });
    expect(library.videos).toHaveLength(100);
    expect(probed().map((batch) => batch.length)).toEqual([32, 32]);

    const [first = [], second = []] = client.probe.mock.calls.map(([videos]) => videos.map(measure));
    await answers.give(1, second);
    expect(library.videos.filter((video) => video.facts !== null).map(({ path }) => path)).toEqual(probed()[1]);
    expect(library.videos.every((video) => video.facts === null || video.facts.path === video.path)).toBe(true);
    expect(probed()).toHaveLength(3);
    await answers.give(0, first);
    for (const batch of [2, 3]) {
      await answers.give(0, (client.probe.mock.calls[batch]?.[0] ?? []).map(measure));
    }

    expect(probed().flat()).toEqual(disk.map(({ path }) => path));
    expect(shown.map((state) => `${state.status} ${state.measured}`)).toEqual([
      "loading 0",
      "ready 0",
      "ready 32",
      "ready 64",
      "ready 96",
      "ready 100",
    ]);
  });

  it("leaves the disk to a video that starts to play and then measures that video first", async () => {
    disk = Array.from({ length: 40 }, (_, index) => clip(`v${index}`));
    const window = await read(folderSource(), pathOf("v39"));
    expect(library.videos).toHaveLength(40);
    await pass(999);
    expect(probed()).toEqual([]);
    await pass(1);
    expect(probed()[0]?.slice(0, 2)).toEqual([pathOf("v39"), pathOf("v0")]);
    expect(library.measured).toBe(40);

    client.probe.mockClear();
    await window.read(folderSource("/other"));
    expect(probed()).toHaveLength(2);
  });

  it("drops the answers for a folder that is no longer shown", async () => {
    const lists = hold<LocalVideoList>();
    client.list = vi.fn(lists.ask);
    const window = await read(folderSource());
    await window.read(folderSource("/other"));
    await lists.give(0, listOf([clip("old")]));
    expect(library.status).toBe("loading");
    await lists.give(0, listOf([clip("new")]));
    expect(names()).toBe("new");

    client.list = vi.fn(async () => listOf(disk));
    await window.read(folderSource("/third"));
    expect(names()).toBe("b c a");
    await window.read(folderSource("/other"));
    expect(client.list).toHaveBeenCalledTimes(2);
  });

  it("stops measuring when the window closes or shows another folder", async () => {
    disk = Array.from({ length: 100 }, (_, index) => clip(`v${index}`));
    const answers = hold<ReadonlyArray<LocalVideoFacts>>();
    client.probe = vi.fn(answers.ask);
    const window = await read(folderSource());
    disk = [];
    await window.read(folderSource("/empty"));
    await answers.give(0, []);
    expect(library.videos).toEqual([]);
    expect(client.probe).toHaveBeenCalledTimes(2);

    disk = Array.from({ length: 100 }, (_, index) => clip(`w${index}`));
    await window.read(folderSource());
    expect(client.probe).toHaveBeenCalledTimes(4);
    await window.close();
    await answers.give(1, []);
    await answers.give(1, []);
    expect(client.probe).toHaveBeenCalledTimes(4);
  });

  it("keeps unchanged videos as they are when it reads the folder again", async () => {
    disk = [clip("b"), clip("c"), clip("a"), clip("gone")];
    await read(folderSource());
    const [a, b, c] = [videoOf("a"), videoOf("b"), videoOf("c")];

    const answers = hold<ReadonlyArray<LocalVideoFacts>>();
    client.probe = vi.fn(answers.ask);
    disk = [
      clip("d"),
      clip("b", { size: 2 }),
      clip("c", { library: { downloadId: "id", transcript: true } }),
      clip("a"),
    ];
    await act(async () => {
      library.refresh();
      await everythingDone();
    });
    // The changed file keeps its shape, and the new one waits until it has a shape.
    expect(names()).toBe("b c a");
    expect(probed()).toEqual([[pathOf("d"), pathOf("b")]]);
    expect(videoOf("a")).toBe(a);
    expect(videoOf("b")).toEqual({ ...b, size: 2 });
    expect(videoOf("c")).toEqual({ ...c, library: { downloadId: "id", transcript: true } });

    await answers.give(0, [measure(clip("d")), { ...measure(clip("b")), width: 10 }]);
    expect(names()).toBe("d b c a");
    expect(videoOf("b").facts).toMatchObject({ width: 10 });
    expect(videoOf("a")).toBe(a);
    expect(shown.every((state) => state === shown[0] || state.status === "ready")).toBe(true);
  });

  it("still measures a changed video when the list is read again before its answer came", async () => {
    disk = [clip("a"), clip("b")];
    await read(folderSource());
    const answers = hold<ReadonlyArray<LocalVideoFacts>>();
    client.probe = vi.fn(answers.ask);
    const refresh = () =>
      act(async () => {
        library.refresh();
        await everythingDone();
      });
    disk = [clip("a", { size: 2 }), clip("b")];
    await refresh();
    await refresh();
    expect(probed()).toEqual([[pathOf("a")], [pathOf("a")]]);

    // The answer to the read that ended early counts for nothing.
    await answers.give(0, [{ ...measure(clip("a")), width: 10 }]);
    expect(videoOf("a").facts).not.toMatchObject({ width: 10 });
    await answers.give(0, [{ ...measure(clip("a")), width: 20 }]);
    expect(videoOf("a").facts).toMatchObject({ width: 20 });
    await refresh();
    expect(probed()).toHaveLength(2);
  });

  it("keeps the whole list as it is when nothing changed", async () => {
    await read(folderSource());
    const { videos } = library;
    client.probe.mockClear();
    await act(async () => {
      library.refresh();
      await everythingDone();
    });
    expect(client.list).toHaveBeenCalledTimes(2);
    expect(client.probe).not.toHaveBeenCalled();
    expect(library.videos).toBe(videos);
  });

  it("reads again when the window comes back, at most every five seconds and without a loading state", async () => {
    const focus = () =>
      act(async () => {
        window.dispatchEvent(new Event("focus"));
        await everythingDone();
      });
    // A known library, because the window would read the folder again on its own without one.
    disk = [clip("a", { library: { downloadId: "id", transcript: false } }), clip("b")];
    await read(folderSource());
    await pass(4999);
    await focus();
    expect(client.list).toHaveBeenCalledTimes(1);
    await pass(1);
    disk = [clip("a")];
    await focus();
    await focus();
    expect(client.list).toHaveBeenCalledTimes(2);
    expect(names()).toBe("a");
    expect(shown.filter((state) => state.status === "loading")).toHaveLength(1);
  });

  it("reads the folder once more for a library that was not loaded yet", async () => {
    await read(folderSource());
    const [a, b] = [videoOf("a"), videoOf("b")];
    client.probe.mockClear();
    const entry = { downloadId: "id", transcript: true };
    disk = [clip("b"), clip("c"), clip("a", { library: entry })];
    await pass(4999);
    expect(client.list).toHaveBeenCalledTimes(1);
    await pass(1);
    expect(videoOf("a")).toEqual({ ...a, library: entry });
    expect(videoOf("b")).toBe(b);
    expect(shown.filter((state) => state.status === "loading")).toHaveLength(1);
    await pass(60_000);
    expect(client.list).toHaveBeenCalledTimes(2);
    expect(client.probe).not.toHaveBeenCalled();
  });

  it("does not read again for a known library, another folder or a closed window", async () => {
    disk = [clip("a", { library: { downloadId: "id", transcript: false } }), clip("b")];
    const window = await read(folderSource());
    await pass(5000);
    expect(client.list).toHaveBeenCalledTimes(1);

    disk = [clip("a")];
    await window.read(folderSource("/other"));
    await window.read(folderSource("/third"));
    await pass(5000);
    expect(client.list.mock.calls.slice(1).map(([source]) => source)).toEqual(
      ["/other", "/third", "/third"].map(folderSource)
    );

    await window.read(folderSource());
    await window.close();
    await pass(5000);
    expect(client.list).toHaveBeenCalledTimes(5);
  });

  it("says that a folder could not be opened and reads it again on request", async () => {
    const lists = hold<LocalVideoList>();
    client.list = vi.fn(lists.ask);
    await read(folderSource());
    await lists.fail(0, "no access");
    expect(library).toMatchObject({ status: "failed", videos: [] });

    // It stays failed until there is an answer, and only tells that it reads.
    await act(async () => library.refresh());
    expect(library).toMatchObject({ retrying: true, status: "failed" });
    await lists.fail(0, "still no access");
    expect(library).toMatchObject({ retrying: false, status: "failed" });
    await act(async () => library.refresh());
    await lists.give(0, listOf(disk));
    expect(library).toMatchObject({ measured: 3, retrying: false, status: "ready" });

    client.list.mockRejectedValueOnce(new Error("the disk sleeps"));
    await act(async () => {
      library.refresh();
      await everythingDone();
    });
    expect(library).toMatchObject({ status: "ready" });
    expect(names()).toBe("b c a");
  });

  it("shows videos that could not be measured and asks for them again later", async () => {
    client.probe.mockRejectedValueOnce(new Error("the tool is missing"));
    await read(folderSource());
    expect(library.measured).toBe(3);
    expect(videoOf("a").facts).toEqual({ _tag: "Unreadable", path: pathOf("a") });
    await act(async () => {
      library.refresh();
      await everythingDone();
    });
    expect(videoOf("a").facts?._tag).toBe("Known");
  });

  it("tells that a video may not be opened, also when it could not be measured before", async () => {
    client.probe.mockRejectedValueOnce(new Error("the tool is missing"));
    await read(folderSource());
    const denied: LocalVideoFacts = { _tag: "Denied", path: pathOf("a") };
    client.probe = vi.fn(async (videos) => videos.map((one) => (one.path === denied.path ? denied : measure(one))));
    const refresh = () =>
      act(async () => {
        library.refresh();
        await everythingDone();
      });
    await refresh();
    expect(videoOf("a").facts).toEqual(denied);
    const { videos } = library;
    await refresh();
    expect(library.videos).toBe(videos);
  });

  it("measures a video again that did not play, although the file did not change", async () => {
    await read(folderSource());
    const denied: LocalVideoFacts = { _tag: "Denied", path: pathOf("a") };
    client.probe = vi.fn(async () => [denied]);
    await act(async () => {
      library.refresh(pathOf("a"));
      await everythingDone();
    });
    expect(probed()).toEqual([[pathOf("a")]]);
    expect(videoOf("a").facts).toEqual(denied);
    expect(videoOf("b").facts?._tag).toBe("Known");
  });

  it("measures at once when it is asked again while a video starts to play", async () => {
    await read(folderSource(), pathOf("a"));
    expect(probed()).toEqual([]);
    await act(async () => {
      library.refresh();
      await everythingDone();
    });
    expect(probed()[0]?.[0]).toBe(pathOf("a"));
    expect(library.measured).toBe(3);
  });

  it("hands on what the folder holds besides its videos, also when it can not be read again", async () => {
    const left = { linkedFolders: 2, otherVideos: 3 };
    client.list.mockResolvedValueOnce({ ...listOf(disk), ...left });
    await read(folderSource());
    expect(library).toMatchObject({ ...left, status: "ready" });

    client.list.mockRejectedValueOnce(new Error("the disk sleeps"));
    await act(async () => {
      library.refresh();
      await everythingDone();
    });
    expect(client.list).toHaveBeenCalledTimes(2);
    expect(library).toMatchObject({ ...left, status: "ready" });
  });

  it("leaves out a video that did not play when neither it nor its folder is there", async () => {
    await read(folderSource());
    const refresh = (unplayed?: string) =>
      act(async () => {
        library.refresh(unplayed);
        await everythingDone();
      });
    // The folder can not be read, but the video is still there.
    client.list = vi.fn(async (source) => {
      if (source._tag === "Folder") throw new Error("no access");
      return listOf(disk.filter(({ path }) => source.paths.includes(path)));
    });
    await refresh(pathOf("c"));
    expect(names()).toBe("b c a");
    // Now the whole folder has another name.
    disk = [];
    client.list = vi.fn(async () => {
      throw new Error("no such folder");
    });
    await refresh();
    expect(names()).toBe("b c a");
    await refresh(pathOf("c"));
    expect(library.status).toBe("ready");
    expect(names()).toBe("b a");
    expect(client.list).toHaveBeenLastCalledWith({ _tag: "Files", paths: [pathOf("c")] });
  });

  it("empties a list of named files when all of them are gone, and shows them again when they are back", async () => {
    await read({ _tag: "Files", paths: disk.map(({ path }) => path) });
    expect(names()).toBe("b c a");
    const comeBack = () =>
      act(async () => {
        vi.setSystemTime(Date.now() + 6000);
        window.dispatchEvent(new Event("focus"));
        await everythingDone();
      });
    // The main process has no list without a file.
    const there = client.list;
    client.list = vi.fn(async () => {
      throw new Error("None of these files exist any more.");
    });
    await comeBack();
    expect(library).toMatchObject({ status: "ready", videos: [] });
    // Those that only may not be looked at stay.
    client.list = there;
    await comeBack();
    expect(names()).toBe("b c a");
    client.list = vi.fn(async () => {
      throw new Error("None of these files exist any more.");
    });
    client.probe = vi.fn(async (videos) =>
      videos.map(({ path }) => ({ _tag: path === pathOf("c") ? "Denied" : "Unreadable", path }) as const)
    );
    await comeBack();
    expect(names()).toBe("c");
  });

  it("asks in groups when many named files may not be read any more, and keeps all of them", async () => {
    disk = Array.from({ length: 100 }, (_, index) => clip(`n${index}`));
    await read({ _tag: "Files", paths: disk.map(({ path }) => path) });
    expect(library.videos).toHaveLength(100);
    client.list = vi.fn(async () => {
      throw new Error("None of these files exist any more.");
    });
    // A window may have 256 requests under way. One for every file would be too much.
    let running = 0;
    let most = 0;
    client.probe = vi.fn(async (videos) => {
      running += 1;
      most = Math.max(most, running);
      await Promise.resolve();
      running -= 1;
      if (videos.some(({ path }) => path === pathOf("n99"))) throw new Error("no answer");
      return videos.map(({ path }) => ({ _tag: path === pathOf("n1") ? "Unreadable" : "Denied", path }) as const);
    });
    await act(async () => {
      library.refresh();
      await everythingDone();
    });
    expect(most).toBeLessThanOrEqual(2);
    // One is gone. Nothing is known about the group without an answer, so it stays too.
    expect(library.videos).toHaveLength(99);
  });

  it("keeps a video that did not play when only its folder may not be entered", async () => {
    await read(folderSource());
    const fails = (path: string) =>
      act(async () => {
        library.refresh(path);
        await everythingDone();
      });
    client.probe = vi.fn(async (videos) => videos.map(({ path }) => ({ _tag: "Denied", path }) as const));
    // Nobody can look at the files, and the list can not tell that from files that are gone.
    client.list = vi.fn(async () => {
      throw new Error("no access");
    });
    await fails(pathOf("c"));
    expect(names()).toBe("b c a");
    expect(videoOf("c").facts?._tag).toBe("Denied");
    expect(library.gone).toBeNull();

    // The same for a folder inside of the one that is shown, which can still be read.
    client.list = vi.fn(async (source) => {
      if (source._tag === "Files") throw new Error("no access");
      return { ...listOf([clip("b")]), unreadable: 1 };
    });
    await fails(pathOf("a"));
    expect(names()).toBe("a b");
    expect(videoOf("a").facts?._tag).toBe("Denied");
  });

  it("looks for a video that did not play when the folder leaves it out", async () => {
    await read(folderSource());
    let named: ReadonlyArray<LocalVideo> = [];
    client.list = vi.fn(async (source) => {
      if (source._tag === "Folder") return { ...listOf([clip("b")]), truncated: true };
      if (named.length === 0) throw new Error("no such file");
      return listOf(named);
    });
    const goOn = (path?: string) =>
      act(async () => {
        library.refresh(path);
        await everythingDone();
      });
    await goOn();
    expect(library).toMatchObject({ gone: null, truncated: true });
    expect(client.list).toHaveBeenCalledTimes(1);
    // The list was cut off, so only this question tells that the video is gone.
    await goOn(pathOf("c"));
    expect(names()).toBe("b");
    expect(library.gone).toBe(pathOf("c"));
    named = [clip("c", { size: 0 })];
    await goOn(pathOf("c"));
    expect(names()).toBe("c b");
    expect(videoOf("c").size).toBe(0);
    expect(library.gone).toBeNull();
  });

  it("lists a file once when its new name differs only in upper and lower case", async () => {
    // Some disks do not tell the two apart, so the file still answers to its old name.
    await read(folderSource());
    client.list = vi.fn(async (source) =>
      listOf(source._tag === "Files" ? [clip("c")] : [clip("b"), { ...clip("c"), path: pathOf("C") }, clip("a")])
    );
    await act(async () => {
      library.refresh(pathOf("c"));
      await everythingDone();
    });
    expect(names()).toBe("c b a");
    expect(library.gone).toBeNull();
  });

  it("takes videos out at once and ignores an older answer that still has them", async () => {
    await read(folderSource());
    const lists = hold<LocalVideoList>();
    client.list = vi.fn(lists.ask);
    await act(async () => library.refresh());
    await act(async () => library.removed([pathOf("c")]));
    expect(names()).toBe("b a");
    await lists.give(0, listOf(disk));
    expect(names()).toBe("b a");
    await lists.give(0, listOf([clip("b"), clip("a")]));
    expect(names()).toBe("b a");

    await act(async () => library.added(pathOf("a"), { downloadId: "id", transcript: false }));
    expect(videoOf("a").library).toEqual({ downloadId: "id", transcript: false });
    expect(measured()).toEqual(["b", "a"]);
  });
});

describe("the page of a video window", () => {
  beforeEach(stopClock);

  const openPage = async (play: string | null, source = folderSource()) => {
    location.hash = videoWindowHash({ play, source });
    return mount(createElement(Page));
  };
  const goTo = (hash: string) =>
    act(async () => {
      const changed = new Promise((resolve) => window.addEventListener("hashchange", resolve, { once: true }));
      location.hash = hash;
      await changed;
      await everythingDone();
    });
  const galleryOf = (host: HTMLElement) => host.querySelector('[aria-label="gallery"]');
  const isPlaying = (host: HTMLElement) => host.querySelector('[aria-label="player"]') !== null;
  const galleryNow = (): VideoGalleryProps => {
    if (!gallery) throw new Error("the gallery is missing");
    return gallery;
  };
  const playerNow = (): VideoPlayerViewProps => {
    if (!player) throw new Error("the player is missing");
    return player;
  };
  const run = (step: () => unknown) =>
    act(async () => {
      step();
      await everythingDone();
    });
  const buttonOf = (label: string): HTMLButtonElement => {
    const found = [...document.querySelectorAll("button")].find((button) => button.textContent?.trim() === label);
    if (!found) throw new Error(`the button "${label}" is missing`);
    return found;
  };
  const click = (label: string) => run(() => buttonOf(label).click());
  const question = () => document.querySelector('[role="dialog"]')?.textContent ?? null;
  /** What a screen reader reads when the question opens. */
  const questionDetails = () => {
    const ids = document.querySelector('[role="dialog"]')?.getAttribute("aria-describedby") ?? "";
    return document.getElementById(ids)?.textContent ?? null;
  };
  /** Send an event to an element and tell whether it arrives there. */
  const arrives = async (element: Element | null, event: Event) => {
    const listener = vi.fn();
    element?.addEventListener(event.type, listener);
    await run(() => element?.dispatchEvent(event));
    element?.removeEventListener(event.type, listener);
    return listener.mock.calls.length > 0;
  };
  const press = (key: string) => new KeyboardEvent("keydown", { bubbles: true, cancelable: true, key });
  const clickParts = ["pointerdown", "pointerup", "click", "dblclick"];
  /** The second half of a double click: which parts of it arrive at the element, and whether it moves the focus. */
  const secondClick = async (element: Element | null) => {
    const reached: string[] = [];
    let takesFocus: boolean | undefined;
    for (const part of clickParts) {
      const event = new MouseEvent(part, { bubbles: true, cancelable: true });
      if (await arrives(element, event)) reached.push(part);
      if (part === "pointerdown") takesFocus = !event.defaultPrevented;
    }
    return { reached, takesFocus };
  };
  /**
   * Without its beginning the player does not take this for a click, and the space bar has to go on pausing the video,
   * whatever control was under the pointer.
   */
  const stopped = { reached: ["pointerup"], takesFocus: false };
  const taken = { reached: clickParts, takesFocus: true };
  const video = (name: string): GalleryVideo => {
    const found = galleryNow().library.videos.find(({ path }) => path === pathOf(name));
    if (!found) throw new Error(`the video ${name} is missing`);
    return found;
  };

  it("opens a folder on the gallery", async () => {
    const { host } = await openPage(null);
    expect(client.list.mock.calls).toEqual([[folderSource()]]);
    expect(isPlaying(host)).toBe(false);
    expect(galleryNow()).toMatchObject({ active: true, lastPlayed: null, source: folderSource() });
    expect(galleryNow().library.videos.map(({ name }) => name)).toEqual(["b.mp4", "c.mp4", "a.mp4"]);
    expect(document.title).toBe("clips");
  });

  it("plays a file before its folder was read, then steps through the folder by name", async () => {
    const lists = hold<LocalVideoList>();
    client.list = vi.fn(lists.ask);
    disk = [clip("clip 10"), clip("clip 9"), clip("clip 1")];
    const { host } = await openPage(pathOf("clip 9"));
    expect(isPlaying(host)).toBe(true);
    expect(galleryOf(host)).toBeNull();
    expect(playerNow()).toMatchObject({ onBack: null, order: [], path: pathOf("clip 9") });
    expect(document.title).toBe("clip 9.mp4");

    await lists.give(0, listOf(disk));
    expect(playerNow().order).toEqual([pathOf("clip 1"), pathOf("clip 9"), pathOf("clip 10")]);
    await run(() => playerNow().onPlay(pathOf("clip 10")));
    expect(playerNow().path).toBe(pathOf("clip 10"));
    expect(document.title).toBe("clip 10.mp4");
  });

  it("keeps the gallery alive under the player and steps in the order that it showed", async () => {
    const { host } = await openPage(pathOf("a"));
    await run(() => playerNow().onFolder());
    expect(isPlaying(host)).toBe(false);
    expect(galleryNow()).toMatchObject({ active: true, lastPlayed: pathOf("a") });
    expect(document.title).toBe("clips");

    const element = galleryOf(host);
    const order = [pathOf("c"), pathOf("a"), pathOf("b")];
    await run(() => galleryNow().onPlay(pathOf("c"), order));
    expect(playerNow()).toMatchObject({ order, path: pathOf("c") });
    expect(galleryOf(host)).toBe(element);
    expect(galleryNow().active).toBe(false);
    expect(element?.closest("[inert]")?.className).toContain("invisible");

    await run(() => playerNow().onPlay(pathOf("a")));
    await run(() => playerNow().onBack?.());
    expect(isPlaying(host)).toBe(false);
    expect(galleryOf(host)).toBe(element);
    expect(element?.closest("[inert]")).toBeNull();
    expect(galleryNow()).toMatchObject({ active: true, lastPlayed: pathOf("a") });
  });

  it("keeps the second click of a double click on a tile away from the player", async () => {
    const { host } = await openPage(null);
    await run(() => galleryNow().onPlay(pathOf("a"), [pathOf("a")]));
    const surface = host.querySelector('[aria-label="player"]');
    await pass(300);
    expect(await secondClick(surface)).toEqual(stopped);
    await pass(300);
    expect(await secondClick(surface)).toEqual(taken);
    // A step to the next video starts with a button of the player and not with a tile.
    await run(() => playerNow().onPlay(pathOf("b")));
    expect(await secondClick(surface)).toEqual(taken);
  });

  it("still leads to the other videos when the one that plays disappears from the folder", async () => {
    await openPage(pathOf("b"));
    disk = [clip("c"), clip("a")];
    await run(() => playerNow().library.refresh());
    expect(playerNow().library.videos).toHaveLength(2);
    expect(playerNow()).toMatchObject({ order: [pathOf("a"), pathOf("b"), pathOf("c")], path: pathOf("b") });
    // It is gone for good as soon as something else plays.
    await run(() => playerNow().onPlay(pathOf("c")));
    expect(playerNow()).toMatchObject({ order: [pathOf("a"), pathOf("c")], path: pathOf("c") });
  });

  it("keeps the next video when others disappear together with the one that plays", async () => {
    disk = [clip("a"), clip("b"), clip("c"), clip("d"), clip("e")];
    await openPage(pathOf("d"));
    disk = [clip("a"), clip("b"), clip("e")];
    await run(() => playerNow().library.refresh());
    expect(playerNow().order).toEqual([pathOf("a"), pathOf("b"), pathOf("d"), pathOf("e")]);
    // Nothing is left after it, so it is the last one.
    disk = [clip("a"), clip("b")];
    await run(() => playerNow().library.refresh());
    expect(playerNow().order).toEqual([pathOf("a"), pathOf("b"), pathOf("d")]);
    // The one after it comes back, for example from the trash.
    disk = [clip("a"), clip("b"), clip("e")];
    await run(() => playerNow().library.refresh());
    expect(playerNow().order).toEqual([pathOf("a"), pathOf("b"), pathOf("d"), pathOf("e")]);
  });

  it("keeps the place of a video that disappears in the moment of the step to it", async () => {
    disk = [clip("a"), clip("b"), clip("c"), clip("d")];
    await openPage(pathOf("b"));
    disk = [clip("a"), clip("b"), clip("d")];
    // The list without the video and the step to it are drawn together.
    await run(() => {
      playerNow().library.refresh();
      queueMicrotask(() => playerNow().onPlay(pathOf("c")));
    });
    const order = [pathOf("a"), pathOf("b"), pathOf("c"), pathOf("d")];
    expect(playerNow()).toMatchObject({ order, path: pathOf("c") });
    await run(() => playerNow().library.refresh());
    expect(playerNow().order).toEqual(order);
  });

  it("leaves out videos that disappear while one plays from the gallery, and keeps the order of the gallery", async () => {
    disk = [clip("a"), clip("b"), clip("c"), clip("d"), clip("e")];
    await openPage(null);
    // The gallery is filtered: "a" does not match.
    await run(() => galleryNow().onPlay(pathOf("c"), [pathOf("e"), pathOf("d"), pathOf("c"), pathOf("b")]));
    disk = [clip("a"), clip("b"), clip("c"), clip("e"), clip("new")];
    await run(() => playerNow().library.refresh());
    expect(playerNow()).toMatchObject({ order: [pathOf("e"), pathOf("c"), pathOf("b")], path: pathOf("c") });

    // The one that plays keeps its place until something else plays.
    disk = [clip("a"), clip("b"), clip("e")];
    await run(() => playerNow().library.refresh());
    expect(playerNow()).toMatchObject({ order: [pathOf("e"), pathOf("c"), pathOf("b")], path: pathOf("c") });
    disk = [clip("a"), clip("e")];
    await run(() => playerNow().library.refresh());
    expect(playerNow().order).toEqual([pathOf("e"), pathOf("c")]);
    disk = [clip("a"), clip("b"), clip("e")];
    await run(() => playerNow().library.refresh());
    expect(playerNow().order).toEqual([pathOf("e"), pathOf("c"), pathOf("b")]);
    await run(() => playerNow().onPlay(pathOf("b")));
    expect(playerNow()).toMatchObject({ order: [pathOf("e"), pathOf("b")], path: pathOf("b") });
  });

  it("starts over when the window gets another request", async () => {
    const { host } = await openPage(null);
    await run(() => galleryNow().onRecursive(false));
    expect(client.list).toHaveBeenLastCalledWith({ ...folderSource(), recursive: false });
    await run(() => galleryNow().onPlay(pathOf("c"), [pathOf("c")]));
    const element = galleryOf(host);

    await goTo(videoWindowHash({ play: null, source: folderSource("/other") }));
    expect(client.list).toHaveBeenLastCalledWith(folderSource("/other"));
    expect(isPlaying(host)).toBe(false);
    expect(galleryOf(host)).not.toBe(element);
    expect(galleryNow()).toMatchObject({ lastPlayed: null, source: folderSource("/other") });

    await goTo(videoWindowHash({ play: pathOf("b"), source: folderSource() }));
    expect(playerNow()).toMatchObject({ onBack: null, path: pathOf("b") });
    expect(playerNow().order).toEqual([pathOf("a"), pathOf("b"), pathOf("c")]);
  });

  it("shows a failed state for a damaged address and recovers with a good one", async () => {
    location.hash = "/videos?request=%7B";
    const { host } = await mount(createElement(Page));
    expect(host.querySelector('[role="alert"]')?.textContent).toBe("This folder could not be opened");
    expect(client.list).not.toHaveBeenCalled();
    expect(document.title).toBeTruthy();
    files.selectDirectory.mockResolvedValueOnce("/more");
    await click("Open video folder");
    expect(client.open.mock.calls).toEqual([[{ newWindow: false, play: null, source: folderSource("/more") }]]);
    await goTo(videoWindowHash({ play: null, source: folderSource() }));
    expect(host.querySelector('[role="alert"]')).toBeNull();
    expect(galleryOf(host)).not.toBeNull();
  });

  it(
    "keeps the focus on the button that reads a failed folder again",
    async () => {
      ({ VideoGallery: realGallery } = await vi.importActual<{
        readonly VideoGallery: (props: VideoGalleryProps) => ReactNode;
      }>("../src/renderer/src/pages/videos/VideoGallery.js"));
      const lists = hold<LocalVideoList>();
      client.list = vi.fn(lists.ask);
      await openPage(null);
      await lists.fail(0, "no access");
      const retry = buttonOf("Try again");
      await run(() => retry.focus());
      await run(() => retry.click());
      // The browser takes the focus away from a button that goes away or is disabled.
      expect(document.activeElement).toBe(retry);
      expect([retry.disabled, retry.getAttribute("aria-disabled")]).toEqual([false, "true"]);
      await run(() => retry.click());
      expect(client.list).toHaveBeenCalledTimes(2);

      await lists.fail(0, "still no access");
      expect(document.activeElement).toBe(retry);
      await run(() => retry.click());
      expect(client.list).toHaveBeenCalledTimes(3);
    },
    COLD_TRANSFORM_TIMEOUT_MS
  );

  it("has the bar of the window in both views, before the view that puts its own bar into it", async () => {
    const { host } = await openPage(null);
    const header = () => host.querySelector("header");
    /** Chromium reads the document in order, so only a later view can take its buttons out of what moves the window. */
    const isBefore = (view: Element | null) =>
      view !== null && ((header()?.compareDocumentPosition(view) ?? 0) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0;
    expect(header()?.classList.contains("dark")).toBe(false);
    expect(isBefore(galleryOf(host))).toBe(true);
    await run(() => galleryNow().onPlay(pathOf("a"), [pathOf("a")]));
    expect(header()?.classList.contains("dark")).toBe(true);
    expect(isBefore(host.querySelector('[aria-label="player"]'))).toBe(true);
  });

  it("keeps the bar of the window above the report of an error", async () => {
    // React reports the error of the page as well.
    const reported = vi.spyOn(console, "error").mockImplementation(nothing);
    galleryError = new Error("the gallery is broken");
    const { host } = await openPage(null);
    reported.mockRestore();
    expect(host.textContent).toContain("the gallery is broken");
    expect(host.querySelector("header")).not.toBeNull();
    expect(buttonOf("Reload App")).toBeDefined();
  });

  it("starts nothing of the main window", async () => {
    await openPage(null);
    expect(foundationEvents.channels()).toEqual(["settings:changed"]);
    expect(ipcEvents.channels()).toEqual([]);
  });

  it("follows the theme of the settings and leaves the stored one alone until they are known", async () => {
    localStorage.setItem("theme", "dark");
    const settings = hold<void>();
    settingsAnswer = settings.ask();
    await openPage(null);
    const isDark = () => document.documentElement.classList.contains("dark");
    expect([localStorage.getItem("theme"), isDark()]).toEqual(["dark", true]);
    await settings.give(0, undefined);
    expect([localStorage.getItem("theme"), isDark()]).toEqual(["light", false]);

    storedTheme = "dark";
    await foundationEvents.emit("settings:changed");
    await settled();
    expect(isDark()).toBe(true);
  });

  describe("the trash", () => {
    /** Ask from the player or the gallery, and note the answer. */
    const ask = async (names: ReadonlyArray<string>) => {
      const answers: (readonly string[])[] = [];
      const videos = names.map(video);
      await run(() =>
        galleryNow()
          .actions.trash(videos)
          .then((gone) => answers.push(gone))
      );
      return answers;
    };

    it("asks first and does nothing after Cancel", async () => {
      disk = [clip("a", { library: { downloadId: "id", transcript: true } }), clip("b"), clip("c")];
      await openPage(null);
      const answers = await ask(["a", "b"]);
      expect(question()).toContain("Move 2 videos to the trash?");
      expect(questionDetails()).toContain("1 video here is in VidBeep.");

      // A key that repeats asks only once.
      expect(await ask(["c"])).toEqual([[]]);
      expect(question()).toContain("Move 2 videos to the trash?");

      await click("Cancel");
      expect(answers).toEqual([[]]);
      expect(client.trash).not.toHaveBeenCalled();
      expect(galleryNow().library.videos).toHaveLength(3);

      await ask(["b"]);
      expect(question()).toContain("Move this video to the trash?");
      expect(question()).toContain("b.mp4");
      expect(question()).not.toContain("is in VidBeep");
    });

    it("keeps the second click or Enter on the question away from the gallery below it", async () => {
      const { host } = await openPage(null);
      const tile = galleryOf(host);
      await ask(["a"]);
      await click("Cancel");
      await pass(300);
      expect(await secondClick(tile)).toEqual(stopped);
      expect(await arrives(tile, press("Enter"))).toBe(false);
      // The way to another tile stays free.
      expect(await arrives(tile, press("ArrowDown"))).toBe(true);
      await pass(300);
      expect(await secondClick(tile)).toEqual(taken);
      expect(await arrives(tile, press("Enter"))).toBe(true);
    });

    it("keeps the second click on the question away from the video that plays next", async () => {
      const { host } = await openPage(null);
      await run(() => galleryNow().onPlay(pathOf("a"), [pathOf("a"), pathOf("b")]));
      // The click that opened the video is long over.
      await pass(1000);
      await ask(["a"]);
      await click("Move to trash");
      expect(playerNow().path).toBe(pathOf("b"));
      const surface = host.querySelector('[aria-label="player"]');
      await pass(300);
      expect(await secondClick(surface)).toEqual(stopped);
      await pass(300);
      expect(await secondClick(surface)).toEqual(taken);
    });

    it.each([
      { answer: "Cancel", requests: 0 },
      { answer: "Move to trash", requests: 1 },
    ])("moves nothing for a click that comes after $answer while the question fades out", async (one) => {
      // happy-dom has no animations. This one lasts until the window closes.
      const fading = { finished: new Promise(nothing) } as Animation;
      const animations = vi.spyOn(Element.prototype, "getAnimations").mockReturnValue([fading]);
      onTestFinished(() => animations.mockRestore());
      await openPage(null);
      const answers = await ask(["a"]);
      const confirm = buttonOf("Move to trash");
      // A press that is not prevented moves the focus to the button.
      const movesFocus = () =>
        confirm.dispatchEvent(new MouseEvent("mousedown", { bubbles: true, cancelable: true, detail: 2 }));
      expect(movesFocus()).toBe(true);
      await click(one.answer);
      expect(answers).toHaveLength(1);
      expect(confirm.isConnected).toBe(true);
      expect(movesFocus()).toBe(false);
      await run(() => confirm.click());
      expect(client.trash).toHaveBeenCalledTimes(one.requests);
    });

    it("gives the focus back to the gallery, but not to a button of the player", async () => {
      const { host } = await openPage(null);
      const focusOn = (label: string, tabIndex: number) =>
        run(() => {
          const element = host.querySelector<HTMLElement>(`[aria-label="${label}"]`);
          if (!element) throw new Error(`the ${label} is missing`);
          element.tabIndex = tabIndex;
          element.append(document.createElement("button"));
          element.focus();
        });
      const cancel = async () => {
        await click("Cancel");
        await vi.waitFor(() => expect(question()).toBeNull());
        await settled();
      };
      await focusOn("gallery", 0);
      await ask(["a"]);
      expect(document.activeElement).not.toBe(galleryOf(host));
      await cancel();
      expect(document.activeElement).toBe(galleryOf(host));

      await run(() => galleryNow().onPlay(pathOf("a"), [pathOf("a")]));
      await focusOn("player", -1);
      await ask(["a"]);
      await cancel();
      // Nothing has it, which is where the player takes it from.
      expect(document.activeElement).toBe(document.body);
    });

    it("takes the videos out of the list before it answers", async () => {
      await openPage(null);
      const videos = [video("a"), video("c")];
      const left: number[] = [];
      await run(() =>
        galleryNow()
          .actions.trash(videos)
          .then(() => left.push(galleryNow().library.videos.length))
      );
      await click("Move to trash");
      expect(client.trash.mock.calls).toEqual([[videos.map(({ mtimeMs, path, size }) => ({ mtimeMs, path, size }))]]);
      expect(left).toEqual([1]);
      await expectNotices("2 videos moved to the trash");
      await settled();
      expect(question()).toBeNull();
    });

    it("tells what stayed and why", async () => {
      disk = [clip("a"), clip("b"), clip("c"), clip("d")];
      await openPage(null);
      client.trash = vi.fn(async () => ({
        failed: [
          { path: pathOf("b"), reason: "changed" as const },
          { path: pathOf("c"), reason: "refused" as const },
          { path: pathOf("d"), reason: "missing" as const },
        ],
        trashed: [pathOf("a")],
      }));
      disk = [clip("b", { size: 2 }), clip("c")];
      const answers = await ask(["a", "b", "c", "d"]);
      await click("Move to trash");
      expect(answers).toEqual([[pathOf("a"), pathOf("d")]]);
      expect(galleryNow().library.videos.map(({ name }) => name)).toEqual(["b.mp4", "c.mp4"]);
      await expectNotices(
        "1 video changed after it was listed, so it was kept",
        "1 video could not be moved to the trash",
        "1 video moved to the trash"
      );
    });

    it("counts the videos that are gone already", async () => {
      await openPage(null);
      client.trash = vi.fn(async (videos: ReadonlyArray<LocalVideoRevision>) => ({
        failed: videos.map(({ path }) => ({ path, reason: "missing" as const })),
        trashed: [],
      }));
      disk = [clip("c")];
      const answers = await ask(["a", "b"]);
      await click("Move to trash");
      expect(answers).toEqual([[pathOf("a"), pathOf("b")]]);
      expect(galleryNow().library.videos.map(({ name }) => name)).toEqual(["c.mp4"]);
      await expectNotices("2 videos are no longer there");
    });

    it("keeps every video when the request fails", async () => {
      await openPage(null);
      client.trash.mockRejectedValueOnce(new Error("the connection is gone"));
      const answers = await ask(["a", "b"]);
      await click("Move to trash");
      expect(answers).toEqual([[]]);
      expect(galleryNow().library.videos).toHaveLength(3);
      await expectNotices("2 videos could not be moved to the trash");
    });

    it("sends a large selection in parts that the main process accepts", async () => {
      disk = Array.from({ length: 1001 }, (_, index) => clip(`v${index}`));
      await openPage(null);
      await run(() => void galleryNow().actions.trash(galleryNow().library.videos));
      await click("Move to trash");
      expect(client.trash.mock.calls.map(([part]) => part.length)).toEqual([1000, 1]);
      await expectNotices("1001 videos moved to the trash");
    });

    it("plays the next video, then the one before, and ends in the gallery", async () => {
      const { host } = await openPage(null);
      const order = [pathOf("a"), pathOf("b"), pathOf("c")];
      await run(() => galleryNow().onPlay(pathOf("b"), order));
      const trashPlaying = async () => {
        await ask([playerNow().path.slice(folder.length + 1, -4)]);
        await click("Move to trash");
      };
      await trashPlaying();
      expect(playerNow()).toMatchObject({ order: [pathOf("a"), pathOf("c")], path: pathOf("c") });
      await trashPlaying();
      expect(playerNow()).toMatchObject({ order: [pathOf("a")], path: pathOf("a") });
      await trashPlaying();
      expect(isPlaying(host)).toBe(false);
      expect(galleryNow()).toMatchObject({ active: true, lastPlayed: null });
      expect(galleryNow().library.videos).toEqual([]);
    });

    it("also goes on by name in a window that was opened for a file", async () => {
      const { host } = await openPage(pathOf("b"));
      const [playing] = playerNow().library.videos;
      expect(playing?.path).toBe(pathOf("b"));
      await run(() => void playerNow().actions.trash(playing ? [playing] : []));
      await click("Move to trash");
      expect(playerNow()).toMatchObject({ order: [pathOf("a"), pathOf("c")], path: pathOf("c") });
      expect(galleryOf(host)).toBeNull();
    });
  });

  describe("the other actions", () => {
    it("adds a video to the library and marks it in the list", async () => {
      const lists = hold<LocalVideoList>();
      await openPage(null);
      client.list = vi.fn(lists.ask);
      await run(() => galleryNow().actions.addToLibrary(video("a")));
      expect(client.addToLibrary.mock.calls).toEqual([[pathOf("a")]]);
      expect(video("a").library).toEqual({ downloadId: "new-id", transcript: false });
      await expectNotices("Added to VidBeep");
    });

    it("saves an existing transcript and reveals the returned numbered copy without starting a job", async () => {
      disk = [clip("a", { library: { downloadId: "id", transcript: true } })];
      await openPage(null);
      const one = video("a");
      expect(client.saveTranscript).not.toHaveBeenCalled();
      await run(() => galleryNow().actions.saveTranscript(one));
      expect(client.saveTranscript.mock.calls).toEqual([
        [{ downloadId: "id", video: { path: one.path, size: one.size, mtimeMs: one.mtimeMs } }],
      ]);
      expect(client.transcribe).not.toHaveBeenCalled();
      await expectNotices("Transcript file ready/clips/a (2).txtShow in folder");
      const reveal = document.querySelector<HTMLButtonElement>("[data-sonner-toast] [data-action]");
      if (!reveal) throw new Error("Missing reveal action");
      await run(() => reveal.click());
      expect(files.openFileLocation.mock.calls).toEqual([["/clips/a (2).txt"]]);
    });

    it("uses the files, the main window and the clipboard as asked", async () => {
      const writeText = vi.spyOn(navigator.clipboard, "writeText").mockResolvedValue(undefined);
      disk = [clip("a", { library: { downloadId: "id", transcript: true } }), clip("b")];
      await openPage(null);
      const { actions } = galleryNow();
      await run(() => {
        actions.copyPath(video("a"));
        actions.openDefault(video("a"));
        actions.showInFolder(video("b"));
        actions.openTranscript(video("a"));
        actions.transcribe([video("b"), video("a")]);
      });
      expect(writeText.mock.calls).toEqual([[pathOf("a")]]);
      expect(files.openFile.mock.calls).toEqual([[pathOf("a")]]);
      expect(files.openFileLocation.mock.calls).toEqual([[pathOf("b")]]);
      expect(client.showTranscript.mock.calls).toEqual([["id"]]);
      expect(client.transcribe.mock.calls).toEqual([[[pathOf("b"), pathOf("a")]]]);
      await expectNotices("Path copied");
    });

    it("opens a new window on the folder as it is shown now", async () => {
      await openPage(null);
      await run(() => galleryNow().onRecursive(false));
      await run(() => galleryNow().actions.playInNewWindow(video("c")));
      expect(client.open.mock.calls).toEqual([
        [{ newWindow: true, play: pathOf("c"), source: { ...folderSource(), recursive: false } }],
      ]);
    });

    it("shows its messages in full screen, which covers everything outside of its element", async () => {
      const { host } = await openPage(pathOf("a"));
      const surface = host.querySelector('[aria-label="player"]');
      let fullscreen: Element | null = null;
      Object.defineProperty(document, "fullscreenElement", { configurable: true, get: () => fullscreen });
      const change = (element: Element | null) =>
        run(() => {
          fullscreen = element;
          document.dispatchEvent(new Event("fullscreenchange"));
        });
      const notice = () => document.querySelector("[data-sonner-toast]");
      await change(surface);
      const [first] = playerNow().library.videos;
      await run(() => first && playerNow().actions.addToLibrary(first));
      await expectNotices("Added to VidBeep");
      expect(surface?.contains(notice())).toBe(true);
      // The player takes no click from there. It would pause the video.
      expect(notice()?.closest("[data-interactive]")).not.toBeNull();
      // A press that is not prevented moves the focus, and with it the keys, to the message.
      const down = new MouseEvent("mousedown", { bubbles: true, cancelable: true });
      await run(() => notice()?.dispatchEvent(down));
      expect(down.defaultPrevented).toBe(true);

      // The message is still there after full screen, and only once.
      await change(null);
      await expectNotices("Added to VidBeep");
      expect(surface?.contains(notice())).toBe(false);
      Reflect.deleteProperty(document, "fullscreenElement");
    });

    it("reports every failure", async () => {
      vi.spyOn(navigator.clipboard, "writeText").mockRejectedValue(new Error("no"));
      const refuse = async () => Promise.reject(new Error("no"));
      client.addToLibrary = vi.fn(refuse);
      client.open = vi.fn(refuse);
      client.showTranscript = vi.fn(refuse);
      client.transcribe = vi.fn(refuse);
      disk = [clip("a", { library: { downloadId: "id", transcript: true } })];
      await openPage(null);
      files.openFile.mockResolvedValue(false);
      files.openFileLocation.mockRejectedValue(new Error("no"));
      const { actions } = galleryNow();
      const steps: ReadonlyArray<readonly [string, (one: GalleryVideo) => void]> = [
        ["This video could not be added to VidBeep", actions.addToLibrary],
        ["The path could not be copied", actions.copyPath],
        ["Failed to open file", actions.openDefault],
        ["Something went wrong", actions.openTranscript],
        ["The video window could not be opened", actions.playInNewWindow],
        ["Failed to open folder", actions.showInFolder],
        ["The transcription could not be started", (one) => actions.transcribe([one])],
      ];
      for (const [text, step] of steps) {
        await run(() => step(video("a")));
        await expectNotices(text);
        toast.dismiss();
        await expectNotices();
      }
    });
  });
});

describe("the main window", () => {
  const stub = (name: string) => ({ [name]: () => null });
  const layoutStubs = {
    "components/download/CookiesSetupDialog": stub("CookiesSetupDialog"),
    "components/transcript/TranscriptPlaybackBar": stub("TranscriptPlaybackBar"),
    "components/transcript/TranscriptPlaybackHost": stub("TranscriptPlaybackHost"),
    "components/whats-new/WhatsNewDialog": stub("WhatsNewHost"),
    "composition/TranscriptModelsBanner": stub("TranscriptModelsBanner"),
    "hooks/renderer-download-clients": { bindRendererDownloadClients: () => nothing },
    "hooks/use-agent-task-events": stub("useAgentTaskEvents"),
    "hooks/use-app-icon-playback-menu": stub("useAppIconPlaybackMenu"),
    "hooks/use-download-events": stub("useDownloadEvents"),
    "hooks/use-history-sync": stub("useHistorySync"),
    "hooks/use-import-local-media": { useImportLocalMedia: () => ({ applyImportResult: nothing }) },
    "lib/map-queue-client": stub("useStartNoticeUpdates"),
    "lib/settings-navigation": { continueDesktopSignIn: nothing, openSettingsTab: nothing },
    "pages/parties/PartyLinkHost": stub("PartyLinkHost"),
    "runtime/TranscriptBinding.entry": { makeTranscriptBinding: async () => undefined },
    "store/agent-tasks": { agentApprovalPendingAtom: atom(false) },
    "store/download-notices": { homeAttentionAtom: atom(false) },
  };

  const openMainWindow = async () => {
    for (const [name, module] of Object.entries(layoutStubs)) {
      vi.doMock(`../src/renderer/src/${name}.js`, () => module);
    }
    vi.doMock("../src/renderer/src/legacy/RendererBinding.entry.js", () => ({
      getVisibleRendererDocument: () => visibleDocument,
      makeVisibleRendererBinding: async () => ({
        acquireVisibleBinding: () => ({ ready: Promise.resolve(), release: nothing }),
        downloadsReady: async () => undefined,
        events: {},
        loadSubscriptions: async () => undefined,
        makeSuppliers: () => ({ facade: { fs: files }, hookClients: {} }),
        onDeparture: async () => undefined,
      }),
    }));
    const { AppLayout } = await import("../src/renderer/src/app-layout.js");
    const { createMemoryHistory, createRootRouteWithContext, createRoute, createRouter, RouterProvider } = await import(
      "@tanstack/react-router"
    );
    const root = createRootRouteWithContext<{ readonly platform: string }>()({ component: AppLayout });
    const pages = ["/", "/downloads/$downloadId/transcript"].map((path) =>
      createRoute({ component: () => null, getParentRoute: () => root, path })
    );
    const router = createRouter({
      context: { platform: "linux" },
      history: createMemoryHistory({ initialEntries: ["/"] }),
      routeTree: root.addChildren(pages),
    });
    const main = await mount(createElement(RouterProvider, { router }));
    return { ...main, pathname: () => router.state.location.pathname };
  };
  const visibleDocument = {};

  it(
    "opens a video folder from the sidebar, which is an action and never the current page",
    async () => {
      const { host, pathname } = await openMainWindow();
      const entry = host.querySelector<HTMLButtonElement>('button[aria-label="Open video folder"]');
      if (!entry) throw new Error("the sidebar entry is missing");
      const click = () =>
        act(async () => {
          entry.click();
          await everythingDone();
        });

      await click();
      expect(files.selectDirectory).toHaveBeenCalledTimes(1);
      expect(client.open).not.toHaveBeenCalled();

      const look = entry.className;
      files.selectDirectory.mockResolvedValue("/holiday");
      await click();
      expect(client.open.mock.calls).toEqual([[{ newWindow: false, play: null, source: folderSource("/holiday") }]]);
      expect([pathname(), entry.className, entry.getAttribute("aria-current")]).toEqual(["/", look, null]);

      client.open.mockRejectedValueOnce(new Error("no window"));
      await click();
      await expectNotices("The video window could not be opened");
    },
    COLD_TRANSFORM_TIMEOUT_MS
  );

  it(
    "shows the transcript that a video window asks for",
    async () => {
      const main = await openMainWindow();
      await ipcEvents.emit(showTranscriptChannel, { downloadId: "not an id" });
      await settled();
      expect(main.pathname()).toBe("/");
      await ipcEvents.emit(showTranscriptChannel, "id 1");
      await settled();
      expect(main.pathname()).toBe("/downloads/id 1/transcript");
      await main.close();
      expect(ipcEvents.channels()).toEqual([]);
    },
    COLD_TRANSFORM_TIMEOUT_MS
  );
});

describe("the document", () => {
  /** Run the entry of the renderer and tell which page it shows. */
  const start = async (hash: string): Promise<string> => {
    vi.resetModules();
    const release = vi.fn();
    const page = (name: string, exported: string) => () => ({ [exported]: () => createElement("main", null, name) });
    vi.doMock("@vitejs/plugin-react/preamble", () => ({}));
    vi.doMock("../src/renderer/src/i18n/index.js", () => ({ default: { t: (key: string) => key } }));
    vi.doMock("../src/renderer/src/legacy/document.js", () => ({
      getDesktopDocument: () => ({ runtime: {} }),
      releaseDesktopDocument: release,
    }));
    vi.doMock("../src/renderer/src/runtime/DesktopAtomProvider.js", () => ({
      DesktopAtomProvider: ({ children }: { readonly children: ReactNode }) => children,
    }));
    vi.doMock("../src/renderer/src/App.js", page("main window", "default"));
    vi.doMock("../src/renderer/src/pages/ShareCapture.js", page("share picture", "ShareCapturePage"));
    vi.doMock("../src/renderer/src/pages/videos/VideoWindowPage.js", page("video window", "VideoWindowPage"));
    location.hash = hash;
    const host = document.body.appendChild(document.createElement("div"));
    host.id = "root";
    await act(async () => {
      await import("../src/renderer/src/main.js");
      await everythingDone();
    });
    await vi.waitFor(async () => {
      await settled();
      expect(host.textContent).not.toBe("");
    });
    const text = host.textContent ?? "";
    host.remove();
    return text;
  };

  it(
    "shows the page of its address",
    async () => {
      expect(await start(videoWindowHash({ play: null, source: folderSource() }))).toBe("video window");
      expect(await start("/videos")).toBe("video window");
      expect(await start("/")).toBe("main window");
    },
    COLD_TRANSFORM_TIMEOUT_MS
  );
});
