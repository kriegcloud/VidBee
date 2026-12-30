import { describe, expect, layer, it as test } from "@effect/vitest";
import { DownloadProcess } from "@vidbee/downloader-core/DownloadProcess.service";
import { OnlyFansItemSchema } from "@vidbee/downloader-core/onlyfans-profile";
import { LegacyTiming } from "@vidbee/task-queue/LegacyTiming.service";
import * as Pacing from "@vidbee/task-queue/SourcePacing.layer";
import { defaultPacingPolicy } from "@vidbee/task-queue/SourcePacing.model";
import { EMPTY_PROGRESS } from "@vidbee/task-queue/types";
import * as A from "effect/Array";
import * as Cause from "effect/Cause";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as MutableHashMap from "effect/MutableHashMap";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as S from "effect/Schema";
import * as Str from "effect/String";
import * as TestClock from "effect/testing/TestClock";
import { browserProfilesLayer } from "../src/BrowserProfiles.layer.js";
import { BrowserProfiles, ProfileHost } from "../src/BrowserProfiles.service.js";
import { HostFailure } from "../src/Capture.errors.js";
import { reportOf } from "../src/CaptureDiagnostics.js";
import { CaptureFiles } from "../src/CaptureFiles.service.js";
import { CaptureHost } from "../src/CaptureHost.service.js";
import { CaptureTimers } from "../src/CaptureTimers.service.js";
import { fanslyAdapter } from "../src/fansly-profile.js";
import { MediaTransport } from "../src/MediaTransport.service.js";
import { onlyFansAdapter } from "../src/onlyfans-profile.js";
import { Playwright } from "../src/Playwright.service.js";
import { lockTrustMs, nextLockProvenance, trustedLock } from "../src/Profile.model.js";
import { ProfileCodecLive } from "../src/ProfileCodec.layer.js";
import type { DownloadQueueOperations } from "@vidbee/downloader-core/DownloadQueue.service";
import type { OnlyFansItem } from "@vidbee/downloader-core/onlyfans-profile";
import type { Task } from "@vidbee/task-queue/types";
import type { ProfileOptions } from "../src/BrowserProfiles.service.js";
import type { CaptureError } from "../src/Capture.errors.js";
import type { MediaResponse } from "../src/MediaTransport.service.js";
import type { BrowserPage, BrowserSession, LocatorRef, ResponseRef } from "../src/Playwright.service.js";

const unused = Effect.die("unexpected fixture operation");
const storageDir = "/synthetic/profiles";
const profileUrl = "https://onlyfans.com/example";
const postUrl = "https://onlyfans.com/api2/v2/posts/100";
const Saved = S.fromJsonString(S.Struct({ items: S.Array(OnlyFansItemSchema) }));
const Json = S.fromJsonString(S.Unknown);
const signed = (id: string) => `https://cdn2.onlyfans.com/files/${id}.jpg?Signature=synthetic`;

interface Reply {
  /** Responses the page sees before the post response, offered to the refresh predicate. */
  readonly others?: ReadonlyArray<ResponseRef>;
  readonly post: ResponseRef | null;
}
const response = (url: string, body: unknown, status = 200, headers: Record<string, string> = {}): ResponseRef => ({
  url: () => url,
  ok: () => status >= 200 && status < 300,
  status: () => status,
  header: (name) => headers[name] ?? null,
  json: Effect.succeed(body),
});
/** A post payload; media listed in `withheld` come back unviewable, with no reason given. */
const post = (ids: ReadonlyArray<string>, withheld: ReadonlyArray<string> = []) =>
  response(postUrl, {
    id: 100,
    media: A.map(ids, (id) =>
      A.contains(withheld, id)
        ? { id: Number(id), type: "photo", canView: false, files: {} }
        : { id: Number(id), type: "photo", canView: true, files: { full: { url: signed(id) } } }
    ),
  });
const item = (id: string, state: OnlyFansItem["state"] = "available", downloaded = false): OnlyFansItem => ({
  id,
  postId: "100",
  category: "photos",
  state,
  downloaded,
});
const task = (id: string, status: Task["status"]): Task => ({
  id,
  kind: "social-media",
  parentId: null,
  input: { kind: "social-media", url: "https://onlyfans.com/100/example" },
  priority: 0,
  groupKey: "onlyfans-browser",
  status,
  prevStatus: "running",
  statusReason: null,
  enteredStatusAt: 1,
  attempt: 1,
  maxAttempts: 5,
  nextRetryAt: null,
  progress: { ...EMPTY_PROGRESS },
  output: null,
  lastError: null,
  pid: null,
  pidStartedAt: null,
  createdAt: 1,
  updatedAt: 1,
});

const newController = () => new AbortController();
const closedFailure = HostFailure.make({
  operation: "page.goto",
  legacyMessage: "closed",
  cause: new Error(
    "page.goto: Target page, context or browser has been closed\nCall log:\n  - https://private.example/"
  ),
});
const reportFor = (failure: CaptureError) => failure.pipe(Cause.fail, reportOf);

