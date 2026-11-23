import { deepStrictEqual, strictEqual } from "node:assert";
import * as NodeFileSystem from "@effect/platform-node/NodeFileSystem";
import { it } from "@effect/vitest";
import { resolveDownloadTaskKind } from "@vidbee/downloader-core/gallery-dl-executor";
import { isMappedProfilePostUrl } from "@vidbee/downloader-core/mapped-profile-source";
import { resolveSubtitleLanguages } from "@vidbee/downloader-core/subtitle-languages";
import { buildSubscriptionDownloadOptions } from "@vidbee/subscriptions-core/download-options";
import { ProfileFeed } from "@vidbee/subscriptions-core/ProfileFeed.service";
import { SubscriptionQueue } from "@vidbee/subscriptions-core/SubscriptionQueue.service";
import { HostFailure } from "@vidbee/subscriptions-core/Subscriptions.errors";
import { Subscriptions } from "@vidbee/subscriptions-core/Subscriptions.service";
import { profileItemCategory, SUBSCRIPTION_DUPLICATE_FEED_ERROR } from "@vidbee/subscriptions-core/types";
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
import * as Path from "effect/Path";
import * as Result from "effect/Result";
import * as S from "effect/Schema";
import * as Stream from "effect/Stream";
import * as Tracer from "effect/Tracer";
import {
  desktopSubscriptionsLayer,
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
import { isDesktopLegacyMutation } from "../../src/shared/subscriptions/Subscription.model.js";
import type { CheckToken } from "@vidbee/subscriptions-core/CheckCancellation.service";
import type { StoredSubscriptionWithItems } from "@vidbee/subscriptions-core/Feed.model";

const unused = <A>() => Effect.fn("unused")((): Effect.Effect<A> => Effect.die("unused"));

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

const hostsLayer = (order: Array<string>, waiting: Deferred.Deferred<void>) =>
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
          })
        )
      )
    )
  );

it.effect("IR1 projector and retain keep the same reference, order, null directory and negative zero", () =>
  Effect.gen(function* () {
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
    const retained = yield* retainDesktopProjection("create", projected).pipe(
      Effect.provideService(Tracer.Tracer, tracer)
    );
    strictEqual(retained, projected);
    strictEqual(projected.keywords === sourceKeywords, false);
    deepStrictEqual(projected.keywords, sourceKeywords);
    strictEqual(projected.downloadDirectory, null);
    strictEqual(Object.is(projected.createdAt, -0), true);
    strictEqual(Object.is(projected.items[0]?.publishedAt, -0), true);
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
    strictEqual(queued === "social" || queued === null, true);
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

it.effect("detached refresh returns before native refresh settles, and stop is not disposal", () =>
  Effect.gen(function* () {
    const messages: Array<string> = [];
    const events: Array<string> = [];
    const cancelled: Array<string> = [];
    let stopped = 0;
    let disposed = 0;
    let released = 0;
    let refreshEnded = false;
    const refreshGate = yield* Deferred.make<void>();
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
      update: unused(),
      updateDesktop: Effect.fn("Subscriptions.updateDesktop")(() =>
        Effect.fail(HostFailure.make({ original: "missing", legacyMessage: "Subscription not found" }))
      ),
      remove: Effect.fn("Subscriptions.remove")(() => Effect.succeed({})),
      refresh: unused(),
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
                list: Effect.fn("SubscriptionTaskAccess.list")(() => Effect.succeed({ nextCursor: null, tasks: [] })),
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
    yield* Deferred.succeed(refreshGate, undefined);
    yield* Effect.yieldNow;
    strictEqual(refreshEnded, true);
    const duplicate = yield* desktop.createCompatibility({ url: "https://fixture.invalid" }).pipe(Effect.result);
    strictEqual(Result.isFailure(duplicate) && S.is(OriginalFailure)(duplicate.failure), true);
    if (Result.isFailure(duplicate) && duplicate.failure.original instanceof Error) {
      strictEqual(duplicate.failure.original.message, SUBSCRIPTION_DUPLICATE_FEED_ERROR);
      strictEqual(Object.getPrototypeOf(duplicate.failure.original), Error.prototype);
    }
    const absent = yield* desktop.updateCompatibility("missing", { title: "next" });
    strictEqual(absent, undefined);
    const empty = yield* desktop.remove("empty");
    strictEqual(empty, true);
    deepStrictEqual(cancelled, []);
    const removed = yield* desktop.remove("s");
    strictEqual(removed, true);
    deepStrictEqual(cancelled, ["task"]);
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
