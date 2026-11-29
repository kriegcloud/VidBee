import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { resolve } from "node:path";
import { it } from "@effect/vitest";
import { DEFAULT_SUBSCRIPTION_FILENAME_TEMPLATE } from "@vidbee/subscriptions-core/types";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as ManagedRuntime from "effect/ManagedRuntime";
import * as Tracer from "effect/Tracer";
import { setup } from "../../../../packages/subscriptions-core-legacy/test/fixtures/store-scenario.ts";
import { main, retained, serviceFile } from "../../scripts/port/subscriptions/harness.mjs";
import { kernelLoader } from "../../scripts/port/subscriptions/kernel-harness.mjs";
import { DesktopMetadata } from "../../src/main/lib/DesktopMetadata.service.ts";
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

it("compares the real git-base legacy owner with the bound desktop owner", async () => {
  const outcomes = [];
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
    const settings = { downloadPath: resolve(".cache/subscription-integration/downloads") };
    const added = { id: "task" };
    let inspectionBarrier;
    const inspector = {
      inspect: async (_url, _settings, categories) => {
        trace.push(["inspect", Array.from(categories)]);
        if (categories.some((category) => category !== "posts")) throw new Error("Unsupported Instagram category.");
        if (inspectionBarrier !== undefined) await inspectionBarrier;
        return { profile: { username: "fixture" }, categories: [] };
      },
    };
    inspector.inspectStoredProfile = inspector.inspect;
    const queue = {
      hasTask: (id) =>
        Effect.sync(() => {
          trace.push(["hasTask", id]);
          return true;
        }),
      add: () =>
        Effect.sync(() => {
          trace.push(["add"]);
          return added;
        }),
      get: (id) => Effect.succeed({ id, status: "queued" }),
      cancel: (id) =>
        Effect.sync(() => {
          trace.push(["cancel", id]);
        }),
      list: () => Effect.succeed({ tasks: [], nextCursor: null }),
    };
    const application = ManagedRuntime.make(Layer.effect(ApplicationOperations, makeOperations(account)));
    let binding;
    let legacy;
    const load = kernelLoader(undefined, {
      $Date: class extends Date {
        static now() {
          return 1000;
        }
      },
      $transform: (source, file) =>
        old &&
        (file === `${main}lib/subscriptions-host.ts` || file === serviceFile || file === `${main}legacy/registrar.ts`)
          ? gitSource(file)
          : source,
      $require: (id) =>
        id === "electron-ipc-decorator" ? load("node_modules/electron-ipc-decorator/dist/index.js") : undefined,
      "../../legacy/foundation-runtime": { foundationRuntime: application },
      "../../settings.compatibility": { settingsManager: { getAll: () => settings } },
      "../settings.compatibility": { settingsManager: { getAll: () => settings } },
      "../../utils/logger": { scopedLoggers: { engine: { info() {}, warn() {}, error() {} } } },
      "../utils/logger": { scopedLoggers: { engine: { info() {}, warn() {}, error() {} } } },
      "../history-manager": { historyManager: { hasHistoryForUrl: () => false } },
      "./history-manager": { historyManager: { hasHistoryForUrl: () => false } },
      "../social-profile-manager": {},
      "./social-profile-manager": {},
      "../task-queue-host": {
        getDesktopTaskQueue: () => ({
          hasTask: lookup,
        }),
        getDesktopInstagramProfileInspector: () => inspector,
      },
      "./task-queue-host": {
        getDesktopInstagramProfileInspector: () => inspector,
        getDesktopTaskQueue: () => ({
          hasTask: lookup,
          get: (id) => ({ id, status: "queued" }),
          cancel: (id) => {
            trace.push(["cancel", id]);
            return Promise.resolve();
          },
          list: () => ({ tasks: [], nextCursor: null }),
          on: (event) => {
            trace.push(["listen", event]);
            return () => trace.push(["unlisten", event]);
          },
        }),
      },
      "./database": { getDatabaseConnection: () => ({ db: db.db, sqlite: db.handle }) },
      "./DownloadsActivationRegistry": {
        downloadsActivation: { queue: { runSync: () => queue } },
      },
      "./DesktopMetadataHost.entry": {
        metadataLayer: Layer.succeed(DesktopMetadata, {
          hydrateDownloadMetadata: Effect.succeed,
        }),
      },
      "./command-utils": { toSharedSettings: () => settings },
      "./download-metadata": { hydrateDownloadMetadata: async (item) => item },

      "./subscription-enqueue": {},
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
        send: (channel, snapshot) => notifications.push([channel, snapshot]),
      },
    };
    const boot = kernelLoader(undefined, {
      "round5-fixtures": {
        app: { on: (name, listener) => events.set(name, listener) },
        destroyShareCaptureWindow: () => undefined,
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
        const startup = source.slice(install === -1 ? changed : install, source.indexOf("/**", changed));
        const loaded = source.indexOf("mainWindow.webContents.on('did-finish-load'");
        const didFinish = source.slice(loaded, source.indexOf("// Setup error handling", loaded));
        const oldImports = old ? ", getDesktopSubscriptions, listDesktopSubscriptionsSnapshot" : "";
        const quit = old
          ? ""
          : [
              source.slice(source.indexOf("const stopDesktopSubscriptions ="), source.indexOf("app.on('before-quit'")),
              source.slice(source.indexOf("app.on('will-quit'"), source.indexOf("// In this file you can include")),
            ].join("\n");
        return `import { app, destroyShareCaptureWindow, destroyTray, stopExtensionApiServer, getActiveMainWindow, mainWindow, log, setTimeout, subscriptionApp, subscriptionHost${oldImports} } from "round5-fixtures";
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