const makeFixture = (
  items: ReadonlyArray<OnlyFansItem>,
  options: {
    readonly lookup?: ProfileOptions["lookup"];
    readonly chat?: boolean;
    readonly fansly?: boolean;
    readonly shared?: boolean;
    readonly lockedAt?: Record<string, number>;
    readonly signedOut?: boolean;
  } = {}
) => {
  const adapter = options.fansly === true ? fanslyAdapter : onlyFansAdapter;
  const profileUrl = options.chat === true ? "https://onlyfans.com/my/chats/chat/123" : `${adapter.origin}/example`;
  const files = MutableHashMap.empty<string, string>();
  const profileFile = `${storageDir}/${options.chat === true ? "123" : "example"}.json`;
  const provenanceFile = `${storageDir}/lock-provenance/example.json`;
  const seeded = (file: string) => file === profileFile || (file === provenanceFile && options.lockedAt !== undefined);
  const initial = {
    ...(options.chat === true ? { username: "123", chatId: "123" } : { username: "example" }),
    profileUrl,
    state: "complete",
    updatedAt: 1,
    pages: 1,
    items,
  };
  // The saved map is encoded on first read, then lives in the in-memory file table.
  const readFile = Effect.fn("fixture.readFile")(function* (file: string) {
    const stored = MutableHashMap.get(files, file);
    if (Option.isSome(stored)) return stored.value;
    if (file === provenanceFile && options.lockedAt !== undefined)
      return yield* S.encodeUnknownEffect(Json)({ lockedAt: options.lockedAt });
    return file === profileFile ? yield* S.encodeUnknownEffect(Json)(initial) : "";
  }, Effect.orDie);
  const replies: Reply[] = [];
  const mediaStatuses: Array<{ readonly status: number; readonly retryAfter?: string }> = [];
  const delays: number[] = [];
  const opened: string[] = [];
  const visited: string[] = [];
  let current = profileUrl;
  // What the browser and the file server do instead of answering, one entry per call.
  const navigations: Array<Effect.Effect<void, CaptureError>> = [];
  const mediaFailures: HostFailure[] = [];
  const duringWaits: Array<Effect.Effect<void>> = [];
  const closeListeners: Array<() => void> = [];
  let launches = 0;
  let pagesOpened = 0;
  let livePage: { closed: boolean; readonly ref: BrowserPage } | undefined;
  const locator: LocatorRef = {
    all: Effect.succeed([]),
    boundingBox: unused,
    click: Effect.fn("fixture.click")(() => unused),
    first: () => locator,
    getAttribute: Effect.fn("fixture.getAttribute")(() => Effect.succeed(null)),
    isVisible: unused,
    locator: () => locator,
  };
  const page: BrowserPage = {
    attachmentPoint: Effect.fn("fixture.attachmentPoint")(() => unused),
    bringToFront: Effect.void,
    click: Effect.fn("fixture.pageClick")(() => unused),
    clickMedia: unused,
    getByText: () => locator,
    goto: Effect.fn("fixture.goto")(function* (url: string) {
      current = url;
      visited.push(url);
      const instead = navigations.shift();
      if (instead !== undefined)
        yield* instead.pipe(Effect.mapError((error) => (error._tag === "HostFailure" ? error : closedFailure)));
    }),
    hideChrome: unused,
    isClosed: () => false,
    locator: () => locator,
    offResponse: Effect.fn("fixture.offResponse")(() => Effect.void),
    onResponse: Effect.fn("fixture.onResponse")(() => Effect.void),
    pinQuality: unused,
    placeVideo: Effect.fn("fixture.placeVideo")(() => unused),
    presentedMessages: Effect.fn("fixture.presentedMessages")(() => unused),
    profileScroll: Effect.fn("fixture.profileScroll")(() => unused),
    readMediaState: Effect.fn("fixture.readMediaState")(() => unused),
    removeMarker: unused,
    seekStart: Effect.fn("fixture.seekStart")(() => unused),
    stepToMedia: Effect.fn("fixture.stepToMedia")(() => unused),
    swiperPoint: Effect.fn("fixture.swiperPoint")(() => unused),
    url: () => current,
    viewport: Effect.succeed({ width: 1920, height: 1080 }),
    waitForResponse: Effect.fn("fixture.waitForResponse")(function* (predicate) {
      const reply = replies.shift();
      if (reply === undefined) return yield* Effect.die("no scripted post response");
      for (const other of reply.others ?? []) yield* Effect.ignore(predicate(other));
      if (reply.post === null)
        return yield* HostFailure.make({
          operation: "page.waitForResponse",
          legacyMessage: "Timeout 8000ms exceeded.",
        });
      yield* Effect.ignore(predicate(reply.post));
      return reply.post;
    }),
    waitForVideo: unused,
  };
  const openPage = () => {
    const opened = { closed: false, ref: { ...page, isClosed: () => opened.closed } };
    livePage = opened;
    pagesOpened += 1;
    return opened.ref;
  };
  const closePage = Effect.sync(() => {
    if (livePage !== undefined) livePage.closed = true;
  });
  const closeSession = closePage.pipe(
    Effect.andThen(Effect.sync(() => A.forEach(closeListeners.splice(0), (listener) => listener())))
  );
  const session: BrowserSession = {
    pages: () => (livePage === undefined || livePage.closed ? [] : [livePage.ref]),
    newPage: Effect.sync(openPage),
    cookies: Effect.fn("fixture.cookies")(() =>
      Effect.succeed(
        options.signedOut === true
          ? []
          : [
              { name: "sess", value: "private" },
              { name: "auth_id", value: "private" },
            ]
      )
    ),
    onClosed: Effect.fn("fixture.onClosed")((listener: () => void) =>
      Effect.sync(() => {
        closeListeners.push(listener);
      })
    ),
    close: closeSession,
  };
  const media = (status: number, retryAfter: string | undefined): MediaResponse => ({
    ok: status >= 200 && status < 300,
    status,
    hasBody: true,
    contentType: "image/jpeg",
    contentLength: "3",
    retryAfter: retryAfter ?? null,
    release: Effect.void,
    copy: Effect.fn("fixture.copy")((target: string, _signal: AbortSignal, sink) =>
      sink
        .emit(3, 3)
        .pipe(
          Effect.andThen(Effect.sync(() => MutableHashMap.set(files, target, "abc"))),
          Effect.as({ bytes: 3, total: 3 })
        )
    ),
  });
  const pacingPolicy = { ...defaultPacingPolicy, jitterRatio: 0 };
  const dependencies = Layer.mergeAll(
    Layer.succeed(CaptureFiles, {
      exists: Effect.fn("fixture.exists")((file: string) =>
        Effect.sync(() => seeded(file) || MutableHashMap.has(files, file))
      ),
      mkdir: Effect.fn("fixture.mkdir")(() => Effect.void),
      write: Effect.fn("fixture.write")((file: string, data: string | Uint8Array) =>
        Effect.sync(() => {
          MutableHashMap.set(files, file, typeof data === "string" ? data : "");
        })
      ),
      rename: Effect.fn("fixture.rename")((from: string, to: string) =>
        Effect.sync(() => {
          const text = MutableHashMap.get(files, from).pipe(Option.getOrElse(() => ""));
          MutableHashMap.remove(files, from);
          MutableHashMap.set(files, to, text);
        })
      ),
      list: Effect.fn("fixture.list")(() => Effect.succeed([])),
      readText: Effect.fn("fixture.readText")((file: string) => readFile(file)),
      readBytes: Effect.fn("fixture.readBytes")(() => unused),
      stat: Effect.fn("fixture.stat")(() => Effect.succeed({ size: 3, isFile: true, isDirectory: false })),
      tempDirectory: Effect.fn("fixture.tempDirectory")(() => unused),
      copy: Effect.fn("fixture.copyFile")(() => unused),
      remove: Effect.fn("fixture.remove")(() => unused),
    }),
    Layer.succeed(CaptureHost, {
      available: Effect.succeed(true),
      browser: Effect.fn("fixture.browser")(() => Effect.succeed("/synthetic/chromium")),
      xvfb: unused,
      pactl: unused,
      displayNumber: unused,
      snapshot: unused,
      probeDisplay: Effect.fn("fixture.probeDisplay")(() => unused),
      makeAbortController: () => new AbortController(),
    }),
    Layer.succeed(CaptureTimers, {
      now: Clock.currentTimeMillis,
      sleep: Effect.fn("fixture.sleep")(() => unused),
      defer: Effect.fn("fixture.defer")(() => unused),
      after: Effect.fn("fixture.after")(() => unused),
    }),
    Layer.succeed(ProfileHost, {
      defaultDirectory: Effect.succeed("/synthetic/downloads"),
      // Waiting is simulated: the clock moves by exactly the requested time.
      delay: Effect.fn("fixture.delay")((ms: number) =>
        Effect.sync(() => delays.push(ms)).pipe(
          Effect.andThen(TestClock.adjust(ms)),
          Effect.andThen(Effect.suspend(() => duringWaits.shift() ?? Effect.void))
        )
      ),
    }),
    Layer.succeed(Playwright, {
      launch: Effect.fn("fixture.launch")(() => unused),
      launchProfile: Effect.fn("fixture.launchProfile")(() =>
        Effect.sync(() => {
          launches += 1;
          openPage();
          return session;
        })
      ),
    }),
    Layer.succeed(DownloadProcess, { start: Effect.fn("fixture.start")(() => unused) }),
    Layer.succeed(MediaTransport, {
      open: Effect.fn("fixture.open")((url: string) =>
        Effect.suspend(() => {
          opened.push(url);
          const failure = mediaFailures.shift();
          if (failure !== undefined) return closeSession.pipe(Effect.andThen(Effect.fail(failure)));
          const next = mediaStatuses.shift();
          return Effect.succeed(media(next?.status ?? 200, next?.retryAfter));
        })
      ),
    }),
    ProfileCodecLive,
    LegacyTiming.layer,
    Path.layer,
    options.shared === false ? Layer.empty : Pacing.layer(pacingPolicy)
  );
  const layer = browserProfilesLayer({
    storageDir,
    adapter,
    ...(options.lookup === undefined ? {} : { lookup: options.lookup }),
  }).pipe(Layer.provide(dependencies));
  const announced: number[] = [];
  const download = (mediaId: string, signal: AbortSignal = newController().signal) =>
    Effect.flatMap(BrowserProfiles, (profiles) =>
      profiles.download(profileUrl, mediaId, "/synthetic/out", signal, {
        emit: () => Effect.void,
        waiting: (ms) =>
          Effect.sync(() => {
            announced.push(ms);
          }),
      })
    );
  const states = Effect.flatMap(BrowserProfiles, (profiles) => profiles.get(profileUrl)).pipe(
    Effect.map((profile) => A.map(profile.items, (entry) => [entry.id, entry.state, entry.downloaded] as const))
  );
  const savedStates = readFile(profileFile).pipe(
    Effect.flatMap(S.decodeUnknownEffect(Saved)),
    Effect.map((saved) => A.map(saved.items, (entry) => [entry.id, entry.state, entry.downloaded] as const))
  );
  return {
    layer,
    replies,
    mediaStatuses,
    mediaFailures,
    navigations,
    duringWaits,
    closePage,
    closeSession,
    launches: () => launches,
    pagesOpened: () => pagesOpened,
    delays,
    announced,
    opened,
    visited,
    download,
    states,
    savedStates,
  };
};

