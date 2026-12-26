import { spawn, spawnSync } from "node:child_process";
import {
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  symlinkSync,
  truncateSync,
  unlinkSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { basename, isAbsolute, join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "@effect/vitest";
import * as Cause from "effect/Cause";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Fiber from "effect/Fiber";
import * as Result from "effect/Result";
import * as S from "effect/Schema";
import * as Str from "effect/String";
import { vi } from "vitest";
import { bindFiles } from "../src/main/ipc/legacy/Files.entry.js";
import { bindPlayer } from "../src/main/ipc/legacy/Player.entry.js";
import { bindThumbnail } from "../src/main/ipc/legacy/Thumbnail.entry.js";
import { makeLimiter } from "../src/main/lib/Concurrency.layer.js";
import { layer as exportLayer } from "../src/main/lib/DesktopExport.layer.js";
import { DesktopExport } from "../src/main/lib/DesktopExport.service.js";
import { layer as filesLayer, sanitizePath } from "../src/main/lib/Files.layer.js";
import { Files } from "../src/main/lib/Files.service.js";
import { LegacyOwnerRejection } from "../src/main/lib/LegacyOwnerRejection.model.js";
import { layer as posterLayer } from "../src/main/lib/LocalPoster.layer.js";
import { LocalPoster } from "../src/main/lib/LocalPoster.service.js";
import { MainFailure } from "../src/main/lib/MainFailure.errors.js";
import { carry, carryMapped, tryHost, unwrapLegacy } from "../src/main/lib/MediaFiles.driver.js";
import { adaptFilesFailure } from "../src/main/lib/MediaFilesFailure.driver.js";
import { layer as playableLayer } from "../src/main/lib/PlayableMedia.layer.js";
import {
  canPlayOriginal,
  firstCodecs,
  holdsWholeSegment,
  makePreviewCache,
  namesCues,
  parsePlayableFacts,
  playableProbeArgs,
} from "../src/main/lib/PlayableMedia.model.js";
import { PlayableMedia } from "../src/main/lib/PlayableMedia.service.js";
import { layer as playerLayer } from "../src/main/lib/Player.layer.js";
import { Player } from "../src/main/lib/Player.service.js";
import { preparePlayableMedia, trimPreviewCache } from "../src/main/lib/playable-media.js";
import { layer as cacheLayer } from "../src/main/lib/ThumbnailCache.layer.js";
import { ThumbnailCache } from "../src/main/lib/ThumbnailCache.service.js";
import { makeThumbnailHttp } from "../src/main/lib/ThumbnailHttp.driver.js";
import {
  AgentArtifact,
  DownloadsFailure,
  ExportVideoSource,
  LocalPosterRequest,
  PlayerAttachInput,
} from "../src/shared/Downloads.model.js";
import type { IpcContext } from "electron-ipc-decorator";
import type { FilesHosts } from "../src/main/lib/Files.layer.js";

const ipc = vi.hoisted(() => {
  const handles: Array<{ channel: string; listener: (event: unknown, ...args: ReadonlyArray<unknown>) => unknown }> =
    [];
  return { handles };
});

vi.mock("electron", () => ({
  ipcMain: {
    handle: (channel: string, listener: (event: unknown, ...args: ReadonlyArray<unknown>) => unknown) => {
      ipc.handles.push({ channel, listener });
    },
  },
}));

const statFile = { isFile: () => true, isDirectory: () => false };

const hosts = (overrides: Partial<FilesHosts> = {}): FilesHosts => ({
  platform: "linux",
  portableDir: null,
  homedir: () => "/fixture/home",
  xdgDownload: () => "/fixture/downloads",
  clipboardRead: () => "",
  fileUrlToPath: (url) => url,
  showOpen: () => Promise.resolve({ canceled: true, filePaths: [] }),
  showSave: () => Promise.resolve({ canceled: true }),
  focused: () => false,
  stat: () => Promise.resolve(statFile),
  writeText: () => Promise.resolve(undefined),
  writeBytes: () => Promise.resolve(undefined),
  createBytes: () => Promise.resolve(true),
  readSample: () => Promise.resolve(new Uint8Array()),
  unlink: () => Promise.resolve(undefined),
  rmdir: () => Promise.resolve(undefined),
  readdir: () => Promise.resolve([]),
  openPath: () => Promise.resolve(""),
  openExternal: () => Promise.resolve(undefined),
  reveal: () => undefined,
  isWebUrl: (url) => Str.startsWith("https:")(url),
  execFile: () => Promise.resolve(undefined),
  logWarn: () => undefined,
  logError: () => undefined,
  toFileUrl: (filePath) => filePath,
  writeClipboard: () => undefined,
  share: () => Promise.resolve(true),
  notify: () => ({ supported: true, onClick: () => undefined, show: () => undefined }),
  trace: () => undefined,
  embedMarkdown: (content) => Promise.resolve(content),
  attributeMarkdown: (content) => content,
  sourceMarkdown: (content) => content,
  writePdf: () => Promise.resolve(undefined),
  captureShare: () => Promise.resolve([]),
  saveShareParts: () => Promise.resolve({ path: "/fixture/parts", count: 0 }),
  ...overrides,
});

const failureError = (exit: Exit.Exit<unknown, MainFailure | LegacyOwnerRejection>): MainFailure | undefined => {
  if (!Exit.isFailure(exit)) return undefined;
  const error = Cause.squash(exit.cause);
  return S.is(MainFailure)(error) ? error : undefined;
};

const writeOriginal = Object.assign(new Error("filesystem"), { code: "EIO" });

it.effect("filesystem carrier keeps the thrown object and the RPC cut is one file failure", () =>
  Effect.sync(() => {
    const original = Object.assign(new TypeError("filesystem"), { code: "EIO" });
    const carried = carry("write", original);
    expect(S.is(MainFailure)(carried)).toBe(true);
    expect(unwrapLegacy(carried)).toBe(original);
    expect(Object.getPrototypeOf(original)).toBe(TypeError.prototype);
    expect(original.code).toBe("EIO");
    expect(carried.legacyMessage).toBe("filesystem");
    const cuts: Array<string> = [];
    const rpc = adaptFilesFailure(carried, () => {
      cuts.push("cut");
    });
    expect(cuts).toEqual(["cut"]);
    expect(S.is(DownloadsFailure)(rpc)).toBe(true);
    expect(rpc.kind).toBe("file");
    expect(rpc.operation).toBe("write");
    expect(rpc.message).toBe("filesystem");
    expect(adaptFilesFailure.name).toBe("adaptFilesFailure");
    const curried = adaptFilesFailure(() => {
      cuts.push("curried cut");
    })(carried);
    expect(cuts).toEqual(["cut", "curried cut"]);
    expect(S.is(DownloadsFailure)(curried)).toBe(true);
    expect(curried.kind).toBe("file");
    expect(curried.operation).toBe(rpc.operation);
    expect(curried.message).toBe(rpc.message);
    const mapped = carryMapped("write", original);
    expect(unwrapLegacy(mapped)).not.toBe(original);
    expect(mapped.legacyMessage).toBe("filesystem");
  })
);

it.layer(
  filesLayer(
    hosts({
      showSave: () => Promise.resolve({ canceled: false, filePath: "  'note.txt'  " }),
      writeText: () => Promise.reject(writeOriginal),
    })
  )
)((test) => {
  test.effect("a thrown write is the same object on the native file service", () =>
    Effect.gen(function* () {
      const files = yield* Files;
      const exit = yield* Effect.exit(files.saveTextFile({ content: "hello", defaultFileName: "note.txt" }));
      const failure = Exit.isFailure(exit) ? Cause.squash(exit.cause) : undefined;
      expect(S.is(LegacyOwnerRejection)(failure)).toBe(true);
      expect(S.is(LegacyOwnerRejection)(failure) ? failure.original : failure).toBe(writeOriginal);
    })
  );
});

const selectionTrace: Array<string> = [];

it.layer(
  filesLayer(
    hosts({
      trace: (event) => {
        if (event === "dialog" || event === "show" || event === "xdg") selectionTrace.push(event);
      },
      notify: () => ({
        supported: true,
        onClick: () => {
          selectionTrace.push("notification-click-armed");
        },
        show: () => undefined,
      }),
    })
  )
)((test) => {
  test.effect("an empty media selection stays empty and a notification arms click before show", () =>
    Effect.gen(function* () {
      const files = yield* Files;
      const selected = yield* files.selectMediaFiles;
      expect(selected).toEqual([]);
      expect(sanitizePath("  'clip.mp4'  ")).toBe("clip.mp4");
      const shown = yield* files.showDownloadCompletedNotification({
        title: "Done",
        body: "Saved",
        filePaths: [],
        downloadPath: "/fixture/downloads",
      });
      expect(shown).toBe(true);
      expect(selectionTrace).toEqual(["dialog", "notification-click-armed", "show"]);
      const first = yield* files.getDefaultDownloadPath;
      const second = yield* files.getDefaultDownloadPath;
      expect(first).toBe("/fixture/downloads");
      expect(second).toBe(first);
      expect(selectionTrace).toEqual(["dialog", "notification-click-armed", "show", "xdg", "xdg"]);
    })
  );
});

it.layer(
  filesLayer(
    hosts({
      readSample: () => Promise.resolve(new TextEncoder().encode(" # Netscape HTTP Cookie File\n")),
    })
  )
)((test) => {
  test.effect("a leading space is still a netscape cookie file", () =>
    Effect.gen(function* () {
      const files = yield* Files;
      const validation = yield* files.validateCookiesFile("/fixture/cookies.txt");
      expect(validation.valid).toBe(true);
    })
  );
});

it.effect("host adoption waits a turn on success and on failure", () =>
  Effect.gen(function* () {
    let settled = false;
    const success = yield* Effect.forkChild(
      tryHost("write", () => {
        settled = true;
        return Promise.resolve("ok");
      })
    );
    expect(settled).toBe(false);
    const joined = yield* Fiber.join(success);
    expect(joined).toBe("ok");
    expect(settled).toBe(true);
    const original = Object.assign(new Error("filesystem"), { code: "EIO" });
    const failed = yield* Effect.exit(tryHost("write", () => Promise.reject(original)));
    expect(unwrapLegacy(failureError(failed))).toBe(original);
  })
);

it.effect("the limiter releases the earliest waiter and a fifth thumbnail waits outside the slot", () => {
  expect.assertions(4);
  return Effect.gen(function* () {
    const limiter = yield* makeLimiter(1);
    const release = yield* Deferred.make<void>();
    const order: Array<string> = [];
    const held = yield* Effect.forkChild(
      limiter.run(
        Effect.gen(function* () {
          order.push("a");
          yield* Deferred.await(release);
        })
      )
    );
    yield* Effect.yieldNow;
    const rest = yield* Effect.forkChild(
      limiter
        .run(Effect.sync(() => order.push("b")))
        .pipe(Effect.flatMap(() => limiter.run(Effect.sync(() => order.push("c")))))
    );
    yield* Effect.yieldNow;
    expect(order).toEqual(["a"]);
    yield* Deferred.succeed(release, undefined);
    yield* Fiber.join(held);
    yield* Fiber.join(rest);
    expect(order).toEqual(["a", "b", "c"]);

    const calls: Array<string> = [];
    const gate = Promise.withResolvers<void>();
    const http = yield* makeThumbnailHttp({
      fetch: (url) => {
        calls.push(url);
        return gate.promise.then(
          () =>
            new Response(Uint8Array.from([1, 2, 3]), {
              status: 200,
              headers: { "content-type": "image/png" },
            })
        );
      },
    });
    const fibers = yield* Effect.forEach(
      [0, 1, 2, 3, 4],
      (index) => Effect.forkChild(http.fetchThumbnail(String(index), { timeoutMs: 60_000 })),
      { concurrency: 1 }
    );
    yield* Effect.yieldNow;
    yield* Effect.yieldNow;
    expect(calls).toEqual(["0", "1", "2", "3"]);
    gate.resolve();
    yield* Effect.forEach(fibers, (fiber) => Fiber.join(fiber), { concurrency: 1 });
    expect(calls).toEqual(["0", "1", "2", "3", "4"]);
  });
});

const missing = Object.assign(new Error("Media file is missing: /clip.mp4"), { code: "ENOENT" });

it.layer(
  playerLayer({
    exists: () => true,
    nativeAudio: () => false,
    cacheDir: () => "/fixture/preview",
    ffmpegPath: () => Promise.resolve("ffmpeg"),
    prepare: () => Promise.reject(missing),
    logInfo: () => undefined,
    logWarn: () => undefined,
    syncIconMenu: () => undefined,
  })
)((test) => {
  test.effect("thumbnail status, poster exit and player missing-file keep the thrown value", () =>
    Effect.gen(function* () {
      const http = yield* makeThumbnailHttp({
        fetch: () => Promise.resolve(new Response(null, { status: 404 })),
      });
      const thumbnailExit = yield* Effect.exit(http.fetchThumbnail("http://fixture/thumb"));
      const thumbnail = failureError(thumbnailExit);
      expect(thumbnail?.legacyMessage).toBe("Invalid thumbnail response (404)");
      let posterExec = 0;
      const poster = yield* LocalPoster.pipe(
        Effect.flatMap((service) =>
          service.pathFor(
            S.decodeSync(LocalPosterRequest)({
              filePath: { _tag: "RpcValue", value: "/clip.mp4" },
              directory: { _tag: "RpcValue", value: "/library" },
            })
          )
        ),
        Effect.provide(
          posterLayer({
            key: (filePath, info) => `${filePath}:${info.mtimeMs}:${info.size}`,
            userDataPath: () => "/fixture",
            existsSync: () => true,
            mkdirSync: () => undefined,
            stat: () => Promise.reject(Object.assign(new Error("missing"), { code: "ENOENT" })),
            readdir: () => {
              posterExec += 1;
              return Promise.resolve(["still.png"]);
            },
            rename: () => Promise.resolve(undefined),
            rm: () => Promise.resolve(undefined),
            ffmpeg: () => Promise.resolve("ffmpeg"),
            exec: () => {
              posterExec += 1;
              return Promise.resolve(3);
            },
            pid: 7,
            logDebug: () => undefined,
          })
        )
      );
      expect(poster).toBe(null);
      expect(posterExec).toBe(0);
      const decoded = S.decodeResult(PlayerAttachInput)({ filePath: "/clip.mp4" });
      expect(Result.isSuccess(decoded)).toBe(true);
      if (!Result.isSuccess(decoded)) return;
      const player = yield* Player;
      const attachedExit = yield* Effect.exit(player.attach(decoded.success));
      expect(Exit.isFailure(attachedExit)).toBe(true);
      if (Exit.isFailure(attachedExit)) {
        const attached = Cause.squash(attachedExit.cause);
        expect(S.is(LegacyOwnerRejection)(attached)).toBe(true);
        if (S.is(LegacyOwnerRejection)(attached)) expect(attached.original).toBe(missing);
      }
    })
  );
});

const written: Array<Uint8Array> = [];
let printedHtml = "";

it.layer(
  exportLayer({
    embed: (markdown) => Promise.resolve(markdown),
    renderHtml: (markdown, _title, _thinkingLabel, source) => {
      const url = source === undefined ? "" : source.url;
      return `Made with VidBeep\n${markdown}\n${url}`;
    },
    loadArtifacts: () => Promise.resolve(undefined),
    tmpdir: () => "/fixture/tmp",
    mkdtemp: (prefix) => Promise.resolve(`${prefix}dir`),
    writeHtml: (_path, html) => {
      printedHtml = html;
      return Promise.resolve(undefined);
    },
    printPdf: () => Promise.resolve(new TextEncoder().encode(printedHtml)),
    rm: () => Promise.resolve(undefined),
    writeFile: (_path, bytes) => {
      written.push(bytes);
      return Promise.resolve(undefined);
    },
  })
)((test) => {
  test.effect("export bytes keep the printable body and the source url", () =>
    Effect.gen(function* () {
      const decoded = S.decodeResult(ExportVideoSource)({ url: "https://example.test/watch" });
      expect(Result.isSuccess(decoded)).toBe(true);
      if (!Result.isSuccess(decoded)) return;
      const exporter = yield* DesktopExport;
      yield* exporter.writePdf("/fixture/out.pdf", {
        markdown: "Body line",
        title: "Clip",
        source: decoded.success,
        artifacts: [],
      });
      expect(written.length).toBe(1);
      const html = new TextDecoder().decode(written[0]);
      expect(Str.includes("Body line")(html)).toBe(true);
      expect(Str.includes("https://example.test/watch")(html)).toBe(true);
      expect(Str.includes("Made with")(html)).toBe(true);
    })
  );
});

const codeError = (code: string): Error => Object.assign(new Error(code), { code });

it.effect("files dialogs, cookies, delete and notification follow the legacy boundaries", () =>
  Effect.gen(function* () {
    const saves: Array<{ readonly defaultPath: string; readonly parented: boolean }> = [];
    const opens: Array<{ readonly properties: ReadonlyArray<string>; readonly parented: boolean }> = [];
    let focusedCalls = 0;
    const saveFiles = yield* Files.pipe(
      Effect.provide(
        filesLayer(
          hosts({
            focused: () => {
              focusedCalls += 1;
              return true;
            },
            showSave: (options) => {
              saves.push({ defaultPath: options.defaultPath, parented: options.parented });
              return Promise.resolve({ canceled: true });
            },
            showOpen: (options) => {
              opens.push({ properties: options.properties, parented: options.parented });
              return Promise.resolve({ canceled: true, filePaths: [] });
            },
          })
        )
      )
    );
    yield* saveFiles.saveTextFile({ content: "hello", defaultFileName: "note.txt" });
    yield* saveFiles.selectDirectory;
    yield* saveFiles.selectFile;
    yield* saveFiles.selectMediaFiles;
    expect(saves[0]?.defaultPath).toBe("/fixture/downloads/note.txt");
    expect(saves[0]?.parented).toBe(true);
    expect(opens[0]?.parented).toBe(false);
    expect(opens[1]?.parented).toBe(false);
    expect(opens[2]?.parented).toBe(true);
    expect(focusedCalls).toBe(2);

    const fallback = yield* Files.pipe(
      Effect.flatMap((files) => files.getDefaultDownloadPath),
      Effect.provide(
        filesLayer(
          hosts({
            xdgDownload: () => {
              throw new Error("xdg-down");
            },
          })
        )
      )
    );
    expect(fallback).toBe("/fixture/home/Downloads");

    const inside = new Uint8Array(16);
    inside[0] = 35;
    inside[3] = 0;
    const binary = yield* Files.pipe(
      Effect.flatMap((files) => files.validateCookiesFile("/fixture/cookies.txt")),
      Effect.provide(filesLayer(hosts({ readSample: () => Promise.resolve(inside) })))
    );
    expect(binary.valid).toBe(false);
    const binaryReason: unknown = binary.reason;
    const binaryText =
      typeof binaryReason === "string"
        ? binaryReason
        : typeof binaryReason === "object" &&
            binaryReason !== null &&
            "value" in binaryReason &&
            typeof binaryReason.value === "string"
          ? binaryReason.value
          : undefined;
    expect(binaryText).toBe("binary");
    const past = new Uint8Array(1100);
    past.fill(32);
    const prefix = new TextEncoder().encode("# Netscape HTTP Cookie File\n");
    past.set(prefix, 0);
    past[1099] = 0;
    const valid = yield* Files.pipe(
      Effect.flatMap((files) => files.validateCookiesFile("/fixture/cookies.txt")),
      Effect.provide(filesLayer(hosts({ readSample: () => Promise.resolve(past) })))
    );
    expect(valid.valid).toBe(true);

    const removed = yield* Files.pipe(
      Effect.flatMap((files) => files.deleteFile("/fixture/empty")),
      Effect.provide(
        filesLayer(
          hosts({
            stat: () => Promise.resolve({ isFile: () => false, isDirectory: () => true }),
            readdir: () => Promise.resolve([]),
            rmdir: () => Promise.reject(codeError("ENOENT")),
          })
        )
      )
    );
    expect(removed).toBe(true);
    const busy = yield* Files.pipe(
      Effect.flatMap((files) => files.deleteFile("/fixture/busy")),
      Effect.provide(filesLayer(hosts({ stat: () => Promise.reject(codeError("EIO")) })))
    );
    expect(busy).toBe(false);
    const occupied = yield* Files.pipe(
      Effect.flatMap((files) => files.deleteFile("/fixture/full")),
      Effect.provide(
        filesLayer(
          hosts({
            stat: () => Promise.resolve({ isFile: () => false, isDirectory: () => true }),
            readdir: () => Promise.resolve(["clip.mp4"]),
          })
        )
      )
    );
    expect(occupied).toBe(false);

    const opened: Array<string> = [];
    const located = yield* Files.pipe(
      Effect.flatMap((files) => files.openFileLocation("/fixture/missing.mp4")),
      Effect.provide(
        filesLayer(
          hosts({
            stat: (filePath) =>
              filePath === "/fixture"
                ? Promise.resolve({ isFile: () => false, isDirectory: () => true })
                : Promise.reject(codeError("ENOENT")),
            openPath: (filePath) => {
              opened.push(filePath);
              return Promise.resolve("");
            },
          })
        )
      )
    );
    expect(located).toBe(true);
    expect(opened).toEqual(["/fixture"]);

    let click: Effect.Effect<void, MainFailure | LegacyOwnerRejection> | undefined;
    const targets: Array<string> = [];
    const shown = yield* Files.pipe(
      Effect.flatMap((files) =>
        files.showDownloadCompletedNotification({
          title: "Done",
          body: "Saved",
          filePaths: ["/fixture/a.mp4", "/fixture/b.mp4"],
          downloadPath: "/fixture/downloads",
        })
      ),
      Effect.provide(
        filesLayer(
          hosts({
            notify: () => ({
              supported: true,
              onClick: (handle) => {
                click = handle;
              },
              show: () => undefined,
            }),
            stat: (filePath) =>
              Promise.resolve({
                isFile: () => filePath === "/fixture/b.mp4",
                isDirectory: () => false,
              }),
            openPath: (filePath) => {
              targets.push(filePath);
              return Promise.resolve("");
            },
          })
        )
      )
    );
    expect(shown).toBe(true);
    if (click === undefined) return;
    yield* click;
    expect(targets).toEqual(["/fixture/b.mp4"]);

    const directoryTargets: Array<string> = [];
    let directoryClick: Effect.Effect<void, MainFailure | LegacyOwnerRejection> | undefined;
    yield* Files.pipe(
      Effect.flatMap((files) =>
        files.showDownloadCompletedNotification({
          title: "Done",
          body: "Saved",
          filePaths: ["/fixture/missing.mp4"],
          downloadPath: "/fixture/downloads",
        })
      ),
      Effect.provide(
        filesLayer(
          hosts({
            notify: () => ({
              supported: true,
              onClick: (handle) => {
                directoryClick = handle;
              },
              show: () => undefined,
            }),
            stat: () => Promise.reject(codeError("ENOENT")),
            openPath: (filePath) => {
              directoryTargets.push(filePath);
              return Promise.resolve("");
            },
          })
        )
      )
    );
    if (directoryClick !== undefined) yield* directoryClick;
    expect(directoryTargets).toEqual(["/fixture/downloads"]);

    const openedFile = yield* Files.pipe(
      Effect.flatMap((files) => files.openFile("/fixture/clip.mp4")),
      Effect.provide(filesLayer(hosts({ openPath: () => Promise.reject(codeError("EIO")) })))
    );
    expect(openedFile).toBe(false);
    const copied = yield* Files.pipe(
      Effect.flatMap((files) => files.copyFileToClipboard("/fixture/clip.mp4")),
      Effect.provide(
        filesLayer(
          hosts({
            writeClipboard: () => {
              throw codeError("EIO");
            },
          })
        )
      )
    );
    expect(copied).toBe(false);
    const sharedNames: Array<string> = [];
    const shared = yield* Files.pipe(
      Effect.flatMap((files) => files.shareFile({ data: Uint8Array.from([1]), fileName: "bad<name>.png" })),
      Effect.provide(
        filesLayer(
          hosts({
            platform: "darwin",
            share: (fileName) => {
              sharedNames.push(fileName);
              return Promise.reject(codeError("EIO"));
            },
          })
        )
      )
    );
    expect(shared).toBe(false);
    expect(sharedNames).toEqual(["bad_name_.png"]);
    const unread = yield* Files.pipe(
      Effect.flatMap((files) => files.validateCookiesFile("/fixture/cookies.txt")),
      Effect.provide(filesLayer(hosts({ readSample: () => Promise.reject(codeError("EIO")) })))
    );
    expect(unread.valid).toBe(false);
  })
);

it.effect("an interrupted waiter leaves the slot with the holder and the earlier waiter runs first", () =>
  Effect.gen(function* () {
    const limiter = yield* makeLimiter(1);
    const hold = yield* Deferred.make<void>();
    const earlyHold = yield* Deferred.make<void>();
    const earlyStarted = yield* Deferred.make<void>();
    let running = 0;
    let maxRunning = 0;
    const holder = yield* Effect.forkChild(
      limiter.run(
        Effect.gen(function* () {
          running += 1;
          maxRunning = Math.max(maxRunning, running);
          yield* Deferred.await(hold);
          running -= 1;
        })
      )
    );
    yield* Effect.yieldNow;
    let waiterRan = false;
    const waiter = yield* Effect.forkChild(
      limiter.run(
        Effect.gen(function* () {
          waiterRan = true;
          running += 1;
          maxRunning = Math.max(maxRunning, running);
          running -= 1;
        })
      )
    );
    yield* Effect.yieldNow;
    yield* Fiber.interrupt(waiter);
    yield* Effect.yieldNow;
    expect(maxRunning).toBe(1);
    expect(waiterRan).toBe(false);
    yield* Deferred.succeed(hold, undefined);
    yield* Fiber.join(holder);
    const early = yield* Effect.forkChild(
      limiter.run(
        Effect.gen(function* () {
          yield* Deferred.succeed(earlyStarted, undefined);
          yield* Deferred.await(earlyHold);
        })
      )
    );
    yield* Effect.yieldNow;
    let lateRan = false;
    const late = yield* Effect.forkChild(
      limiter.run(
        Effect.sync(() => {
          lateRan = true;
        })
      )
    );
    yield* Effect.yieldNow;
    yield* Deferred.await(earlyStarted);
    expect(waiterRan).toBe(false);
    expect(lateRan).toBe(false);
    yield* Deferred.succeed(earlyHold, undefined);
    yield* Fiber.join(early);
    yield* Fiber.join(late);
    expect(lateRan).toBe(true);

    const queueHold = yield* Deferred.make<void>();
    const earlierHold = yield* Deferred.make<void>();
    const queued = yield* makeLimiter(1);
    const occupied = yield* Effect.forkChild(queued.run(Deferred.await(queueHold)));
    yield* Effect.yieldNow;
    let earlierRan = false;
    let laterRan = false;
    const earlier = yield* Effect.forkChild(
      queued.run(
        Effect.gen(function* () {
          earlierRan = true;
          yield* Deferred.await(earlierHold);
        })
      )
    );
    const later = yield* Effect.forkChild(
      queued.run(
        Effect.sync(() => {
          laterRan = true;
        })
      )
    );
    yield* Effect.yieldNow;
    yield* Deferred.succeed(queueHold, undefined);
    yield* Fiber.join(occupied);
    yield* Effect.yieldNow;
    expect(earlierRan).toBe(true);
    expect(laterRan).toBe(false);
    yield* Deferred.succeed(earlierHold, undefined);
    yield* Fiber.join(earlier);
    yield* Fiber.join(later);
  })
);

it.effect("thumbnail fetches share four slots, allow an empty type, and time out only after admission", () =>
  Effect.gen(function* () {
    const gate = Promise.withResolvers<void>();
    const calls: Array<string> = [];
    const signals: Array<AbortSignal> = [];
    const fetch = (url: string, signal: AbortSignal) => {
      calls.push(url);
      signals.push(signal);
      if (signal.aborted) return Promise.reject(signal.reason ?? new Error("aborted"));
      return gate.promise.then(
        () => new Response(Uint8Array.from([1, 2, 3]), { status: 200, headers: { "content-type": "image/png" } })
      );
    };
    const first = yield* makeThumbnailHttp({ fetch });
    const second = yield* makeThumbnailHttp({ fetch });
    const fibers = yield* Effect.forEach(
      [0, 1, 2, 3],
      (index) => Effect.forkChild(first.fetchThumbnail(String(index))),
      {
        concurrency: 1,
      }
    );
    yield* Effect.yieldNow;
    const extra = yield* Effect.forkChild(second.fetchThumbnail("extra", { timeoutMs: 20 }));
    const raced = yield* Effect.race(
      Fiber.join(extra).pipe(
        Effect.as("done"),
        Effect.catch(() => Effect.succeed("failed"))
      ),
      Effect.callback((resume) => {
        const timer = setTimeout(() => resume(Effect.succeed("pending")), 60);
        return Effect.sync(() => clearTimeout(timer));
      })
    );
    expect(calls).toEqual(["0", "1", "2", "3"]);
    expect(raced).toBe("pending");
    expect(signals.every((signal) => signal.aborted === false)).toBe(true);
    gate.resolve();
    yield* Effect.forEach(fibers, (fiber) => Fiber.join(fiber), { concurrency: 1 });
    yield* Fiber.join(extra);

    const emptyHeaders = new Headers();
    const empty = new Response(Uint8Array.from([1, 2, 3]), { status: 200 });
    empty.headers.get = (name: string) => (Str.toLowerCase(name) === "content-type" ? "" : emptyHeaders.get(name));
    const allowed = yield* makeThumbnailHttp({
      fetch: () => Promise.resolve(empty),
    });
    const body = yield* allowed.fetchThumbnail("http://fixture/empty");
    expect(body.contentType).toBe("");

    const rejected = new Response(Uint8Array.from([1]), { status: 404 });
    const responseBody = rejected.body;
    if (responseBody !== null) {
      responseBody.cancel = () => Promise.reject(new Error("cancel failed"));
    }
    const failedHttp = yield* makeThumbnailHttp({
      fetch: () => Promise.resolve(rejected),
    });
    const failed = yield* Effect.exit(failedHttp.fetchThumbnail("http://fixture/cancel"));
    expect(failureError(failed)?.legacyMessage).toBe("cancel failed");
    const oversized = new Response(Uint8Array.from([1]), {
      status: 200,
      headers: { "content-type": "image/png", "content-length": "99999999" },
    });
    const plain = new Response(Uint8Array.from([1]), { status: 200, headers: { "content-type": "text/plain" } });
    const quirk = yield* makeThumbnailHttp({
      fetch: (url) => Promise.resolve(url.endsWith("big") ? oversized : plain),
    });
    const big = failureError(yield* Effect.exit(quirk.fetchThumbnail("http://fixture/big")));
    const typed = failureError(yield* Effect.exit(quirk.fetchThumbnail("http://fixture/text")));
    expect(big?.legacyMessage).toBe("Invalid thumbnail response (200)");
    expect(typed?.legacyMessage).toBe("Invalid thumbnail response (200)");
  })
);

const posterDisk = {
  userDataPath: () => "/fixture",
  existsSync: () => true,
  mkdirSync: () => undefined,
  readdir: () => Promise.resolve(["still.png"]),
  rename: () => Promise.resolve(undefined),
  rm: () => Promise.resolve(undefined),
  ffmpeg: () => Promise.resolve("ffmpeg"),
  pid: 7,
  logDebug: () => undefined,
};

it.effect("a cached poster short-circuits and a failed render returns null", () =>
  Effect.gen(function* () {
    const execs: Array<ReadonlyArray<string>> = [];
    const cached = yield* LocalPoster.pipe(
      Effect.flatMap((service) =>
        service.pathFor(
          S.decodeSync(LocalPosterRequest)({
            filePath: { _tag: "RpcValue", value: "/library/clip.mp4" },
            directory: { _tag: "RpcValue", value: "/library" },
          })
        )
      ),
      Effect.provide(
        posterLayer({
          key: (filePath, info) => `${filePath}:${info.mtimeMs}:${info.size}`,
          ...posterDisk,
          stat: (filePath) =>
            Promise.resolve({
              isFile: () => true,
              mtimeMs: 5,
              size: filePath.includes("poster-") ? 12 : 40,
            }),
          exec: (_binary, args) => {
            execs.push(args);
            return Promise.resolve(0);
          },
        })
      )
    );
    expect(Str.startsWith("vidbee://")(cached ?? "")).toBe(true);
    expect(Str.includes("poster-")(cached ?? "")).toBe(true);
    expect(execs.length).toBe(0);
    const missed = yield* LocalPoster.pipe(
      Effect.flatMap((service) =>
        service.pathFor(
          S.decodeSync(LocalPosterRequest)({
            filePath: { _tag: "RpcValue", value: "/library/clip.mp4" },
          })
        )
      ),
      Effect.provide(
        posterLayer({
          key: (filePath, info) => `${filePath}:${info.mtimeMs}:${info.size}`,
          ...posterDisk,
          stat: (filePath) =>
            filePath.includes("poster-")
              ? Promise.reject(codeError("ENOENT"))
              : Promise.resolve({ isFile: () => true, mtimeMs: 5, size: 40 }),
          exec: (_binary, args, options) => {
            execs.push(args);
            expect(options).toEqual({ timeout: 20_000, windowsHide: true });
            return Promise.resolve(3);
          },
        })
      )
    );
    expect(missed).toBe(null);
    expect(execs[0]?.includes("-ss")).toBe(true);
    expect(execs[0]?.includes("1")).toBe(true);
    expect(execs[1]?.includes("-ss")).toBe(false);
  })
);

it.effect("detach during prepare keeps the in-flight path and skips the info log", () =>
  Effect.gen(function* () {
    const release = yield* Deferred.make<void>();
    const logs: Array<string> = [];
    const prepared = Promise.withResolvers<{ readonly mode: string; readonly playablePath: string }>();
    const player = yield* Player.pipe(
      Effect.provide(
        playerLayer({
          exists: () => true,
          nativeAudio: () => false,
          cacheDir: () => "/fixture/preview",
          ffmpegPath: () => Promise.resolve("ffmpeg"),
          prepare: (_ffmpeg, _file, cacheDir) => {
            logs.push(cacheDir);
            return prepared.promise;
          },
          logInfo: (mode) => {
            logs.push(mode);
          },
          logWarn: () => undefined,
          syncIconMenu: () => undefined,
        })
      )
    );
    const decoded = S.decodeResult(PlayerAttachInput)({ filePath: "/clip.mp4" });
    if (!Result.isSuccess(decoded)) return;
    const fiber = yield* Effect.forkChild(player.attach(decoded.success));
    yield* Effect.yieldNow;
    yield* player.detach;
    prepared.resolve({ mode: "remux", playablePath: "/fixture/preview/clip.mp4" });
    const attached = yield* Fiber.join(fiber);
    expect(attached.playablePath).toBe("/fixture/preview/clip.mp4");
    expect(logs).toEqual(["/fixture/preview"]);
    yield* Deferred.succeed(release, undefined);
  })
);

const probeAnswer = (rows: string, format: Readonly<Record<string, string>> = {}): string =>
  JSON.stringify({
    format,
    streams: rows
      .split("\n")
      .filter((row) => row.includes(","))
      .map((row) => {
        const [codec_name, codec_type, pix_fmt, isDefault = "1", isPicture = "0"] = row.split(",");
        return {
          codec_name,
          codec_type,
          ...(pix_fmt ? { pix_fmt } : {}),
          disposition: { default: Number(isDefault), attached_pic: Number(isPicture) },
        };
      }),
  });

// The folder of converted copies on the real disk.
const diskPreviews = {
  basename: (filePath: string) => basename(filePath),
  isAbsolute: (filePath: string) => isAbsolute(filePath),
  join: (directory: string, name: string) => join(directory, name),
  lstat: (filePath: string) => lstatSync(filePath),
  now: () => Date.now(),
  readDirectory: (directory: string) => readdirSync(directory),
  unlink: (filePath: string) => unlinkSync(filePath),
  utimes: (filePath: string, atime: number, mtime: number) => utimesSync(filePath, atime, mtime),
};

const playableIo = (
  stdout: string,
  closes: Array<{ readonly code: number | null; readonly signal: string | null; readonly stderr?: Uint8Array }>,
  platform: NodeJS.Platform = "linux"
) => {
  let index = 0;
  return {
    platform,
    exists: () => false,
    mkdir: () => undefined,
    previews: diskPreviews,
    readHead: () => new Uint8Array(),
    rename: () => undefined,
    unlink: () => undefined,
    stat: () => ({ mtimeMs: 4, size: 8 }),
    backgroundChildSpawnOptions: () => ({ detached: platform !== "win32" }),
    lowerChildPriority: () => undefined,
    execFile: () => Promise.resolve({ stdout: probeAnswer(stdout) }),
    spawn: () => {
      const next = closes[index] ?? { code: 0, signal: null };
      index += 1;
      const stderrListeners: Array<(chunk: Uint8Array) => void> = [];
      const errorListeners: Array<(error: unknown) => void> = [];
      const closeListeners: Array<(code: number | null, signal: string | null) => void> = [];
      queueMicrotask(() => {
        if (next.stderr !== undefined) {
          for (const listener of stderrListeners) listener(next.stderr);
        }
        for (const listener of closeListeners) listener(next.code, next.signal);
      });
      return {
        pid: 4,
        stderr: {
          on: (_event: "data", listener: (chunk: Uint8Array) => void) => {
            stderrListeners.push(listener);
          },
        },
        on: (event: "error" | "close", listener: (codeOrError: unknown, signal?: string | null) => void) => {
          if (event === "error") errorListeners.push(listener);
          else closeListeners.push((code, closeSignal) => listener(code, closeSignal));
        },
      };
    },
  };
};

it.effect("prepare keeps the cache directory, the empty preview, and the original remux exit", () =>
  Effect.gen(function* () {
    const directories: Array<string> = [];
    const closes = [
      { code: 5, signal: null },
      { code: 7, signal: null },
      { code: 9, signal: null },
    ];
    let index = 0;
    const remux = yield* Effect.exit(
      PlayableMedia.pipe(
        Effect.flatMap((media) => media.prepare("ffmpeg", "/library/clip.mkv", "/fixture/preview")),
        Effect.provide(
          playableLayer({
            ...playableIo("h264,video,yuv420p\naac,audio,\n", []),
            mkdir: (directory) => {
              directories.push(directory);
            },
            spawn: () => {
              const next = closes[index] ?? { code: 0, signal: null };
              index += 1;
              const closeListeners: Array<(code: number | null, signal: string | null) => void> = [];
              queueMicrotask(() => {
                for (const listener of closeListeners) listener(next.code, next.signal);
              });
              return {
                pid: 4,
                stderr: { on: () => undefined },
                on: (event: "error" | "close", listener: (codeOrError: unknown, signal?: string | null) => void) => {
                  if (event === "close") closeListeners.push((code, closeSignal) => listener(code, closeSignal));
                },
              };
            },
          })
        )
      )
    );
    expect(directories[0]).toBe("/fixture/preview");
    expect(failureError(remux)?.legacyMessage).toBe("ffmpeg exited with code 7");
    const empty = yield* Effect.exit(
      PlayableMedia.pipe(
        Effect.flatMap((media) => media.prepare("ffmpeg", "/library/clip.mkv", "/fixture/preview")),
        Effect.provide(playableLayer(playableIo("h264,video,yuv420p\naac,audio,\n", [{ code: 0, signal: null }])))
      )
    );
    expect(failureError(empty)?.legacyMessage).toBe("ffmpeg produced an empty preview file");
    const signaled = yield* Effect.exit(
      PlayableMedia.pipe(
        Effect.flatMap((media) => media.prepare("ffmpeg", "/library/clip.mkv", "/fixture/preview")),
        Effect.provide(
          playableLayer(playableIo("mpeg2video,video,\nac3,audio,\n", [{ code: null, signal: "SIGKILL" }]))
        )
      )
    );
    expect(failureError(signaled)?.legacyMessage).toBe("ffmpeg exited with signal SIGKILL");
    const boom = new TextEncoder().encode("boom");
    const stderrExit = yield* Effect.exit(
      PlayableMedia.pipe(
        Effect.flatMap((media) => media.prepare("ffmpeg", "/library/clip.mkv", "/fixture/preview")),
        Effect.provide(
          playableLayer(playableIo("mpeg2video,video,\nac3,audio,\n", [{ code: 3, signal: null, stderr: boom }]))
        )
      )
    );
    expect(failureError(stderrExit)?.legacyMessage).toBe("boom");
    const yuv = yield* Effect.exit(
      PlayableMedia.pipe(
        Effect.flatMap((media) => media.prepare("ffmpeg", "/library/clip.mp4", "/fixture/preview")),
        Effect.provide(playableLayer(playableIo("h264,video,yuv444p\naac,audio,\n", [{ code: 0, signal: null }])))
      )
    );
    expect(failureError(yuv)?.legacyMessage).toBe("ffmpeg produced an empty preview file");
    const copied = yield* PlayableMedia.pipe(
      Effect.flatMap((media) => media.prepare("ffmpeg", "/library/clip.mp4", "/fixture/preview")),
      Effect.provide(playableLayer(playableIo("h264,video,\naac,audio,\n", [])))
    );
    expect(copied.mode).toBe("original");
    const webm = yield* PlayableMedia.pipe(
      Effect.flatMap((media) => media.prepare("ffmpeg", "/library/clip.webm", "/fixture/preview")),
      Effect.provide(playableLayer(playableIo("vp9,video,yuv420p\nopus,audio,\n", [])))
    );
    expect(webm.mode).toBe("original");
    const windows = yield* Effect.exit(
      PlayableMedia.pipe(
        Effect.flatMap((media) => media.prepare("ffmpeg", "/library/clip.mp4", "/fixture/preview")),
        Effect.provide(
          playableLayer(playableIo("av1,video,yuv420p\naac,audio,\n", [{ code: 0, signal: null }], "win32"))
        )
      )
    );
    expect(failureError(windows)?.legacyMessage).toBe("ffmpeg produced an empty preview file");
  })
);

const mkvFormat = { format_name: "matroska,webm", duration: "2.0" };
const movFormat = { format_name: "mov,mp4,m4a,3gp,3g2,mj2", duration: "2.0" };
const plays = (
  rows: string,
  format: Readonly<Record<string, string>> = mkvFormat,
  options: { readonly cues?: boolean; readonly platform?: NodeJS.Platform } = {}
) =>
  canPlayOriginal({
    facts: parsePlayableFacts(probeAnswer(rows, format)),
    hasCues: options.cues ?? format === mkvFormat,
    platform: options.platform ?? "linux",
  });
const h264 = "h264,video,yuv420p";

it("play rule 2: Windows converts AV1 and HEVC but plays H.264", () => {
  const windows = { platform: "win32" as const };
  expect(plays("av1,video,yuv420p\naac,audio", mkvFormat, windows)).toBe(false);
  expect(plays("hevc,video,yuv420p\naac,audio", movFormat, windows)).toBe(false);
  expect(plays("h265,video,yuv420p", mkvFormat, windows)).toBe(false);
  expect(plays(`${h264}\naac,audio`, mkvFormat, windows)).toBe(true);
  expect(plays("av1,video,yuv420p\naac,audio")).toBe(true);
});

it("play rule 3: only Matroska and MOV/MP4 containers can be opened", () => {
  expect(plays(`${h264}\naac,audio`)).toBe(true);
  expect(plays(`${h264}\naac,audio`, movFormat)).toBe(true);
  for (const format_name of ["avi", "flv", "mpegts", ""]) {
    expect(plays(`${h264}\naac,audio`, { format_name, duration: "2.0" }, { cues: true })).toBe(false);
  }
});

it("play rule 4: a file without a duration is converted", () => {
  expect(plays(h264, { format_name: "matroska,webm" }, { cues: true })).toBe(false);
  expect(plays(h264, { ...mkvFormat, duration: "N/A" }, { cues: true })).toBe(false);
  expect(plays(h264, { ...movFormat, duration: "0" })).toBe(false);
});

it("play rule 5: Matroska needs its Cues index, MOV does not", () => {
  expect(plays(h264, mkvFormat, { cues: false })).toBe(false);
  expect(plays(h264, movFormat, { cues: false })).toBe(true);
  expect(namesCues(Uint8Array.from([0, 0x1c, 0x53, 0xbb, 0x6b, 0]))).toBe(true);
  expect(namesCues(Uint8Array.from([0x1c, 0x53, 0xbb]))).toBe(false);
});

it("play rule 6: the first of several audio tracks must be the default one", () => {
  expect(plays(`${h264}\naac,audio,,0\naac,audio,,1`)).toBe(false);
  expect(plays(`${h264}\naac,audio,,1\naac,audio,,0`)).toBe(true);
  expect(plays(`${h264}\naac,audio,,0`)).toBe(true);
});

it("play rule 7: only video the player paints is cleared", () => {
  for (const video of [
    h264,
    "h264,video,yuvj420p",
    "vp8,video,yuv420p",
    "vp9,video,yuv420p",
    "av1,video,yuv420p10le",
  ]) {
    expect(plays(video), video).toBe(true);
  }
  for (const video of [
    "h264,video",
    "h264,video,yuv420p10le",
    "h264,video,yuv422p",
    "h264,video,yuv444p",
    "hevc,video,yuv420p",
    "mjpeg,video,yuvj420p",
    "mpeg4,video,yuv420p",
    "prores,video,yuv422p10le",
    "vp9,video,yuv444p",
  ]) {
    expect(plays(video), video).toBe(false);
  }
  expect(plays("vp8,video,yuv420p", movFormat)).toBe(false);
  expect(plays("aac,audio")).toBe(true);
  expect(plays("")).toBe(false);
  expect(plays(`${h264}\n${h264}`)).toBe(false);
  expect(plays(`${h264}\naac,audio\nmjpeg,video,yuvj420p,0,1`)).toBe(true);
});

it("play rule 8: audio the player would drop without an error is converted", () => {
  for (const audio of ["aac", "mp3", "opus", "flac", "vorbis", "pcm_s16le", "pcm_s24le"]) {
    expect(plays(`${h264}\n${audio},audio`), audio).toBe(true);
  }
  for (const audio of ["ac3", "eac3", "dts", "alac", "wmav2"]) {
    expect(plays(`${h264}\n${audio},audio`), audio).toBe(false);
  }
  expect(plays(`${h264}\nvorbis,audio`, movFormat)).toBe(false);
});

it("play rule 9: a file that starts late is converted", () => {
  const rows = (soundStart: string, start_time: string, format = mkvFormat) =>
    canPlayOriginal({
      facts: parsePlayableFacts(
        JSON.stringify({
          format: { ...format, start_time },
          streams: [
            { codec_name: "h264", codec_type: "video", pix_fmt: "yuv420p", start_time: "0.083000" },
            { codec_name: "aac", codec_type: "audio", start_time: soundStart },
          ],
        })
      ),
      hasCues: true,
      platform: "linux",
    });
  expect(rows("0.000000", "0.000000")).toBe(true);
  expect(rows("-0.007000", "-0.007000")).toBe(true);
  expect(rows("5.000000", "5.000000")).toBe(false);
  expect(rows("5.000000", "5.000000", movFormat)).toBe(false);
  expect(rows("1.500000", "0.000000")).toBe(false);
  expect(rows("1.500000", "0.000000", movFormat)).toBe(true);
});

it("a Matroska file shorter than its header says is not whole", () => {
  const segment = [0x1a, 0x18, 0x53, 0x80, 0x67];
  expect(holdsWholeSegment({ fileBytes: 7, head: Uint8Array.from([...segment, 0x81, 7]) })).toBe(true);
  expect(holdsWholeSegment({ fileBytes: 7, head: Uint8Array.from([...segment, 0x82, 7]) })).toBe(false);
  expect(holdsWholeSegment({ fileBytes: 7 + 258, head: Uint8Array.from([...segment, 0x41, 2]) })).toBe(true);
  expect(holdsWholeSegment({ fileBytes: 7 + 257, head: Uint8Array.from([...segment, 0x41, 2]) })).toBe(false);
  // A file written live has no length.
  expect(
    holdsWholeSegment({ fileBytes: 1e12, head: Uint8Array.from([...segment, 1, 255, 255, 255, 255, 255, 255, 255]) })
  ).toBe(false);
  expect(holdsWholeSegment({ fileBytes: 7, head: Uint8Array.from(segment) })).toBe(false);
  expect(holdsWholeSegment({ fileBytes: 7, head: Uint8Array.from([0x18, 0x53]) })).toBe(false);
});

it("an unreadable probe answer clears nothing", () => {
  expect(parsePlayableFacts("h264,video,yuv420p\n").streams).toHaveLength(0);
  expect(firstCodecs(parsePlayableFacts("{}"))).toEqual({ audio: null, video: null, videoPixFmt: null });
});

const bundled = fileURLToPath(new URL("../resources/ffmpeg/ffmpeg", import.meta.url));
const realFfmpeg = existsSync(bundled) ? bundled : "ffmpeg";
const realFfprobe = realFfmpeg.replace(/ffmpeg$/, "ffprobe");
const hasFfmpeg = spawnSync(realFfmpeg, ["-version"]).status === 0 && spawnSync(realFfprobe, ["-version"]).status === 0;

const run = (command: string, args: ReadonlyArray<string>): string => {
  const result = spawnSync(command, [...args], { encoding: "utf8" });
  if (result.status !== 0) throw new Error(result.stderr);
  return result.stdout;
};
const generate = (...args: ReadonlyArray<string>) => run(realFfmpeg, ["-v", "error", "-y", ...args]);
const picture = ["-f", "lavfi", "-i", "testsrc=s=64x48:r=5:d=1"];
const sound = ["-f", "lavfi", "-i", "sine=d=1"];
const h264Args = ["-c:v", "libx264", "-pix_fmt", "yuv420p"];
const streamsOf = (filePath: string) => {
  const probed = firstCodecs(parsePlayableFacts(run(realFfprobe, playableProbeArgs(filePath))));
  return [probed.video, probed.audio];
};
const rotationOf = (filePath: string) =>
  run(realFfprobe, ["-v", "error", "-show_entries", "stream_side_data=rotation", "-of", "csv=p=0", filePath])
    .replaceAll(",", "")
    .trim();

const realPort = (ffmpeg: string, filePath: string, cacheDir: string) =>
  Effect.runPromise(
    PlayableMedia.pipe(
      Effect.flatMap((media) => media.prepare(ffmpeg, filePath, cacheDir)),
      Effect.provide(
        playableLayer({
          platform: process.platform,
          exists: existsSync,
          mkdir: (directory, options) => {
            mkdirSync(directory, options);
          },
          previews: diskPreviews,
          readHead: (target, bytes) => readFileSync(target).subarray(0, bytes),
          rename: renameSync,
          unlink: unlinkSync,
          stat: (target) => statSync(target),
          backgroundChildSpawnOptions: () => ({ detached: true }),
          lowerChildPriority: () => undefined,
          execFile: (command, args) => Promise.resolve({ stdout: run(command, args) }),
          spawn: (command, args, options) => {
            const child = spawn(command, [...args], {
              detached: options.detached,
              stdio: ["ignore", "ignore", "pipe"],
            });
            return {
              pid: child.pid,
              stderr: { on: (event, listener) => child.stderr.on(event, listener) },
              on: (event, listener) => child.on(event, listener),
            };
          },
        })
      )
    )
  );

// Both versions must give the same answer for the same generated file.
const prepareBoth = async (ffmpeg: string, root: string, filePath: string) => {
  const legacy = await preparePlayableMedia(ffmpeg, filePath, { cacheDir: join(root, "legacy") });
  const port = await realPort(ffmpeg, filePath, join(root, "port"));
  expect(port.mode).toBe(legacy.mode);
  expect(basename(port.playablePath)).toBe(basename(legacy.playablePath));
  return { mode: legacy.mode, paths: [legacy.playablePath, port.playablePath] };
};

const hour = 60 * 60 * 1000;
const copyOf = (digit: string, ending = "mp4") => `${digit.repeat(40)}.${ending}`;

describe("the limit for converted copies", () => {
  let root = "";
  let folder = "";
  // Sparse files, so two gigabytes take no space.
  const put = (name: string, hoursOld: number, bytes = 2_000_000_000, directory = folder) => {
    const target = join(directory, name);
    writeFileSync(target, "");
    truncateSync(target, bytes);
    const at = (Date.now() - hoursOld * hour) / 1000;
    utimesSync(target, at, at);
    return target;
  };
  const names = () => readdirSync(folder).sort();
  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), "vidbee-previews-"));
    folder = join(root, "html5-preview");
    mkdirSync(folder);
  });
  afterEach(() => rmSync(root, { force: true, recursive: true }));

  it("removes the copies unplayed for the longest time and stops at five gigabytes", () => {
    put(copyOf("a"), 50);
    const played = put(copyOf("b", "webm"), 90);
    put(copyOf("c"), 40);
    put(copyOf("d"), 30);
    makePreviewCache(diskPreviews).played(played);
    // A new keeper knows the play only from the file, as after a restart.
    trimPreviewCache(folder);
    expect(names()).toEqual([copyOf("b", "webm"), copyOf("d")]);
    trimPreviewCache(folder);
    expect(names()).toEqual([copyOf("b", "webm"), copyOf("d")]);
  });

  it("keeps every copy while the folder is at its limit", () => {
    put(copyOf("a"), 900, 2_500_000_000);
    put(copyOf("b"), 800, 2_500_000_000);
    makePreviewCache(diskPreviews).trim(folder);
    expect(names()).toEqual([copyOf("a"), copyOf("b")]);
  });

  it("keeps a copy that is attached, just returned or being made", () => {
    let now = Date.now();
    const cache = makePreviewCache({ ...diskPreviews, now: () => now });
    const attached = put(copyOf("a"), 90, 6_000_000_000);
    const making = put(copyOf("b"), 80);
    const returned = put(copyOf("c"), 70);
    put(copyOf("d"), 60);
    put(copyOf("b", "part.mp4"), 80, 10);
    const older = cache.request();
    cache.attached(cache.request(), attached);
    // An older request that ends late does not take the place of the newest one.
    cache.attached(older, returned);
    cache.making(making);
    cache.played(returned);
    cache.trim(folder);
    expect(names()).toEqual([copyOf("a"), copyOf("b"), copyOf("b", "part.mp4"), copyOf("c")]);
    cache.finished(making);
    now += 2 * hour;
    cache.trim(folder);
    expect(names()).toEqual([copyOf("a")]);
    cache.attached(cache.request(), "/library/original.mp4");
    cache.trim(folder);
    expect(names()).toEqual([]);
  });

  it("removes only its own leftovers, and only after a day", () => {
    put(copyOf("a", "part.mp4"), 25, 10);
    put(copyOf("a", "part.mp4.bridge.ts"), 25, 10);
    put(copyOf("b", "part.webm"), 23, 10);
    put(copyOf("b", "part.mp4.bridge.ts"), 23, 10);
    makePreviewCache(diskPreviews).trim(folder);
    expect(names()).toEqual([copyOf("b", "part.mp4.bridge.ts"), copyOf("b", "part.webm")]);
  });

  it("leaves foreign files, subfolders and symlinks alone", () => {
    const outside = put("outside.mp4", 900, 6_000_000_000, root);
    const foreign = [
      "holiday.mp4",
      `${"a".repeat(39)}.mp4`,
      `${"a".repeat(41)}.mp4`,
      `${"A".repeat(40)}.mp4`,
      `${"g".repeat(40)}.mp4`,
      copyOf("a", "mkv"),
      copyOf("a", "mp4.bak"),
      copyOf("a", "mp4\n"),
      copyOf("a", "bridge.ts"),
      copyOf("a", "part.mkv"),
      `x${copyOf("a")}`,
    ];
    for (const name of foreign) put(name, 900, 6_000_000_000);
    mkdirSync(join(folder, copyOf("b")));
    put(copyOf("c"), 900, 6_000_000_000, join(folder, copyOf("b")));
    symlinkSync(outside, join(folder, copyOf("d")));
    symlinkSync(outside, join(folder, copyOf("d", "part.mp4")));
    const before = names();
    put(copyOf("e"), 900, 6_000_000_000);
    makePreviewCache(diskPreviews).trim(folder);
    expect(names()).toEqual(before);
    expect(readdirSync(join(folder, copyOf("b")))).toEqual([copyOf("c")]);
    expect(existsSync(outside)).toBe(true);
  });

  it("does not run on an empty, relative, unexpected, linked or missing folder", () => {
    const touched: Array<string> = [];
    const cache = makePreviewCache({
      ...diskPreviews,
      readDirectory: (directory) => {
        touched.push(directory);
        return readdirSync(directory);
      },
    });
    const other = join(root, "downloads");
    mkdirSync(other);
    put(copyOf("a"), 900, 6_000_000_000, other);
    mkdirSync(join(root, "linked"));
    symlinkSync(other, join(root, "linked", "html5-preview"));
    writeFileSync(join(other, "html5-preview"), "a file");
    for (const directory of [
      "",
      ".",
      "/",
      "html5-preview",
      other,
      root,
      join(root, "linked", "html5-preview"),
      join(other, "html5-preview"),
      join(root, "missing", "html5-preview"),
    ])
      cache.trim(directory);
    expect(touched).toEqual([]);
    expect(existsSync(join(other, copyOf("a")))).toBe(true);
  });

  it("goes on with the next copy when one cannot be removed", () => {
    put(copyOf("a"), 90, 3_000_000_000);
    put(copyOf("b"), 80, 3_000_000_000);
    put(copyOf("c"), 70, 3_000_000_000);
    makePreviewCache({
      ...diskPreviews,
      unlink: (filePath) => {
        if (basename(filePath) === copyOf("a")) throw new Error("EBUSY");
        unlinkSync(filePath);
      },
    }).trim(folder);
    expect(names()).toEqual([copyOf("a")]);
  });
});

