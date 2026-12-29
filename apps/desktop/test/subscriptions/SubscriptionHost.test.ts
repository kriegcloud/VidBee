import { deepStrictEqual, strictEqual } from "node:assert";
import * as NodeFileSystem from "@effect/platform-node/NodeFileSystem";
import * as NodePath from "@effect/platform-node/NodePath";
import { it } from "@effect/vitest";
import { resolveFilenameTemplate } from "@vidbee/downloader-core/filename-style";
import { resolveDownloadTaskKind } from "@vidbee/downloader-core/gallery-dl-executor";
import { isMappedProfilePostUrl } from "@vidbee/downloader-core/mapped-profile-source";
import { resolveSubtitleLanguages } from "@vidbee/downloader-core/subtitle-languages";
import { sanitizeFilenameTemplate } from "@vidbee/downloader-core/yt-dlp-args";
import { buildSubscriptionDownloadOptions } from "@vidbee/subscriptions-core/download-options";
import { ProfileFeed } from "@vidbee/subscriptions-core/ProfileFeed.service";
import { SubscriptionQueue } from "@vidbee/subscriptions-core/SubscriptionQueue.service";
import { HostFailure } from "@vidbee/subscriptions-core/Subscriptions.errors";
import { Subscriptions } from "@vidbee/subscriptions-core/Subscriptions.service";
import {
  DEFAULT_SUBSCRIPTION_FILENAME_TEMPLATE,
  profileItemCategory,
  SUBSCRIPTION_DUPLICATE_FEED_ERROR,
} from "@vidbee/subscriptions-core/types";
import { Task } from "@vidbee/task-queue/Task.model";
import { TaskNotFound } from "@vidbee/task-queue/TaskQueue.errors";
import * as A from "effect/Array";
import * as Context from "effect/Context";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Logger from "effect/Logger";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Result from "effect/Result";
import * as S from "effect/Schema";
import * as Stream from "effect/Stream";
import * as Str from "effect/String";
import * as Tracer from "effect/Tracer";
import { transformSync } from "esbuild";
import {
  desktopSubscriptionsLayer,
  desktopSubscriptionsLayerUsing,
  disposeDesktopSubscriptions,
  projectDesktopSubscription,
  retainDesktopProjection,
} from "../../src/main/lib/DesktopSubscriptions.layer.js";
import { DesktopSubscriptionHost, DesktopSubscriptions } from "../../src/main/lib/DesktopSubscriptions.service.js";
import { OriginalFailure } from "../../src/main/lib/OriginalFailure.errors.js";
import {
  buildSubscriptionTaskInput,
  shareDownloadSettings,
  subscriptionTagOrder,
} from "../../src/main/lib/SubscriptionEnqueue.model.js";
import { subscriptionDirectoriesLayer } from "../../src/main/lib/SubscriptionHost.driver.js";
import { makeSubscriptionHosts } from "../../src/main/lib/SubscriptionHosts.layer.js";
import {
  SubscriptionAdmission,
  SubscriptionDirectories,
  SubscriptionHistory,
  SubscriptionHostLog,
  SubscriptionMetadata,
  SubscriptionProfilePorts,
  SubscriptionSettings,
  SubscriptionTaskAccess,
} from "../../src/main/lib/SubscriptionHosts.service.js";
import { classifyProfileMapError, mapperCategory } from "../../src/main/lib/SubscriptionProfile.model.js";
import { ApplicationOperations } from "../../src/main/runtime/ApplicationOperations.service.js";
import { DesktopLegacyMutation, isDesktopLegacyMutation } from "../../src/shared/subscriptions/Subscription.model.js";
import type { CheckToken } from "@vidbee/subscriptions-core/CheckCancellation.service";
import type { StoredSubscriptionWithItems } from "@vidbee/subscriptions-core/Feed.model";
import type { ListOptions } from "@vidbee/task-queue/TaskQueue.model";

const unused = <A>() => Effect.fn("unused")((): Effect.Effect<A> => Effect.die("unused"));

const owns = (value: object, key: string): boolean => A.some(Reflect.ownKeys(value), (owned) => owned === key);

const recordOf = (value: object): { readonly [key: string]: unknown } => {
  const fields: { [key: string]: unknown } = {};
  for (const key of Reflect.ownKeys(value)) {
    if (typeof key === "string") fields[key] = Reflect.get(value, key);
  }
  return fields;
};

const itemRecord = (value: object, index: number): { readonly [key: string]: unknown } => {
  const items = recordOf(value).items;
  if (A.isArray(items) === false) throw new Error("projected items are not an array");
  const item = items[index];
  if (typeof item !== "object" || item === null) throw new Error("projected item is not an object");
  return recordOf(item);
};

const row = (patch: Partial<StoredSubscriptionWithItems> = {}): StoredSubscriptionWithItems => ({
  id: "s",
  title: "fixture",
  sourceUrl: "https://fixture.invalid",
  feedUrl: "https://fixture.invalid/rss",
  platform: "custom",
  keywords: ["kept"],
  tags: ["news"],
  onlyDownloadLatest: false,
  autoDownload: false,
  enabled: true,
  status: "idle",
  createdAt: 1,
  updatedAt: 2,
  sourceKind: "feed",
  categories: [],
  items: [],
  ...patch,
});

const queuedTask = Task.make({
  id: "task",
  kind: "video",
  parentId: null,
  input: { url: "https://fixture.invalid/video", kind: "video" },
  priority: 10,
  groupKey: "s",
  status: "queued",
  prevStatus: null,
  statusReason: null,
  enteredStatusAt: 0,
  attempt: 0,
  maxAttempts: 1,
  nextRetryAt: null,
  progress: { percent: null, bytesDownloaded: null, bytesTotal: null, speedBps: null, etaMs: null, ticks: 0 },
  output: null,
  lastError: null,
  pid: null,
  pidStartedAt: null,
  createdAt: 0,
  updatedAt: 0,
});

