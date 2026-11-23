import { it } from "@effect/vitest";
import { layerFromShared, makeState } from "@vidbee/task-queue/SourceAdmission.layer";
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
  probeCookieDatabasePaths,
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
import { shareImageSlices } from "../src/main/lib/ShareImage.model.js";
import { DeliveryError } from "../src/renderer/src/transport/DocumentDelivery.errors.js";
import { MermaidPayload } from "../src/shared/Downloads.model.js";
import { runtime } from "./TransportRuntime.entry.js";
import type { BrowserCookieFiles } from "../src/main/lib/BrowserCookieFiles.driver.js";
import type { DedicatedSessionChild, DedicatedSessionHost } from "../src/main/lib/DedicatedSession.layer.js";
import type {
  ShareCaptureDriver,
  ShareCaptureFrame,
  ShareCaptureReadyMessage,
} from "../src/main/lib/ShareCapture.driver.js";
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
const captureHarness = () => {
  const trace: string[] = [];
  let created = 0;
  let requests = 0;
  let paintRemoved = 0;
  let sentEarly = false;
  let waiter: Deferred.Deferred<void> | undefined;
  let ready: ((sender: { readonly id: number }, message: ShareCaptureReadyMessage) => void) | undefined;
  const driver: ShareCaptureDriver = {
    create: () => {
      created += 1;
      trace.push("create");
      let destroyed = false;
      return {
        destroy: () => {
          destroyed = true;
          trace.push("destroy");
        },
        destroyed: () => destroyed,
        execute: () => Effect.void,
        id: 7,
        invalidate: () => {
          trace.push("invalidate");
        },
        listenPaint: (listener) => {
          trace.push("listen-paint");
          listener(frame());
          return () => {
            paintRemoved += 1;
            trace.push("unlisten-paint");
          };
        },
        load: () => Effect.sync(() => trace.push("load")),
        send: (channel) => {
          requests += 1;
          trace.push(`send:${channel}`);
          if (waiter !== undefined) {
            Deferred.doneUnsafe(waiter, Effect.void);
            waiter = undefined;
          } else sentEarly = true;
        },
        sender: { id: 7 },
        setContentSize: () => undefined,
      };
    },
    listenReady: (handler) => {
      ready = handler;
      trace.push("listen-ready");
      return () => {
        ready = undefined;
        trace.push("unlisten-ready");
      };
    },
    stitch: (strips) => strips[0]?.png() ?? new Uint8Array(),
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
  test("capture ready runs zero application prefixes when the card token is foreign, stale, or closed beside a live mermaid token", () =>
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
          const fiber = yield* share.captureCardPng(cardPayload).pipe(Effect.forkChild);
          yield* readyHarness.arm;
          readyHarness.emit(7, { height: 2, requestId: readyHarness.request(), tokens, width: 2 });
          return yield* Fiber.join(fiber).pipe(Effect.exit);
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
        yield* readyOwner.disconnect;
      })
    ));
});

const admissionState = makeState();
const admissionLayer = profileLeaseLayer.pipe(Layer.provideMerge(layerFromShared(admissionState)));
it.layer(admissionLayer)((test) => {
  test("profile and queue work share one admission owner and release in order", () =>
    Effect.gen(function* () {
      const events: string[] = [];
      const gate = yield* Deferred.make<void>();
      const url = "https://www.youtube.com/watch?v=1";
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
      expect(events).toEqual(["profile-enter"]);
      yield* Deferred.succeed(gate, undefined);
      yield* Fiber.join(profileFiber);
      yield* Fiber.join(queueFiber);
      expect(events).toEqual(["profile-enter", "profile-leave", "queue"]);
      const other = Effect.sync(() => {
        events.push("other-host");
      });
      yield* lease(Str.replace("youtube.com", "instagram.com")(url), other);
      expect(events.at(-1)).toBe("other-host");
    }));
});

const lifecycleHarness = captureHarness();
const lifecycleLayer = desktopCaptureLayer(lifecycleHarness.driver, { timeout: Duration.millis(20) });
it.layer(lifecycleLayer)((test) => {
  test("capture lifecycle releases listeners and keeps later work after timeout or abort", () =>
    Effect.gen(function* () {
      const capture = yield* ShareCapture;
      const emptyFiber = yield* capture.captureCardPng(cardPayload).pipe(Effect.forkChild);
      yield* lifecycleHarness.arm;
      lifecycleHarness.emit(99, { height: 2, requestId: lifecycleHarness.request(), width: 2 });
      lifecycleHarness.emit(7, { height: 0, requestId: lifecycleHarness.request(), width: 0 });
      const empty = yield* Fiber.join(emptyFiber).pipe(Effect.exit);
      expect(Exit.isFailure(empty)).toBe(true);
      if (Exit.isFailure(empty)) {
        const error = Cause.squash(empty.cause);
        expect(S.is(MainFailure)(error)).toBe(true);
        if (S.is(MainFailure)(error) && error.original instanceof Error) {
          expect(error.original.message).toBe("Share card capture rect is empty");
          expect(Object.getPrototypeOf(error.original)).toBe(Error.prototype);
        }
      }
      const timed = yield* capture.captureCardPng(cardPayload).pipe(Effect.forkChild);
      yield* TestClock.adjust("50 millis");
      const timeout = yield* Fiber.join(timed).pipe(Effect.exit);
      expect(Exit.isFailure(timeout)).toBe(true);
      if (Exit.isFailure(timeout)) {
        const error = Cause.squash(timeout.cause);
        expect(S.is(MainFailure)(error) && error.original instanceof Error && error.original.message).toBe(
          "Share card layout timed out"
        );
      }
      const aborted = yield* capture
        .exportMermaidDiagram(
          MermaidPayload.make({ format: "png", source: "graph TD;A-->B", theme: "light" }),
          abortedSignal
        )
        .pipe(Effect.exit);
      expect(Exit.isFailure(aborted)).toBe(true);
      expect(lifecycleHarness.created()).toBe(2);
      expect(Arr.filter(lifecycleHarness.trace, (entry) => entry === "destroy").length).toBe(2);
      expect(lifecycleHarness.paintRemoved()).toBe(0);
      expect(lifecycleHarness.trace.includes("unlisten-ready")).toBe(true);
    }));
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
  test("extension order retains unlisted sources and extension health wins over a cookies file", () =>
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
      expect(
        shareImageSlices(100, 80, { height: 80, padding: 0, preferredBreaks: [], safeBreaks: [], width: 100 }).length
      ).toBe(1);
    }));
});

const sessionTrace: string[] = [];
let sessionRunning = true;
const sessionChild: DedicatedSessionChild = { running: () => sessionRunning };
const sessionHost: DedicatedSessionHost = {
  directoryExists: () => true,
  executable: () => "/fixture/chrome",
  join: (...parts) => Arr.join(parts, "/"),
  keyring: () => "kwallet",
  mkdir: (directory) => {
    sessionTrace.push(`mkdir:${directory}`);
  },
  spawn: (_executable, args) =>
    Effect.sync(() => {
      sessionTrace.push(Arr.join(args, " "));
      return sessionChild;
    }),
  userData: "/fixture/profile",
};
it.layer(dedicatedSessionLayer(sessionHost))((test) => {
  test("dedicated session refuses a second open and a download while the child is running", () =>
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
    }));
});
