import { it } from "@effect/vitest";
import { VIDBEE_EXTENSION_ORIGIN } from "@vidbee/downloader-core/cookie-setup";
import { layerFromShared, makeState } from "@vidbee/task-queue/SourceAdmission.layer";
import { SourceAdmission } from "@vidbee/task-queue/SourceAdmission.service";
import * as Arr from "effect/Array";
import * as Cause from "effect/Cause";
import * as Deferred from "effect/Deferred";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import * as S from "effect/Schema";
import * as Str from "effect/String";
import * as TestClock from "effect/testing/TestClock";
import { expect } from "vitest";
import { makeSubscriptions } from "../src/main/ipc/DocumentSubscriptions.service.js";
import { CaptureCardFamily, CaptureMermaidFamily } from "../src/main/ipc/RegistrationPolicy.model.js";
import {
  inspectBrowserCookieAccess,
  inspectCookiesFileHealth,
  isFsPermissionDenied,
  probeCookieDatabasePaths,
  resolveBrowserProfileDirectory,
} from "../src/main/lib/BrowserCookieFiles.driver.js";
import { browserCookiesLayer } from "../src/main/lib/BrowserCookies.layer.js";
import { BrowserCookies } from "../src/main/lib/BrowserCookies.service.js";
import { dedicatedSessionLayer } from "../src/main/lib/DedicatedSession.layer.js";
import { DedicatedSession } from "../src/main/lib/DedicatedSession.service.js";
import { acceptShareCaptureReady, desktopCaptureLayer } from "../src/main/lib/DesktopCapture.layer.js";
import { makeExtensionCookieHost } from "../src/main/lib/ExtensionCookies.layer.js";
import { ExtensionCookies } from "../src/main/lib/ExtensionCookies.service.js";
import { MainFailure } from "../src/main/lib/MainFailure.errors.js";
import { lease, ProfileLease, profileLeaseLayer } from "../src/main/lib/ProfileLease.layer.js";
import { ShareCapture } from "../src/main/lib/ShareCapture.service.js";
import { saveSplitShareImageFiles, shareImageSlices, splitShareImage } from "../src/main/lib/ShareImage.model.js";
import { DeliveryError } from "../src/renderer/src/transport/DocumentDelivery.errors.js";
import { MermaidPayload } from "../src/shared/Downloads.model.js";
import { SHARE_CARD_WIDTH } from "../src/shared/types/share-card.js";
import { runtime } from "./TransportRuntime.entry.js";
import type { BrowserCookieFiles } from "../src/main/lib/BrowserCookieFiles.driver.js";
import type {
  DedicatedSessionChild,
  DedicatedSessionHost,
  DedicatedSessionSpawn,
} from "../src/main/lib/DedicatedSession.layer.js";
import type {
  ShareCaptureDriver,
  ShareCaptureFrame,
  ShareCaptureReadyMessage,
} from "../src/main/lib/ShareCapture.driver.js";
import type { ShareBitmap, ShareImageCodec } from "../src/main/lib/ShareImage.model.js";
import type { Token } from "../src/renderer/src/transport/DocumentDelivery.model.js";
import type { SharePayload } from "../src/shared/Downloads.model.js";