const textOf = (message: unknown): string => {
  if (typeof message === "string") return message;
  if (A.isArray(message)) {
    const parts: Array<string> = [];
    for (const entry of message) parts.push(textOf(entry));
    return A.join(parts, " ");
  }
  return "";
};

const hostsLayer = (
  order: Array<string>,
  waiting: Deferred.Deferred<void>,
  overrides: {
    readonly ports?: Partial<SubscriptionProfilePorts["Service"]>;
    readonly tasks?: Partial<SubscriptionTaskAccess["Service"]>;
  } = {}
) =>
  Layer.effectContext(
    Effect.gen(function* () {
      const made = yield* makeSubscriptionHosts();
      return Context.make(SubscriptionAdmission, made.admission).pipe(
        Context.add(ProfileFeed, made.profile),
        Context.add(SubscriptionQueue, made.queue)
      );
    })
  ).pipe(
    Layer.provide(
      Layer.mergeAll(
        Layer.succeed(
          SubscriptionSettings,
          SubscriptionSettings.of({
            snapshot: Effect.sync(() => {
              order.push("snapshot");
              return { downloadPath: "/videos" };
            }),
          })
        ),
        Layer.succeed(
          SubscriptionMetadata,
          SubscriptionMetadata.of({
            hydrate: Effect.fn("SubscriptionMetadata.hydrate")((item) =>
              Effect.sync(() => {
                order.push("hydrate");
                return { id: String(item.id), title: "Title", url: "https://fixture.invalid/video" };
              })
            ),
          })
        ),
        Layer.succeed(
          SubscriptionDirectories,
          SubscriptionDirectories.of({
            ensure: Effect.fn("SubscriptionDirectories.ensure")(() =>
              Effect.sync(() => {
                order.push("ensure");
              })
            ),
          })
        ),
        Layer.succeed(
          SubscriptionHistory,
          SubscriptionHistory.of({ contains: Effect.fn("SubscriptionHistory.contains")(() => Effect.succeed(false)) })
        ),
        Layer.succeed(
          SubscriptionTaskAccess,
          SubscriptionTaskAccess.of({
            add: Effect.fn("SubscriptionTaskAccess.add")(() => Effect.succeed({ id: "added" })),
            hasTask: Effect.fn("SubscriptionTaskAccess.hasTask")(function* (id: string) {
              if (id === "missing") return yield* TaskNotFound.make({ legacyMessage: "missing" });
              return true;
            }),
            get: Effect.fn("SubscriptionTaskAccess.get")(function* () {
              const found: Readonly<typeof queuedTask> | undefined = undefined;
              return found;
            }),
            list: Effect.fn("SubscriptionTaskAccess.list")(() => Effect.succeed({ nextCursor: null, tasks: [] })),
            cancel: Effect.fn("SubscriptionTaskAccess.cancel")(() => Effect.void),
            setMaxPerGroup: Effect.fn("SubscriptionTaskAccess.setMaxPerGroup")(() =>
              Effect.fail(TaskNotFound.make({ legacyMessage: "group" }))
            ),
            on: Effect.fn("SubscriptionTaskAccess.on")(() => Effect.succeed(() => undefined)),
            retryManual: Effect.fn("SubscriptionTaskAccess.retryManual")(() => Effect.void),
            ...overrides.tasks,
          })
        ),
        Layer.succeed(
          SubscriptionProfilePorts,
          SubscriptionProfilePorts.of({
            defaultDownloadDirectory: Effect.succeed("/fallback"),
            downloadSocial: Effect.fn("SubscriptionProfilePorts.downloadSocial")(() =>
              Effect.succeed({ ids: ["social"] })
            ),
            enqueueInstagram: Effect.fn("SubscriptionProfilePorts.enqueueInstagram")(() =>
              Effect.succeed({ tasks: [] })
            ),
            inspectInstagram: unused(),
            mapAndWait: Effect.fn("SubscriptionProfilePorts.mapAndWait")(function* () {
              yield* Deferred.succeed(waiting, undefined);
              return yield* Effect.never;
            }),
            now: Effect.succeed(0),
            readInstagram: Effect.fn("SubscriptionProfilePorts.readInstagram")(function* () {
              const inspection:
                | import("../../src/main/lib/SubscriptionProfile.model.js").InstagramInspection
                | undefined = undefined;
              return inspection;
            }),
            ...overrides.ports,
          })
        )
      )
    )
  );

/** Live `projectSubscriptionForRenderer`, sliced like the transport corpus and loaded with esbuild. */
const loadLegacyProjector = (source: string): ((sub: object) => object) => {
  const started = Str.indexOf("const projectSubscriptionForRenderer")(source);
  if (Option.isNone(started)) throw new Error("projectSubscriptionForRenderer was not found");
  const rest = Str.slice(started.value)(source);
  const ended = Str.indexOf("\n/**")(rest);
  if (Option.isNone(ended)) throw new Error("projectSubscriptionForRenderer extract has no end");
  const slice = Str.slice(0, ended.value)(rest);
  if (Str.includes("item.thumbnail")(slice) === false || Str.includes("item.taskId")(slice) === false) {
    throw new Error("projectSubscriptionForRenderer extract does not include the item copy");
  }
  const js = transformSync(Str.replace("export const", "const")(slice), { loader: "ts", format: "cjs" }).code;
  const factory = new Function(`${js};return projectSubscriptionForRenderer`);
  const loaded: unknown = Reflect.apply(factory, undefined, []);
  if (typeof loaded !== "function") throw new Error("projectSubscriptionForRenderer extract is not a function");
  return (sub: object): object => {
    const projected: unknown = Reflect.apply(loaded, undefined, [sub]);
    if (typeof projected !== "object" || projected === null) {
      throw new Error("legacy projector returned a non-object");
    }
    return projected;
  };
};