describe.skipIf(!hasFfmpeg)("real media", () => {
  let root = "";
  beforeAll(() => {
    root = mkdtempSync(join(tmpdir(), "vidbee-playable-"));
    generate(...picture, ...sound, ...h264Args, "-c:a", "aac", join(root, "plain.mkv"));
    generate("-i", join(root, "plain.mkv"), "-c", "copy", "-f", "matroska", "-live", "1", join(root, "live.mkv"));
    generate(...picture, ...sound, "-c:v", "libaom-av1", "-cpu-used", "8", "-c:a", "ac3", join(root, "av1.mkv"));
    generate(...picture, ...sound, ...h264Args, "-c:a", "alac", join(root, "flat.mov"));
    generate("-display_rotation", "90", "-i", join(root, "flat.mov"), "-c", "copy", join(root, "phone.mov"));
    const plain = join(root, "plain.mkv");
    for (const ending of ["mkv", "mov"])
      generate("-i", plain, "-c", "copy", "-output_ts_offset", "5", join(root, `late.${ending}`));
    const quiet = ["-i", plain, "-itsoffset", "0.6", "-i", plain, "-map", "0:v", "-map", "1:a", "-c", "copy"];
    generate(...quiet, join(root, "quiet.mkv"));
    writeFileSync(join(root, "cut.mkv"), readFileSync(plain).subarray(0, -2000));
    // An ffmpeg that dies by a signal on each direct copy into MP4, as some builds do.
    mkdirSync(join(root, "crash"));
    writeFileSync(
      join(root, "crash", "ffmpeg"),
      `#!/bin/sh\ncase "$*" in *.bridge.ts*|*libx264*) exec "${realFfmpeg}" "$@";; esac\nkill -SEGV $$\n`,
      { mode: 0o755 }
    );
    writeFileSync(join(root, "crash", "ffprobe"), `#!/bin/sh\nexec "${realFfprobe}" "$@"\n`, { mode: 0o755 });
  }, 60_000);
  afterAll(() => rmSync(root, { force: true, recursive: true }));

  it("plays an indexed MKV as it is and converts one without an index", async () => {
    const plain = await prepareBoth(realFfmpeg, root, join(root, "plain.mkv"));
    expect(plain.paths).toEqual([join(root, "plain.mkv"), join(root, "plain.mkv")]);
    const live = await prepareBoth(realFfmpeg, root, join(root, "live.mkv"));
    expect(live.mode).toBe("remux");
    for (const copy of live.paths) expect(streamsOf(copy)).toEqual(["h264", "aac"]);
  }, 60_000);

  it.each(["late.mkv", "late.mov", "quiet.mkv", "cut.mkv"])(
    "converts %s, whose times the player would show wrong",
    async (name) => {
      const made = await prepareBoth(realFfmpeg, root, join(root, name));
      expect(made.mode).toBe("remux");
      for (const copy of made.paths) {
        const start = run(realFfprobe, ["-v", "error", "-show_entries", "format=start_time", "-of", "csv=p=0", copy]);
        expect(Number(start)).toBeLessThan(0.05);
      }
    },
    60_000
  );

  it("keeps the AV1 picture and the rotation in a copy", async () => {
    const av1 = await prepareBoth(realFfmpeg, root, join(root, "av1.mkv"));
    expect(av1.mode).toBe("remux");
    for (const copy of av1.paths) expect(streamsOf(copy)).toEqual(["av1", "aac"]);
    const phone = await prepareBoth(realFfmpeg, root, join(root, "phone.mov"));
    expect(phone.mode).toBe("remux");
    expect(rotationOf(join(root, "phone.mov"))).not.toBe("");
    for (const copy of phone.paths) expect(rotationOf(copy)).toBe(rotationOf(join(root, "phone.mov")));
  }, 60_000);

  it("records a play in the copy and trims the folder after a conversion", async () => {
    const source = join(root, "live.mkv");
    const before = statSync(source).mtimeMs;
    const prepares = [
      (folder: string) => preparePlayableMedia(realFfmpeg, source, { cacheDir: folder }),
      (folder: string) => realPort(realFfmpeg, source, folder),
    ];
    for (const [index, prepare] of prepares.entries()) {
      const folder = join(root, `limit-${index}`, "html5-preview");
      mkdirSync(folder, { recursive: true });
      for (const [digit, seconds] of [
        ["a", 1000],
        ["b", 2000],
      ] as const) {
        writeFileSync(join(folder, copyOf(digit)), "");
        truncateSync(join(folder, copyOf(digit)), 3_000_000_000);
        utimesSync(join(folder, copyOf(digit)), seconds, seconds);
      }
      const { playablePath } = await prepare(folder);
      expect(readdirSync(folder).sort()).toEqual([basename(playablePath), copyOf("b")].sort());
      utimesSync(playablePath, 1000, 1000);
      expect((await prepare(folder)).playablePath).toBe(playablePath);
      expect(Date.now() - statSync(playablePath).mtimeMs).toBeLessThan(hour);
    }
    expect(statSync(source).mtimeMs).toBe(before);
  }, 60_000);

  it.skipIf(process.platform === "win32")(
    "falls back after a crash and never accepts a copy that lost its picture",
    async () => {
      const crashRoot = join(root, "crash-copies");
      const crashing = join(root, "crash", "ffmpeg");
      const flat = await prepareBoth(crashing, crashRoot, join(root, "flat.mov"));
      expect(flat.mode).toBe("remux");
      for (const copy of flat.paths) expect(streamsOf(copy)).toEqual(["h264", "aac"]);
      const av1 = await prepareBoth(crashing, crashRoot, join(root, "av1.mkv"));
      expect(av1.mode).toBe("transcode");
      for (const copy of av1.paths) expect(streamsOf(copy)).toEqual(["h264", "aac"]);
      expect(readdirSync(join(crashRoot, "legacy")).filter((name) => name.includes(".part"))).toEqual([]);
      expect(readdirSync(join(crashRoot, "port")).filter((name) => name.includes(".part"))).toEqual([]);
    },
    60_000
  );
});