const identity = { client: "c", document: "d", epoch: "epoch", generation: 1 };
const ownerOf = () => makeSubscriptions({ identity, onTerminal: () => {} });
const cardPayload: SharePayload = {
  kind: "caption",
  quote: { after: "", before: "", endMs: 1, quote: "text", startMs: 0 },
  tagline: "tag",
};
const registrationClosed = (exit: Exit.Exit<unknown, unknown>) => {
  expect(Exit.isFailure(exit)).toBe(true);
  if (!Exit.isFailure(exit)) return;
  const error = Cause.squash(exit.cause);
  const carried = S.is(MainFailure)(error) ? error.original : error;
  expect(S.is(DeliveryError)(carried)).toBe(true);
  if (S.is(DeliveryError)(carried)) expect(carried.reason).toBe("RegistrationClosed");
};
const frame = (): ShareCaptureFrame => ({
  bitmap: new Uint8Array([1, 2, 3, 4]),
  crop: () => frame(),
  empty: false,
  height: 2,
  marker: 1,
  png: () => new Uint8Array([137, 80, 78, 71]),
  width: 2,
});
const bitmap = (): ShareBitmap => ({
  empty: false,
  height: 1,
  toBitmap: () => new Uint8Array([1, 2, 3, 4]),
  toPng: () => new Uint8Array([137, 80, 78, 71]),
  width: 1,
});
const pngBytes = new Uint8Array([137, 80, 78, 71]);
const markerBitmap = (width: number, color: number): Uint8Array => {
  const bytes = new Uint8Array(Math.max(width, 1) * 4);
  const offset = (width - 1) * 4;
  bytes[offset] = color & 0xff;
  bytes[offset + 1] = (color >> 8) & 0xff;
  bytes[offset + 2] = (color >> 16) & 0xff;
  return bytes;
};
interface HarnessPaint {
  readonly emptyCrop?: boolean;
  readonly emptyFrame?: boolean;
  readonly emptyPng?: boolean;
  readonly emptyStrip?: boolean;
  readonly failLoad?: boolean;
  readonly hold?: boolean;
  readonly silentReady?: boolean;
  readonly slowLoad?: boolean;
  readonly throwReset?: boolean;
  readonly widen?: boolean;
  readonly wrongMarker?: boolean;
}
const captureHarness = (paint: HarnessPaint = {}, scale = 1, stitched: Uint8Array = pngBytes) => {
  const trace: string[] = [];
  let created = 0;
  let requests = 0;
  let paintRemoved = 0;
  let sentEarly = false;
  let paintCount = 0;
  let waiter: Deferred.Deferred<void> | undefined;
  let ready: ((sender: { readonly id: number }, message: ShareCaptureReadyMessage) => void) | undefined;
  let onSend: ((requestId: number) => void) | undefined;
  let content = { height: 2, width: 3 };
  let loads = 0;
  const driver: ShareCaptureDriver = {
    create: (options) => {
      created += 1;
      trace.push("create");
      trace.push(`offscreen:${options.webPreferences.offscreen}`);
      trace.push(`background:${options.backgroundColor}`);
      trace.push(`throttle:${options.webPreferences.backgroundThrottling}`);
      trace.push(`preload:${Str.endsWith("preload/index.js")(options.webPreferences.preload)}`);
      let destroyed = false;
      return {
        destroy: () => {
          destroyed = true;
          trace.push("destroy");
        },
        destroyed: () => destroyed,
        execute: (script) => {
          trace.push(`execute:${script}`);
          const reset =
            paint.throwReset === true &&
            Str.includes("top='-0px'")(script) &&
            !Str.includes("data-share-capture-marker")(script);
          if (reset) {
            return Effect.fail(
              MainFailure.make({
                legacyMessage: "reset failed",
                operation: "execute",
                original: new Error("reset failed"),
              })
            );
          }
          return Effect.succeed(script === "window.devicePixelRatio" ? scale : undefined);
        },
        id: 7,
        invalidate: () => {
          trace.push("invalidate");
        },
        listenPaint: (listener) => {
          trace.push("listen-paint");
          paintCount += 1;
          if (paint.silentReady === true)
            return () => {
              paintRemoved += 1;
            };
          if (paint.hold !== true) {
            const pixelWidth = content.width * scale;
            const pixelHeight = content.height * scale;
            const color = paint.wrongMarker === true ? 0 : paintCount;
            const croppedWidth = paint.widen === true && paintCount > 1 ? pixelWidth + 1 : pixelWidth;
            const stripEmpty = paint.emptyStrip === true && paintCount > 1;
            listener({
              bitmap: markerBitmap(pixelWidth, color),
              crop: (rect) => ({
                bitmap: stripEmpty ? new Uint8Array(0) : markerBitmap(croppedWidth, color),
                crop: () => frame(),
                empty: paint.emptyCrop === true,
                height: stripEmpty ? 0 : rect.height,
                marker: color,
                png: () => (paint.emptyPng === true ? new Uint8Array(0) : pngBytes),
                width: stripEmpty ? 0 : croppedWidth,
              }),
              empty: paint.emptyFrame === true,
              height: pixelHeight,
              marker: color,
              png: () => (paint.emptyPng === true ? new Uint8Array(0) : pngBytes),
              width: pixelWidth,
            });
          }
          return () => {
            paintRemoved += 1;
            trace.push("unlisten-paint");
          };
        },
        load: (url) => {
          loads += 1;
          if (paint.failLoad === true && loads === 1) {
            trace.push("load");
            return Effect.fail(
              MainFailure.make({
                legacyMessage: "load failed",
                operation: "load",
                original: new Error("load failed"),
              })
            );
          }
          if (paint.slowLoad === true) {
            return Effect.gen(function* () {
              trace.push("load");
              trace.push(`url:${Str.endsWith("#/share-capture")(url)}`);
              yield* Effect.sleep("100 millis");
              trace.push("ready:0");
              ready?.({ id: 7 }, { height: 1, requestId: 0, width: 1 });
            });
          }
          return Effect.sync(() => {
            trace.push("load");
            trace.push(`url:${Str.endsWith("#/share-capture")(url)}`);
            if (paint.silentReady === true) return;
            trace.push("ready:0");
            ready?.({ id: 7 }, { height: 1, requestId: 0, width: 1 });
          });
        },
        onClosed: () => undefined,
        send: (channel, message) => {
          requests += 1;
          trace.push(`send:${channel}`);
          const requestId =
            typeof message === "object" &&
            message !== null &&
            "requestId" in message &&
            typeof message.requestId === "number"
              ? message.requestId
              : requests;
          trace.push(`request:${requestId}`);
          onSend?.(requestId);
          if (waiter !== undefined) {
            Deferred.doneUnsafe(waiter, Effect.void);
            waiter = undefined;
          } else sentEarly = true;
        },
        sender: { id: 7 },
        setBackgroundThrottling: (value) => {
          trace.push(`background-throttling:${value}`);
        },
        setContentSize: (width, height) => {
          content = { height, width };
          trace.push(`size:${width}x${height}`);
        },
      };
    },
    images: { fromBitmap: () => bitmap(), fromPng: () => bitmap() },
    listenReady: (handler) => {
      ready = handler;
      trace.push("listen-ready");
      return () => {
        ready = undefined;
        trace.push("unlisten-ready");
      };
    },
    stitch: (strips) => {
      trace.push(`stitch:${strips.length}`);
      return stitched;
    },
    writeImage: () => trace.push("clipboard"),
  };
  const arm = Effect.suspend(() => {
    if (sentEarly) {
      sentEarly = false;
      return Effect.void;
    }
    const deferred = Deferred.makeUnsafe<void>();
    waiter = deferred;
    return Deferred.await(deferred);
  });
  return {
    arm,
    created: () => created,
    driver,
    emit: (sender: number, message: ShareCaptureReadyMessage) => ready?.({ id: sender }, message),
    paintRemoved: () => paintRemoved,
    setOnSend: (hook: ((requestId: number) => void) | undefined) => {
      onSend = hook;
    },
    request: () => requests,
    trace,
  };
};
const memoryFiles = (directories: ReadonlyArray<string>, text = ""): BrowserCookieFiles => ({
  exists: (target) => directories.includes(target) || (text.length > 0 && Str.endsWith("cookies.txt")(target)),
  home: "/fixture/home",
  includesSeparator: (target) => Str.includes("/")(target),
  isAbsolute: (target) => Str.startsWith("/")(target),
  isDirectory: (target) => directories.includes(target),
  join: (...parts) => Arr.join(parts, "/"),
  listDirectories: (target) =>
    Arr.map(
      Arr.filter(
        directories,
        (directory) =>
          Str.startsWith(`${target}/`)(directory) && !Str.includes("/")(Str.slice(target.length + 1)(directory))
      ),
      (directory) => Str.slice(target.length + 1)(directory)
    ),
  now: () => 1_700_000_000_000,
  openRead: (target) => (directories.includes(target) ? "ok" : "missing"),
  platform: "linux",
  readSample: (target) =>
    text.length > 0 && Str.endsWith("cookies.txt")(target)
      ? { head: new TextEncoder().encode(Str.slice(0, 16)(text)), size: text.length }
      : undefined,
  readText: (target) => (Str.endsWith("cookies.txt")(target) ? text : undefined),
});
const abortedSignal = AbortSignal.abort();

