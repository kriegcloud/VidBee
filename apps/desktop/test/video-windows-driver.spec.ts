import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, assert, beforeEach, describe, it } from "@effect/vitest";
import * as A from "effect/Array";
import * as Effect from "effect/Effect";
import { vi } from "vitest";
import { WINDOW_MAXIMIZED_CHANNEL, WINDOW_UNMAXIMIZED_CHANNEL } from "../src/shared/constants.js";
import { videoWindowHash } from "../src/shared/VideoWindow.model.js";
import type { BrowserWindow, BrowserWindowConstructorOptions } from "electron";
import type { VideoWindowOpen } from "../src/shared/VideoWindow.model.js";

interface FakeContents {
  crashed: boolean;
  readonly emit: (event: string, ...args: ReadonlyArray<unknown>) => boolean;
  readonly openUrl: (url: string) => unknown;
  /** Settle the load that was asked for last. */
  readonly settle: (error?: Error) => Promise<void>;
  url: string;
}
interface FakeWindow {
  readonly close: () => void;
  readonly emit: (event: string, ...args: ReadonlyArray<unknown>) => boolean;
  readonly id: number;
  maximized: boolean;
  minimized: boolean;
  readonly options: BrowserWindowConstructorOptions;
  readonly setBounds: (bounds: Partial<{ height: number; width: number; x: number; y: number }>) => void;
  visible: boolean;
  readonly webContents: FakeContents;
}

const host = vi.hoisted(() => {
  const external: Array<string> = [];
  /** What the driver asked of the windows and of the application, in order. */
  const log: Array<string> = [];
  const windows: Array<FakeWindow> = [];
  return { created: 0, external, log, profile: "", windows, workArea: { x: 0, y: 0, width: 2000, height: 1500 } };
});

vi.mock("electron", async () => {
  const { EventEmitter } = await import("node:events");
  class Contents extends EventEmitter {
    crashed = false;
    url = "";
    private opener: (details: { url: string }) => unknown = () => undefined;
    private pending = Promise.withResolvers<void>();
    constructor(readonly id: number) {
      super();
    }
    loadURL(url: string) {
      host.log.push(`load ${this.id} ${url}`);
      this.url = url;
      this.crashed = false;
      this.pending = Promise.withResolvers();
      return this.pending.promise;
    }
    reload() {
      host.log.push(`reload ${this.id}`);
    }
    async settle(error?: Error) {
      const { promise, reject, resolve } = this.pending;
      if (error) reject(error);
      else resolve();
      await promise.catch(() => undefined);
      await Promise.resolve();
    }
    send(channel: string) {
      host.log.push(`send ${this.id} ${channel}`);
    }
    setWindowOpenHandler(opener: (details: { url: string }) => unknown) {
      this.opener = opener;
    }
    readonly openUrl = (url: string) => this.opener({ url });
    getURL() {
      return this.url;
    }
    isCrashed() {
      return this.crashed;
    }
    destroyed = false;
    isDestroyed() {
      return this.destroyed;
    }
  }
  class Window extends EventEmitter {
    static getAllWindows() {
      return host.windows;
    }
    readonly id = ++host.created;
    readonly webContents = new Contents(this.id);
    maximized = false;
    minimized = false;
    visible = false;
    private destroyed = false;
    private bounds: { height: number; width: number; x: number; y: number };
    constructor(readonly options: BrowserWindowConstructorOptions) {
      super();
      const { height = 600, width = 800, x = 100, y = 50 } = options;
      this.bounds = { height, width, x, y };
      host.log.push(`create ${this.id}`);
      host.windows.push(this);
    }
    loadURL(url: string) {
      return this.webContents.loadURL(url);
    }
    show() {
      host.log.push(`show ${this.id}`);
      this.visible = true;
      this.emit("show");
    }
    maximize() {
      this.maximized = true;
      this.emit("maximize");
    }
    setBounds(bounds: Partial<{ height: number; width: number; x: number; y: number }>) {
      this.bounds = { ...this.bounds, ...bounds };
      this.emit("resize");
    }
    getNormalBounds() {
      return this.bounds;
    }
    isMaximized() {
      return this.maximized;
    }
    isMinimized() {
      return this.minimized;
    }
    isFullScreen() {
      return false;
    }
    isDestroyed() {
      return this.destroyed;
    }
    close() {
      let prevented = false;
      this.emit("close", {
        preventDefault: () => {
          prevented = true;
        },
      });
      if (prevented) return;
      this.destroyed = true;
      host.windows.splice(host.windows.indexOf(this), 1);
      this.emit("closed");
    }
  }
  return {
    app: { getPath: () => host.profile },
    BrowserWindow: Window,
    clipboard: {},
    ipcMain: { on: vi.fn() },
    nativeImage: {},
    screen: { getDisplayMatching: () => ({ workArea: host.workArea }) },
    shell: { openExternal: async (url: string) => host.external.push(url) },
  };
});
vi.mock("../src/main/logging/ElectronLog.driver", () => {
  const quiet = { error: vi.fn(), info: vi.fn(), warn: vi.fn() };
  return { electronLog: { ...quiet, scope: () => quiet } };
});