describe("local profile receipts", () => {
  const seen: string[] = [];
  const fixture = makeFixture([item("1", "available", true), item("2", "available", true)], {
    lookup: (destination, source, member, single) =>
      Effect.sync(() => {
        seen.push(A.join([destination, source, member, String(single)], "|"));
        return member === "1" ? { path: "/synthetic/out/original.jpg", size: 14 } : undefined;
      }),
  });
  layer(fixture.layer)((it) => {
    it.effect("a verified original finishes locally while its unverified sibling refreshes", () =>
      Effect.gen(function* () {
        const local = yield* fixture.download("1");
        expect(local).toEqual({
          filePath: "/synthetic/out/original.jpg",
          size: 14,
          reused: true,
        });
        expect(fixture.visited).toEqual([]);
        expect(fixture.opened).toEqual([]);
        fixture.replies.push({ post: post(["1", "2"]) });
        yield* fixture.download("2");
        expect(fixture.opened).toEqual([signed("2")]);
        expect(seen).toEqual([
          "/synthetic/out|https://onlyfans.com/100/example|1|false",
          "/synthetic/out|https://onlyfans.com/100/example|2|false",
        ]);
      })
    );
  });
});

describe("interrupted profile save", () => {
  const fixture = makeFixture([item("1")], {
    chat: true,
    lookup: (_destination, _source, _member, single) =>
      Effect.sync(() => {
        expect(single).toBe(false);
        return { path: "/synthetic/out/original.jpg", size: 14 };
      }),
  });
  layer(fixture.layer)((it) => {
    it.effect("accepts only an exact receipt before the downloaded flag was saved", () =>
      Effect.gen(function* () {
        expect((yield* fixture.download("1")).reused).toBe(true);
        expect(fixture.visited).toEqual([]);
        expect(fixture.opened).toEqual([]);
      })
    );
  });
});