const readyOwner = ownerOf();
const readyHarness = captureHarness();
let readyPrefixes = 0;
const readyPrefix = Effect.sync(() => {
  readyPrefixes += 1;
});
const readyLayer = desktopCaptureLayer(readyHarness.driver, {
  owner: readyOwner,
  prefix: readyPrefix,
  timeout: Duration.millis(20),
});
it.layer(readyLayer)((test) => {
  test.effect(
    "capture ready runs zero application prefixes when the card token is foreign, stale, or closed beside a live mermaid token",
    () =>
      Effect.scoped(
        Effect.gen(function* () {
          const managed = yield* runtime;
          const card = yield* readyOwner.acquire(
            CaptureCardFamily,
            () => {},
            () => ({ bytes: 1, value: 1 })
          );
          const mermaid = yield* readyOwner.acquire(
            CaptureMermaidFamily,
            () => {},
            () => ({ bytes: 1, value: 1 })
          );
          const captureOnce = Effect.fn("captureOnce")(function* (tokens: ReadonlyArray<Token>) {
            const share = yield* ShareCapture;
            readyHarness.setOnSend((requestId) => {
              readyHarness.emit(7, { height: 2, requestId, tokens, width: 2 });
            });
            return yield* share.captureCardPng(cardPayload).pipe(Effect.exit);
          });
          const foreign = yield* captureOnce([{ ...card.token, client: "other" }, mermaid.token]);
          const stale = yield* captureOnce([{ ...card.token, generation: 0 }, mermaid.token]);
          yield* card.close;
          const closed = yield* captureOnce([card.token, mermaid.token]);
          expect(readyPrefixes).toBe(0);
          registrationClosed(foreign);
          registrationClosed(stale);
          registrationClosed(closed);
          const replacement = yield* readyOwner.acquire(
            CaptureCardFamily,
            () => {},
            () => ({ bytes: 1, value: 2 })
          );
          const live = yield* captureOnce([replacement.token, mermaid.token]);
          expect(Exit.isSuccess(live)).toBe(true);
          expect(readyPrefixes).toBe(1);
          const unrelated = yield* acceptShareCaptureReady(readyOwner, [replacement.token], readyPrefix).pipe(
            Effect.exit
          );
          const duplicate = yield* acceptShareCaptureReady(
            readyOwner,
            [replacement.token, { ...replacement.token }],
            readyPrefix
          ).pipe(Effect.exit);
          const missing = yield* acceptShareCaptureReady(readyOwner, [mermaid.token], readyPrefix).pipe(Effect.exit);
          expect(readyPrefixes).toBe(1);
          registrationClosed(unrelated);
          registrationClosed(duplicate);
          registrationClosed(missing);
          let during = 0;
          yield* readyOwner.acquire(
            CaptureCardFamily,
            () => {
              const exit = managed.runSync(
                acceptShareCaptureReady(readyOwner, [replacement.token, mermaid.token], readyPrefix).pipe(Effect.exit)
              );
              during = readyPrefixes;
              registrationClosed(exit);
            },
            () => ({ bytes: 1, value: 3 })
          );
          expect(during).toBe(1);
          expect(readyPrefixes).toBe(1);
          readyHarness.setOnSend(undefined);
          const share = yield* ShareCapture;
          const timed = yield* share.captureCardPng(cardPayload).pipe(Effect.forkChild);
          yield* Effect.yieldNow;
          yield* TestClock.adjust("50 millis");
          const timeout = yield* Fiber.join(timed).pipe(Effect.exit);
          expect(Exit.isFailure(timeout)).toBe(true);
          if (Exit.isFailure(timeout)) {
            const error = Cause.squash(timeout.cause);
            expect(S.is(MainFailure)(error) && error.legacyMessage).toBe("Share card layout timed out");
            expect(S.is(MainFailure)(error) && error.original instanceof Error && error.original.message).toBe(
              "Share card layout timed out"
            );
          }
          expect(readyHarness.trace.includes("request:0") || readyHarness.trace.includes("load")).toBe(true);
          yield* readyOwner.disconnect;
        })
      )
  );
});

const admissionState = makeState();
const admissionLayer = profileLeaseLayer.pipe(Layer.provideMerge(layerFromShared(admissionState)));
it.layer(admissionLayer)((test) => {
  test.effect("a queue attempt waits while the profile gate is held and runs after release", () =>
    Effect.gen(function* () {
      const events: string[] = [];
      const gate = yield* Deferred.make<void>();
      const url = "https://www.youtube.com/watch?v=1";
      const admission = yield* SourceAdmission;
      yield* admission.subscribe(Effect.sync(() => events.push("release")));
      const profile = yield* ProfileLease;
      const profileFiber = yield* Effect.forkChild(
        profile.run(
          url,
          Effect.gen(function* () {
            events.push("profile-enter");
            yield* Deferred.await(gate);
            events.push("profile-leave");
          })
        )
      );
      yield* Effect.yieldNow;
      const queued = Effect.sync(() => {
        events.push("queue");
      });
      const queueFiber = yield* lease(url, queued).pipe(Effect.forkChild);
      yield* Effect.yieldNow;
      expect(events).toEqual(["profile-enter"]);
      yield* Deferred.succeed(gate, undefined);
      yield* Fiber.join(profileFiber);
      yield* Fiber.join(queueFiber);
      expect(events[0]).toBe("profile-enter");
      expect(events[1]).toBe("profile-leave");
      expect(events.includes("queue")).toBe(true);
      expect(events.includes("release")).toBe(true);
      expect(events.indexOf("queue")).toBeGreaterThan(events.indexOf("profile-leave"));
      const other = Effect.sync(() => {
        events.push("other-host");
      });
      yield* lease(Str.replace("youtube.com", "instagram.com")(url), other);
      expect(events.includes("other-host")).toBe(true);
    })
  );
});