const { BrowserWindow: Windows } = await import("electron");
const { startVideoWindows } = await import("../src/main/lib/legacy/VideoWindows.driver.js");
const { foundationWindowRole } = await import("../src/main/legacy/foundation-windows.js");
const { isAppWindow } = await import("../src/main/lib/share-capture-window.js");
const { getMainWindowState, getVideoWindowState, rememberMainWindowState } = await import(
  "../src/main/lib/window-state.js"
);

const application = { keepsLast: false, quitting: false };
const windows = startVideoWindows({
  changed: () => {},
  entryUrl: () => "vidbee://renderer/index.html",
  isQuitting: () => application.quitting,
  keepsLast: () => {
    host.log.push("asks");
    return application.keepsLast;
  },
  lastClosed: () => {
    host.log.push("last closed");
  },
  options: () => ({ backgroundColor: "#09090b", frame: false, show: false }),
  raise: ({ id }: BrowserWindow) => {
    host.log.push(`raise ${id}`);
  },
});

const request = (path: string, newWindow = false): VideoWindowOpen => ({
  newWindow,
  play: null,
  source: { _tag: "Folder", path, recursive: true },
});
const address = (path: string) => `vidbee://renderer/index.html#${videoWindowHash(request(path))}`;
const log = () => A.fromIterable(host.log.splice(0));

const open = (path: string, newWindow = false) => {
  Effect.runSync(windows.open(request(path, newWindow)));
};
/** Open a window and hand out its fake once it is on the screen. */
const opened = (path: string) => {
  open(path, true);
  const window = newest();
  window.emit("ready-to-show");
  log();
  return window;
};
const newest = (): FakeWindow => {
  const window = host.windows[host.windows.length - 1];
  assert.isDefined(window);
  return window;
};
const native = (id: number): BrowserWindow => {
  const window = Windows.getAllWindows().find((candidate) => candidate.id === id);
  assert.isDefined(window);
  return window;
};
const aborted = () => Object.assign(new Error("ERR_ABORTED (-3)"), { code: "ERR_ABORTED" });

const folder = mkdtempSync(join(tmpdir(), "video-windows-"));
host.profile = folder;
afterAll(() => {
  rmSync(folder, { recursive: true, force: true });
});
beforeEach(() => {
  application.keepsLast = false;
  application.quitting = false;
  for (const window of A.copy(host.windows)) window.close();
  host.external.length = 0;
  log();
});