it.effect("an omitted export artifact loads the thread and a false overwrite uses wx", () =>
  Effect.gen(function* () {
    const flags: Array<string> = [];
    const loaded: Array<string> = [];
    const storedHtml = new Map<string, string>();
    const writtenPdf: Array<Uint8Array> = [];
    const exporter = yield* DesktopExport.pipe(
      Effect.provide(
        exportLayer({
          embed: (markdown, artifacts) => Promise.resolve(`${markdown}\n${artifacts[0]?.name ?? ""}`),
          loadArtifacts: (threadId) => {
            loaded.push(threadId);
            const decoded = S.decodeUnknownResult(AgentArtifact)({
              id: "artifact-1",
              threadId,
              runId: "run-1",
              kind: "image",
              name: "shot.png",
              path: "/fixture/shot.png",
              start: 0,
            });
            return Promise.resolve(Result.isSuccess(decoded) ? [decoded.success] : undefined);
          },
          renderHtml: (markdown) => markdown,
          tmpdir: () => "/fixture/tmp",
          mkdtemp: (prefix) => Promise.resolve(`${prefix}dir`),
          writeHtml: (file, html) => {
            storedHtml.set(file, html);
            return Promise.resolve(undefined);
          },
          printPdf: (htmlPath) => Promise.resolve(new TextEncoder().encode(storedHtml.get(htmlPath) ?? "")),
          rm: () => Promise.resolve(undefined),
          writeFile: (_path, bytes, flag) => {
            writtenPdf.push(bytes);
            flags.push(flag);
            return Promise.resolve(undefined);
          },
        })
      )
    );
    yield* exporter.writePdf("/fixture/out.pdf", { markdown: "Body", threadId: "thread-1" });
    expect(loaded).toEqual(["thread-1"]);
    expect(flags).toEqual(["w"]);
    expect(new TextDecoder().decode(writtenPdf[0] ?? new Uint8Array())).toContain("shot.png");
    yield* exporter.writePdf("/fixture/out.pdf", {
      markdown: "Body",
      threadId: "thread-1",
      artifacts: [],
      overwrite: false,
    });
    expect(loaded).toEqual(["thread-1"]);
    expect(flags).toEqual(["w", "wx"]);
  })
);