it.effect("IR1 projector and retain keep the same reference, order, null directory and negative zero", () =>
  Effect.gen(function* () {
    const filesystem = yield* Layer.build(NodeFileSystem.layer);
    const source = yield* Context.get(filesystem, FileSystem.FileSystem).readFileString(
      new URL("../../src/main/lib/subscriptions-host.ts", import.meta.url).pathname
    );
    const projectSubscriptionForRenderer = loadLegacyProjector(source);
    const spans: Array<string> = [];
    const tracer = Tracer.make({
      span(options) {
        spans.push(options.name);
        return Tracer.nativeTracer.span(options);
      },
    });
    const sourceKeywords = ["kept", "order"];
    const sourceItem = {
      id: "item",
      url: "https://fixture.invalid/item",
      title: "item",
      publishedAt: -0,
      addedToQueue: false,
      thumbnail: null,
      taskId: null,
    };
    const projected = projectDesktopSubscription({
      id: "s",
      title: "fixture",
      sourceUrl: "https://fixture.invalid",
      feedUrl: "https://fixture.invalid/rss",
      platform: "custom",
      keywords: sourceKeywords,
      tags: ["news"],
      onlyDownloadLatest: false,
      autoDownload: 0,
      enabled: false,
      status: "idle",
      createdAt: -0,
      updatedAt: -0,
      sourceKind: "feed",
      categories: ["custom"],
      items: [sourceItem],
      downloadDirectory: null,
    });
    strictEqual(isDesktopLegacyMutation(projected) === false, false);
    const legacyInput = {
      id: "s",
      title: "fixture",
      sourceUrl: "https://fixture.invalid",
      feedUrl: "https://fixture.invalid/rss",
      platform: "custom",
      keywords: sourceKeywords,
      tags: ["news"],
      onlyDownloadLatest: false,
      autoDownload: 0,
      enabled: false,
      status: "idle",
      createdAt: -0,
      updatedAt: -0,
      sourceKind: "feed",
      categories: ["custom"],
      items: [sourceItem],
      downloadDirectory: null,
    };
    const legacy = projectSubscriptionForRenderer(legacyInput);
    const legacyFields = recordOf(legacy);
    const legacyItem = itemRecord(legacy, 0);
    deepStrictEqual(projected, legacy);
    deepStrictEqual(Reflect.ownKeys(projected), Reflect.ownKeys(legacy));
    deepStrictEqual(Reflect.ownKeys(projected.items[0] ?? {}), Reflect.ownKeys(legacyItem));
    strictEqual(legacyItem.id, "item");
    strictEqual(legacyItem.url, "https://fixture.invalid/item");
    strictEqual(legacyItem.title, "item");
    strictEqual(Object.is(legacyItem.publishedAt, -0), true);
    strictEqual(legacyItem.addedToQueue, false);
    strictEqual(owns(projected, "profileOwner"), false);
    strictEqual(owns(projected, "coverUrl"), false);
    strictEqual(owns(legacy, "profileOwner"), false);
    strictEqual(owns(legacy, "coverUrl"), false);
    const cloned = structuredClone(projected);
    const clonedItem = cloned.items[0];
    strictEqual(clonedItem !== undefined && owns(clonedItem, "thumbnail"), true);
    strictEqual(clonedItem !== undefined && owns(clonedItem, "downloadId"), true);
    strictEqual(clonedItem?.thumbnail, null);
    strictEqual(clonedItem?.downloadId, null);
    strictEqual(legacyItem.thumbnail, null);
    strictEqual(legacyItem.downloadId, null);
    for (const thumbnail of ["", false]) {
      const variantItem = { ...sourceItem, thumbnail };
      const variant = {
        ...legacyInput,
        items: [variantItem],
      };
      const variantProjected = projectDesktopSubscription(variant);
      const variantLegacy = projectSubscriptionForRenderer(variant);
      const variantLegacyItem = itemRecord(variantLegacy, 0);
      deepStrictEqual(variantProjected, variantLegacy);
      deepStrictEqual(Reflect.ownKeys(variantProjected.items[0] ?? {}), Reflect.ownKeys(variantLegacyItem));
      const variantCloned = structuredClone(variantProjected).items[0];
      strictEqual(variantCloned !== undefined && owns(variantCloned, "thumbnail"), true);
      strictEqual(variantCloned?.thumbnail, thumbnail);
      strictEqual(variantLegacyItem.thumbnail, thumbnail);
      strictEqual(variantLegacyItem.downloadId, null);
    }
    const retained = yield* retainDesktopProjection("create", projected).pipe(
      Effect.provideService(Tracer.Tracer, tracer)
    );
    strictEqual(retained, projected);
    strictEqual(projected.keywords === sourceKeywords, false);
    deepStrictEqual(projected.keywords, sourceKeywords);
    strictEqual(legacyFields.keywords === sourceKeywords, true);
    strictEqual(projected.downloadDirectory, null);
    strictEqual(Object.is(projected.createdAt, -0), true);
    strictEqual(Object.is(projected.items[0]?.publishedAt, -0), true);
    const decoded = yield* S.decodeUnknownEffect(DesktopLegacyMutation)(projected).pipe(Effect.result);
    strictEqual(Result.isFailure(decoded), true);
    const projectedItem: unknown = projected.items[0];
    strictEqual(projectedItem === sourceItem, false);
    strictEqual(isDesktopLegacyMutation(1) === false, true);
    const failed = yield* retainDesktopProjection("create", 1).pipe(Effect.result);
    strictEqual(Result.isFailure(failed) && S.is(OriginalFailure)(failed.failure), true);
    strictEqual(
      A.some(spans, (name) => name === "DesktopSubscriptions.retain"),
      true
    );
  })
);