const lifecycleHarness = captureHarness();
const lifecycleLayer = desktopCaptureLayer(lifecycleHarness.driver, { timeout: Duration.millis(20) });
it.layer(lifecycleLayer)((test) => {
  test.effect("capture lifecycle releases listeners and keeps later work after timeout or abort", () =>
    Effect.gen(function* () {
      const capture = yield* ShareCapture;
      lifecycleHarness.setOnSend((requestId) => {
        lifecycleHarness.emit(99, { height: 2, requestId, width: 2 });
        lifecycleHarness.emit(7, { height: 0, requestId, width: 0 });
      });
      const empty = yield* capture.captureCardPng(cardPayload).pipe(Effect.exit);
      expect(Exit.isFailure(empty)).toBe(true);
      if (Exit.isFailure(empty)) {
        const error = Cause.squash(empty.cause);
        expect(S.is(MainFailure)(error)).toBe(true);
        if (S.is(MainFailure)(error) && error.original instanceof Error) {
          expect(error.legacyMessage).toBe("Share card capture rect is empty");
          expect(error.original.message).toBe("Share card capture rect is empty");
          expect(Object.getPrototypeOf(error.original)).toBe(Error.prototype);
        }
      }
      expect(lifecycleHarness.paintRemoved()).toBe(0);
      expect(lifecycleHarness.trace).toContain("offscreen:true");
      expect(lifecycleHarness.trace).toContain("background:#d09468");
      expect(lifecycleHarness.trace).toContain("throttle:false");
      expect(lifecycleHarness.trace).toContain("background-throttling:false");
      expect(lifecycleHarness.trace).toContain("preload:true");
      lifecycleHarness.setOnSend(undefined);
      const timed = yield* capture.captureCardPng(cardPayload).pipe(Effect.forkChild);
      yield* Effect.yieldNow;
      yield* TestClock.adjust("50 millis");
      const timeout = yield* Fiber.join(timed).pipe(Effect.exit);
      expect(Exit.isFailure(timeout)).toBe(true);
      if (Exit.isFailure(timeout)) {
        const error = Cause.squash(timeout.cause);
        expect(S.is(MainFailure)(error) && error.original instanceof Error && error.original.message).toBe(
          "Share card layout timed out"
        );
      }
      lifecycleHarness.setOnSend((requestId) => {
        lifecycleHarness.emit(7, { height: 2, requestId, width: 2 });
      });
      const again = yield* capture.captureCardPng(cardPayload);
      expect(again.byteLength).toBeGreaterThan(0);
      expect(capture.isAppWindow({ id: 7 })).toBe(false);
      expect(capture.isShareCaptureWindow({ id: 7 })).toBe(false);
      expect(capture.isAppWindow({ id: 3 })).toBe(true);
      const aborted = yield* capture
        .exportMermaidDiagram(
          MermaidPayload.make({ format: "png", source: "graph TD;A-->B", theme: "light" }),
          abortedSignal
        )
        .pipe(Effect.exit);
      expect(Exit.isFailure(aborted)).toBe(true);
      expect(lifecycleHarness.created()).toBe(3);
      expect(Arr.filter(lifecycleHarness.trace, (entry) => entry === "destroy").length).toBe(3);
      expect(lifecycleHarness.paintRemoved()).toBeGreaterThan(0);
      expect(Arr.filter(lifecycleHarness.trace, (entry) => entry === "listen-ready")).toEqual(["listen-ready"]);
      expect(Arr.contains("unlisten-ready")(lifecycleHarness.trace)).toBe(false);
    })
  );
});

let extensionSources = [
  { browser: "chrome", id: "one", variant: "store" as const },
  { browser: "firefox", id: "two", variant: "dev" as const },
  { browser: "brave", id: "three" },
];
const extensionHost = makeExtensionCookieHost({
  connectBody: () => ({ browser: "chrome", sites: [{ expired: false, id: "youtube", label: "YouTube" }] }),
  consumeToken: (token) => token === "start",
  devOrigin: "chrome-extension://dev",
  digest: (text) => text,
  log: () => undefined,
  now: () => 1_000,
  random: (size) => new Uint8Array(size).fill(4),
  readSources: () => extensionSources,
  storeOrigin: "chrome-extension://store",
  writeNetscape: () => "/fixture/cookies.txt",
  writeSources: (next) => {
    extensionSources = [...next];
  },
});
const extensionLayer = browserCookiesLayer(memoryFiles(["/fixture/chrome"])).pipe(
  Layer.provideMerge(extensionHost.layer)
);
it.layer(extensionLayer)((test) => {
  test.effect("extension order retains unlisted sources and extension health wins over a cookies file", () =>
    Effect.gen(function* () {
      const refused = yield* extensionHost.dispatch({
        authorization: "",
        body: undefined,
        destroyed: false,
        method: "POST",
        origin: null,
        pathname: "/extension/v1/connect",
      });
      expect(refused.status).toBe(403);
      expect(refused.body).toEqual({ error: "Extension origin required" });
      const api = yield* ExtensionCookies;
      const connection = yield* api.setOrder(["two"]);
      const duplicate = yield* api.setOrder(["two", "two"]).pipe(Effect.exit);
      expect(Arr.map(connection.sources, (source) => source.id)).toEqual(["two", "one", "three"]);
      expect(Exit.isFailure(duplicate)).toBe(true);
      const connected = yield* extensionHost.dispatch({
        authorization: "Bearer start",
        body: { browser: "chrome", sites: [{ expired: false, id: "youtube", label: "YouTube" }] },
        destroyed: false,
        method: "POST",
        origin: "chrome-extension://store",
        pathname: "/extension/v1/connect",
      });
      expect(connected.status).toBe(200);
      const cookies = yield* BrowserCookies;
      const health = yield* cookies.inspectCookieHealth({
        browser: "chrome",
        cookiesPath: "/fixture/cookies.txt",
        profile: "Default",
      });
      expect(health.source).toBe("extension");
      expect(health.status).toBe("ok");
      expect(probeCookieDatabasePaths({ openRead: () => "denied" }, ["/a"])).toBe("denied");
      expect(inspectBrowserCookieAccess(memoryFiles([]), "safari", "").reason).toBe("unsupported-browser");
      expect(inspectCookiesFileHealth(memoryFiles([]), "/fixture/cookies.txt").reason).toBe("missing-file");
      const layout = {
        height: 80,
        padding: 0,
        preferredBreaks: [] as number[],
        safeBreaks: [] as number[],
        width: 100,
      };
      expect(shareImageSlices(100, 80, layout)).toEqual([
        { footerHeight: 0, height: 80, paddingBottom: 0, paddingTop: 0, width: 100, x: 0, y: 0 },
      ]);
      expect(Layer.isLayer(desktopCaptureLayer(lifecycleHarness.driver))).toBe(true);
      expect(() => saveSplitShareImageFiles("/tmp", { defaultFileName: "VidBeep.png", images: [] })).toThrow(
        "Share image pages are empty"
      );
      const emptyCodec: ShareImageCodec = {
        fromBitmap: () => bitmap(),
        fromPng: () => ({ ...bitmap(), empty: true }),
      };
      expect(() => splitShareImage(pngBytes, layout, emptyCodec)).toThrow("Share image is empty");
    })
  );
});