it.effect("thumbnail cache keeps app file and data urls and evicts a bad image", () =>
  Effect.gen(function* () {
    const unlinked: Array<string> = [];
    const png = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1]);
    const cache = yield* ThumbnailCache.pipe(
      Effect.provide(
        cacheLayer({
          userDataPath: () => "/fixture",
          existsSync: () => true,
          mkdirSync: () => undefined,
          randomId: () => "id",
          logError: () => undefined,
          readHead: () => Promise.resolve(new Uint8Array()),
          rename: () => Promise.resolve(undefined),
          rm: () => Promise.resolve(undefined),
          stat: () => Promise.reject(codeError("ENOENT")),
          unlink: (filePath) => {
            unlinked.push(filePath);
            return Promise.resolve(undefined);
          },
          writeFile: () => Promise.resolve(undefined),
          fetchThumbnail: () => Promise.reject(new Error("fetch failed")),
        })
      )
    );
    expect(yield* cache.pathFor("vidbee://thumbnails/a.jpg")).toBe("vidbee://thumbnails/a.jpg");
    expect(yield* cache.pathFor("file:///clip.png")).toBe("file:///clip.png");
    expect(yield* cache.pathFor("data:image/png;base64,aaaa")).toBe("data:image/png;base64,aaaa");
    const missed = yield* cache.pathFor("https://cdn.example/thumb.png");
    expect(missed).toBe(null);
    expect(missed).not.toBe("https://cdn.example/thumb.png");
    const stored: { [path: string]: Uint8Array } = {};
    const replaced = yield* ThumbnailCache.pipe(
      Effect.flatMap((service) => service.pathFor("https://cdn.example/bad.jpg")),
      Effect.provide(
        cacheLayer({
          userDataPath: () => "/fixture",
          existsSync: () => true,
          mkdirSync: () => undefined,
          randomId: () => "id",
          logError: () => undefined,
          readHead: () => Promise.resolve(png),
          rename: (from, to) => {
            const bytes = stored[from];
            if (bytes !== undefined) stored[to] = bytes;
            return Promise.resolve(undefined);
          },
          rm: () => Promise.resolve(undefined),
          stat: (filePath) =>
            filePath.endsWith(".jpg") || stored[filePath] !== undefined
              ? Promise.resolve({ isFile: () => true, size: 9 })
              : Promise.reject(codeError("ENOENT")),
          unlink: (filePath) => {
            unlinked.push(filePath);
            delete stored[filePath];
            return Promise.resolve(undefined);
          },
          writeFile: (filePath, bytes) => {
            stored[filePath] = bytes;
            return Promise.resolve(undefined);
          },
          fetchThumbnail: () => Promise.resolve({ buffer: png, contentType: "image/png" }),
        })
      )
    );
    expect(unlinked.some((filePath) => filePath.endsWith(".jpg"))).toBe(true);
    expect(replaced === null || Str.startsWith("vidbee://")(replaced)).toBe(true);
  })
);