describe("a new video window", () => {
  it("loads the renderer with the request and appears once its page is painted", () => {
    open("/videos");
    const window = newest();
    assert.deepStrictEqual(log(), [`create ${window.id}`, `load ${window.id} ${address("/videos")}`]);
    assert.deepInclude(window.options, {
      backgroundColor: "#09090b",
      frame: false,
      height: 800,
      show: false,
      width: 1200,
    });
    window.emit("ready-to-show");
    window.emit("ready-to-show");
    assert.deepStrictEqual(log(), [`show ${window.id}`]);
  });

  it("may use the services of the app and is not the main window", () => {
    open("/videos");
    const window = native(newest().id);
    assert.strictEqual(foundationWindowRole(window.webContents), "visible");
    assert.isFalse(isAppWindow(window));
    assert.isTrue(isAppWindow(new Windows({})));
  });

  it("appears without a page when the page cannot load, but waits when a newer request took over", async () => {
    open("/videos");
    const window = newest();
    await window.webContents.settle(aborted());
    assert.isFalse(window.visible);
    open("/other");
    await window.webContents.settle(new Error("ERR_FAILED"));
    assert.isTrue(window.visible);
  });

  it("stands beside the window before it and stays on the screen", () => {
    const first = opened("/a");
    first.setBounds({ height: 800, width: 1200, x: 700, y: 100 });
    const second = opened("/b");
    assert.deepInclude(second.options, { x: 732, y: 132 });
    second.setBounds({ x: 790 });
    assert.deepInclude(opened("/c").options, { x: 0, y: 164 });
  });
});

describe("another request", () => {
  it("reaches the page of the open window through the hash and raises that window", () => {
    const { id } = opened("/a");
    open("/b");
    assert.deepStrictEqual(log(), [`load ${id} ${address("/b")}`, `raise ${id}`]);
  });

  it("starts again when it is the same request", () => {
    const { id } = opened("/a");
    open("/a");
    assert.deepStrictEqual(log(), [`reload ${id}`, `raise ${id}`]);
  });

  it("does not show a window before its page is painted", () => {
    open("/a");
    const { id } = newest();
    log();
    open("/b");
    assert.deepStrictEqual(log(), [`load ${id} ${address("/b")}`]);
  });

  it("goes to the window that had the focus last", () => {
    const first = opened("/a");
    const second = opened("/b");
    first.emit("focus");
    open("/c");
    assert.deepStrictEqual(log(), [`load ${first.id} ${address("/c")}`, `raise ${first.id}`]);
    first.close();
    open("/d");
    assert.deepStrictEqual(log(), [`load ${second.id} ${address("/d")}`, `raise ${second.id}`]);
  });

  it("loads the same address again when the page crashed twice", () => {
    const window = opened("/a");
    window.webContents.emit("render-process-gone", {}, { exitCode: 1, reason: "crashed" });
    window.webContents.crashed = true;
    log();
    open("/a");
    assert.deepStrictEqual(log(), [`load ${window.id} ${address("/a")}`, `raise ${window.id}`]);
  });
});

describe("a crash", () => {
  const crash = (window: FakeWindow, reason = "crashed") =>
    window.webContents.emit("render-process-gone", {}, { exitCode: 1, reason });

  it("is repaired once for each request, where the page was", () => {
    const window = opened("/a");
    window.webContents.url = address("/moved");
    crash(window);
    crash(window);
    assert.deepStrictEqual(log(), [`load ${window.id} ${address("/moved")}`]);
    open("/b");
    log();
    crash(window);
    assert.deepStrictEqual(log(), [`load ${window.id} ${address("/b")}`]);
  });

  it("does not leave a hidden window behind", () => {
    open("/a");
    const window = newest();
    crash(window);
    assert.isFalse(window.visible);
    crash(window);
    assert.isTrue(window.visible);
  });

  it("is left alone when the page or the app ended on purpose", () => {
    const window = opened("/a");
    crash(window, "clean-exit");
    application.quitting = true;
    crash(window);
    assert.deepStrictEqual(log(), []);
  });
});

