import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { resolve } from "node:path";
import { it } from "@effect/vitest";
import { DEFAULT_SUBSCRIPTION_FILENAME_TEMPLATE } from "@vidbee/subscriptions-core/types";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import * as ManagedRuntime from "effect/ManagedRuntime";
import * as Result from "effect/Result";
import * as S from "effect/Schema";
import * as Stream from "effect/Stream";
import { createStore } from "jotai";
import { setup } from "../../../../packages/subscriptions-core-legacy/test/fixtures/store-scenario.ts";
import { main, retained, serviceFile } from "../../scripts/port/subscriptions/harness.mjs";
import { kernelLoader } from "../../scripts/port/subscriptions/kernel-harness.mjs";
import { makeDownloadsStreams } from "../../src/main/DownloadsStreams.service.ts";
import { makeFoundationEvents } from "../../src/main/FoundationEvents.service.ts";
import { ElectronRpcServer } from "../../src/main/ipc/ElectronRpcServer.layer.ts";
import { subscriptionDeliveryLayer } from "../../src/main/ipc/SubscriptionDelivery.layer.ts";
import { DesktopMetadata } from "../../src/main/lib/DesktopMetadata.service.ts";
import * as desktopLayer from "../../src/main/lib/DesktopSubscriptions.layer.ts";
import { DesktopSubscriptions } from "../../src/main/lib/DesktopSubscriptions.service.ts";
import { makeOperations } from "../../src/main/runtime/ApplicationOperations.layer.ts";
import { ApplicationOperations } from "../../src/main/runtime/ApplicationOperations.service.ts";
import { makeVisibleRendererBinding } from "../../src/renderer/src/legacy/RendererBinding.entry.ts";
import { createSubscriptionAtom } from "../../src/renderer/src/runtime/SubscriptionProjection.atoms.ts";
import { DesktopRpcs, DesktopSubscriptionsRpcs } from "../../src/shared/Desktop.rpc.ts";
import { FoundationRpcs } from "../../src/shared/Foundation.rpc.ts";
import { SubscriptionRpcs } from "../../src/shared/subscriptions/Subscription.rpc.ts";
import { fromPromise } from "../LegacyRejectionTest.driver.ts";
import { makeMergedTransport } from "../RendererI4MergedTransportTest.entry.ts";

const revision = "304c2262";
const gitSource = (file) => execFileSync("git", ["show", `${revision}:${file}`], { encoding: "utf8" });

const account = {
  reserve: () => true,
  release: () => {},
  nativeCount: () => 0,
};

const options = { headers: {}, requestId: "test", client: {} };
const rpc = (runtime, name, input, invocation = options) =>
  runtime.runPromise(
    Effect.flatMap(SubscriptionRpcs.accessHandler(`Subscriptions.${name}`), (handler) => handler(input, invocation))
  );
const unwrap = ({ exit }) => {
  if (exit._tag === "Failure") throw exit.error;
  return exit.value;
};