describe("historical chat receipts", () => {
  for (const siblings of [false, true]) {
    const recorded: boolean[] = [];
    const fixture = makeFixture([item("1", "available", true), ...(siblings ? [item("2")] : [])], {
      chat: true,
      lookup: (_destination, source, member, single) =>
        Effect.sync(() => {
          expect(source).toBe("https://onlyfans.com/my/chats/chat/123?firstId=100");
          expect(member).toBe("1");
          recorded.push(single);
          return { path: "/synthetic/verified.jpg", size: 17 };
        }),
    });
    layer(fixture.layer)((it) => {
      it.effect(`allows page-only evidence only for a unique attachment (siblings: ${siblings})`, () =>
        Effect.gen(function* () {
          const result = yield* fixture.download("1");
          expect(result.reused).toBe(true);
          expect(recorded).toEqual([!siblings]);
          expect(fixture.visited).toEqual([]);
          expect(fixture.opened).toEqual([]);
        })
      );
    });
  }
});

describe("Fansly photo refresh", () => {
  const fixture = makeFixture([item("8"), item("9")], { fansly: true });
  const postResponse = (accountMedia: ReadonlyArray<unknown>) =>
    response("https://apiv3.fansly.com/api/v1/post?ids=100", {
      response: {
        posts: [{ id: "100", accountId: "5", attachments: [{ contentId: "20" }] }],
        accountMediaBundles: [{ id: "20", bundleContent: [{ accountMediaId: "8" }, { accountMediaId: "9" }] }],
        accountMedia,
      },
    });
  const photo = { mimetype: "image/jpeg", locations: [{ location: "https://cdn.fansly.com/full.jpeg" }] };
  layer(fixture.layer)((it) => {
    it.effect("recovers an omitted bundle member and refuses a stale saved preview", () =>
      Effect.gen(function* () {
        fixture.replies.push(
          { post: postResponse([]) },
          {
            post: response("https://apiv3.fansly.com/api/v1/mediaoffers/location?accountId=5", {
              response: {
                data: [{ correlationId: "100", mediaOfferId: "8", mediaOfferBundleId: "20" }],
                aggregationData: { accountMedia: [{ id: "8", accountId: "5", access: true, media: photo }] },
              },
            }),
          },
          {
            post: postResponse([
              {
                id: "9",
                access: true,
                media: { ...photo, nsfwBlock: true, locations: [], variants: [{ ...photo, type: 3 }] },
              },
            ]),
          }
        );
        yield* fixture.download("8");
        const failure = yield* Effect.flip(fixture.download("9"));
        expect(failure._tag).toBe("MediaUnavailable");
        expect(fixture.visited).toEqual([
          "https://fansly.com/post/100",
          "https://fansly.com/example/media",
          "https://fansly.com/post/100",
        ]);
        expect(fixture.opened).toEqual(["https://cdn.fansly.com/full.jpeg"]);
        const saved = yield* fixture.savedStates;
        expect(saved).toEqual([
          ["8", "available", true],
          ["9", "unsupported", false],
        ]);
      })
    );
  });
});

