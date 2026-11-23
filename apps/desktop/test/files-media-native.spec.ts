import { expect, it } from "@effect/vitest";
import * as Cause from "effect/Cause";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Fiber from "effect/Fiber";
import * as Result from "effect/Result";
import * as S from "effect/Schema";
import * as Str from "effect/String";
import { makeLimiter } from "../src/main/lib/Concurrency.layer.js";
import { layer as exportLayer } from "../src/main/lib/DesktopExport.layer.js";
import { DesktopExport } from "../src/main/lib/DesktopExport.service.js";
import { layer as filesLayer, sanitizePath } from "../src/main/lib/Files.layer.js";
import { Files } from "../src/main/lib/Files.service.js";
import { MainFailure } from "../src/main/lib/MainFailure.errors.js";
import { adaptFilesFailure, carry, carryMapped, tryHost, unwrapLegacy } from "../src/main/lib/MediaFiles.driver.js";
import { layer as playerLayer } from "../src/main/lib/Player.layer.js";
import { Player } from "../src/main/lib/Player.service.js";
import { runPoster } from "../src/main/lib/PosterProcess.driver.js";
import { makeThumbnailHttp } from "../src/main/lib/ThumbnailHttp.driver.js";
import { DownloadsFailure, ExportVideoSource, PlayerAttachInput } from "../src/shared/Downloads.model.js";
import type { FilesHosts } from "../src/main/lib/Files.layer.js";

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
  readSample: () => Promise.resolve(new Uint8Array()),
  unlink: () => Promise.resolve(undefined),
  rmdir: () => Promise.resolve(undefined),
  readdir: () => Promise.resolve([]),
  openPath: () => Promise.resolve(""),
  openExternal: () => Promise.resolve(undefined),
  reveal: () => undefined,
  isWebUrl: (url) => Str.startsWith("https:")(url),
  copyFile: () => Promise.resolve(undefined),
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

const failureError = (exit: Exit.Exit<unknown, MainFailure>): MainFailure | undefined => {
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
      const failure = failureError(exit);
      expect(failure?.original).toBe(writeOriginal);
      expect(failure?.legacyMessage).toBe("filesystem");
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

it.effect("the limiter releases the earliest waiter and a fifth thumbnail waits outside the slot", () =>
  Effect.gen(function* () {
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
  })
);

const missing = Object.assign(new Error("Media file is missing: /clip.mp4"), { code: "ENOENT" });

it.layer(
  playerLayer({
    attach: () => Promise.reject(missing),
    detach: () => Promise.resolve(undefined),
    dispose: () => Promise.resolve(undefined),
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
      const posterExit = yield* Effect.exit(runPoster({ run: () => Promise.resolve(3) }, "ffmpeg", ["-i", "in"], 1000));
      const poster = failureError(posterExit);
      const posterError = poster?.original;
      expect(posterError instanceof Error && posterError.message).toBe("ffmpeg exited 3");
      expect(posterError instanceof Error && "code" in posterError && posterError.code).toBe(3);
      const decoded = S.decodeResult(PlayerAttachInput)({ filePath: "/clip.mp4" });
      expect(Result.isSuccess(decoded)).toBe(true);
      if (!Result.isSuccess(decoded)) return;
      const player = yield* Player;
      const attachedExit = yield* Effect.exit(player.attach(decoded.success));
      const attached = failureError(attachedExit);
      expect(unwrapLegacy(attached)).toBe(missing);
    })
  );
});

const written: Array<Uint8Array> = [];

it.layer(
  exportLayer({
    embed: (markdown) => Promise.resolve(markdown),
    renderHtml: (markdown, _title, _thinkingLabel, source) => {
      const url = source === undefined ? "" : source.url;
      return `Made with VidBeep\n${markdown}\n${url}`;
    },
    printPdf: (html) => Promise.resolve(new TextEncoder().encode(html)),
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