it.effect("data-last helpers keep tag order, profile categories and download options", () =>
  Effect.sync(() => {
    deepStrictEqual(subscriptionTagOrder(["news", "youtube", "news"])("youtube"), ["youtube", "news"]);
    strictEqual(mapperCategory("posts-with-media")("x"), "tweets");
    strictEqual(classifyProfileMapError("RateLimited: slow"), "rate-limited");
    strictEqual(classifyProfileMapError("remote AuthRequired"), "auth-required");
    strictEqual(profileItemCategory("posts:1")("instagram"), "posts");
    strictEqual(resolveDownloadTaskKind("video")("https://fixture.invalid/watch"), "video");
    strictEqual(isMappedProfilePostUrl("https://fixture.invalid/nope")("x"), false);
    strictEqual(buildSubscriptionDownloadOptions({})({}).type, "video");
    deepStrictEqual(resolveSubtitleLanguages("en")(["en", "EN"]), ["en"]);
    const shared = shareDownloadSettings({ downloadPath: "/videos", subscriptionOnlyLatestDefault: true });
    strictEqual(shared.downloadPath, "/videos");
    strictEqual("browserForCookies" in shared, false);
    strictEqual("subscriptionOnlyLatestDefault" in shared, false);
    const built = buildSubscriptionTaskInput({
      creation: undefined,
      item: { id: "item", thumbnail: undefined, title: "Title", url: "https://fixture.invalid/video" },
      settings: { downloadPath: "/videos" },
      subscription: { id: "s", platform: "custom", tags: ["news", "custom"], downloadDirectory: "  " },
      trigger: "manual",
    });
    strictEqual(built.downloadDirectory, "/videos");
    deepStrictEqual(built.task.options?.tags, ["custom", "news"]);
    strictEqual(built.task.options !== undefined && owns(built.task.options, "customFilenameTemplate"), false);
    const styleDefault = resolveFilenameTemplate(undefined, "video");
    strictEqual(built.task.options?.customFilenameTemplate ?? styleDefault, styleDefault);
    strictEqual(styleDefault === DEFAULT_SUBSCRIPTION_FILENAME_TEMPLATE, false);
    const named = buildSubscriptionTaskInput({
      creation: undefined,
      item: { id: "item", thumbnail: undefined, title: "Title", url: "https://fixture.invalid/video" },
      settings: { downloadPath: "/videos" },
      subscription: {
        id: "s",
        platform: "custom",
        tags: [],
        namingTemplate: "%(uploader)s/%(title)s.%(ext)s",
      },
      trigger: "manual",
    });
    strictEqual(named.task.options?.customFilenameTemplate, sanitizeFilenameTemplate("%(uploader)s/%(title)s.%(ext)s"));
    const empty = buildSubscriptionTaskInput({
      creation: undefined,
      item: { id: "item", thumbnail: undefined, title: "Title", url: "https://fixture.invalid/video" },
      settings: { downloadPath: "/videos" },
      subscription: { id: "s", platform: "custom", tags: [], namingTemplate: "" },
      trigger: "manual",
    });
    strictEqual(empty.task.options !== undefined && owns(empty.task.options, "customFilenameTemplate"), false);
    const spaced = buildSubscriptionTaskInput({
      creation: undefined,
      item: { id: "item", thumbnail: undefined, title: "Title", url: "https://fixture.invalid/video" },
      settings: { downloadPath: "/videos" },
      subscription: { id: "s", platform: "custom", tags: [], namingTemplate: "   " },
      trigger: "manual",
    });
    strictEqual(spaced.task.options !== undefined && owns(spaced.task.options, "customFilenameTemplate"), true);
    strictEqual(spaced.task.options?.customFilenameTemplate, sanitizeFilenameTemplate("   "));
    const nullNaming = { id: "s", platform: "custom", tags: [] as Array<string>, namingTemplate: "" };
    Reflect.set(nullNaming, "namingTemplate", null);
    let nullBuilt: unknown;
    let nullThrown: unknown;
    try {
      nullBuilt = buildSubscriptionTaskInput({
        creation: undefined,
        item: { id: "item", thumbnail: undefined, title: "Title", url: "https://fixture.invalid/video" },
        settings: { downloadPath: "/videos" },
        subscription: nullNaming,
        trigger: "manual",
      });
    } catch (error) {
      nullThrown = error;
    }
    const nullProbe = { namingTemplate: "" };
    Reflect.set(nullProbe, "namingTemplate", null);
    let sanitizerThrown: unknown;
    try {
      sanitizeFilenameTemplate(nullProbe.namingTemplate);
    } catch (error) {
      sanitizerThrown = error;
    }
    strictEqual(nullBuilt, undefined);
    strictEqual(nullThrown instanceof Error, true);
    strictEqual(sanitizerThrown instanceof Error, true);
    if (nullThrown instanceof Error && sanitizerThrown instanceof Error) {
      strictEqual(nullThrown.name, sanitizerThrown.name);
      strictEqual(nullThrown.message, sanitizerThrown.message);
    }
    strictEqual(nullThrown instanceof Error && Str.includes("%(null)s")(nullThrown.message), false);
  })
);

it.effect("directory failure logs the legacy warning and continues", () =>
  Effect.gen(function* () {
    const logs: Array<string> = [];
    const built = yield* Layer.build(
      subscriptionDirectoriesLayer.pipe(
        Layer.provide(
          Layer.succeed(
            SubscriptionHostLog,
            SubscriptionHostLog.of({
              write: Effect.fn("SubscriptionHostLog.write")((_level, message) => Effect.sync(() => logs.push(message))),
            })
          )
        )
      )
    );
    const runtime = yield* Layer.build(Layer.mergeAll(NodeFileSystem.layer, Path.layer));
    const directories = Context.get(built, SubscriptionDirectories);
    const fs = Context.get(runtime, FileSystem.FileSystem);
    const path = Context.get(runtime, Path.Path);
    const temp = yield* fs.makeTempDirectory();
    const blocker = path.join(temp, "file");
    yield* fs.writeFileString(blocker, "x");
    yield* directories.ensure(undefined);
    yield* directories.ensure("");
    yield* directories.ensure(blocker);
    strictEqual(logs.length, 1);
    strictEqual(logs[0], "subscriptions: failed to ensure subscription download directory");
    yield* fs.remove(temp, { recursive: true });
  })
);