describe("closing", () => {
  it("asks before the last window only, and a refusal keeps it", () => {
    const first = opened("/a");
    const second = opened("/b");
    first.close();
    assert.deepStrictEqual([log(), windows.count()], [[], 1]);
    application.keepsLast = true;
    second.close();
    assert.deepStrictEqual([log(), windows.count()], [["asks"], 1]);
    application.keepsLast = false;
    second.close();
    assert.deepStrictEqual([log(), windows.count()], [["asks", "last closed"], 0]);
  });

  it("asks nothing while the app quits", () => {
    const window = opened("/a");
    application.quitting = true;
    window.close();
    assert.deepStrictEqual([log(), windows.count()], [[], 0]);
  });

  it("hands out the windows that are open, so the app can close them before it ends", () => {
    const ids = () => A.map(windows.windows(), ({ id }) => id);
    const first = opened("/a");
    const second = opened("/b");
    assert.deepStrictEqual(ids(), [first.id, second.id]);
    first.close();
    assert.deepStrictEqual(ids(), [second.id]);
  });

  it("never shows a window whose page was still loading when the app quits", async () => {
    open("/a");
    const window = newest();
    log();
    application.quitting = true;
    await window.webContents.settle(new Error("ERR_FAILED"));
    window.emit("ready-to-show");
    assert.deepStrictEqual([log(), window.visible], [[], false]);
  });

  it("never shows a window that is closed while its page is loading", async () => {
    open("/a");
    const window = newest();
    log();
    // The page goes first, and that ends its load before the window is gone.
    window.webContents.destroyed = true;
    await window.webContents.settle(new Error("ERR_FAILED"));
    assert.deepStrictEqual([log(), window.visible, window.isDestroyed()], [[], false, false]);
    window.close();
    assert.deepStrictEqual(windows.count(), 0);
  });

  it("is final once the app quits", () => {
    const window = opened("/a");
    application.quitting = true;
    open("/b");
    open("/c", true);
    window.close();
    open("/d");
    assert.deepStrictEqual([log(), windows.count()], [[], 0]);
  });

  it("remembers the size apart from the main window", () => {
    const main = new Windows({ height: 700, width: 1000 });
    rememberMainWindowState(main, false);
    main.close();
    const window = opened("/a");
    window.setBounds({ height: 500, width: 900 });
    window.maximized = true;
    window.close();
    assert.deepStrictEqual(getVideoWindowState(), { height: 500, maximized: true, width: 900 });
    assert.deepStrictEqual(getMainWindowState(), { height: 700, maximized: false, width: 1000 });
    const again = new Windows({ height: 710, width: 1010 });
    rememberMainWindowState(again, false);
    again.close();
    const next = opened("/a");
    assert.deepInclude(next.options, { height: 500, width: 900 });
    assert.isTrue(next.maximized);
    assert.deepStrictEqual(getMainWindowState(), { height: 710, maximized: false, width: 1010 });
  });
});

describe("the title bar", () => {
  it("learns when the window fills the screen and when it no longer does", () => {
    const window = opened("/a");
    window.emit("maximize");
    window.emit("unmaximize");
    assert.deepStrictEqual(log(), [
      `send ${window.id} ${WINDOW_MAXIMIZED_CHANNEL}`,
      `send ${window.id} ${WINDOW_UNMAXIMIZED_CHANNEL}`,
    ]);
  });
});

describe("links", () => {
  it("open in the system when they are web pages or mail addresses", () => {
    const { webContents } = opened("/a");
    const links = ["https://example.com/", "mailto:help@example.com", "file:///etc/hosts", "vidbee://download"];
    assert.deepStrictEqual(
      A.map(links, webContents.openUrl),
      A.map(links, () => ({ action: "deny" }))
    );
    assert.deepStrictEqual(host.external, ["https://example.com/", "mailto:help@example.com"]);
  });

  it("cannot lead the window away from the app", () => {
    const { webContents } = opened("/a");
    const stopped = (url: string) => {
      const preventDefault = vi.fn();
      webContents.emit("will-navigate", { preventDefault, url });
      return preventDefault.mock.calls.length === 1;
    };
    assert.isTrue(stopped("file:///videos/dropped.mp4"));
    assert.isTrue(stopped("vidbee://renderer/other.html"));
    assert.isFalse(stopped(address("/a")));
  });
});
