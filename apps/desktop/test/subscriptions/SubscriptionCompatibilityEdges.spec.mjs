import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { it } from "@effect/vitest";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import * as ManagedRuntime from "effect/ManagedRuntime";
import * as S from "effect/Schema";
import * as Scope from "effect/Scope";
import * as Stream from "effect/Stream";
import * as Tracer from "effect/Tracer";
import { setup } from "../../../../packages/subscriptions-core-legacy/test/fixtures/store-scenario.ts";
import { main, retained, rule, serviceFile } from "../../scripts/port/subscriptions/harness.mjs";
import { kernelLoader } from "../../scripts/port/subscriptions/kernel-harness.mjs";
import { DesktopSubscriptions } from "../../src/main/lib/DesktopSubscriptions.service.ts";
import { makeOperations } from "../../src/main/runtime/ApplicationOperations.layer.ts";
import { ApplicationOperations } from "../../src/main/runtime/ApplicationOperations.service.ts";
import { DesktopLegacyMutation, isDesktopLegacyMutation } from "../../src/shared/subscriptions/Subscription.model.ts";
import { SubscriptionRpcs } from "../../src/shared/subscriptions/Subscription.rpc.ts";

const operations = Layer.effect(
  ApplicationOperations,
  makeOperations({ reserve: () => true, release: () => {}, nativeCount: () => 0 })
);

import {
  SubscriptionDirectories,
  SubscriptionHistory,
  SubscriptionMetadata,
  SubscriptionProfilePorts,
  SubscriptionSettings,
  SubscriptionTaskAccess,
} from "../../src/main/lib/SubscriptionHosts.service.ts";

const run = Effect.runPromise;
const driverFile = "packages/subscriptions-core-legacy/src/DrizzleSubscriptions.driver.ts";
const base = (file) => execFileSync("git", ["show", `d470376e:${file}`], { encoding: "utf8" });
const loadPair = (files, o = {}) =>
  [true, false].map((old) =>
    kernelLoader(undefined, {
      ...o,
      $transform: (source, file) => (old && files.includes(file) ? base(file) : source),
    })
  );
const shape = (x) => JSON.stringify(retained(x));
const tryValue = async (fn) => {
  try {
    return ["value", await fn()];
  } catch (e) {
    return ["throw", e?.constructor?.name, e?.message];
  }
};

it("drives Drizzle replace/update against git with SQLite", async () => {
  const results = [];
  for (const load of loadPair([driverFile])) {
    const db = setup();
    try {
      let time = 100;
      const driver = load(driverFile).createDrizzleSubscriptionsDriver({
        db: db.db,
        now: () => ++time,
        generateId: () => "s",
      });
      driver.add({ sourceUrl: "https://example.invalid", feedUrl: "https://example.invalid/feed", platform: "custom" });
      const row = { id: "", title: "title", url: "https://example.invalid/item", publishedAt: -0 };
      const query = () =>
        db.handle
          .prepare(
            "select item_id,title,url,published_at,thumbnail,added,task_id from subscription_items order by item_id"
          )
          .all();
      const variants = {
        ordinary: { ...row, id: "x", thumbnail: "" },
        missingId: { ...row, id: undefined },
        missingTitle: { ...row, id: "x", title: undefined },
        missingUrl: { ...row, id: "x", url: undefined },
        nullId: { ...row, id: null },
        numberId: { ...row, id: 5 },
        bigintId: { ...row, id: 5n },
        bufferId: { ...row, id: Buffer.from("x") },
        exoticTitle: { ...row, id: "x", title: Buffer.from("title") },
        flag: { ...row, id: "x", thumbnail: true },
        infinity: { ...row, id: "x", publishedAt: Number.POSITIVE_INFINITY },
      };
      const out = {};
      for (const [kind, item] of Object.entries(variants)) {
        db.handle.exec("DELETE FROM subscription_items");
        driver.replaceItems("s", [{ ...row, id: "x" }]);
        driver.markItemQueued("s", "x", "task");
        out[kind] = [await tryValue(() => driver.replaceItems("s", [item])), query(), db.queries.at(-1)?.params];
      }
      db.handle.exec("DELETE FROM subscription_items");
      db.handle.exec("UPDATE subscriptions SET cover_url = 'old-cover' WHERE id = 's'");
      const cleared = driver.update("s", { coverUrl: null });
      assert.equal(cleared.coverUrl, null);
      assert.equal(db.handle.prepare("SELECT cover_url FROM subscriptions WHERE id = 's'").get().cover_url, null);
      for (const [kind, patch] of Object.entries({
        empty: {},
        nil: null,
        omitted: undefined,
        scalar: 5,
        nullDir: { downloadDirectory: null },
        negativeZero: { checkIntervalMs: -0 },
        oddCategories: { categories: "cats" },
        pref: { downloadType: "arbitrary" },
        title: { title: Buffer.from("title") },
      }))
        out[`update:${kind}`] = await tryValue(() => driver.update("s", patch));
      results.push(out);
    } finally {
      db.handle.close();
    }
  }
  for (const key of ["missingId", "missingTitle", "missingUrl"])
    assert.deepEqual(results[1][key], results[0][key], key);
});