describe("browser profile download refresh", () => {
  {
    const fixture = makeFixture([item("1"), item("2"), item("3")]);
    layer(fixture.layer)((it) => {
      it.effect("a withheld post payload does not lock its siblings or downloaded media", () =>
        Effect.gen(function* () {
          fixture.replies.push({ post: post(["1", "2", "3"]) }, { post: post(["1", "2", "3"], ["1", "2", "3"]) });
          yield* fixture.download("1");
          const failure = yield* Effect.flip(fixture.download("2"));
          expect(failure._tag).toBe("MediaWithheld");
          expect(failure.legacyMessage).toBe(
            "OnlyFans returned the post without its media and gave no reason. Check in the dedicated browser that you are signed in and can open the post, then retry."
          );
          const expected = [
            ["1", "available", true],
            ["2", "available", false],
            ["3", "available", false],
          ];
          const live = yield* fixture.states;
          const stored = yield* fixture.savedStates;
          expect(live).toEqual(expected);
          expect(stored).toEqual(expected);
        })
      );
    });
  }

  {
    const fixture = makeFixture([item("1"), item("2")]);
    layer(fixture.layer)((it) => {
      it.effect("new media that a payload lists twice is added once, in its first place", () =>
        Effect.gen(function* () {
          fixture.replies.push({ post: post(["4", "3", "4", "1", "3"], ["3"]) });
          yield* fixture.download("1");
          const stored = yield* fixture.savedStates;
          expect(stored).toEqual([
            ["1", "available", true],
            ["2", "available", false],
            ["4", "available", false],
            ["3", "locked", false],
          ]);
        })
      );
    });
  }

  {
    const fixture = makeFixture([item("1", "locked", true), item("2", "locked")]);
    layer(fixture.layer)((it) => {
      it.effect("a spuriously locked item is refreshed on retry and upgraded when the site serves it", () =>
        Effect.gen(function* () {
          fixture.replies.push({ post: post(["1", "2"]) });
          const result = yield* fixture.download("2");
          expect(result.filePath).toBe("/synthetic/out/OnlyFans/example/photos/100_2.jpg");
          expect(fixture.opened).toEqual([signed("2")]);
          const stored = yield* fixture.savedStates;
          expect(stored).toEqual([
            ["1", "available", true],
            ["2", "available", true],
          ]);
        })
      );
    });
  }

  {
    const fixture = makeFixture([item("1"), item("2", "locked")]);
    layer(fixture.layer)((it) => {
      it.effect("a genuinely locked item still fails as locked and stays locked", () =>
        Effect.gen(function* () {
          fixture.replies.push({ post: post(["1", "2"], ["2"]) });
          const failure = yield* Effect.flip(fixture.download("2"));
          expect(failure._tag).toBe("MediaUnavailable");
          expect(failure.legacyMessage).toBe("This media is locked or has no downloadable original.");
          const stored = yield* fixture.savedStates;
          expect(stored).toEqual([
            ["1", "available", false],
            ["2", "locked", false],
          ]);
        })
      );
    });
  }

  {
    const fixture = makeFixture([item("1")]);
    layer(fixture.layer)((it) => {
      it.effect("media absent from the map is refused as not mapped", () =>
        Effect.gen(function* () {
          const failure = yield* Effect.flip(fixture.download("9"));
          expect(failure._tag).toBe("MediaUnavailable");
          expect(failure.legacyMessage).toBe("Map this available media before downloading.");
          expect(fixture.visited).toEqual([]);
        })
      );
    });
  }
});