const sessionTrace: string[] = [];
let sessionRunning = true;
const sessionChild: DedicatedSessionChild = { running: () => sessionRunning };
const sessionHost: DedicatedSessionHost = {
  directoryExists: () => true,
  executable: () => "/fixture/chrome",
  join: (...parts) => Arr.join(parts, "/"),
  keyring: () => "kwallet",
  mkdir: (directory, options) => {
    sessionTrace.push(`mkdir:${directory}`);
    sessionTrace.push(`mode:${options.mode}`);
    sessionTrace.push(`recursive:${options.recursive}`);
  },
  spawn: (_executable, args, options): DedicatedSessionSpawn => {
    sessionTrace.push(Arr.join(args, " "));
    sessionTrace.push(`stdio:${options.stdio}`);
    return { child: sessionChild, ready: Effect.void };
  },
  userData: "/fixture/profile",
};
it.layer(dedicatedSessionLayer(sessionHost))((test) => {
  test.effect("dedicated session refuses a second open and a download while the child is running", () =>
    Effect.gen(function* () {
      const session = yield* DedicatedSession;
      const unsupported = yield* session.open("https://example.invalid").pipe(Effect.exit);
      expect(Exit.isFailure(unsupported)).toBe(true);
      yield* session.open("https://x.com/fixture");
      const duplicate = yield* session.open("https://x.com/fixture").pipe(Effect.exit);
      expect(Exit.isFailure(duplicate)).toBe(true);
      if (Exit.isFailure(duplicate)) {
        const error = Cause.squash(duplicate.cause);
        expect(S.is(MainFailure)(error) && error.original instanceof Error && error.original.message).toBe(
          "The dedicated login window is already open."
        );
      }
      const blocked = yield* session.cookieArgs("https://x.com/fixture").pipe(Effect.exit);
      expect(Exit.isFailure(blocked)).toBe(true);
      sessionRunning = false;
      const args = yield* session.cookieArgs("https://x.com/fixture");
      expect(args).toEqual([
        "--cookies-from-browser",
        "chrome+kwallet:/fixture/profile/social-sessions/x/browser-session",
      ]);
      expect(sessionTrace[0]).toBe("mkdir:/fixture/profile/social-sessions/x/browser-session");
      expect(sessionTrace).toContain("mode:448");
      expect(sessionTrace).toContain("recursive:true");
      expect(sessionTrace).toContain("stdio:ignore");
    })
  );
});

const messageOf = (exit: Exit.Exit<unknown, unknown>): string => {
  if (!Exit.isFailure(exit)) return "";
  const error = Cause.squash(exit.cause);
  if (S.is(MainFailure)(error) && error.original instanceof Error) return error.original.message;
  return error instanceof Error ? error.message : String(error);
};
const cardLayout = { height: 80, padding: 0, preferredBreaks: [] as number[], safeBreaks: [] as number[], width: 100 };

const silentReadyHarness = captureHarness({ silentReady: true });
it.layer(desktopCaptureLayer(silentReadyHarness.driver, { timeout: Duration.millis(20) }))((test) => {
  test.effect("load waits for ready request 0 before the first send", () =>
    Effect.gen(function* () {
      const capture = yield* ShareCapture;
      const fiber = yield* capture.captureCardPng(cardPayload).pipe(Effect.forkChild);
      yield* Effect.yieldNow;
      yield* TestClock.adjust("50 millis");
      const exit = yield* Fiber.join(fiber).pipe(Effect.exit);
      expect(messageOf(exit)).toBe("Share card layout timed out");
      expect(silentReadyHarness.trace.includes("request:1")).toBe(false);
    })
  );
});

const captureTimeout = { timeout: Duration.millis(20) };
const missingPages = captureHarness();
it.layer(desktopCaptureLayer(missingPages.driver, captureTimeout))((test) => {
  test.effect("capture pages, paint, stitch and close match the frozen strings", () =>
    Effect.gen(function* () {
      const capture = yield* ShareCapture;
      missingPages.setOnSend((requestId) => {
        missingPages.emit(7, { height: 2, requestId, width: 2 });
      });
      const pages = yield* capture.captureCardPages(cardPayload).pipe(Effect.exit);
      expect(messageOf(pages)).toBe("Share card pagination layout is missing");
      expect(missingPages.trace).toContain("ready:0");
      expect(missingPages.trace).toContain("request:1");
      expect(missingPages.trace.includes("stitch:1")).toBe(false);
    })
  );
});

const paintedPages = captureHarness();
it.layer(desktopCaptureLayer(paintedPages.driver, captureTimeout))((test) => {
  test.effect("capture pages, paint, stitch and close keep one laid-out page", () =>
    Effect.gen(function* () {
      const capture = yield* ShareCapture;
      paintedPages.setOnSend((requestId) => {
        expect(capture.isAppWindow({ id: 7 })).toBe(false);
        paintedPages.emit(7, { height: 2, layout: cardLayout, requestId, width: 2 });
      });
      const pages = yield* capture.captureCardPages(cardPayload, 1);
      expect(pages.length).toBe(1);
      expect(Arr.filter(paintedPages.trace, (entry) => Str.startsWith("stitch:")(entry)).length).toBe(0);
      const executes = Arr.filter(paintedPages.trace, (entry) => Str.startsWith("execute:")(entry));
      expect(executes[0]).toBe("execute:window.devicePixelRatio");
      expect(Str.includes("requestAnimationFrame")(executes[1] ?? "")).toBe(true);
      expect(Str.includes("top='-0px'")(executes.at(-1) ?? "")).toBe(true);
      expect(Str.includes("data-share-capture-marker")(executes.at(-1) ?? "")).toBe(false);
    })
  );
});

const widePages = captureHarness({ widen: true }, 100);
it.layer(desktopCaptureLayer(widePages.driver, captureTimeout))((test) => {
  test.effect("capture pages, paint, stitch and close reject a widened strip", () =>
    Effect.gen(function* () {
      const capture = yield* ShareCapture;
      widePages.setOnSend((requestId) => {
        widePages.emit(7, { height: 400, requestId, width: 2 });
      });
      const mismatch = yield* capture.captureCardPng(cardPayload).pipe(Effect.exit);
      expect(messageOf(mismatch)).toBe("Share card capture strips must share a width");
    })
  );
});