it("preserves the native create ordering and typed update projection from git", async () => {
  const desktopFile = `${main}lib/DesktopSubscriptions.layer.ts`;
  const outputs = [];
  for (const [index, load] of loadPair([desktopFile]).entries()) {
    const trace = [];
    const settings = {
      snapshot: Effect.sync(() => {
        trace.push("settings");
        return { downloadPath: "/var/tmp" };
      }),
    };
    const baseRow = rule({ items: [] });
    const out = {};
    const probe = async (name, effect) => {
      trace.length = 0;
      out[name] = [await tryValue(() => run(effect)), trace.slice()];
    };
    const add = (x) =>
      Effect.sync(() => {
        trace.push(["add", x]);
        return baseRow;
      });
    const native = {
      resolve: (x) =>
        Effect.sync(() => {
          trace.push(["resolve", x]);
          return { sourceUrl: x.rawUrl, feedUrl: x.rawUrl, platform: "custom" };
        }),
      add,
      addDesktop: add,
      refresh: () => Effect.void,
      updateDesktop: (x) =>
        Effect.sync(() => {
          trace.push(["update", x]);
          return baseRow;
        }),
    };
    const dm = load(desktopFile);
    const layer = dm.desktopSubscriptionsLayer({ native, dispose: Effect.void });
    const using = layer.pipe(
      Layer.provide(
        Layer.mergeAll(
          operations,
          Layer.succeed(SubscriptionSettings, settings),
          Layer.succeed(SubscriptionTaskAccess, {})
        )
      )
    );
    const use = (fn) => Effect.flatMap(DesktopSubscriptions, fn).pipe(Effect.provide(using));
    await probe(
      "create",
      use((d) => d.create({ url: "fixture" }))
    );
    for (const key of ["downloadDirectory", "namingTemplate"]) {
      await probe(
        `create:${key}`,
        use((d) => d.create({ url: "fixture", [key]: null }))
      );
      if (index === 1) {
        await probe(
          `positional:${key}`,
          use((d) => d.createCompatibility({ url: "fixture", [key]: null }))
        );
        const [result, calls] = out[`positional:${key}`];
        const add = calls.find((call) => call[0] === "add")?.[1];
        assert.equal(result[0], "value", JSON.stringify(result));
        assert.deepEqual(Object.keys(add), [
          "sourceUrl",
          "feedUrl",
          "platform",
          "sourceKind",
          "profileOwner",
          "categories",
          "checkIntervalMs",
          "keywords",
          "tags",
          "onlyDownloadLatest",
          "autoDownload",
          "downloadType",
          "downloadQuality",
          "downloadContainer",
          "downloadDirectory",
          "namingTemplate",
          "enabled",
        ]);
        assert.equal(add.tags, undefined);
      }
    }
    for (const [k, v] of Object.entries({
      omitted: undefined,
      nil: null,
      nullDirectory: { downloadDirectory: null },
      number: 1,
      wrong: { id: "redirect", status: "checking", enabled: undefined, namingTemplate: null },
    }))
      await probe(
        `update:${k}`,
        use((d) => d.update("original", v))
      );
    outputs.push(out);
  }
  for (const k of [
    "create",
    "create:downloadDirectory",
    "create:namingTemplate",
    "update:omitted",
    "update:nil",
    "update:nullDirectory",
    "update:wrong",
  ])
    assert.equal(shape(outputs[1][k]), shape(outputs[0][k]), k);
  const sample = {
    ...rule(),
    checkIntervalMs: -0,
    downloadDirectory: null,
    items: [{ id: "i", title: "I", url: "u", publishedAt: -0, thumbnail: null, downloadId: null, addedToQueue: true }],
  };
  assert(isDesktopLegacyMutation(sample));
  assert.throws(() => S.decodeUnknownSync(DesktopLegacyMutation)(sample));
  const request = SubscriptionRpcs.requests.get("Subscriptions.Create");
  const token = { document: "d", client: "c", generation: 1, serial: 1, family: "subscriptions" };
  const value = {
    input: { url: "u", checkIntervalMs: -0 },
    delivery: { subscriptions: token, downloads: { ...token, family: "downloads" } },
  };
  const wire = S.encodeSync(request.payloadSchema)(value);
  assert(Object.is(S.decodeUnknownSync(request.payloadSchema)(wire).input.checkIntervalMs, -0));
});