it.effect("a current prepare logs the legacy success line and a NaN cap admits nobody", () =>
  Effect.gen(function* () {
    const logs: Array<string> = [];
    const player = yield* Player.pipe(
      Effect.provide(
        playerLayer({
          exists: () => true,
          nativeAudio: () => false,
          cacheDir: () => "/fixture/preview",
          ffmpegPath: () => Promise.resolve("ffmpeg"),
          prepare: () => Promise.resolve({ mode: "remux", playablePath: "/fixture/preview/clip.mp4" }),
          logInfo: (message, mode, playablePath) => {
            logs.push(`${message} ${mode} ${playablePath}`);
          },
          logWarn: () => undefined,
          syncIconMenu: () => undefined,
        })
      )
    );
    const decoded = S.decodeResult(PlayerAttachInput)({ filePath: "/clip.mp4" });
    if (!Result.isSuccess(decoded)) return;
    const attached = yield* player.attach(decoded.success);
    expect(attached.playablePath).toBe("/fixture/preview/clip.mp4");
    expect(logs).toEqual(["Prepared in-page media: remux /fixture/preview/clip.mp4"]);
    yield* player.dispose;
    const limiter = yield* makeLimiter(Number.NaN);
    let ran = false;
    const fiber = yield* Effect.forkChild(
      limiter.run(
        Effect.sync(() => {
          ran = true;
        })
      )
    );
    yield* Effect.yieldNow;
    expect(ran).toBe(false);
    yield* Fiber.interrupt(fiber);
  })
);