it.effect("settings are read once before hydrate, profile ensure is earlier, and task existence is not invented", () =>
  Effect.gen(function* () {
    const order: Array<string> = [];
    const unsubscribed = { count: 0 };
    const subscribed = yield* Deferred.make<void>();
    const waiting = yield* Deferred.make<void>();
    const built = yield* Layer.build(hostsLayer(order, waiting));
    const admission = Context.get(built, SubscriptionAdmission);
    const queue = Context.get(built, SubscriptionQueue);
    const profile = Context.get(built, ProfileFeed);
    const added = yield* admission.enqueue({
      subscription: row(),
      item: { id: "item", url: "https://fixture.invalid/video", title: "Title", publishedAt: 1 },
      trigger: "manual",
    });
    strictEqual(added, "added");
    deepStrictEqual(order, ["snapshot", "hydrate", "ensure"]);
    const exists = yield* queue.taskExists("present").pipe(Effect.result);
    const missing = yield* queue.taskExists("missing").pipe(Effect.result);
    strictEqual(Result.isSuccess(exists) && exists.success, true);
    strictEqual(Result.isFailure(missing) && S.is(HostFailure)(missing.failure), true);
    strictEqual(queue.taskLookupAvailable, true);
    order.length = 0;
    const queued = yield* admission.enqueue({
      subscription: row({
        platform: "x",
        sourceKind: "profile",
        profileOwner: "owner",
        categories: ["posts-with-media"],
        downloadDirectory: "/saved",
      }),
      item: { id: "posts-with-media:1", url: "https://x.com/owner/status/1", title: "Post", publishedAt: 1 },
      trigger: "manual",
    });
    strictEqual(queued, "social");
    strictEqual(order[0], "ensure");
    strictEqual(order.indexOf("ensure") < order.indexOf("snapshot"), true);
    const token: CheckToken = {
      aborted: Effect.succeed(false),
      cancel: Effect.void,
      cancellation: {
        check: Effect.void,
        snapshot: Effect.succeed({ aborted: false, reason: undefined }),
        subscribe: Effect.fn("CheckToken.subscribe")(function* () {
          yield* Deferred.succeed(subscribed, undefined);
          return yield* Effect.succeed(
            Effect.sync(() => {
              unsubscribed.count += 1;
              return true;
            })
          );
        }),
      },
    };
    const fiber = yield* profile
      .fetch(
        row({ platform: "x", sourceKind: "profile", profileOwner: "owner", categories: ["posts-with-media"] }),
        token
      )
      .pipe(Effect.forkScoped);
    yield* Deferred.await(waiting);
    yield* Fiber.interrupt(fiber);
    strictEqual(unsubscribed.count, 1);
    const failed = yield* admission
      .enqueue({
        subscription: row({ platform: "redgifs", sourceKind: "profile", categories: ["posts"], tags: [] }),
        item: { id: "item", url: "https://www.redgifs.com/watch/abc", title: "Clip", publishedAt: 1 },
        trigger: "manual",
      })
      .pipe(Effect.result);
    strictEqual(Result.isFailure(failed) && S.is(HostFailure)(failed.failure), true);
  })
);

it.effect("Reddit and PimpBunny checks map their own listing and queue through the right path", () =>
  Effect.gen(function* () {
    const mapped: Array<{ readonly category: string; readonly sourceUrl: string }> = [];
    const social: Array<{ readonly listing: string | undefined; readonly url: string }> = [];
    const limits: Array<readonly [string, number | null]> = [];
    const groups: Array<string> = [];
    const waiting = yield* Deferred.make<void>();
    const sources = [
      {
        platform: "reddit",
        category: "posts",
        profileOwner: "r/Aww",
        sourceUrl: "https://www.reddit.com/r/Aww",
        url: "https://www.reddit.com/comments/abc1",
        title: "r/Aww",
        fallback: "r/Aww · Post",
        queued: "social",
      },
      {
        platform: "reddit",
        category: "submitted",
        profileOwner: "user/Aww",
        sourceUrl: "https://www.reddit.com/user/Aww",
        url: "https://www.reddit.com/comments/abc2",
        title: "user/Aww",
        fallback: "user/Aww · Post",
        queued: "social",
      },
      {
        platform: "pimpbunny",
        category: "videos",
        profileOwner: "creator",
        sourceUrl: "https://pimpbunny.com/onlyfans-creators/creator/",
        url: "https://pimpbunny.com/videos/clip-one/",
        title: "@creator",
        fallback: "@creator · Video",
        queued: "added",
      },
    ] as const;
    const built = yield* Layer.build(
      hostsLayer([], waiting, {
        ports: {
          mapAndWait: Effect.fn("SubscriptionProfilePorts.mapAndWait")((input) =>
            Effect.sync(() => {
              mapped.push({ category: input.category, sourceUrl: input.sourceUrl });
              const items = A.map(
                A.filter(sources, (source) => source.sourceUrl === input.sourceUrl),
                (source) => ({ id: "one", url: source.url })
              );
              return { categories: { [input.category]: { items, state: "complete" } } };
            })
          ),
          downloadSocial: Effect.fn("SubscriptionProfilePorts.downloadSocial")((input) =>
            Effect.sync(() => {
              social.push({ listing: input.sourceContext?.listing, url: input.url });
              return { ids: ["social"] };
            })
          ),
        },
        tasks: {
          add: Effect.fn("SubscriptionTaskAccess.add")((input) =>
            Effect.sync(() => {
              groups.push(String(input.groupKey));
              return { id: "added" };
            })
          ),
          setMaxPerGroup: Effect.fn("SubscriptionTaskAccess.setMaxPerGroup")((group, limit) =>
            Effect.sync(() => {
              limits.push([group, limit]);
            })
          ),
        },
      })
    );
    const admission = Context.get(built, SubscriptionAdmission);
    const token: CheckToken = {
      aborted: Effect.succeed(false),
      cancel: Effect.void,
      cancellation: {
        check: Effect.void,
        snapshot: Effect.succeed({ aborted: false, reason: undefined }),
        subscribe: Effect.fn("CheckToken.subscribe")(() => Effect.succeed(Effect.succeed(true))),
      },
    };
    for (const source of sources) {
      const subscription = row({
        id: source.profileOwner,
        platform: source.platform,
        sourceKind: "profile",
        profileOwner: source.profileOwner,
        sourceUrl: source.sourceUrl,
        categories: [source.category],
      });
      const result = yield* admission.fetchProfile(subscription, token);
      strictEqual(result.title, source.title);
      deepStrictEqual(result.categoryErrors, {});
      deepStrictEqual(result.items, [
        { id: "one", category: source.category, url: source.url, title: source.fallback },
      ]);
      const queued = yield* admission.enqueue({
        subscription,
        item: { id: `${source.category}:one`, url: source.url, title: source.fallback, publishedAt: 1 },
        trigger: "auto",
      });
      strictEqual(queued, source.queued);
    }
    deepStrictEqual(
      mapped,
      A.map(sources, (source) => ({ category: source.category, sourceUrl: source.sourceUrl }))
    );
    deepStrictEqual(social, [
      { listing: "posts", url: "https://www.reddit.com/comments/abc1" },
      { listing: "submitted", url: "https://www.reddit.com/comments/abc2" },
    ]);
    deepStrictEqual(limits, [["creator", 1]]);
    deepStrictEqual(groups, ["creator"]);
  })
);