it("keeps the native settings wait ahead of resolve and the positional wait after it", async () => {
  const { desktopSubscriptionsLayer } = kernelLoader()(`${main}lib/DesktopSubscriptions.layer.ts`);
  for (const compatibility of [false, true]) {
    for (const rejects of [false, true]) {
      const calls = [];
      const failure = new RangeError("settings refused");
      const entered = Deferred.makeUnsafe();
      const release = Deferred.makeUnsafe();
      const source = rule({ items: [] });
      const add = () =>
        Effect.sync(() => {
          calls.push("add");
          return source;
        });
      const native = {
        resolve: () =>
          Effect.sync(() => {
            calls.push("resolve");
            return {
              sourceUrl: source.sourceUrl,
              feedUrl: source.feedUrl,
              platform: source.platform,
              sourceKind: "feed",
            };
          }),
        add,
        addDesktop: add,
        refresh: () => Effect.void,
      };
      const settings = {
        snapshot: Effect.sync(() => calls.push("settings")).pipe(
          Effect.andThen(Deferred.succeed(entered, undefined)),
          Effect.andThen(Deferred.await(release))
        ),
      };
      const layer = desktopSubscriptionsLayer({ native, dispose: Effect.void }).pipe(
        Layer.provide(
          Layer.mergeAll(
            operations,
            Layer.succeed(SubscriptionSettings, settings),
            Layer.succeed(SubscriptionTaskAccess, {})
          )
        )
      );
      const input = { url: source.sourceUrl };
      const pending = run(
        DesktopSubscriptions.use((desktop) =>
          compatibility ? desktop.createCompatibility(input) : desktop.create(input)
        ).pipe(Effect.result, Effect.provide(layer))
      );
      await run(Deferred.await(entered));
      assert.deepEqual(calls, compatibility ? ["resolve", "settings"] : ["settings"]);
      await run(rejects ? Deferred.fail(release, failure) : Deferred.succeed(release, { downloadPath: "/fixture" }));
      const outcome = await pending;
      if (rejects) {
        assert.equal(outcome._tag, "Failure");
        assert.equal(outcome.failure.original, failure);
        assert.deepEqual(calls, compatibility ? ["resolve", "settings"] : ["settings"]);
      } else {
        assert.equal(outcome._tag, "Success");
        assert.deepEqual(calls, compatibility ? ["resolve", "settings", "add"] : ["settings", "resolve", "add"]);
      }
    }
  }
});