const verifyRetainedCreate = Effect.fnUntraced(function* (native, db, input, removeDuplicate, expected) {
  const fixture = yield* makeMergedTransport("visible", { service: native, listen: () => () => {} });
  yield* Effect.addFinalizer(() => fromPromise(() => Promise.resolve(fixture.document.close())));
  const store = createStore();
  const binding = yield* fromPromise(() => makeVisibleRendererBinding(fixture.document, store));
  const lease = binding.acquireVisibleBinding();
  yield* fromPromise(() => Promise.all([lease.ready, binding.loadSubscriptions()]));
  const create = (payload) => store.set(createSubscriptionAtom, payload);
  const requests = () =>
    fixture.inputs.filter(({ message }) => message._tag === "Request" && message.tag === "Subscriptions.Create");

  yield* fromPromise(() => assert.rejects(create(input), { message: "SUBSCRIPTION_DUPLICATE_FEED_URL" }));
  assert.equal(requests().length, 1);
  yield* fromPromise(removeDuplicate);
  yield* fromPromise(() => create(input));
  assert.equal(requests().length, 2);
  const { payload } = requests()[1].message;
  assert.deepEqual(payload.input.downloadType, { _tag: "RpcValue", value: "audio" });
  assert.deepEqual(payload.input.downloadQuality, { _tag: "RpcValue", value: input.downloadQuality });
  assert.deepEqual(payload.input.downloadContainer, { _tag: "RpcValue", value: input.downloadContainer });
  assert.deepEqual(payload.input.checkIntervalMs, { _tag: "RpcUndefined" });
  const rows = () => db.prepare("SELECT download_type, download_quality, download_container FROM subscriptions").all();
  assert.deepEqual(rows(), [expected]);

  const decode = S.decodeUnknownResult(SubscriptionRpcs.requests.get("Subscriptions.Create").payloadSchema);
  const withoutQuality = { ...payload.input };
  delete withoutQuality.downloadQuality;
  const decoded = Result.getOrThrow(decode({ ...payload, input: withoutQuality })).input;
  assert.equal(Object.hasOwn(decoded, "downloadQuality"), false);
  assert.equal(Object.hasOwn(decoded, "checkIntervalMs"), true);
  assert.equal(decoded.checkIntervalMs, undefined);
  const malformed = [
    ["url", undefined],
    ["downloadType", "retained-type"],
    ["downloadQuality", 42],
    ["downloadContainer", null],
    ["categories", [42]],
  ];
  for (const [key, value] of malformed) {
    yield* fromPromise(() => assert.rejects(create({ ...input, [key]: value }), /Schema validation failed/));
    const invalidInput = { ...payload.input, [key]: { _tag: "RpcValue", value } };
    if (key === "url") delete invalidInput.url;
    assert.ok(Result.isFailure(decode({ ...payload, input: invalidInput })), key);
  }
  assert.equal(requests().length, 2);
  assert.deepEqual(rows(), [expected]);
});

it("adds each subscription procedure only to the expanded production mount", () => {
  for (const [tag, procedure] of SubscriptionRpcs.requests) {
    assert.equal(DesktopSubscriptionsRpcs.requests.get(tag), procedure);
    assert.equal(DesktopRpcs.requests.has(tag), false);
    assert.equal(FoundationRpcs.requests.has(tag), false);
  }
});