describe("browser profile download pacing", () => {
  {
    const fixture = makeFixture([item("1"), item("2")]);
    layer(fixture.layer)((it) => {
      it.effect("a 429 pauses the site; the attempt waits it out and later items wait their gap", () =>
        Effect.gen(function* () {
          fixture.replies.push(
            { post: response(postUrl, {}, 429) },
            { post: post(["1", "2"]) },
            { post: post(["1", "2"]) }
          );
          yield* fixture.download("1");
          yield* fixture.download("2");
          // 30 s pause, then the doubled gap (5000 ms) less one recovery step after the success.
          expect(fixture.delays).toEqual([30_000, 4900]);
          // Only the long pause is announced, so the task watchdog allows for the silence.
          expect(fixture.announced).toEqual([30_000]);
          expect(fixture.opened).toEqual([signed("1"), signed("2")]);
        })
      );
    });
  }

  {
    const fixture = makeFixture([item("1"), item("2"), item("3")]);
    layer(fixture.layer)((it) => {
      it.effect("the gap shrinks by one step after each success", () =>
        Effect.gen(function* () {
          for (let index = 0; index < 3; index += 1) fixture.replies.push({ post: post(["1", "2", "3"]) });
          yield* fixture.download("1");
          yield* fixture.download("2");
          yield* fixture.download("3");
          expect(fixture.delays).toEqual([2400, 2300]);
        })
      );
    });
  }

  {
    const fixture = makeFixture([item("1")]);
    layer(fixture.layer)((it) => {
      it.effect("Retry-After on the post response sets the pause", () =>
        Effect.gen(function* () {
          fixture.replies.push({ post: response(postUrl, {}, 429, { "retry-after": "7" }) }, { post: post(["1"]) });
          yield* fixture.download("1");
          expect(fixture.delays).toEqual([7000]);
        })
      );
    });
  }

  {
    const fixture = makeFixture([item("1")]);
    layer(fixture.layer)((it) => {
      it.effect("a later 429 without Retry-After does not shorten an earlier one", () =>
        Effect.gen(function* () {
          fixture.replies.push(
            {
              others: [response("https://onlyfans.com/api2/v2/users/me", {}, 429, { "retry-after": "120" })],
              post: response(postUrl, {}, 429),
            },
            { post: post(["1"]) }
          );
          yield* fixture.download("1");
          expect(fixture.delays).toEqual([120_000]);
        })
      );
    });
  }

  {
    const fixture = makeFixture([item("1")]);
    layer(fixture.layer)((it) => {
      it.effect("a 429 on another site API response during the refresh counts as a rate limit", () =>
        Effect.gen(function* () {
          fixture.replies.push(
            { others: [response("https://onlyfans.com/api2/v2/users/me", {}, 429)], post: post(["1"]) },
            { post: post(["1"]) }
          );
          yield* fixture.download("1");
          expect(fixture.delays).toEqual([30_000]);
          expect(fixture.visited).toHaveLength(2);
          expect(fixture.opened).toEqual([signed("1")]);
        })
      );
    });
  }

  {
    const fixture = makeFixture([item("1")]);
    layer(fixture.layer)((it) => {
      it.effect("a 429 on the media file request pauses the site and refreshes the post again", () =>
        Effect.gen(function* () {
          fixture.replies.push({ post: post(["1"]) }, { post: post(["1"]) });
          fixture.mediaStatuses.push({ status: 429, retryAfter: "12" });
          yield* fixture.download("1");
          expect(fixture.delays).toEqual([12_000]);
          expect(fixture.opened).toEqual([signed("1"), signed("1")]);
        })
      );
    });
  }

  for (const [label, withheld, message] of [
    [
      "every media",
      ["1", "2"],
      "OnlyFans returned the post without its media and gave no reason. Check in the dedicated browser that you are signed in and can open the post, then retry.",
    ],
    ["the requested media", ["1"], "OnlyFans returned the post without this media. Retry later or remap the profile."],
  ] as const) {
    const fixture = makeFixture([item("1"), item("2")]);
    layer(fixture.layer)((it) => {
      it.effect(`a successful response without ${label} does not pause the site, but a later 429 does`, () =>
        Effect.gen(function* () {
          fixture.replies.push(
            { post: post(["1", "2"], withheld) },
            { post: post(["1", "2"], withheld) },
            { post: response(postUrl, {}, 429) },
            { post: post(["1", "2"]) }
          );
          for (let index = 0; index < 2; index += 1) {
            const failure = yield* Effect.flip(fixture.download("1"));
            expect(failure._tag).toBe("MediaWithheld");
            expect(failure.legacyMessage).toBe(message);
          }
          // One visit per attempt, separated only by the ordinary gap.
          expect(fixture.visited).toHaveLength(2);
          expect(fixture.delays).toEqual([defaultPacingPolicy.baseGapMs]);
          yield* fixture.download("2");
          expect(fixture.delays).toEqual([defaultPacingPolicy.baseGapMs, defaultPacingPolicy.baseGapMs, 30_000]);
          expect(fixture.opened).toEqual([signed("2")]);
        })
      );
    });
  }

  {
    const fixture = makeFixture([item("1")]);
    layer(fixture.layer)((it) => {
      it.effect("exhausted in-attempt waits fail as a retryable rate limit with the remaining pause", () =>
        Effect.gen(function* () {
          for (let index = 0; index < 4; index += 1) fixture.replies.push({ post: response(postUrl, {}, 429) });
          const failure = yield* Effect.flip(fixture.download("1"));
          expect(fixture.delays).toEqual([30_000, 60_000, 120_000]);
          expect(failure._tag).toBe("SiteRateLimited");
          expect(failure._tag === "SiteRateLimited" && failure.retryAfterMs).toBe(240_000);
          expect(failure.legacyMessage).toBe("OnlyFans asked to slow down. Retry later.");
        })
      );
    });
  }

  {
    const fixture = makeFixture([item("1"), item("2")], { shared: false });
    layer(fixture.layer)((it) => {
      it.effect("without a shared pacing service each site layer paces itself", () =>
        Effect.gen(function* () {
          fixture.replies.push({ post: post(["1", "2"]) }, { post: post(["1", "2"]) });
          yield* fixture.download("1");
          yield* fixture.download("2");
          expect(fixture.delays).toHaveLength(1);
          const [gap = 0] = fixture.delays;
          expect(gap).toBeGreaterThanOrEqual(defaultPacingPolicy.floorGapMs);
          expect(gap).toBeLessThanOrEqual(2400 * (1 + defaultPacingPolicy.jitterRatio));
        })
      );
    });
  }
});