it.effect("a rejected external open returns false and a non-darwin share does not call share", () =>
  Effect.gen(function* () {
    const logs: Array<string> = [];
    const refusal = new Error("blocked");
    const opened = yield* Files.pipe(
      Effect.flatMap((files) => files.openExternal("https://example.test")),
      Effect.provide(
        filesLayer(
          hosts({
            openExternal: () => Promise.reject(refusal),
            logError: (message, error) => {
              logs.push(`${message} ${error instanceof Error ? error.message : String(error)}`);
              expect(error).toBe(refusal);
            },
          })
        )
      )
    );
    expect(opened).toBe(false);
    expect(logs).toEqual(["Failed to open external URL: blocked"]);
    const warned = yield* Files.pipe(
      Effect.flatMap((files) => files.openExternal("file:///tmp/a")),
      Effect.provide(
        filesLayer(
          hosts({
            logWarn: (message) => {
              logs.push(message);
            },
          })
        )
      )
    );
    expect(warned).toBe(false);
    expect(logs[1]).toBe("Refused to open a non-web URL externally");
    const shares: Array<string> = [];
    const shared = yield* Files.pipe(
      Effect.flatMap((files) => files.shareFile({ data: Uint8Array.from([1]), fileName: "clip.png" })),
      Effect.provide(
        filesLayer(
          hosts({
            platform: "linux",
            share: (fileName) => {
              shares.push(fileName);
              return Promise.resolve(true);
            },
          })
        )
      )
    );
    expect(shared).toBe(false);
    expect(shares).toEqual([]);
    const paths = yield* Files.pipe(
      Effect.flatMap((files) => files.readClipboardFilePaths),
      Effect.provide(
        filesLayer(
          hosts({
            platform: "darwin",
            clipboardRead: () => "file:///tmp/a\n",
            fileUrlToPath: () => "/tmp/a",
          })
        )
      )
    );
    expect(paths).toEqual(["/tmp/a"]);
  })
);