const emptyStitchPages = captureHarness({}, 100, new Uint8Array());
it.layer(desktopCaptureLayer(emptyStitchPages.driver, captureTimeout))((test) => {
  test.effect("capture pages, paint, stitch and close reject an empty stitch", () =>
    Effect.gen(function* () {
      const capture = yield* ShareCapture;
      emptyStitchPages.setOnSend((requestId) => {
        emptyStitchPages.emit(7, { height: 400, requestId, width: 2 });
      });
      const stitched = yield* capture.captureCardPng(cardPayload).pipe(Effect.exit);
      expect(messageOf(stitched)).toBe("Share card stitch is empty");
      expect(Arr.some(emptyStitchPages.trace, (entry) => Str.startsWith("stitch:")(entry))).toBe(true);
    })
  );
});

const blankPages = captureHarness({ emptyFrame: true });
it.layer(desktopCaptureLayer(blankPages.driver, captureTimeout))((test) => {
  test.effect("capture pages, paint, stitch and close reject an empty paint", () =>
    Effect.gen(function* () {
      const capture = yield* ShareCapture;
      blankPages.setOnSend((requestId) => {
        blankPages.emit(7, { height: 2, requestId, width: 2 });
      });
      const paintedEmpty = yield* capture.captureCardPng(cardPayload).pipe(Effect.exit);
      expect(messageOf(paintedEmpty)).toBe("Share card paint is empty");
    })
  );
});

const heldPages = captureHarness({ hold: true });
it.layer(desktopCaptureLayer(heldPages.driver, captureTimeout))((test) => {
  test.effect("capture pages, paint, stitch and close time out a held paint, also after the window closes", () =>
    Effect.gen(function* () {
      const capture = yield* ShareCapture;
      heldPages.setOnSend((requestId) => {
        heldPages.emit(7, { height: 2, requestId, width: 2 });
      });
      const fiber = yield* capture.captureCardPng(cardPayload).pipe(Effect.forkChild);
      yield* Effect.yieldNow;
      yield* TestClock.adjust("50 millis");
      const timed = yield* Fiber.join(fiber).pipe(Effect.exit);
      expect(messageOf(timed)).toBe("Share card repaint timed out");
      const closedFiber = yield* capture.captureCardPng(cardPayload).pipe(Effect.forkChild);
      yield* Effect.yieldNow;
      yield* capture.destroy;
      yield* TestClock.adjust("50 millis");
      const closed = yield* Fiber.join(closedFiber).pipe(Effect.exit);
      expect(messageOf(closed)).toBe("Share card repaint timed out");
    })
  );
});

const mermaidHarness = captureHarness();
const mermaidAbort = new AbortController();
const mermaidWaiting = new AbortController();
const emptyDiagramSignal = new AbortController();
it.layer(desktopCaptureLayer(mermaidHarness.driver, captureTimeout))((test) => {
  test.effect("mermaid aborts after ready and a close during the wait fails the capture", () =>
    Effect.gen(function* () {
      const capture = yield* ShareCapture;
      mermaidHarness.setOnSend((requestId) => {
        mermaidHarness.emit(7, { diagram: new Uint8Array([9]), height: 1, requestId, width: 1 });
        mermaidAbort.abort();
      });
      const aborted = yield* capture
        .exportMermaidDiagram(
          MermaidPayload.make({ format: "png", source: "graph TD;A-->B", theme: "light" }),
          mermaidAbort.signal
        )
        .pipe(Effect.exit);
      expect(messageOf(aborted)).toContain("aborted");
      mermaidHarness.setOnSend(undefined);
      const fiber = yield* capture
        .exportMermaidDiagram(
          MermaidPayload.make({ format: "png", source: "graph TD;A-->B", theme: "light" }),
          mermaidWaiting.signal
        )
        .pipe(Effect.forkChild);
      yield* Effect.yieldNow;
      mermaidWaiting.abort();
      yield* TestClock.adjust("50 millis");
      const closed = yield* Fiber.join(fiber).pipe(Effect.exit);
      expect(messageOf(closed)).toBe("Share capture window was closed");
      mermaidHarness.setOnSend((requestId) => {
        mermaidHarness.emit(7, { diagram: new Uint8Array(0), height: 1, requestId, width: 1 });
      });
      const emptyDiagram = yield* capture
        .exportMermaidDiagram(
          MermaidPayload.make({ format: "png", source: "graph TD;A-->B", theme: "light" }),
          emptyDiagramSignal.signal
        )
        .pipe(Effect.exit);
      expect(messageOf(emptyDiagram)).toBe("Mermaid diagram export is empty");
    })
  );
});

const nullLayout = captureHarness();
it.layer(desktopCaptureLayer(nullLayout.driver, captureTimeout))((test) => {
  test.effect("a null layout on a nonempty PNG is missing", () =>
    Effect.gen(function* () {
      const capture = yield* ShareCapture;
      nullLayout.setOnSend((requestId) => {
        nullLayout.emit(7, { height: 2, layout: null, requestId, width: 2 });
      });
      const pages = yield* capture.captureCardPages(cardPayload).pipe(Effect.exit);
      expect(messageOf(pages)).toBe("Share card pagination layout is missing");
    })
  );
});

const emptyStripPages = captureHarness({ emptyStrip: true }, 100);
it.layer(desktopCaptureLayer(emptyStripPages.driver, captureTimeout))((test) => {
  test.effect("an empty strip fails before the stitch", () =>
    Effect.gen(function* () {
      const capture = yield* ShareCapture;
      emptyStripPages.setOnSend((requestId) => {
        emptyStripPages.emit(7, { height: 400, requestId, width: 2 });
      });
      const stripped = yield* capture.captureCardPng(cardPayload).pipe(Effect.exit);
      expect(messageOf(stripped)).toBe("Share card capture strip is empty");
      expect(Arr.some(emptyStripPages.trace, (entry) => Str.startsWith("stitch:")(entry))).toBe(false);
    })
  );
});