it("starts exactly one typed Create refresh after Add commits, and none after Add fails", async () => {
  const { desktopSubscriptionsLayer } = kernelLoader()(`${main}lib/DesktopSubscriptions.layer.ts`);
  const source = rule({ id: "committed", items: [] });
  const failure = new RangeError("fixture Add rejected");
  for (const rejects of [false, true]) {
    const events = [];
    const native = {
      resolve: () => Effect.succeed(source),
      addDesktop: () =>
        Effect.suspend(() => {
          events.push(rejects ? ["add rejected"] : ["committed", source.id]);
          return rejects ? Effect.fail(failure) : Effect.succeed(source);
        }),
      refresh: ({ id }) => Effect.sync(() => events.push(["refresh", id])),
    };
    const runtime = ManagedRuntime.make(
      desktopSubscriptionsLayer({ native, dispose: Effect.void }).pipe(
        Layer.provideMerge(
          Layer.mergeAll(
            operations,
            Layer.succeed(SubscriptionSettings, { snapshot: Effect.succeed({ downloadPath: "/fixture" }) }),
            Layer.succeed(SubscriptionTaskAccess, {})
          )
        )
      )
    );
    try {
      const outcome = await runtime.runPromise(
        DesktopSubscriptions.use((desktop) => desktop.create({ url: source.sourceUrl })).pipe(Effect.result)
      );
      await runtime.runPromise(ApplicationOperations.use((owner) => owner.drain));
      if (rejects) {
        assert.equal(outcome._tag, "Failure");
        assert.equal(outcome.failure.original, failure);
        assert.deepEqual(events, [["add rejected"]]);
      } else {
        assert.equal(outcome._tag, "Success");
        assert.equal(outcome.success.id, source.id);
        assert.deepEqual(events, [
          ["committed", source.id],
          ["refresh", source.id],
        ]);
      }
    } finally {
      await runtime.dispose();
    }
  }
});

it("preserves the standalone delivery options and service contract from git", async () => {
  const registrationsFile = `${main}ipc/DocumentSubscriptions.service.ts`;
  const deliveryFile = `${main}ipc/SubscriptionDelivery.layer.ts`;
  const files = [registrationsFile, deliveryFile];
  const results = [];
  for (const load of loadPair(files)) {
    const out = {};
    const opts = { identity: { document: "1/doc", client: "7", generation: 1, epoch: "e" }, onTerminal: () => {} };
    const docs = load(registrationsFile).makeSubscriptions(opts);
    let feed;
    const delivery = {
      documents: docs,
      install: (publish, own) => {
        feed = publish;
        own(() => {});
      },
    };
    let counter = 0;
    const desktop = {
      list: Effect.sync(() => {
        counter++;
        return [];
      }),
      resolve: (url) => Effect.succeed(url),
      changes: Stream.fromEffect(Effect.never),
    };
    const layer = load(deliveryFile)
      .subscriptionDeliveryLayer(delivery)
      .pipe(Layer.provide(Layer.succeed(DesktopSubscriptions, desktop)));
    const rt = ManagedRuntime.make(layer);
    const queueScope = Scope.makeUnsafe();
    const method = (name, input) =>
      Effect.flatMap(SubscriptionRpcs.accessHandler(`Subscriptions.${name}`), (handler) =>
        handler(input, { headers: {}, client: {}, requestId: "r" })
      );
    const watch = rt.runFork(
      Effect.flatMap(SubscriptionRpcs.accessHandler("Subscriptions.Changes"), (handler) =>
        Stream.runForEach(handler(undefined, { headers: {}, client: {}, requestId: "r" }), () => Effect.void)
      )
    );
    try {
      for (let n = 0; n < 20 && feed === undefined; n++) await new Promise(setImmediate);
      assert(feed);
      const token = {
        document: opts.identity.document,
        client: opts.identity.client,
        generation: 1,
        serial: 1,
        family: "subscriptions",
      };
      const service = load(`${main}ipc/SubscriptionDelivery.service.ts`).SubscriptionDelivery;
      out.deliveryService = await tryValue(() => rt.runPromise(Effect.asVoid(service)));
      const spans = [];
      const originalSpan = Tracer.nativeTracer.span;
      Tracer.nativeTracer.span = (options) => {
        spans.push(options.name);
        return originalSpan(options);
      };
      try {
        out.valid = await tryValue(() => rt.runPromise(method("List", { token })));
        out.spans = [...spans];
        spans.length = 0;
        out.resolve = await tryValue(() => rt.runPromise(method("Resolve", { url: "fixture" })));
        out.resolveSpans = [...spans];
      } finally {
        Tracer.nativeTracer.span = originalSpan;
      }
      out.omitted = await tryValue(() => rt.runPromise(method("List", {})));
      out.nil = await tryValue(() => rt.runPromise(method("List", { token: null })));
      out.missingQueueToken = await tryValue(() =>
        rt.runPromise(method("Create", { delivery: { subscriptions: token }, input: { url: "fixture" } }))
      );
      out.wrong = await tryValue(() => rt.runPromise(method("List", { token: { ...token, family: "x" } })));
      const acquireDownloads = () =>
        run(
          docs
            .acquire(
              "downloads",
              () => {},
              (value) => ({ value, bytes: 0 })
            )
            .pipe(Scope.provide(queueScope))
        );
      const captureQueue = (downloads) =>
        rt.runPromise(
          service.use((delivery) =>
            delivery.requireQueue({ subscriptions: token, downloads }).pipe(Effect.flatMap((bound) => bound.capture))
          )
        );
      const downloads = (await acquireDownloads()).token;
      out.validQueue = await tryValue(() => captureQueue(downloads));
      const replacement = (await acquireDownloads()).token;
      out.staleQueue = await tryValue(() => captureQueue(downloads));
      out.wrongFamilyQueue = await tryValue(() => captureQueue({ ...replacement, family: "subscriptions" }));
      out.listCalls = counter;
    } finally {
      await run(Scope.close(queueScope, Exit.void));
      await run(Fiber.interrupt(watch));
      await rt.dispose();
    }
    results.push(out);
  }
  for (const field of [
    "deliveryService",
    "valid",
    "spans",
    "omitted",
    "nil",
    "missingQueueToken",
    "wrong",
    "resolve",
    "resolveSpans",
    "validQueue",
    "staleQueue",
    "wrongFamilyQueue",
    "listCalls",
  ]) {
    assert.equal(shape(results[1][field]), shape(results[0][field]), field);
  }
});