it.effect("detached refresh returns before native refresh settles, and stop is not disposal", () =>
  Effect.gen(function* () {
    const messages: Array<string> = [];
    const events: Array<string> = [];
    const cancelled: Array<string> = [];
    let stopped = 0;
    let disposed = 0;
    let released = 0;
    let refreshEnded = false;
    let profileRefreshEnded = false;
    let pages = 0;
    const refreshGate = yield* Deferred.make<void>();
    const profileGate = yield* Deferred.make<void>();
    const subscribed = yield* Deferred.make<Parameters<Subscriptions["Service"]["on"]>[0]>();
    const native = Subscriptions.of({
      start: Effect.void,
      stop: Effect.sync(() => {
        stopped += 1;
      }),
      dispose: Effect.sync(() => {
        disposed += 1;
      }),
      isLeader: Effect.succeed(true),
      observeLeader: Effect.die("unused"),
      resolve: Effect.fn("Subscriptions.resolve")(() =>
        Effect.succeed({
          sourceUrl: "https://fixture.invalid",
          feedUrl: "https://fixture.invalid/rss",
          platform: "custom",
          sourceKind: "feed",
          availableCategories: [],
        })
      ),
      list: Effect.fail(HostFailure.make({ original: "list", legacyMessage: "list failed" })),
      get: Effect.fn("Subscriptions.get")(function* ({ id }: { readonly id: string }) {
        if (id === "s") {
          return row({
            sourceKind: "profile",
            items: [
              {
                id: "item",
                url: "https://fixture.invalid/v",
                title: "t",
                publishedAt: 1,
                addedToQueue: true,
                taskId: "task",
              },
            ],
          });
        }
        return yield* HostFailure.make({ original: "missing", legacyMessage: "Subscription not found" });
      }),
      add: Effect.fn("Subscriptions.add")(() =>
        Effect.fail(HostFailure.make({ original: "duplicate", legacyMessage: SUBSCRIPTION_DUPLICATE_FEED_ERROR }))
      ),
      addDesktop: unused(),
      update: unused(),
      updateDesktop: Effect.fn("Subscriptions.updateDesktop")(() =>
        Effect.fail(HostFailure.make({ original: "missing", legacyMessage: "Subscription not found" }))
      ),
      remove: Effect.fn("Subscriptions.remove")(() => Effect.succeed({})),
      refresh: Effect.fn("Subscriptions.refresh")(function* () {
        yield* Deferred.await(profileGate);
        profileRefreshEnded = true;
        return row({ sourceKind: "profile" });
      }),
      itemsList: unused(),
      itemsQueue: unused(),
      releaseRemovedTasks: unused(),
      reconcileOrphanedTasks: Effect.die("unused"),
      refreshAll: Effect.fn("Subscriptions.refreshAll")(function* () {
        yield* Deferred.await(refreshGate);
        refreshEnded = true;
      }),
      refreshOne: unused(),
      noteTaskRemoved: Effect.fn("Subscriptions.noteTaskRemoved")(() => Effect.void),
      on: Effect.fn("Subscriptions.on")(function* (sink: Parameters<Subscriptions["Service"]["on"]>[0]) {
        yield* Deferred.succeed(subscribed, sink);
        return yield* Effect.succeed(Effect.succeed(true));
      }),
    });
    const built = yield* Layer.build(
      desktopSubscriptionsLayer({ dispose: native.dispose.pipe(Effect.ignoreCause), native }).pipe(
        Layer.provide(
          Layer.mergeAll(
            Layer.succeed(
              SubscriptionSettings,
              SubscriptionSettings.of({
                snapshot: Effect.succeed({ downloadPath: "/videos" }),
              })
            ),
            Layer.succeed(
              SubscriptionTaskAccess,
              SubscriptionTaskAccess.of({
                add: Effect.fn("SubscriptionTaskAccess.add")(() => Effect.succeed({ id: "added" })),
                hasTask: Effect.fn("SubscriptionTaskAccess.hasTask")(() => Effect.succeed(false)),
                get: Effect.fn("SubscriptionTaskAccess.get")((id: string) =>
                  Effect.succeed(id === "task" ? queuedTask : undefined)
                ),
                list: Effect.fn("SubscriptionTaskAccess.list")((options?: ListOptions) =>
                  Effect.sync(() => {
                    if (options?.groupKey !== "s") return { nextCursor: null, tasks: [] };
                    pages += 1;
                    if (pages === 1) return { nextCursor: "more", tasks: [] };
                    return { nextCursor: null, tasks: [{ ...queuedTask, id: "page-task" }] };
                  })
                ),
                cancel: Effect.fn("SubscriptionTaskAccess.cancel")((id: string) =>
                  Effect.sync(() => {
                    cancelled.push(id);
                  })
                ),
                setMaxPerGroup: Effect.fn("SubscriptionTaskAccess.setMaxPerGroup")(() => Effect.void),
                on: Effect.fn("SubscriptionTaskAccess.on")((type: string) =>
                  Effect.sync(() => {
                    events.push(type);
                    return () => {
                      released += 1;
                    };
                  })
                ),
                retryManual: Effect.fn("SubscriptionTaskAccess.retryManual")(() => Effect.void),
              })
            ),
            Layer.succeed(
              ApplicationOperations,
              ApplicationOperations.of({
                accept: Effect.fn("ApplicationOperations.accept")(function* (options) {
                  const handle = {
                    complete: Effect.fn("OperationHandle.complete")(() => Effect.void),
                    grow: Effect.fn("OperationHandle.grow")(() => Effect.void),
                    logical: Effect.never,
                    originAccount: options.originAccount,
                    registerCleanup: Effect.fn("OperationHandle.registerCleanup")(() => Effect.void),
                    released: Effect.void,
                  };
                  yield* Effect.forkDetach(options.run(handle));
                  return handle;
                }),
                closeAdmission: Effect.void,
                drain: Effect.void,
              })
            )
          )
        )
      )
    );
    const desktop = Context.get(built, DesktopSubscriptions);
    const host = Context.get(built, DesktopSubscriptionHost);
    yield* host.start;
    deepStrictEqual(events, ["task-removed"]);
    yield* desktop.refresh();
    strictEqual(refreshEnded, false);
    yield* desktop.refresh("s");
    strictEqual(profileRefreshEnded, false);
    yield* Deferred.succeed(refreshGate, undefined);
    yield* Deferred.succeed(profileGate, undefined);
    yield* Effect.yieldNow;
    yield* Effect.yieldNow;
    strictEqual(refreshEnded, true);
    strictEqual(profileRefreshEnded, true);
    const duplicate = yield* desktop.createCompatibility({ url: "https://fixture.invalid" }).pipe(Effect.result);
    strictEqual(Result.isFailure(duplicate) && S.is(OriginalFailure)(duplicate.failure), true);
    if (Result.isFailure(duplicate)) {
      strictEqual(duplicate.failure.original instanceof Error, true);
      strictEqual(Object.getPrototypeOf(duplicate.failure.original), Error.prototype);
      if (duplicate.failure.original instanceof Error) {
        strictEqual(duplicate.failure.original.message, SUBSCRIPTION_DUPLICATE_FEED_ERROR);
      }
    }
    const absent = yield* desktop.updateCompatibility("missing", { title: "next" });
    strictEqual(absent, undefined);
    const empty = yield* desktop.remove("empty");
    strictEqual(empty, true);
    strictEqual(cancelled.length, 0);
    const removed = yield* desktop.remove("s");
    strictEqual(removed, true);
    strictEqual(cancelled.includes("task"), true);
    strictEqual(cancelled.includes("page-task"), true);
    const logger = yield* Layer.build(Logger.layer([Logger.make((entry) => messages.push(textOf(entry.message)))]));
    yield* desktop.changes.pipe(Stream.runDrain, Effect.forkScoped);
    const sink = yield* Deferred.await(subscribed);
    yield* sink.emit({ kind: "changed" }).pipe(Effect.provideContext(logger));
    strictEqual(
      A.some(messages, (message) => message === "subscriptions: changes list omitted"),
      true
    );
    yield* host.stop;
    yield* host.stop;
    strictEqual(stopped, 1);
    strictEqual(released, 1);
    strictEqual(disposed, 0);
    yield* disposeDesktopSubscriptions({ dispose: native.dispose.pipe(Effect.ignoreCause), native });
    strictEqual(disposed, 1);
    strictEqual(stopped, 1);
  })
);