const wrongMarkerPages = captureHarness({ wrongMarker: true });
it.layer(desktopCaptureLayer(wrongMarkerPages.driver, captureTimeout))((test) => {
  test.effect("a frame with the wrong marker colour is not a repaint", () =>
    Effect.gen(function* () {
      const capture = yield* ShareCapture;
      wrongMarkerPages.setOnSend((requestId) => {
        wrongMarkerPages.emit(7, { height: 2, requestId, width: 2 });
      });
      const fiber = yield* capture.captureCardPng(cardPayload).pipe(Effect.forkChild);
      yield* Effect.yieldNow;
      yield* TestClock.adjust("50 millis");
      const timed = yield* Fiber.join(fiber).pipe(Effect.exit);
      expect(messageOf(timed)).toBe("Share card repaint timed out");
      expect(wrongMarkerPages.trace.includes("invalidate")).toBe(true);
    })
  );
});

const resetPages = captureHarness({ throwReset: true });
it.layer(desktopCaptureLayer(resetPages.driver, captureTimeout))((test) => {
  test.effect("a throwing offset reset replaces the paint result", () =>
    Effect.gen(function* () {
      const capture = yield* ShareCapture;
      resetPages.setOnSend((requestId) => {
        resetPages.emit(7, { height: 2, requestId, width: 2 });
      });
      const reset = yield* capture.captureCardPng(cardPayload).pipe(Effect.exit);
      expect(messageOf(reset)).toBe("reset failed");
    })
  );
});

const blankPng = captureHarness({ emptyPng: true });
it.layer(desktopCaptureLayer(blankPng.driver, captureTimeout))((test) => {
  test.effect("a one-strip empty PNG is returned", () =>
    Effect.gen(function* () {
      const capture = yield* ShareCapture;
      blankPng.setOnSend((requestId) => {
        blankPng.emit(7, { height: 2, requestId, width: 2 });
      });
      const png = yield* capture.captureCardPng(cardPayload);
      expect(png.byteLength).toBe(0);
    })
  );
});

const markerColumn = captureHarness();
it.layer(desktopCaptureLayer(markerColumn.driver, captureTimeout))((test) => {
  test.effect("the marker column is one pixel past the card width", () =>
    Effect.gen(function* () {
      const capture = yield* ShareCapture;
      markerColumn.setOnSend((requestId) => {
        markerColumn.emit(7, { height: 2, requestId, width: SHARE_CARD_WIDTH });
      });
      const png = yield* capture.captureCardPng(cardPayload);
      expect(png.byteLength).toBeGreaterThan(0);
      expect(markerColumn.trace).toContain(`size:${SHARE_CARD_WIDTH + 1}x2`);
    })
  );
});

const slowLoad = captureHarness({ slowLoad: true });
it.layer(desktopCaptureLayer(slowLoad.driver, captureTimeout))((test) => {
  test.effect("a load that outlives the ready timeout fails before the first send", () =>
    Effect.gen(function* () {
      const capture = yield* ShareCapture;
      const fiber = yield* capture.captureCardPng(cardPayload).pipe(Effect.forkChild);
      yield* Effect.yieldNow;
      yield* TestClock.adjust("50 millis");
      const timed = yield* Fiber.join(fiber).pipe(Effect.exit);
      expect(messageOf(timed)).toBe("Share card layout timed out");
      expect(slowLoad.trace.includes("request:1")).toBe(false);
      expect(slowLoad.trace).toContain("destroy");
    })
  );
});

const failedLoad = captureHarness({ failLoad: true });
it.layer(desktopCaptureLayer(failedLoad.driver, captureTimeout))((test) => {
  test.effect("a load failure destroys the surface and the next capture creates another window", () =>
    Effect.gen(function* () {
      const capture = yield* ShareCapture;
      const failed = yield* capture.captureCardPng(cardPayload).pipe(Effect.exit);
      expect(messageOf(failed)).toBe("load failed");
      expect(failedLoad.trace).toContain("destroy");
      failedLoad.setOnSend((requestId) => {
        failedLoad.emit(7, { height: 2, requestId, width: 2 });
      });
      const png = yield* capture.captureCardPng(cardPayload);
      expect(png.byteLength).toBeGreaterThan(0);
      expect(failedLoad.created()).toBe(2);
    })
  );
});

const spawnGate = Deferred.makeUnsafe<void, MainFailure>();
let spawnCalls = 0;
const lateHost: DedicatedSessionHost = {
  directoryExists: () => true,
  executable: () => "/fixture/chrome",
  join: (...parts) => Arr.join(parts, "/"),
  keyring: () => "kwallet",
  mkdir: () => undefined,
  spawn: () => {
    spawnCalls += 1;
    if (spawnCalls === 1) return { child: { running: () => true }, ready: Deferred.await(spawnGate) };
    return {
      child: { running: () => true },
      ready: Effect.fail(
        MainFailure.make({
          legacyMessage: "spawn failed",
          operation: "open",
          original: new Error("spawn failed"),
        })
      ),
    };
  },
  userData: "/fixture/profile",
};
it.layer(dedicatedSessionLayer(lateHost))((test) => {
  test.effect("a dedicated session stores the child only after spawn is ready", () =>
    Effect.gen(function* () {
      const session = yield* DedicatedSession;
      const opening = yield* session.open("https://x.com/fixture").pipe(Effect.forkChild);
      yield* Effect.yieldNow;
      const during = yield* session.cookieArgs("https://x.com/fixture");
      expect(during?.[0]).toBe("--cookies-from-browser");
      const failed = yield* session.open("https://www.tiktok.com/@fixture").pipe(Effect.exit);
      expect(messageOf(failed)).toBe("spawn failed");
      const afterFailure = yield* session.cookieArgs("https://www.tiktok.com/@fixture");
      expect(afterFailure?.[0]).toBe("--cookies-from-browser");
      yield* Deferred.succeed(spawnGate, undefined);
      yield* Fiber.join(opening);
      const blocked = yield* session.cookieArgs("https://x.com/fixture").pipe(Effect.exit);
      expect(messageOf(blocked)).toBe("Close the dedicated login window before mapping or downloading.");
    })
  );
});

