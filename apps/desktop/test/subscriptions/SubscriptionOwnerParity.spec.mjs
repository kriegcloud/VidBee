import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { resolve } from "node:path";
import { it, vi } from "@effect/vitest";
import { DEFAULT_SUBSCRIPTION_FILENAME_TEMPLATE } from "@vidbee/subscriptions-core/types";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Layer from "effect/Layer";
import * as ManagedRuntime from "effect/ManagedRuntime";
import * as Tracer from "effect/Tracer";
import { setup } from "../../../../packages/subscriptions-core-legacy/test/fixtures/store-scenario.ts";
import { main, retained, serviceFile } from "../../scripts/port/subscriptions/harness.mjs";
import { kernelLoader } from "../../scripts/port/subscriptions/kernel-harness.mjs";
import { DesktopMetadata } from "../../src/main/lib/DesktopMetadata.service.ts";
import { DesktopSubscriptions } from "../../src/main/lib/DesktopSubscriptions.service.ts";
import { makeOperations } from "../../src/main/runtime/ApplicationOperations.layer.ts";
import { ApplicationOperations } from "../../src/main/runtime/ApplicationOperations.service.ts";

const revision = "d470376e";
const hostFile = `${main}lib/subscriptions-host.ts`;
const entryFile = `${main}index.ts`;
const observeTurn = () => new Promise(setImmediate);
const shapeResult = (result) => JSON.stringify(retained(result));

const gitSource = (file) => execFileSync("git", ["show", `${revision}:${file}`], { encoding: "utf8" });

const account = {
  reserve: () => true,
  release: () => {},
  nativeCount: () => 0,
};

// The comparison compiles two versions of the owner and runs both. The 5 s default only measured how
// busy the host was.
vi.setConfig({ testTimeout: 30_000 });