it("validates populated Update results at the registered boundary without rebuilding the projection", async () => {
  const handlers = new Map();
  const error = new RangeError("positional fixture");
  const projection = {
    ...rule(),
    downloadDirectory: null,
    checkIntervalMs: -0,
    items: [
      {
        id: "item",
        url: "https://fixture.invalid/item",
        title: "Item",
        publishedAt: -0,
        addedToQueue: true,
        thumbnail: null,
        downloadId: "task",
      },
    ],
  };
  let next = projection;
  let calls = 0;
  const load = kernelLoader(undefined, {
    $require: (id) =>
      id === "electron-ipc-decorator" ? load("node_modules/electron-ipc-decorator/dist/index.js") : undefined,
    electron: { ipcMain: { handle: (channel, handler) => handlers.set(channel, handler) } },
    "../../lib/subscriptions-host": {
      desktopSubscriptionBinding: () => ({
        positional: {
          run: (use) =>
            use({
              updateCompatibility: async (id, updates) => {
                calls++;
                assert.equal(id, "sub");
                assert.equal(updates.downloadDirectory, null);
                if (next === error) throw error;
                return next;
              },
            }),
        },
      }),
    },
    "../../download-engine/args-builder": { sanitizeFilenameTemplate: (value) => value },
    "../../settings.compatibility": {},
    "../../../shared/types": {},
  });
  load(serviceFile).registerSubscriptionForwarders();
  const update = handlers.get("subscriptions.update");
  const invoke = () => update({ sender: {} }, "sub", { downloadDirectory: null });
  assert.throws(() => S.decodeUnknownSync(DesktopLegacyMutation)(projection));
  const returned = await invoke();
  assert.equal(returned, projection);
  assert.deepEqual(Object.keys(returned.items[0]), Object.keys(projection.items[0]));
  assert(Object.is(returned.items[0].publishedAt, -0));
  assert(Object.is(returned.checkIntervalMs, -0));
  assert.equal(calls, 1);
  next = { ...projection, items: [{ id: "invalid" }] };
  await assert.rejects(invoke, /Subscription result is not a desktop projection/);
  next = error;
  await assert.rejects(invoke, (actual) => actual === error);
});