const cookieOrigin = VIDBEE_EXTENSION_ORIGIN;
const clientA = "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa";
const clientB = "bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb";
const cookieLogs: string[] = [];
let cookieStep = 0;
let cookieSources: Array<{ browser: string; id: string; variant?: "dev" | "store" }> = [];
const cookieHost = makeExtensionCookieHost({
  connectBody: () => ({ browser: "chrome", sites: [] }),
  consumeToken: () => true,
  devOrigin: "chrome-extension://dev",
  digest: (text) => text,
  log: (line) => {
    cookieLogs.push(line);
  },
  now: () => 1_000,
  random: (size) => {
    cookieStep += 1;
    const bytes = new Uint8Array(size);
    bytes[0] = cookieStep;
    return bytes;
  },
  readSources: () => cookieSources,
  storeOrigin: cookieOrigin,
  writeNetscape: () => "/fixture/cookies.txt",
  writeSources: (next) => {
    cookieSources = [...next];
  },
});
const connectCookie = (clientId: string) =>
  cookieHost.dispatch({
    authorization: "Bearer start",
    body: { browser: "chrome", clientId, sites: [] },
    destroyed: false,
    method: "POST",
    origin: cookieOrigin,
    pathname: "/extension/v1/connect",
  });
const tokenOf = (result: { readonly body: unknown }): string =>
  typeof result.body === "object" && result.body !== null && "session" in result.body
    ? String(result.body.session)
    : "";
const FulfilBytes = S.Struct({
  cookies: S.Array(S.Struct({ domain: S.String, name: S.String, value: S.String })),
  id: S.String,
}).pipe(S.toCodecJson, S.fromJsonString);
const fulfilJob = Effect.fn("fulfilJob")(function* (token: string) {
  const api = yield* ExtensionCookies;
  const waiting = yield* cookieHost.dispatch({
    authorization: `Bearer ${token}`,
    body: undefined,
    destroyed: false,
    method: "GET",
    origin: cookieOrigin,
    pathname: "/extension/v1/wait",
  });
  const jobId =
    typeof waiting.body === "object" && waiting.body !== null && "id" in waiting.body ? String(waiting.body.id) : "";
  expect(waiting.status).toBe(200);
  const encoded = yield* S.encodeEffect(FulfilBytes)({
    cookies: [{ domain: "example.com", name: "a", value: "b" }],
    id: jobId,
  });
  const fulfilled = yield* api.fulfil(new TextEncoder().encode(encoded)).pipe(Effect.exit);
  expect(Exit.isSuccess(fulfilled)).toBe(true);
});
it.layer(cookieHost.layer)((test) => {
  test.effect("cookie publication, fulfil, timeout and reconnect follow the frozen bridge", () =>
    Effect.gen(function* () {
      const api = yield* ExtensionCookies;
      const replaced = yield* connectCookie(clientA);
      const currentA = yield* connectCookie(clientA);
      const bearerB = yield* connectCookie(clientB);
      const expiredToken = tokenOf(replaced);
      const tokenA = tokenOf(currentA);
      const tokenB = tokenOf(bearerB);
      const expiredFiber = yield* cookieHost
        .dispatch({
          authorization: `Bearer ${expiredToken}`,
          body: undefined,
          destroyed: false,
          method: "GET",
          origin: cookieOrigin,
          pathname: "/extension/v1/wait",
        })
        .pipe(Effect.forkChild);
      yield* Effect.yieldNow;
      const expiredExit = expiredFiber.pollUnsafe();
      if (expiredExit === undefined) yield* Fiber.interrupt(expiredFiber);
      expect(expiredExit).toBeDefined();
      if (expiredExit === undefined || !Exit.isSuccess(expiredExit)) return;
      const expired = expiredExit.value;
      expect(expired.status).toBe(401);
      expect(expired.body).toEqual({ error: "Extension session expired" });
      const idA = `${cookieOrigin}\0${clientA}`;
      const idB = `${cookieOrigin}\0${clientB}`;
      yield* api.setOrder([idB, idA]);
      const onSecond = yield* api.waitForCookies("https://example.com/").pipe(Effect.forkChild);
      yield* Effect.yieldNow;
      expect(cookieHost.publishedBeforeWaiter()).toBe(true);
      yield* fulfilJob(tokenB);
      const joinedSecond = yield* Fiber.join(onSecond);
      expect(joinedSecond).not.toBeNull();
      yield* api.setOrder([idA, idB]);
      const onFirst = yield* api.waitForCookies("https://example.com/").pipe(Effect.forkChild);
      yield* Effect.yieldNow;
      yield* fulfilJob(tokenA);
      const joinedFirst = yield* Fiber.join(onFirst);
      expect(joinedFirst).not.toBeNull();
      yield* cookieHost.dropSession(tokenB);
      const timed = yield* api.waitForCookies("https://example.com/").pipe(Effect.forkChild);
      yield* Effect.yieldNow;
      yield* TestClock.adjust("12 seconds");
      const joinedTimed = yield* Fiber.join(timed);
      expect(joinedTimed).toBeNull();
      expect(cookieLogs).toContain("extension-cookies: cookie request timed out");
      const dropped = yield* cookieHost.dispatch({
        authorization: `Bearer ${tokenA}`,
        body: undefined,
        destroyed: false,
        method: "GET",
        origin: cookieOrigin,
        pathname: "/extension/v1/wait",
      });
      expect(dropped.status).toBe(401);
    })
  );
});

it.effect("permission, firefox profile and sqlite head match the frozen cookie files", () =>
  Effect.sync(() => {
    expect(isFsPermissionDenied({ code: "EPERM" })).toBe(true);
    expect(isFsPermissionDenied({ code: "EACCES" })).toBe(true);
    const root = "/fixture/home/.mozilla/firefox";
    const release = `${root}/zzzz.default-release`;
    const classic = `${root}/aaaa.default`;
    const files = memoryFiles([root, release, classic]);
    expect(resolveBrowserProfileDirectory(files, "firefox", "")).toBe(release);
    const netscape = "# Netscape HTTP Cookie File\n.example.com\tTRUE\t/\tFALSE\t0\ta\tb\n";
    const head = (length: number) => {
      const bytes = new TextEncoder().encode("SQLite format 3\n");
      return bytes.subarray(0, length);
    };
    const sampleFiles = (length: number): BrowserCookieFiles => ({
      ...memoryFiles(["/fixture"]),
      readSample: () => ({ head: head(length), size: length }),
      readText: () => netscape,
    });
    expect(inspectCookiesFileHealth(sampleFiles(15), "/fixture/cookies.txt").reason).not.toBe("invalid-format");
    expect(inspectCookiesFileHealth(sampleFiles(16), "/fixture/cookies.txt").reason).toBe("invalid-format");
  })
);