const restingTasks = SubscriptionTaskAccess.of({
  add: unused(),
  hasTask: unused(),
  get: unused(),
  list: unused(),
  cancel: unused(),
  setMaxPerGroup: unused(),
  on: unused(),
  retryManual: unused(),
});

const restingOperations = ApplicationOperations.of({
  accept: Effect.fn("ApplicationOperations.accept")(function* (options) {
    const handle = {
      complete: Effect.fn("OperationHandle.complete")(() => Effect.void),
      grow: Effect.fn("OperationHandle.grow")(() => Effect.void),
      logical: Effect.never,
      originAccount: options.originAccount,
      registerCleanup: Effect.fn("OperationHandle.registerCleanup")(() => Effect.void),
      released: Effect.void,
    };
    yield* Effect.forkDetach(options.run(handle));
    return handle;
  }),
  closeAdmission: Effect.void,
  drain: Effect.void,
});

it.effect("create omits an empty enqueue template, stores the naming default, and joins with node:path win32", () =>
  Effect.gen(function* () {
    let gets = 0;
    let downloadDirectory = "";
    let namingTemplate = "";
    const stored = row();
    const native = Subscriptions.of({
      start: Effect.void,
      stop: Effect.void,
      dispose: Effect.void,
      isLeader: Effect.succeed(false),
      observeLeader: Effect.die("unused"),
      resolve: Effect.fn("Subscriptions.resolve")(() =>
        Effect.succeed({
          sourceUrl: "https://fixture.invalid",
          feedUrl: "https://fixture.invalid/rss",
          platform: "custom",
          sourceKind: "feed",
          availableCategories: [],
        })
      ),
      list: Effect.succeed({ items: [], total: 0 }),
      get: Effect.fn("Subscriptions.get")(() =>
        Effect.sync(() => {
          gets += 1;
          return stored;
        })
      ),
      add: Effect.fn("Subscriptions.add")((input) =>
        Effect.sync(() => {
          downloadDirectory = input.downloadDirectory ?? "";
          namingTemplate = input.namingTemplate ?? "";
          return stored;
        })
      ),
      addDesktop: unused(),
      update: unused(),
      updateDesktop: unused(),
      remove: unused(),
      refresh: Effect.fn("Subscriptions.refresh")(() => Effect.succeed(stored)),
      itemsList: unused(),
      itemsQueue: unused(),
      releaseRemovedTasks: unused(),
      reconcileOrphanedTasks: Effect.die("unused"),
      refreshAll: unused(),
      refreshOne: unused(),
      noteTaskRemoved: unused(),
      on: Effect.fn("Subscriptions.on")(() => Effect.succeed(Effect.succeed(true))),
    });
    const built = yield* Layer.build(
      desktopSubscriptionsLayerUsing(NodePath.layerWin32)({ dispose: Effect.void, native }).pipe(
        Layer.provide(
          Layer.mergeAll(
            Layer.succeed(
              SubscriptionSettings,
              SubscriptionSettings.of({ snapshot: Effect.succeed({ downloadPath: "C:\\Users\\Videos" }) })
            ),
            Layer.succeed(SubscriptionTaskAccess, restingTasks),
            Layer.succeed(ApplicationOperations, restingOperations)
          )
        )
      )
    );
    const desktop = Context.get(built, DesktopSubscriptions);
    const spans: Array<string> = [];
    const tracer = Tracer.make({
      span(options) {
        spans.push(options.name);
        return Tracer.nativeTracer.span(options);
      },
    });
    const created = yield* desktop
      .createCompatibility({
        url: "https://fixture.invalid",
        namingTemplate: "",
        downloadDirectory: "",
      })
      .pipe(Effect.provideService(Tracer.Tracer, tracer));
    strictEqual(A.filter(spans, (name) => name === "DesktopSubscriptions.retain").length, 2);
    yield* Effect.gen(function* () {
      const win32 = yield* Path.Path;
      strictEqual(downloadDirectory, win32.join("C:\\Users\\Videos", "Subscriptions"));
    }).pipe(Layer.effectDiscard, Layer.provide(NodePath.layerWin32), Layer.build);
    strictEqual(namingTemplate, sanitizeFilenameTemplate(DEFAULT_SUBSCRIPTION_FILENAME_TEMPLATE));
    strictEqual(gets, 0);
    deepStrictEqual(created, projectDesktopSubscription(stored));
    strictEqual(created.id, stored.id);
  })
);