it("matches the original profile helper's projections, per-category settings, retry clock and directory fallback", async () => {
  const profileHelper = `${main}lib/profile-subscriptions.ts`;
  const hosts = `${main}lib/SubscriptionHosts.layer.ts`;
  const profileUrl = "https://www.instagram.com/fixture/";
  const trace = [];
  let serial = 0;
  let summary;
  const settings = () => {
    trace.push(["settings", ++serial]);
    return { downloadPath: "/fixture", serial };
  };
  const now = () => {
    trace.push(["now"]);
    return 10000;
  };
  // "clips" has no label on either side, so its raw name must reach the title.
  const mapper = (url, category, snapshot, options) => {
    trace.push(["map", url, category, snapshot.serial, options.incremental]);
    return {
      categories: {
        [category]: {
          state: category === "clips" ? "error" : "complete",
          error: category === "clips" ? "429 Too Many Requests" : undefined,
          items: [{ id: category, url: `https://fixture.invalid/${category}`, title: "" }],
        },
      },
    };
  };
  const inspection = (url, snapshot, categories) => {
    trace.push(["inspect", url, snapshot.serial, Array.from(categories)]);
    return { profile: { username: "fixture", displayName: null }, categories: [summary] };
  };
  const directory = () => {
    trace.push(["fallback"]);
    return "/fallback";
  };
  const readInstagram = (id) => {
    trace.push(["read", id]);
    return undefined;
  };
  const load = kernelLoader(undefined, {
    $transform: (source, file) =>
      file === profileHelper ? execFileSync("git", ["show", `304c2262:${file}`], { encoding: "utf8" }) : source,
  });
  const legacy = {
    settings,
    now,
    socialProfiles: () => ({ mapAndWait: mapper }),
    instagram: () => ({ inspect: inspection, get: readInstagram }),
    defaultDownloadDir: directory,
    queue: () => ({}),
  };
  const old = load(profileHelper);
  const native = await run(
    load(hosts)
      .makeSubscriptionHosts()
      .pipe(
        Effect.provide(
          Layer.mergeAll(
            Layer.succeed(SubscriptionSettings, { snapshot: Effect.sync(settings) }),
            Layer.succeed(SubscriptionDirectories, { ensure: () => Effect.void }),
            Layer.succeed(SubscriptionMetadata, {}),
            Layer.succeed(SubscriptionHistory, {}),
            Layer.succeed(SubscriptionTaskAccess, {}),
            Layer.succeed(SubscriptionProfilePorts, {
              inspectInstagram: ({ sourceUrl, settings, categories }) =>
                Effect.sync(() => inspection(sourceUrl, settings, categories)),
              mapAndWait: ({ sourceUrl, category, settings, signal }) =>
                Effect.sync(() => mapper(sourceUrl, category, settings, { incremental: true, signal })),
              readInstagram: (id) => Effect.sync(() => readInstagram(id)),
              defaultDownloadDirectory: Effect.sync(directory),
              now: Effect.sync(now),
            })
          )
        )
      )
  );
  const compare = async (expected, actual) => {
    serial = 0;
    trace.length = 0;
    const before = await expected();
    const beforeTrace = shape(trace);
    serial = 0;
    trace.length = 0;
    const after = await run(actual());
    assert.equal(shape(after), shape(before));
    assert.equal(shape(trace), beforeTrace);
  };
  const signal = new AbortController();
  const token = {
    cancellation: { snapshot: Effect.succeed({ aborted: false }), subscribe: () => Effect.succeed(Effect.void) },
  };
  const profile = rule({
    sourceKind: "profile",
    platform: "instagram",
    sourceUrl: profileUrl,
    profileOwner: "fixture",
  });
  for (const retryAfter of [0, 400]) {
    summary = {
      category: "posts",
      errorCode: "rate-limited",
      retryAfter,
      items: [{ url: "https://fixture.invalid/item", title: "" }],
    };
    const row = { ...profile, categories: ["posts"] };
    await compare(
      () => old.createDesktopProfileFetcher(legacy).fetch(row, signal.signal),
      () => native.profile.fetch(row, token)
    );
  }
  for (const categories of [["posts", "clips"], []]) {
    const row = { ...profile, platform: "x", categories };
    await compare(
      () => old.createDesktopProfileFetcher(legacy).fetch(row, signal.signal),
      () => native.profile.fetch(row, token)
    );
  }
  for (const downloadDirectory of [undefined, " /custom "]) {
    const context = {
      subscription: { ...profile, categories: ["posts"], downloadDirectory },
      item: { id: "https://www.instagram.com/p/test/", url: "https://www.instagram.com/p/test/" },
      trigger: "manual",
      batch: { id: "batch", title: "fixture" },
    };
    await compare(
      () => old.enqueueProfileSubscriptionItem(legacy, context),
      () => native.admission.enqueue(context)
    );
  }
});