it.effect("thumbnail cache logs the legacy prefix, writes wx, and dedups one url", () =>
  Effect.gen(function* () {
    const logs: Array<string> = [];
    const failure = new Error("fetch failed");
    const missed = yield* ThumbnailCache.pipe(
      Effect.flatMap((cache) => cache.pathFor("https://cdn.example/miss.png")),
      Effect.provide(
        cacheLayer({
          userDataPath: () => "/fixture",
          existsSync: () => false,
          mkdirSync: (_directory, options) => {
            expect(options).toEqual({ recursive: true });
          },
          randomId: () => "id",
          logError: (message, error) => {
            logs.push(message);
            expect(error).toBe(failure);
          },
          readHead: () => Promise.resolve(new Uint8Array()),
          rename: () => Promise.resolve(undefined),
          rm: () => Promise.resolve(undefined),
          stat: () => Promise.reject(codeError("ENOENT")),
          unlink: () => Promise.resolve(undefined),
          writeFile: () => Promise.resolve(undefined),
          fetchThumbnail: () => Promise.reject(failure),
        })
      )
    );
    expect(missed).toBe(null);
    expect(logs).toEqual(["Failed to cache thumbnail:"]);
    const writes: Array<{ readonly filePath: string; readonly flag: string }> = [];
    const renamed: Array<string> = [];
    const png = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1]);
    let fetches = 0;
    let releaseFetch: (() => void) | undefined;
    const gate = new Promise<void>((resolve) => {
      releaseFetch = resolve;
    });
    const disk = {
      userDataPath: () => "/fixture",
      existsSync: () => false,
      mkdirSync: () => undefined,
      randomId: () => "id",
      logError: () => undefined,
      readHead: () => Promise.resolve(png),
      rename: (from: string) => {
        renamed.push(from);
        return Promise.resolve(undefined);
      },
      rm: () => Promise.resolve(undefined),
      stat: () => Promise.reject(codeError("ENOENT")),
      unlink: () => Promise.resolve(undefined),
      writeFile: (filePath: string, _bytes: Uint8Array, flag: "wx") => {
        writes.push({ filePath, flag });
        return Promise.resolve(undefined);
      },
      fetchThumbnail: () => {
        fetches += 1;
        return gate.then(() => ({ buffer: png, contentType: "image/png" }));
      },
    };
    const cache = yield* ThumbnailCache.pipe(Effect.provide(cacheLayer(disk)));
    const first = yield* Effect.forkChild(cache.pathFor("https://cdn.example/same.png"));
    yield* Effect.yieldNow;
    const secondFiber = yield* Effect.forkChild(cache.pathFor("https://cdn.example/same.png"));
    yield* Effect.yieldNow;
    if (releaseFetch !== undefined) releaseFetch();
    const second = yield* Fiber.join(secondFiber);
    yield* Fiber.join(first);
    expect(fetches).toBe(1);
    expect(second === null || Str.startsWith("vidbee://")(second)).toBe(true);
    expect(writes.some((row) => row.flag === "wx" && row.filePath.endsWith(".id.tmp"))).toBe(true);
    expect(renamed.some((filePath) => filePath.endsWith(".id.tmp"))).toBe(true);
  })
);