it.effect("a non-array keyword update fails with the original row", () =>
  Effect.gen(function* () {
    const exotic = { ...row(), keywords: "kept-raw" };
    const native = Subscriptions.of({
      start: Effect.void,
      stop: Effect.void,
      dispose: Effect.void,
      isLeader: Effect.succeed(false),
      observeLeader: Effect.die("unused"),
      resolve: unused(),
      list: Effect.succeed({ items: [], total: 0 }),
      get: unused(),
      add: unused(),
      addDesktop: unused(),
      update: unused(),
      updateDesktop: Effect.fn("Subscriptions.updateDesktop")(() => Effect.succeed(exotic)),
      remove: unused(),
      refresh: unused(),
      itemsList: unused(),
      itemsQueue: unused(),
      releaseRemovedTasks: unused(),
      reconcileOrphanedTasks: Effect.die("unused"),
      refreshAll: unused(),
      refreshOne: unused(),
      noteTaskRemoved: unused(),
      on: unused(),
    });
    const built = yield* Layer.build(
      desktopSubscriptionsLayer({ dispose: Effect.void, native }).pipe(
        Layer.provide(
          Layer.mergeAll(
            Layer.succeed(
              SubscriptionSettings,
              SubscriptionSettings.of({ snapshot: Effect.succeed({ downloadPath: "/videos" }) })
            ),
            Layer.succeed(SubscriptionTaskAccess, restingTasks),
            Layer.succeed(ApplicationOperations, restingOperations)
          )
        )
      )
    );
    const desktop = Context.get(built, DesktopSubscriptions);
    const updated = yield* desktop.updateCompatibility("s", { title: "next" }).pipe(Effect.result);
    strictEqual(Result.isFailure(updated) && S.is(OriginalFailure)(updated.failure), true);
    if (Result.isFailure(updated)) {
      strictEqual(updated.failure.original, exotic);
      strictEqual(
        typeof updated.failure.original === "object" &&
          updated.failure.original !== null &&
          "keywords" in updated.failure.original &&
          updated.failure.original.keywords === "kept-raw",
        true
      );
    }
  })
);

it.effect("a non-array tag update fails with the original row", () =>
  Effect.gen(function* () {
    const exotic = { ...row(), tags: "kept-raw" };
    const native = Subscriptions.of({
      start: Effect.void,
      stop: Effect.void,
      dispose: Effect.void,
      isLeader: Effect.succeed(false),
      observeLeader: Effect.die("unused"),
      resolve: unused(),
      list: Effect.succeed({ items: [], total: 0 }),
      get: unused(),
      add: unused(),
      addDesktop: unused(),
      update: unused(),
      updateDesktop: Effect.fn("Subscriptions.updateDesktop")(() => Effect.succeed(exotic)),
      remove: unused(),
      refresh: unused(),
      itemsList: unused(),
      itemsQueue: unused(),
      releaseRemovedTasks: unused(),
      reconcileOrphanedTasks: Effect.die("unused"),
      refreshAll: unused(),
      refreshOne: unused(),
      noteTaskRemoved: unused(),
      on: unused(),
    });
    const built = yield* Layer.build(
      desktopSubscriptionsLayer({ dispose: Effect.void, native }).pipe(
        Layer.provide(
          Layer.mergeAll(
            Layer.succeed(
              SubscriptionSettings,
              SubscriptionSettings.of({ snapshot: Effect.succeed({ downloadPath: "/videos" }) })
            ),
            Layer.succeed(SubscriptionTaskAccess, restingTasks),
            Layer.succeed(ApplicationOperations, restingOperations)
          )
        )
      )
    );
    const desktop = Context.get(built, DesktopSubscriptions);
    const updated = yield* desktop.updateCompatibility("s", { title: "next" }).pipe(Effect.result);
    strictEqual(Result.isFailure(updated) && S.is(OriginalFailure)(updated.failure), true);
    if (Result.isFailure(updated)) {
      strictEqual(updated.failure.original, exotic);
      strictEqual(
        typeof updated.failure.original === "object" &&
          updated.failure.original !== null &&
          "tags" in updated.failure.original &&
          updated.failure.original.tags === "kept-raw",
        true
      );
    }
  })
);