it("shares the supplied SQLite owner and preserves all positional invoke results against git", async () => {
  const db = setup();
  const trace = [];
  const settings = { downloadPath: resolve(".cache/subscription-integration/downloads") };
  const added = { id: "task" };
  const queue = {
    hasTask: (id) =>
      Effect.sync(() => {
        trace.push(["hasTask", id]);
        return true;
      }),
    add: () =>
      Effect.sync(() => {
        trace.push(["add"]);
        publishDownload?.({ _tag: "Started", id: added.id });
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
  const registered = [];
  const sink = makeFoundationEvents().subscriptions;
  const server = {
    requestLease: (headers) =>
      Effect.succeed({
        request: {
          session: headers.session ?? "window/document",
          client: 1,
        },
      }),
    ownSubscription: (_headers, subscription) => Effect.sync(() => registered.push(subscription)),
  };
  const streams = makeDownloadsStreams({
    server,
    epoch: "epoch",
    coalesce: () => {
      throw new Error("unexpected coalescer");
    },
  });
  let binding;
  let transport;
  let legacy;
  let publishDownload;
  const load = kernelLoader(undefined, {
    "../DesktopSubscriptions.layer": desktopLayer,
    "../DesktopSubscriptions.layer.js": desktopLayer,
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
      getDesktopTaskQueue: () => ({ hasTask: (id) => Effect.runPromise(queue.hasTask(id)) }),
      getDesktopInstagramProfileInspector: () => ({
        inspectStoredProfile: async () => ({ profile: { username: "fixture" }, categories: [] }),
      }),
    },
    "./task-queue-host": {
      getDesktopTaskQueue: () => ({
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
    "./command-utils": {},
    "./download-metadata": {},
    "./subscription-enqueue": {},
    "../../download-engine/args-builder": { sanitizeFilenameTemplate: (value) => value },
    "../../../shared/types": {
      DEFAULT_SUBSCRIPTION_FILENAME_TEMPLATE,
    },
    electron: {
      ipcMain: { handle: (name, handler) => legacy?.set(name, handler) },
    },
  });
  const hostFile = `${main}lib/subscriptions-host.ts`;
  const shell = load(hostFile);
  try {
    let factoryCalls = 0;
    binding = load(`${main}lib/legacy/SubscriptionOwner.entry.ts`).makeDesktopSubscriptionBinding(db.db);
    shell.installDesktopSubscriptionBinding(() => {
      factoryCalls++;
      return binding;
    });
    assert.equal(shell.getDesktopSubscriptions(), binding.owner.legacy);
    assert.equal(shell.desktopSubscriptionBinding(), binding);
    assert.equal(factoryCalls, 1);
    const native = binding.runtime.runSync(DesktopSubscriptions);
    transport = ManagedRuntime.make(
      subscriptionDeliveryLayer({ streams, listen: sink.listen }).pipe(
        Layer.provideMerge(
          Layer.mergeAll(
            Layer.succeed(ElectronRpcServer, server),
            Layer.succeed(DesktopSubscriptions, native),
            Layer.effect(ApplicationOperations, makeOperations(account))
          )
        )
      )
    );
    legacy = new Map();
    load(serviceFile).registerSubscriptionForwarders();
    assert.deepEqual(
      [...legacy.keys()],
      [
        "subscriptions.list",
        "subscriptions.resolve",
        "subscriptions.create",
        "subscriptions.update",
        "subscriptions.remove",
        "subscriptions.refresh",
        "subscriptions.queueItem",
      ]
    );
    const original = new Map();
    const baseline = kernelLoader(undefined, {
      $require: (id) =>
        id === "electron-ipc-decorator" ? baseline("node_modules/electron-ipc-decorator/dist/index.js") : undefined,
      $transform: (source, file) => (file === serviceFile ? gitSource(file) : source),
      "../../../shared/types": { DEFAULT_SUBSCRIPTION_FILENAME_TEMPLATE },
      "../../download-engine/args-builder": { sanitizeFilenameTemplate: (value) => value },
      "../../settings.compatibility": { settingsManager: { getAll: () => settings } },
      "../../lib/subscriptions-host": shell,
      electron: { ipcMain: { handle: (name, fn) => original.set(name, fn) } },
    });
    new (baseline(serviceFile).SubscriptionService)();
    const call = (table, name, ...args) => table.get(`subscriptions.${name}`)({ sender: {} }, ...args);
    const both = async (name, ...args) => {
      const left = await call(original, name, ...args);
      const right = await call(legacy, name, ...args);
      assert.deepEqual(retained(right), retained(left), name);
      return right;
    };
    const profile = "https://www.instagram.com/fixture/";
    const resolved = await both("resolve", profile);
    assert.equal(JSON.stringify(unwrap(await rpc(transport, "Resolve", { url: profile }))), JSON.stringify(resolved));
    const legacyInput = {
      url: profile,
      enabled: false,
      checkIntervalMs: -0,
      downloadDirectory: null,
      namingTemplate: null,
    };
    const originalCreated = await call(original, "create", legacyInput);
    await binding.owner.legacy.remove({ id: originalCreated.id });
    const created = await call(legacy, "create", legacyInput);
    const normalizeCreated = (row) =>
      retained(
        Object.assign({}, row, {
          id: "fixture",
          createdAt: 0,
          updatedAt: 0,
        })
      );
    assert.equal(JSON.stringify(normalizeCreated(created)), JSON.stringify(normalizeCreated(originalCreated)));
    assert(Object.is(created.checkIntervalMs, -0));
    const desktopRow = await binding.runtime.runPromise(native.list);
    assert.equal(desktopRow[0].id, created.id);
    assert.equal(db.handle.prepare("SELECT count(*) AS n FROM subscriptions").get().n, 1);
    for (let turn = 0; turn < 20; turn++) {
      if ((await binding.owner.legacy.get({ id: created.id })).status === "up-to-date") break;
      await new Promise((resolve) => setImmediate(resolve));
    }
    assert.equal((await binding.owner.legacy.get({ id: created.id })).status, "up-to-date");
    const initial = await both("list");

    const beforeWatch = db.queries.length;
    const observed = [];
    const watch = transport.runFork(
      Effect.flatMap(SubscriptionRpcs.accessHandler("Subscriptions.Changes"), (handler) =>
        Stream.runForEach(handler(undefined, options), (value) => Effect.sync(() => observed.push(value)))
      )
    );
    const downloads = transport.runFork(
      Stream.runDrain(
        streams.watchFamily({}, "downloads", (publish) => {
          publishDownload = publish;
          return () => {
            publishDownload = undefined;
          };
        })
      )
    );
    try {
      for (let turn = 0; registered.length < 2 && turn < 20; turn++) {
        await new Promise((resolve) => setImmediate(resolve));
      }
      const subscriptions = registered.find((entry) => entry.registered.token.family === "subscriptions").registered
        .token;
      const downloadToken = registered.find((entry) => entry.registered.token.family === "downloads").registered.token;
      assert.deepEqual(
        observed.map((entry) => entry._tag),
        ["Registered"]
      );
      assert.equal(db.queries.length, beforeWatch);
      assert.equal(
        JSON.stringify(retained(unwrap(await rpc(transport, "List", { token: subscriptions })))),
        JSON.stringify(retained(initial))
      );
      await assert.rejects(rpc(transport, "List", { token: downloadToken }));
      await assert.rejects(
        rpc(
          transport,
          "List",
          { token: subscriptions },
          {
            ...options,
            headers: { session: "other/document" },
          }
        )
      );
      await db.store.replaceItems(created.id, [
        {
          id: "item",
          title: "Item",
          url: "https://fixture.invalid/item",
          publishedAt: -0,
          thumbnail: "thumb",
        },
      ]);
      await db.store.markItemQueued(created.id, "item", "task");
      assert.equal(await both("queueItem", created.id, "item"), false);
      assert.equal(
        unwrap(
          await rpc(transport, "QueueItem", {
            id: created.id,
            itemId: "item",
            delivery: { subscriptions, downloads: downloadToken },
          })
        ),
        false
      );
      assert(trace.some(([kind, id]) => kind === "hasTask" && id === "task"));
      assert.equal(await both("update", "missing", {}), undefined);
      const patch = { downloadDirectory: null, checkIntervalMs: -0 };
      const oldBroad = await call(original, "update", created.id, patch);
      const queriesBeforeUpdate = db.queries.length;
      const runPositional = binding.positional.run;
      let projection;
      binding.positional.run = (operation) =>
        runPositional(operation).then((result) => {
          projection = result;
          return result;
        });
      const broad = await call(legacy, "update", created.id, patch);
      binding.positional.run = runPositional;
      assert.equal(broad, projection);
      assert.deepEqual(Object.keys(broad), Object.keys(oldBroad));
      assert(Object.is(broad.checkIntervalMs, -0));
      assert.equal(Object.hasOwn(broad, "coverUrl"), false);
      const updates = db.queries.slice(queriesBeforeUpdate).map(({ sql }) => sql.toLowerCase());
      const committed = updates.findIndex((sql) => sql.startsWith('insert into "subscriptions"'));
      assert.ok(committed >= 0);
      assert.equal(
        updates.slice(committed + 1).some((sql) => sql.includes('from "subscriptions"')),
        false
      );
      assert.equal(JSON.stringify(normalizeCreated(broad)), JSON.stringify(normalizeCreated(oldBroad)));
      assert.equal(broad.downloadDirectory, null);
      assert.equal(broad.items[0].downloadId, "task");
      assert.equal(broad.items[0].thumbnail, "thumb");
      assert.equal(db.handle.prepare("SELECT download_directory AS dir FROM subscriptions").get().dir, null);
      sink.publish("window", structuredClone(await shell.listDesktopSubscriptionsSnapshot()));
      await assert.rejects(
        rpc(transport, "QueueItem", {
          id: created.id,
          itemId: "item",
          delivery: { subscriptions: downloadToken, downloads: subscriptions },
        })
      );
      const typedCreate = unwrap(
        await rpc(transport, "Create", {
          input: { url: "https://www.instagram.com/otherfixture/", enabled: false, checkIntervalMs: -0 },
          delivery: { subscriptions, downloads: downloadToken },
        })
      );
      assert(Object.is(typedCreate.checkIntervalMs, -0));
      assert.equal((await binding.owner.legacy.get({ id: typedCreate.id })).id, typedCreate.id);
      await binding.owner.legacy.remove({ id: typedCreate.id });
      const reply = await rpc(transport, "Update", {
        id: "missing",
        updates: {},
        delivery: { subscriptions },
      });
      assert.equal(unwrap(reply), undefined);
      assert.equal(reply.cuts[0].through, 1);
      assert.equal(observed[1].value[0].items[0].downloadId, "task");
      const feed = await db.store.add({
        sourceUrl: "https://fixture.invalid/about",
        feedUrl: "https://fixture.invalid/feed",
        platform: "custom",
        enabled: false,
      });
      await db.store.replaceItems(feed.id, [
        {
          id: "failed-link",
          title: "Item",
          url: "https://fixture.invalid/item",
          publishedAt: 1,
          thumbnail: "thumb",
        },
      ]);
      db.handle.exec(`CREATE TRIGGER fail_subscription_link
        BEFORE UPDATE OF task_id ON subscription_items WHEN NEW.item_id = 'failed-link'
        BEGIN SELECT RAISE(ABORT, 'fixture link failure'); END`);
      const failedLink = await rpc(transport, "QueueItem", {
        id: feed.id,
        itemId: "failed-link",
        delivery: { subscriptions, downloads: downloadToken },
      });
      assert.equal(failedLink.exit._tag, "Failure");
      assert.match(failedLink.exit.error.legacyMessage, /fixture link failure/);
      assert.deepEqual(
        failedLink.cuts.map((cut) => [cut.token.family, cut.through]),
        [
          ["subscriptions", 1],
          ["downloads", 1],
        ]
      );
      assert.equal(await call(legacy, "remove", feed.id), true);

      await both("refresh", "");
      assert.equal(
        unwrap(
          await rpc(transport, "Refresh", {
            id: "",
            delivery: { subscriptions, downloads: downloadToken },
          })
        ),
        undefined
      );
      await both("remove", "missing");
      assert.equal(
        unwrap(
          await rpc(transport, "Remove", {
            id: created.id,
            delivery: { subscriptions, downloads: downloadToken },
          })
        ),
        true
      );
      assert.deepEqual(trace.at(-1), ["cancel", "task"]);
      assert.equal((await both("list")).length, 0);
      const stop = binding.owner.legacy.stop.bind(binding.owner.legacy);
      binding.owner.legacy.stop = () => {
        trace.push(["stop"]);
        return stop();
      };
      await shell.startDesktopSubscriptions();
      await shell.stopDesktopSubscriptions();
      assert.deepEqual(trace.slice(-3), [["listen", "task-removed"], ["unlisten", "task-removed"], ["stop"]]);
      const retainedInput = {
        url: profile,
        enabled: false,
        downloadType: "audio",
        downloadQuality: "retained-quality",
        downloadContainer: "retained-container",
      };
      const seeded = await call(original, "create", retainedInput);
      const exactPreferences = {
        download_type: "audio",
        download_quality: "retained-quality",
        download_container: "retained-container",
      };
      assert.deepEqual(
        db.handle.prepare("SELECT download_type, download_quality, download_container FROM subscriptions").get(),
        exactPreferences
      );
      await Effect.runPromise(
        Effect.scoped(
          verifyRetainedCreate(
            native,
            db.handle,
            retainedInput,
            () => binding.owner.legacy.remove({ id: seeded.id }),
            exactPreferences
          )
        )
      );
    } finally {
      await Effect.runPromise(Fiber.interrupt(watch));
      await Effect.runPromise(Fiber.interrupt(downloads));
      assert.equal(sink.size(), 0);
    }
  } finally {
    await transport?.dispose();
    if (binding) {
      await binding.runtime.runPromise(binding.owner.dispose);
      await binding.runtime.dispose();
    }
    await application.dispose();
    db.handle.close();
  }
});