describe("browser profile session recovery", () => {
  const gap = defaultPacingPolicy.baseGapMs;
  const both = { post: post(["1", "2"]) };
  for (const [label, ending, launches, pages] of [
    ["session", "closeSession", 2, 2],
    ["page", "closePage", 1, 2],
  ] as const) {
    const fixture = makeFixture([item("1"), item("2")]);
    layer(fixture.layer)((it) => {
      it.effect(`reopens a ${label} that closes during navigation once, after the ordinary gap`, () =>
        Effect.gen(function* () {
          fixture.replies.push(both, both);
          fixture.navigations.push(fixture[ending].pipe(Effect.andThen(Effect.fail(closedFailure))));
          const result = yield* fixture.download("1");
          expect(result.size).toBe(3);
          expect(fixture.launches()).toBe(launches);
          expect(fixture.pagesOpened()).toBe(pages);
          expect(fixture.visited).toHaveLength(2);
          expect(fixture.delays).toEqual([gap]);
          expect(fixture.opened).toEqual([signed("1")]);
        })
      );
    });
  }

  {
    const fixture = makeFixture([item("1")]);
    layer(fixture.layer)((it) => {
      it.effect("replaces a crashed page that its context still lists as open", () =>
        Effect.gen(function* () {
          fixture.replies.push(both, both);
          const crash = HostFailure.make({
            operation: "page.goto",
            legacyMessage: "crash",
            cause: new Error("page.goto: Page crashed"),
          });
          fixture.navigations.push(Effect.fail(crash));
          yield* fixture.download("1");
          expect(fixture.launches()).toBe(1);
          expect(fixture.pagesOpened()).toBe(2);
        })
      );
    });
  }

  {
    const fixture = makeFixture([item("1")]);
    layer(fixture.layer)((it) => {
      it.effect("a page that closes while its response is awaited is not taken for a silent site", () =>
        Effect.gen(function* () {
          fixture.replies.push({ post: null }, both);
          fixture.navigations.push(fixture.closeSession);
          yield* fixture.download("1");
          expect(fixture.launches()).toBe(2);
          expect(fixture.opened).toEqual([signed("1")]);
        })
      );
    });
  }

  {
    const fixture = makeFixture([item("1"), item("2")]);
    layer(fixture.layer)((it) => {
      it.effect("takes its page after the pacing wait, so an idle close costs no visit", () =>
        Effect.gen(function* () {
          fixture.replies.push(both, both);
          yield* fixture.download("1");
          fixture.duringWaits.push(fixture.closeSession);
          yield* fixture.download("2");
          expect(fixture.launches()).toBe(2);
          expect(fixture.visited).toHaveLength(2);
          expect(fixture.delays).toHaveLength(1);
        })
      );
    });
  }

  {
    const fixture = makeFixture([item("1")]);
    layer(fixture.layer)((it) => {
      it.effect("a second closure ends the attempt and leaves a private-data-free timeline", () =>
        Effect.gen(function* () {
          fixture.replies.push(both, both);
          const lost = fixture.closeSession.pipe(Effect.andThen(Effect.fail(closedFailure)));
          fixture.navigations.push(lost, lost);
          const failure = yield* Effect.flip(fixture.download("1"));
          expect(fixture.launches()).toBe(2);
          expect(fixture.opened).toEqual([]);
          const report = reportFor(failure);
          expect(report.code).toBe("browser-closed");
          expect(report.lines[0]).toBe(
            "[capture] op=mapping t=0 media=1 post=100 category=photos saved=available downloaded=false map=complete route=profile items=1 pages=1 ageMs=0"
          );
          const closures = A.filter(report.lines, (line) => /op=browser\.closure/.test(line));
          expect(closures).toEqual([
            "[capture] op=browser.closure t=0 visit=1 page=true session=true reported=true requested=false recovery=started",
            `[capture] op=browser.closure t=${gap} visit=2 page=true session=true reported=true requested=false recovery=repeated`,
          ]);
          expect(A.every(report.lines, (line) => /^\[capture\] op=/.test(line))).toBe(true);
          expect(A.join(report.lines, "\n")).not.toMatch(/https?:|private|example|Signature/);
        })
      );
    });
  }

  {
    const fixture = makeFixture([item("1")]);
    layer(fixture.layer)((it) => {
      it.effect("does not reopen a session that was stopped", () =>
        Effect.gen(function* () {
          const profiles = yield* BrowserProfiles;
          fixture.replies.push(both);
          fixture.navigations.push(profiles.stop.pipe(Effect.andThen(Effect.fail(closedFailure))));
          const failure = yield* Effect.flip(fixture.download("1"));
          expect(reportFor(failure).code).toBe("browser-stopped");
          expect(fixture.launches()).toBe(1);
          expect(fixture.delays).toEqual([]);
        })
      );
    });
  }

  {
    const fixture = makeFixture([item("1"), item("2")]);
    layer(fixture.layer)((it) => {
      it.effect("does not open a session when a stop arrives during the pacing wait", () =>
        Effect.gen(function* () {
          const profiles = yield* BrowserProfiles;
          fixture.replies.push(both);
          yield* fixture.download("1");
          fixture.duringWaits.push(Effect.orDie(profiles.stop));
          const failure = yield* Effect.flip(fixture.download("2"));
          expect(reportFor(failure).code).toBe("browser-stopped");
          expect(fixture.launches()).toBe(1);
          expect(fixture.visited).toHaveLength(1);
        })
      );
    });
  }

  {
    const fixture = makeFixture([item("1")]);
    layer(fixture.layer)((it) => {
      it.effect("does not reopen a session after the download is aborted", () =>
        Effect.gen(function* () {
          const controller = newController();
          fixture.replies.push(both);
          fixture.navigations.push(
            Effect.sync(() => controller.abort()).pipe(
              Effect.andThen(fixture.closeSession),
              Effect.andThen(Effect.fail(closedFailure))
            )
          );
          yield* Effect.flip(fixture.download("1", controller.signal));
          expect(fixture.launches()).toBe(1);
          expect(fixture.delays).toEqual([]);
        })
      );
    });
  }

  {
    const fixture = makeFixture([item("1")]);
    layer(fixture.layer)((it) => {
      it.effect("does not repeat a visit once the media file was requested", () =>
        Effect.gen(function* () {
          fixture.replies.push(both);
          fixture.mediaFailures.push(HostFailure.make({ operation: "media request", legacyMessage: "fetch failed" }));
          const failure = yield* Effect.flip(fixture.download("1"));
          expect(reportFor(failure).code).toBe("media-network");
          expect(fixture.launches()).toBe(1);
          expect(fixture.visited).toHaveLength(1);
        })
      );
    });
  }
});