it.effect("thumbnail fetch uses the 15000 ms deadline and the legacy body errors", () =>
  Effect.gen(function* () {
    const seen: Array<number> = [];
    const timeout = AbortSignal.timeout.bind(AbortSignal);
    AbortSignal.timeout = (milliseconds: number) => {
      seen.push(milliseconds);
      return timeout(60_000);
    };
    try {
      let aborted = false;
      const http = yield* makeThumbnailHttp({
        fetch: (_url, signal) => {
          signal.addEventListener("abort", () => {
            aborted = true;
          });
          return Promise.resolve(
            new Response(Uint8Array.from([1, 2, 3]), { status: 200, headers: { "content-type": "image/png" } })
          );
        },
      });
      yield* http.fetchThumbnail("http://fixture/slow");
      expect(seen).toEqual([15_000]);
      expect(aborted).toBe(false);
    } finally {
      AbortSignal.timeout = timeout;
    }
    const emptyHttp = yield* makeThumbnailHttp({
      fetch: () =>
        Promise.resolve(new Response(new Uint8Array(), { status: 200, headers: { "content-type": "image/png" } })),
    });
    const empty = failureError(yield* Effect.exit(emptyHttp.fetchThumbnail("http://fixture/empty-body")));
    expect(empty?.legacyMessage).toBe("Thumbnail response is empty");
    const missingHttp = yield* makeThumbnailHttp({
      fetch: () => Promise.resolve(new Response(null, { status: 200, headers: { "content-type": "image/png" } })),
    });
    const missingBody = failureError(yield* Effect.exit(missingHttp.fetchThumbnail("http://fixture/nobody")));
    expect(missingBody?.legacyMessage).toBe("Thumbnail response has no body");
    const stream = new ReadableStream({
      start(controller) {
        controller.enqueue(new Uint8Array(80));
        controller.enqueue(new Uint8Array(80));
        controller.close();
      },
    });
    const limited = yield* makeThumbnailHttp({
      fetch: () => Promise.resolve(new Response(stream, { status: 200, headers: { "content-type": "image/png" } })),
    });
    const overflow = failureError(
      yield* Effect.exit(limited.fetchThumbnail("http://fixture/stream", { maxBytes: 100 }))
    );
    expect(overflow?.legacyMessage).toBe("Thumbnail exceeds size limit");
  })
);

it.effect("historical thumbnail player and fs channels register once", () =>
  Effect.sync(() => {
    const before = ipc.handles.length;
    const thumbnail = {
      getThumbnailPath: (_context: IpcContext, _url: string | null | undefined) => Promise.resolve(null),
      getLocalPoster: (
        _context: IpcContext,
        _request: { filePath?: string | null; directory?: string | null } | null | undefined
      ) => Promise.resolve(null),
    };
    bindThumbnail(thumbnail);
    const first = ipc.handles.find((row) => row.channel === "thumbnail.getThumbnailPath");
    bindThumbnail(thumbnail);
    const thumbnailHandles = ipc.handles.filter((row) => row.channel === "thumbnail.getThumbnailPath");
    expect(thumbnailHandles.length).toBe(1);
    expect(
      first !== undefined &&
        thumbnailHandles[0] !== undefined &&
        Object.is(thumbnailHandles[0].listener, first.listener)
    ).toBe(true);
    bindPlayer({
      attach: (_context: IpcContext, _input: { readonly filePath: string }) =>
        Promise.resolve({ playablePath: "/clip.mp4" }),
      detach: (_context: IpcContext) => Promise.resolve(undefined),
      syncIconMenu: (
        _context: IpcContext,
        _state: { canNext: boolean; canPrevious: boolean; canToggle: boolean; playing: boolean }
      ) => undefined,
    });
    bindFiles({
      copyFileToClipboard: () => false,
      deleteFile: () => false,
      fileExists: () => false,
      getDefaultDownloadPath: () => "/fixture",
      openExternal: () => false,
      openFile: () => false,
      openFileLocation: () => false,
      openMacFilesAndFoldersSettings: () => false,
      readClipboardFilePaths: () => [],
      saveBinaryFile: () => null,
      saveImageCopy: () => null,
      saveMarkdownPdf: () => null,
      saveSplitShareImage: () => null,
      saveTextFile: () => null,
      selectDirectory: () => null,
      selectFile: () => null,
      selectMediaFiles: () => [],
      shareFile: () => false,
      showDownloadCompletedNotification: () => false,
      validateCookiesFile: () => ({ valid: true }),
    });
    const channels = ipc.handles.slice(before).map((row) => row.channel);
    expect(channels).toEqual([
      "thumbnail.getThumbnailPath",
      "thumbnail.getLocalPoster",
      "player.attach",
      "player.detach",
      "player.syncIconMenu",
      "fs.readClipboardFilePaths",
      "fs.selectDirectory",
      "fs.selectFile",
      "fs.selectMediaFiles",
      "fs.saveTextFile",
      "fs.saveMarkdownPdf",
      "fs.saveBinaryFile",
      // 2026-12-06 (feat/image-editor): owner-approved addition, PLAN.md amendments 2026-12-06.
      "fs.saveImageCopy",
      "fs.saveSplitShareImage",
      "fs.shareFile",
      "fs.validateCookiesFile",
      "fs.getDefaultDownloadPath",
      "fs.openFileLocation",
      "fs.openFile",
      "fs.copyFileToClipboard",
      "fs.openExternal",
      "fs.openMacFilesAndFoldersSettings",
      "fs.showDownloadCompletedNotification",
      "fs.fileExists",
      "fs.deleteFile",
    ]);
  })
);