it("compares the real git-base legacy owner with the bound desktop owner", async () => {
  const outcomes = [];
  const timings = [];
  const applicationResults = [];
  for (const old of [true, false]) {
    const observedSpans = [];
    let promoteLookupToPromise = false;
    let lookupResult = true;
    let lookupFails = false;
    const originalLookupFailure = new RangeError("fixture lookup refused");
    const lookup = (id) => {
      trace.push(["hasTask", id]);
      if (lookupFails) return Promise.reject(originalLookupFailure);
      return promoteLookupToPromise ? Promise.resolve(lookupResult) : lookupResult;
    };
    const nativeSpan = Tracer.nativeTracer.span;
    Tracer.nativeTracer.span = (options) => {
      observedSpans.push(options.name);
      return nativeSpan(options);
    };

    const db = setup();
    const trace = [];
    const chronology = [];
    let marker;
    const note = (name) => {
      if (marker !== undefined) chronology.push([marker, name]);
    };
    let settingsError;
    const getSettings = () => {
      note("settings");
      if (settingsError !== undefined) throw settingsError;
      return settings;
    };
    let queryFailure;
    const pushQuery = db.queries.push.bind(db.queries);
    db.queries.push = (query) => {
      if (queryFailure?.match(query.sql)) {
        const { error } = queryFailure;
        queryFailure = undefined;
        throw error;
      }
      return pushQuery(query);
    };
    let cancelResult = () => Promise.resolve();
    let holdAdd;
    let profileAdmissionFails = true;
    let feedAdmissionFails = false;
    let duplicateTask = false;
    const queueFailure = new RangeError("fixture queue admission rejected");
    const queueError = () =>
      load("packages/task-queue/src/TaskQueue.errors.ts").HostFailure.make({
        original: queueFailure,
        legacyMessage: queueFailure.message,
      });
    const settings = { downloadPath: resolve(".cache/subscription-integration/downloads") };
    const added = { id: "task" };
    let inspectionBarrier;
    const inspection = {
      profile: { username: "fixture" },
      categories: [
        {
          state: "ready",
          category: "posts",
          assetCount: 1,
          items: [{ id: "1234", url: "https://www.instagram.com/p/fixture/", assetCount: 1 }],
        },
      ],
    };
    const cachedInspection = { inspection, categoryUrls: {} };
    const inspector = {
      get: () => cachedInspection,
      nativeService: () => ({ get: () => Effect.succeed(cachedInspection) }),
      inspect: async (_url, _settings, categories) => {
        trace.push(["inspect", Array.from(categories)]);
        if (categories.some((category) => category !== "posts")) throw new Error("Unsupported Instagram category.");
        if (inspectionBarrier !== undefined) await inspectionBarrier;
        return { profile: { username: "fixture" }, categories: [] };
      },
    };
    inspector.inspectStoredProfile = inspector.inspect;
    const mapper = {
      mapAndWait: async () => {
        note("map");
        return { categories: { posts: { state: "complete", items: [] } } };
      },
    };
    const queue = {
      hasTask: (id) =>
        Effect.sync(() => {
          trace.push(["hasTask", id]);
          return true;
        }),
      add: (request) =>
        request.input.kind === "social-media" || request.input.kind === "instagram-profile-category"
          ? Effect.fnUntraced(function* () {
              note("task-add");
              if (duplicateTask) {
                return yield* load("packages/task-queue/src/TaskQueue.errors.ts").DuplicateTaskId.make({
                  legacyMessage: "fixture duplicate task",
                });
              }
              if (holdAdd === undefined) return profileAdmissionFails ? yield* queueError() : added;
              holdAdd.record();
              return yield* holdAdd.effect;
            })()
          : Effect.suspend(() => {
              note("feed-add");
              trace.push(["add"]);
              return feedAdmissionFails ? Effect.fail(queueError()) : Effect.succeed(added);
            }),
      setMaxPerGroup: () => Effect.sync(() => note("group-cap")),
      get: (id) =>
        Effect.sync(() => {
          note("task-get");
          return id === "task" ? { id, status: "queued" } : undefined;
        }),
      cancel: (id) =>
        Effect.sync(() => {
          note("task-cancel");
          trace.push(["cancel", id]);
        }),
      list: () =>
        Effect.sync(() => {
          note("task-list");
          return { tasks: [], nextCursor: null };
        }),
    };
    const application = ManagedRuntime.make(Layer.effect(ApplicationOperations, makeOperations(account, 1)));
    const legacyQueue = {
      hasTask: lookup,
      get: (id) => {
        note("task-get");
        return id === "task" ? { id, status: "queued" } : undefined;
      },
      add: async (request) => {
        if (request.input.kind === "social-media" || request.input.kind === "instagram-profile-category") {
          note("task-add");
          if (duplicateTask) throw new Error("fixture duplicate task");
          if (holdAdd === undefined) {
            if (profileAdmissionFails) throw queueFailure;
            return added;
          }
          holdAdd.record();
          return holdAdd.promise;
        }
        note("feed-add");
        if (feedAdmissionFails) throw queueFailure;
        return added;
      },
      setMaxPerGroup: async () => {
        note("group-cap");
      },
      cancel: (id) => {
        note("task-cancel");
        trace.push(["cancel", id]);
        return cancelResult();
      },
      list: () => {
        note("task-list");
        return { tasks: [], nextCursor: null };
      },
      on: (event) => {
        trace.push(["listen", event]);
        return () => trace.push(["unlisten", event]);
      },
    };
    let binding;
    let legacy;
    let feedFailure;
    let fetches = 0;
    const load = kernelLoader(undefined, {
      $Date: class extends Date {
        static now() {
          return 1000;
        }
      },
      $transform: (source, file) =>
        file === "packages/subscriptions-core-legacy/src/feed-parser.ts"
          ? `export class RssParserFeedFetcher {
              fetch(url) { return globalFixtureFeed(url); }
            }
            import { globalFixtureFeed } from "fixture-feed";`
          : old &&
              (file === `${main}lib/subscriptions-host.ts` ||
                file === serviceFile ||
                file === `${main}legacy/registrar.ts`)
            ? gitSource(file)
            : source,
      $require: (id) => {
        if (id === "electron-ipc-decorator") return load("node_modules/electron-ipc-decorator/dist/index.js");
        if (id === "@vidbee/downloader-core-legacy/instagram-profile") {
          return load("packages/downloader-core-legacy/src/instagram-profile.ts");
        }
        if (id === "@vidbee/downloader-core-legacy/social-media-service") {
          return load("packages/downloader-core-legacy/src/social-media-service.ts");
        }
        return undefined;
      },
      "fixture-feed": {
        globalFixtureFeed: async () => {
          fetches++;
          note("fetch");
          if (feedFailure) throw feedFailure;
          return { title: "Feed title", items: [] };
        },
      },
      $console: { error: () => note("ipc-error") },
      "../../legacy/foundation-runtime": { foundationRuntime: application },
      "../../settings.compatibility": { settingsManager: { getAll: getSettings } },
      "../settings.compatibility": { settingsManager: { getAll: getSettings } },
      "../../utils/logger": { scopedLoggers: { engine: { info() {}, warn() {}, error() {} } } },
      "../utils/logger": { scopedLoggers: { engine: { info() {}, warn() {}, error() {} } } },
      "../history-manager": { historyManager: { hasHistoryForUrl: () => false } },
      "./history-manager": { historyManager: { hasHistoryForUrl: () => false } },
      "../social-profile-manager": { getSocialProfileManager: () => mapper },
      "./social-profile-manager": { getSocialProfileManager: () => mapper },
      "../task-queue-host": {
        getDesktopInstagramProfileInspector: () => inspector,
        getDesktopTaskQueue: () => legacyQueue,
      },
      "./task-queue-host": {
        getDesktopInstagramProfileInspector: () => inspector,
        getDesktopTaskQueue: () => legacyQueue,
      },
      "./database": { getDatabaseConnection: () => ({ db: db.db, sqlite: db.handle }) },
      "./DownloadsActivationRegistry": {
        downloadsActivation: { queue: { runSync: () => queue } },
      },
      "./DesktopMetadataHost.entry": {
        metadataLayer: Layer.succeed(DesktopMetadata, {
          hydrateDownloadMetadata: (item) =>
            Effect.sync(() => {
              note("hydrate");
              return item;
            }),
        }),
      },
      "./command-utils": { toSharedSettings: () => settings },
      "./download-metadata": {
        hydrateDownloadMetadata: async (item) => {
          note("hydrate");
          return item;
        },
      },

      "./subscription-enqueue": {
        buildDesktopSubscriptionTaskInput: ({ item }) => ({
          task: { url: item.url, kind: "video" },
          downloadDirectory: undefined,
        }),
      },
      "../../download-engine/args-builder": { sanitizeFilenameTemplate: (value) => value },
      "../../../shared/types": {
        DEFAULT_SUBSCRIPTION_FILENAME_TEMPLATE,
      },
      electron: {
        ipcMain: { handle: (name, handler) => legacy?.set(name, handler) },
      },
    });
    const shell = load(hostFile);
    const notifications = [];
    const events = new Map();
    const window = {
      webContents: {
        id: 42,
        on: (name, handler) => events.set(name, handler),
        send: (channel, snapshot) => {
          note(channel);
          notifications.push([channel, snapshot]);
        },
      },
    };
    const boot = kernelLoader(undefined, {
      // A fixed clock, because the entry compares the age of the list it sent last.
      $Date: class extends Date {
        static now() {
          return 1000;
        }
      },
      "round5-fixtures": {
        app: { on: (name, listener) => events.set(name, listener) },
        destroyShareCaptureWindow: () => undefined,
        removeLiveCookieFiles: () => undefined,
        destroyTray: () => undefined,
        stopExtensionApiServer: () => Promise.resolve(),
        getDesktopSubscriptions: shell.getDesktopSubscriptions,
        listDesktopSubscriptionsSnapshot: shell.listDesktopSubscriptionsSnapshot,
        getActiveMainWindow: () => window,
        log: {
          warn: (message, error) => {
            throw new Error(message, { cause: error });
          },
        },
        mainWindow: window,
        recordDesktopEvent: () => undefined,
        setTimeout: () => undefined,
        subscriptionApp: {
          makeDesktopSubscriptionBinding: (db) => {
            binding = load(`${main}lib/legacy/SubscriptionOwner.entry.ts`).makeDesktopSubscriptionBinding(db);
            return binding;
          },
          publishDesktopSubscriptionSnapshot: (id, snapshot) => notifications.push(["typed", snapshot, id]),
        },
        subscriptionHost: shell,
      },
      $transform: (source, file) => {
        if (file !== entryFile) return source;
        if (old) source = gitSource(file);
        const send = source.slice(
          source.indexOf("const sendToRenderer"),
          source.indexOf("const showMainWindowWhenReady")
        );
        const changed = source.indexOf("getDesktopSubscriptions().on('changed'");
        const install = source.indexOf("subscriptionHost.installDesktopSubscriptionBinding");
        const bindingDeclaration = source.indexOf(
          "const { getDesktopSubscriptions, listDesktopSubscriptionsSnapshot }"
        );
        const startup = source.slice(
          old ? changed : install === -1 ? bindingDeclaration : install,
          source.indexOf("/**", changed)
        );
        const loaded = source.indexOf("mainWindow.webContents.on('did-finish-load'");
        const didFinish = source.slice(loaded, source.indexOf("// Setup error handling", loaded));
        const oldImports = old ? ", getDesktopSubscriptions, listDesktopSubscriptionsSnapshot" : "";
        const quit = old
          ? ""
          : [
              source.slice(source.indexOf("const stopDesktopSubscriptions ="), source.indexOf("app.on('before-quit'")),
              source.slice(source.indexOf("app.on('will-quit'"), source.indexOf("// In this file you can include")),
            ].join("\n");
        return `import { app, destroyShareCaptureWindow, removeLiveCookieFiles, destroyTray, stopExtensionApiServer, getActiveMainWindow, mainWindow, log, recordDesktopEvent, setTimeout, subscriptionApp, subscriptionHost${oldImports} } from "round5-fixtures";
        let isRendererUnresponsive = false;
        ${send}
        ${startup}
        ${didFinish}
        ${quit}`;
      },
    });
    try {
      boot(entryFile);
      if (!old) assert.ok(binding, "production startup installs the binding before acquiring the owner");
      const api = shell.getDesktopSubscriptions();
      events.get("did-finish-load")();
      await observeTurn();
      const firstNotifications = notifications.splice(0);
      assert.equal(
        JSON.stringify(firstNotifications),
        JSON.stringify(
          old
            ? [["subscriptions:updated", []]]
            : [
                ["subscriptions:updated", []],
                ["typed", [], 42],
              ]
        )
      );
      const migrated = db.handle.prepare("PRAGMA table_info(subscriptions)").all().length;
      const added = await db.store.add({
        sourceUrl: "https://fixture.invalid",
        feedUrl: "https://fixture.invalid/feed",
        platform: "custom",
        enabled: false,
      });
      await db.store.replaceItems(added.id, [
        { id: "item", title: "Item", url: "https://fixture.invalid/item", publishedAt: 1 },
      ]);
      await db.store.markItemQueued(added.id, "item", "task");
      const outcomesForSide = [];
      legacy = new Map();
      if (old) new (load(serviceFile).SubscriptionService)();
      else load(serviceFile).registerSubscriptionForwarders();
      assert.deepEqual(Object.keys(api), [
        "runtime",
        "sinks",
        "store",
        "fetcher",
        "profileFetcher",
        "enqueueItem",
        "isHistoryDup",
        "taskExists",
        "log",
        "now",
      ]);
      const fixtureUrl = "https://fixture.invalid/changed";
      const changed = await api.add({ sourceUrl: fixtureUrl, feedUrl: fixtureUrl, platform: "custom", enabled: false });
      await observeTurn();
      assert.equal(notifications[0][0], "subscriptions:updated");
      assert.ok(notifications[0][1].some((item) => item.id === changed.id));
      if (!old) {
        assert.equal(notifications[1][0], "typed");
        assert.equal(notifications[1][1], notifications[0][1]);
        assert.equal(notifications[1][2], 42);
      }
      await api.remove({ id: changed.id });
      const profileRows = {};
      for (const [platform, url, itemUrl] of [
        ["x", "https://x.com/fixture", "https://x.com/fixture/status/1234"],
        ["tiktok", "https://www.tiktok.com/@fixture", "https://www.tiktok.com/@fixture/video/1234"],
        ["instagram", "https://www.instagram.com/fixture/", "https://www.instagram.com/p/fixture/"],
      ]) {
        const row = await db.store.add({
          sourceUrl: url,
          feedUrl: url,
          platform,
          sourceKind: "profile",
          profileOwner: "fixture",
          enabled: false,
          categories: ["posts"],
        });
        await db.store.replaceItems(row.id, [{ id: "posts:1234", url: itemUrl, title: "Fixture", publishedAt: 1 }]);
        profileRows[platform] = row;
      }

      const call = (name, ...args) => legacy.get(`subscriptions.${name}`)({ sender: {} }, ...args);
      for (const [name, op] of [
        ["list", () => api.list()],
        ["resolve", () => api.resolve({ rawUrl: "https://fixture.invalid/feed.xml" })],
        ["get", () => api.get({ id: added.id })],
        ["missing", () => api.get({ id: "missing" })],
        ["queue", () => api.itemsQueue({ subscriptionId: added.id, itemId: "item" })],
        ["ipc-queue", () => call("queueItem", added.id, "item")],
        [
          "ipc-queue-promise-lookup",
          () => {
            promoteLookupToPromise = true;
            return call("queueItem", added.id, "item");
          },
        ],
        ["reconcile", () => api.reconcileOrphanedTasks()],
        [
          "ipc-queue-lookup-failure",
          () => {
            lookupFails = true;
            return call("queueItem", added.id, "item");
          },
        ],
        ["reconcile-lookup-failure", () => api.reconcileOrphanedTasks()],
        [
          "reconcile-false",
          () => {
            lookupFails = false;
            lookupResult = false;
            return api.reconcileOrphanedTasks();
          },
        ],
        ["queue-missing", () => api.itemsQueue({ subscriptionId: added.id, itemId: "does-not-exist" })],
        ["update", () => api.update({ id: added.id, downloadDirectory: null, checkIntervalMs: -0 })],
        ["remove", () => api.remove({ id: added.id })],
      ]) {
        trace.length = 0;
        observedSpans.length = 0;
        let turns = 0;
        let outcome;
        try {
          const value = op();
          if (!(value instanceof Promise) && !value?.then) {
            outcome = ["sync", value];
          } else {
            let complete = false;
            value.then(
              () => {
                complete = true;
              },
              () => {
                complete = true;
              }
            );
            for (; turns < 50 && !complete; turns++) await Promise.resolve();
            outcome = ["async", await value];
          }
        } catch (e) {
          if (name.endsWith("lookup-failure")) assert.equal(e, originalLookupFailure);
          outcome = ["error", e.constructor.name, e.message];
        }
        outcomesForSide.push([name, turns, trace.slice(), outcome, observedSpans.slice()]);
      }
      trace.length = 0;
      const url = "https://fixture.invalid/timing.xml";
      const timingRow = await db.store.add({
        sourceUrl: "https://fixture.invalid/timing-source",
        feedUrl: "https://fixture.invalid/timing-source",
        platform: "custom",
        enabled: false,
      });
      await db.store.replaceItems(timingRow.id, [
        { id: "item", title: "Item", url: "https://fixture.invalid/item", publishedAt: 1 },
      ]);
      const thrownSettings = new RangeError("fixture settings rejected");
      const throwing = (field) => ({
        get [field]() {
          throw thrownSettings;
        },
      });
      const withSqlFailure = (verb, invoke) => {
        queryFailure = { match: (sql) => sql.startsWith(verb), error: thrownSettings };
        return invoke();
      };
      const linkedForRemove = async () => {
        await db.store.replaceItems(timingRow.id, [
          { id: "item", title: "Item", url: "https://fixture.invalid/item", publishedAt: 1 },
        ]);
        await db.store.markItemQueued(timingRow.id, "item", "task");
      };
      const invalidResolve = () => call("resolve", null);
      const unlinkedFeedItem = async () => {
        await db.store.replaceItems(timingRow.id, [
          { id: "item", title: "Item", url: "https://fixture.invalid/item", publishedAt: 1 },
        ]);
        await db.store.clearQueueLinks({ items: [{ subscriptionId: timingRow.id, itemId: "item" }] });
      };
      let enabledRefreshRow;
      const timingCases = [
        ["list/success", () => call("list")],
        ["list/SQL failure", () => withSqlFailure("select", () => call("list"))],
        ["resolve/success", () => call("resolve", url)],
        ["resolve/unsupported input", invalidResolve],
        ["resolve/thrown failure", () => call("resolve", throwing("trim"))],
        ["create/success", () => call("create", { url, enabled: false, autoDownload: false })],
        ["create/typed failure", () => call("create", { url })],
        ["create/thrown input failure", () => call("create", throwing("url"))],
        [
          "create/thrown settings failure",
          () => {
            settingsError = thrownSettings;
            try {
              return call("create", { url: "https://fixture.invalid/settings.xml" });
            } finally {
              settingsError = undefined;
            }
          },
        ],
        ["update/success", () => call("update", timingRow.id, { title: "Timing" })],
        ["update/null success", () => call("update", timingRow.id, null)],
        ["update/missing", () => call("update", "missing", {})],
        ["update/typed failure", () => call("update", timingRow.id, { feedUrl: url })],
        ["update/thrown failure", () => call("update", timingRow.id, throwing("title"))],
        ["refresh/missing", () => call("refresh", "missing")],
        ["refresh/SQL failure", () => withSqlFailure("select", () => call("refresh", timingRow.id))],
        ["refresh/all success", () => call("refresh", null)],
        ["refresh/profile success", () => call("refresh", profileRows.x.id)],
        ["refresh/feed success", () => call("refresh", timingRow.id)],

        ["queueItem/success", () => call("queueItem", timingRow.id, "item")],
        ["queueItem/typed failure", () => call("queueItem", "missing", "item")],
        ["queueItem/SQL failure", () => withSqlFailure("select", () => call("queueItem", timingRow.id, "item"))],
        ["queueItem/X admission failure", () => call("queueItem", profileRows.x.id, "posts:1234")],
        ["queueItem/TikTok admission failure", () => call("queueItem", profileRows.tiktok.id, "posts:1234")],
        ["queueItem/Instagram admission failure", () => call("queueItem", profileRows.instagram.id, "posts:1234")],
        [
          "queueItem/native typed admission failure",
          () => call("queueItem", profileRows.x.id, "posts:1234"),
          () => {
            duplicateTask = true;
          },
        ],
        ...["x", "tiktok", "instagram"].map((platform) => [
          `queueItem/${platform} admitted`,
          () => call("queueItem", profileRows[platform].id, "posts:1234"),
          () => {
            profileAdmissionFails = false;
          },
        ]),
        ["queueItem/feed admitted", () => call("queueItem", timingRow.id, "item"), unlinkedFeedItem],
        [
          "queueItem/feed admission failure",
          () => call("queueItem", timingRow.id, "item"),
          async () => {
            await unlinkedFeedItem();
            feedAdmissionFails = true;
          },
        ],
        ["remove/SQL failure", () => withSqlFailure("delete", () => call("remove", timingRow.id))],
        ["remove/linked success", () => call("remove", timingRow.id), linkedForRemove],
        ["remove/missing success", () => call("remove", "missing")],
        [
          "refresh/empty array ID",
          () => call("refresh", []),
          async () => {
            enabledRefreshRow = await db.store.add({
              sourceUrl: "https://fixture.invalid/enabled",
              feedUrl: "https://fixture.invalid/enabled",
              platform: "custom",
              enabled: true,
            });
          },
        ],
        ["refresh/object with zero length", () => call("refresh", { length: 0 })],
      ];
      lookupResult = true;
      await db.store.markItemQueued(timingRow.id, "item", "task");
      const timing = [];
      for (const [name, invoke, prepare] of timingCases) {
        await prepare?.();
        chronology.length = 0;
        fetches = 0;
        marker = 0;
        const outcome = invoke().then(
          () => {
            note("acknowledged");
            return ["success"];
          },
          (error) => {
            note("rejected");
            return [error.name, error.message, error === queueFailure, error === thrownSettings];
          }
        );
        let settled = false;
        void outcome.then(() => {
          settled = true;
        });
        for (; marker < 100 && !settled; ) {
          await Promise.resolve();
          marker++;
        }
        assert.ok(settled, `${name} must settle within the observed Promise turns`);
        const result = await outcome;
        const settlement = chronology.find(([, event]) => event === "acknowledged" || event === "rejected");
        timing.push([name, settlement[0], chronology.slice(), result]);
        queryFailure = undefined;
        profileAdmissionFails = true;
        feedAdmissionFails = false;
        duplicateTask = false;
        marker = undefined;
        await observeTurn();
        if (name === "refresh/empty array ID" || name === "refresh/object with zero length") {
          timing.at(-1).push(fetches);
        }
      }
      await db.store.remove(enabledRefreshRow.id);
      const cancellationTarget = await db.store.add({
        sourceUrl: "https://fixture.invalid/held-cancellation",
        feedUrl: "https://fixture.invalid/held-cancellation",
        platform: "custom",
        enabled: false,
      });
      await db.store.replaceItems(cancellationTarget.id, [
        { id: "held-item", title: "Held", url: "https://fixture.invalid/held", publishedAt: 1 },
      ]);
      await db.store.markItemQueued(cancellationTarget.id, "held-item", "task");
      let enteredCancellation;
      let rejectCancellation;
      const entered = new Promise((resolve) => {
        enteredCancellation = resolve;
      });
      cancelResult = () =>
        new Promise((_, reject) => {
          rejectCancellation = reject;
          enteredCancellation();
        });
      let acknowledged = false;
      const removing = call("remove", cancellationTarget.id).then((result) => {
        acknowledged = true;
        return result;
      });
      try {
        await Promise.race([
          entered,
          removing.then(() => assert.fail("Remove acknowledged before entering legacy cancellation")),
        ]);
        assert.equal(await db.store.get(cancellationTarget.id), null);
        assert.equal(acknowledged, false);
      } finally {
        rejectCancellation?.(new Error("queue task already finished"));
        cancelResult = () => Promise.resolve();
      }
      assert.equal(await removing, true);
      // Different subscription rows target the same X post while its admission is held.
      const x = profileRows.x;
      const duplicateX = await db.store.add({
        ...x,
        id: undefined,
        sourceUrl: "https://x.com/other",
        feedUrl: "https://x.com/other",
      });
      const samePost = { id: "posts:9876", title: "Held", url: "https://x.com/fixture/status/9876", publishedAt: 1 };
      await db.store.replaceItems(x.id, [samePost]);
      await db.store.replaceItems(duplicateX.id, [samePost]);
      let releasePromise;
      const releaseEffects = [];
      let signalEntered;
      let admits = 0;
      const enteredAdmission = new Promise((resolve) => {
        signalEntered = resolve;
      });
      holdAdd = {
        record: () => {
          admits++;
          signalEntered();
        },
        promise: new Promise((resolve) => {
          releasePromise = () => resolve(added);
        }),
        effect: Effect.callback((resume) => {
          releaseEffects.push(() => resume(Effect.succeed(added)));
        }),
      };
      const firstAdmission = call("queueItem", x.id, samePost.id);
      let secondAdmission;
      try {
        await enteredAdmission;
        secondAdmission = call("queueItem", duplicateX.id, samePost.id);
        await observeTurn();
        assert.equal(admits, 1, "overlapping X downloads borrow one queue identity");
        assert.equal(await secondAdmission, false);
      } finally {
        releasePromise();
        for (const release of releaseEffects) release();
        holdAdd = undefined;
        await Promise.allSettled([firstAdmission, secondAdmission]);
      }
      assert.equal(await firstAdmission, true);
      await api.remove({ id: duplicateX.id });
      timings.push(timing);

      const releaseCapacitySlot = Deferred.makeUnsafe();
      const heldSlot = await application.runPromise(
        ApplicationOperations.use((operations) =>
          operations.accept({
            originAccount: "fixture-capacity",
            reserveBytes: 0,
            run: (operation) =>
              Deferred.await(releaseCapacitySlot).pipe(Effect.andThen(operation.complete(Exit.void)), Effect.orDie),
          })
        )
      );
      const capacityUrl = "https://www.instagram.com/capacity_fixture/";
      let releaseCapacityInspection;
      inspectionBarrier = new Promise((resolve) => {
        releaseCapacityInspection = resolve;
      });
      trace.length = 0;
      try {
        if (!old) {
          const typedUrl = "https://fixture.invalid/capacity-typed.xml";
          await assert.rejects(
            binding.runtime.runPromise(DesktopSubscriptions.use((service) => service.create({ url: typedUrl }))),
            (error) => error.original?.reason === "OperationCapacity"
          );
          assert.equal(
            (await db.store.list()).some((row) => row.sourceUrl === typedUrl),
            false
          );
        }
        const created = await call("create", { url: capacityUrl, categories: ["posts"], enabled: false });
        assert.equal(created.status, "idle");
        assert.equal((await db.store.get(created.id)).sourceUrl, capacityUrl);
        await observeTurn();
        assert(
          trace.some(([operation]) => operation === "inspect"),
          "saturated Create starts the detached refresh"
        );
        releaseCapacityInspection();
        inspectionBarrier = undefined;
        await api.refreshOne(created.id);
        await api.remove({ id: created.id });
      } finally {
        releaseCapacityInspection();
        inspectionBarrier = undefined;
        await Effect.runPromise(Deferred.succeed(releaseCapacitySlot, undefined));
        await Effect.runPromise(heldSlot.released);
      }
      for (const row of Object.values(profileRows)) await api.remove({ id: row.id });
      await api.remove({ id: (await api.list()).items.find((row) => row.sourceUrl === url).id });
      const profileUrl = "https://www.instagram.com/fixture/";
      let releaseInspection;
      inspectionBarrier = new Promise((resolve) => {
        releaseInspection = resolve;
      });
      const resolved = await call("resolve", profileUrl);
      const created = await call("create", {
        url: profileUrl,
        categories: ["posts"],
        enabled: false,
        downloadDirectory: null,
        namingTemplate: null,
        checkIntervalMs: -0,
      });
      try {
        await observeTurn();
        assert.ok(
          trace.some(([operation]) => operation === "inspect"),
          "the initial refresh starts while held"
        );
        assert.equal(created.status, "idle");
        assert(Object.is(created.checkIntervalMs, -0));
      } finally {
        releaseInspection();
        inspectionBarrier = undefined;
      }
      await api.refreshOne(created.id);
      await db.store.replaceItems(created.id, [
        {
          id: "profile-item",
          title: "Fixture",
          url: "https://www.instagram.com/p/fixture/",
          publishedAt: -0,
          thumbnail: "fixture-thumb",
        },
      ]);
      await db.store.markItemQueued(created.id, "profile-item", "task");
      const updated = await call("update", created.id, { downloadDirectory: null, checkIntervalMs: -0 });
      const listed = await call("list");
      const refreshedProfile = await call("refresh", created.id);
      assert.equal(updated.downloadDirectory, null);
      assert.equal(updated.items[0].downloadId, "task");
      assert(Object.is(updated.checkIntervalMs, -0));
      assert.equal(listed.length, 1);
      await api.refreshOne(created.id);
      trace.length = 0;
      const removed = await call("remove", created.id);
      const removeCalls = trace.slice();
      const normalized = (row) =>
        Object.fromEntries(
          Object.entries(row).map(([key, value]) => [key, key === "id" ? "sub" : key.endsWith("At") ? 0 : value])
        );
      applicationResults.push(
        shapeResult([
          resolved,
          normalized(created),
          normalized(updated),
          listed.map(normalized),
          refreshedProfile,
          removed,
          removeCalls,
        ])
      );
      trace.length = 0;
      const profile = await db.store.add({
        sourceUrl: "https://www.instagram.com/fixture/",
        feedUrl: "https://www.instagram.com/fixture/",
        sourceKind: "profile",
        profileOwner: "fixture",
        platform: "instagram",
        enabled: false,
        categories: ["obsolete"],
      });
      observedSpans.length = 0;
      await api.refreshOne(profile.id);
      const profileSpans = observedSpans.slice();
      const refreshed = await db.store.get(profile.id);
      assert.deepEqual(trace, [["inspect", ["obsolete"]]]);
      assert.equal(refreshed.status, "failed");
      assert.equal(refreshed.lastError, "Unsupported Instagram category.");
      assert.deepEqual(profileSpans, []);
      if (!old) {
        const teardown = [];
        let finishStop;
        const ownerRuntime = binding.runtime;
        api.start = async () => undefined;
        api.stop = () =>
          new Promise((resolve) => {
            finishStop = resolve;
            teardown.push("stop");
          });
        const runPromiseExit = ownerRuntime.runPromiseExit.bind(ownerRuntime);
        ownerRuntime.runPromiseExit = (effect) => {
          teardown.push("dispose");
          return runPromiseExit(effect);
        };
        await shell.startDesktopSubscriptions();
        events.get("will-quit")();
        assert.deepEqual(teardown, ["stop"]);
        finishStop();
        await observeTurn();
        assert.deepEqual(teardown, ["stop", "dispose"]);
      }
      outcomes.push([migrated, outcomesForSide]);
    } finally {
      Tracer.nativeTracer.span = nativeSpan;
      if (binding) {
        await binding.runtime.runPromise(binding.owner.dispose).catch(() => undefined);
        await binding.runtime.dispose();
      }
      await application.dispose();
      db.handle.close();
    }
  }
  console.table(
    timings[0].map(([name, turns, events], index) => ({
      name,
      baseTurns: turns,
      headTurns: timings[1][index][1],
      baseEvents: JSON.stringify(events),
      headEvents: JSON.stringify(timings[1][index][2]),
    }))
  );
  // These two calls change nothing, so the new entry does not send the same list again.
  const unchanged = ["update/null success", "remove/missing success"];
  const expected = timings[0].map(([name, turns, events, ...rest]) => [
    name,
    turns,
    unchanged.includes(name) ? events.filter(([, event]) => event !== "subscriptions:updated") : events,
    ...rest,
  ]);
  assert.deepEqual(timings[1], expected);
  assert.equal(applicationResults[1], applicationResults[0]);
  for (const name of [
    "queue",
    "ipc-queue",
    "ipc-queue-promise-lookup",
    "reconcile",
    "ipc-queue-lookup-failure",
    "reconcile-lookup-failure",
    "reconcile-false",
  ]) {
    const traces = outcomes.map(([, rows]) => rows.find(([operation]) => operation === name));
    assert.deepEqual(traces[1].slice(0, 3), traces[0].slice(0, 3));
    assert.equal(shapeResult(traces[1][3]), shapeResult(traces[0][3]), name);
    assert.deepEqual(traces[1][4], traces[0][4], name);
  }
});