describe("browser profile failure evidence", () => {
  for (const [status, code] of [
    [403, "post-denied"],
    [404, "post-missing"],
    [503, "post-server-error"],
  ] as const) {
    const fixture = makeFixture([item("1")]);
    layer(fixture.layer)((it) => {
      it.effect(`names an HTTP ${status} post response ${code}`, () =>
        Effect.gen(function* () {
          const refused = { post: response(postUrl, {}, status) };
          fixture.replies.push(refused, refused);
          const failure = yield* Effect.flip(fixture.download("1"));
          const report = reportFor(failure);
          expect(report.code).toBe(code);
          expect(A.some(report.lines, (line) => Str.includes(`status=${status}`)(line))).toBe(true);
        })
      );
    });
  }
  for (const [signedOut, code] of [
    [true, "signed-out"],
    [false, "post-no-response"],
  ] as const) {
    const fixture = makeFixture([item("1")], { signedOut });
    layer(fixture.layer)((it) => {
      it.effect(`names a silent post ${code} from the session cookies`, () =>
        Effect.gen(function* () {
          fixture.replies.push({ post: null });
          const failure = yield* Effect.flip(fixture.download("1"));
          expect(reportFor(failure).code).toBe(code);
        })
      );
    });
  }
});

describe("browser profile enqueue", () => {
  const queue = (existing: Task | undefined, retried: string[]): DownloadQueueOperations => ({
    identity: {},
    get: () =>
      Effect.sync(() => (existing === undefined || retried.length === 0 ? existing : task(existing.id, "queued"))),
    list: () => Effect.succeed({ tasks: [], nextCursor: null }),
    add: () => Effect.succeed({ id: "added" }),
    retryManual: (id) => Effect.sync(() => void retried.push(id)),
    setMaxPerGroup: () => Effect.void,
  });
  {
    const fixture = makeFixture([item("1", "locked")]);
    layer(fixture.layer)((it) => {
      it.effect("refuses newly selected locked media", () =>
        Effect.gen(function* () {
          const profiles = yield* BrowserProfiles;
          const failure = yield* Effect.flip(
            profiles.enqueue(queue(undefined, []), { url: profileUrl, itemIds: ["1"] })
          );
          expect(failure.legacyMessage).toBe(
            "Select available mapped media. Locked and DRM media cannot be downloaded."
          );
        })
      );
    });
  }
  {
    const fixture = makeFixture([item("1", "locked")]);
    layer(fixture.layer)((it) => {
      it.effect("re-queues the existing task of an item the map now lists as locked", () =>
        Effect.gen(function* () {
          const profiles = yield* BrowserProfiles;
          const retried: string[] = [];
          const result = yield* profiles.enqueue(queue(task("existing", "failed"), retried), {
            url: profileUrl,
            itemIds: ["1"],
          });
          expect(result.count).toBe(1);
          expect(retried).toHaveLength(1);
          expect(retried[0]).toMatch(/^onlyfans_example_1_/);
        })
      );
    });
  }
  {
    const fixture = makeFixture([item("1")]);
    layer(fixture.layer)((it) => {
      it.effect("does not count a download that the queue refuses to retry", () =>
        Effect.gen(function* () {
          const profiles = yield* BrowserProfiles;
          const exhausted = task("existing", "failed");
          const result = yield* profiles.enqueue(
            { ...queue(exhausted, []), get: () => Effect.succeed(exhausted) },
            { url: profileUrl, itemIds: ["1"], newOnly: true }
          );
          expect(result.count).toBe(0);
        })
      );
    });
  }
  {
    const fixture = makeFixture([item("1"), item("2", "locked")], { lockedAt: { "2": 0 } });
    layer(fixture.layer)((it) => {
      it.effect("a lock a healthy full map recorded within 24 hours is refused without asking the site", () =>
        Effect.gen(function* () {
          yield* TestClock.adjust(lockTrustMs - 1);
          const failure = yield* Effect.flip(fixture.download("2"));
          expect(failure._tag).toBe("MediaUnavailable");
          expect(failure.legacyMessage).toBe("Map this available media before downloading.");
          expect(fixture.visited).toEqual([]);
        })
      );
    });
  }

  {
    const fixture = makeFixture([item("1"), item("2", "locked")], { lockedAt: { "2": 0 } });
    layer(fixture.layer)((it) => {
      it.effect("a full-map lock older than 24 hours is refreshed and upgraded when the site serves it", () =>
        Effect.gen(function* () {
          yield* TestClock.adjust(lockTrustMs);
          fixture.replies.push({ post: post(["1", "2"]) });
          yield* fixture.download("2");
          expect(fixture.opened).toEqual([signed("2")]);
          const stored = yield* fixture.savedStates;
          expect(stored).toEqual([
            ["1", "available", false],
            ["2", "available", true],
          ]);
        })
      );
    });
  }
});

describe("lock provenance", () => {
  const locked = (id: string) => item(id, "locked");
  test("a healthy full map stamps the locks it saw, clears what it saw available and keeps the rest", () => {
    const previous = { lockedAt: { "1": 5, "2": 5, "3": 5 } };
    const items = [item("1"), locked("2"), locked("3"), locked("4")];
    const seen = (id: string) => id !== "3";
    expect(nextLockProvenance(previous, items, seen, 100)).toEqual({ lockedAt: { "2": 100, "3": 5, "4": 100 } });
    expect(nextLockProvenance(items, seen, 100)(previous)).toEqual(nextLockProvenance(previous, items, seen, 100));
  });

  test("trusts a stamp for 24 hours and never one from the future", () => {
    const provenance = { lockedAt: { "1": 1000 } };
    expect(trustedLock(provenance, "1", 1000)).toBe(true);
    expect(trustedLock(provenance, "1", 1000 + lockTrustMs - 1)).toBe(true);
    expect(trustedLock(provenance, "1", 1000 + lockTrustMs)).toBe(false);
    expect(trustedLock(provenance, "1", 999)).toBe(false);
    expect(trustedLock(provenance, "2", 1000)).toBe(false);
    expect(trustedLock("1", 1000)(provenance)).toBe(true);
  });
});
