import { deepStrictEqual, strictEqual } from "node:assert";
import { it } from "@effect/vitest";
import * as A from "effect/Array";
import * as Cause from "effect/Cause";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Fiber from "effect/Fiber";
import * as Logger from "effect/Logger";
import * as O from "effect/Option";
import * as Queue from "effect/Queue";
import * as Result from "effect/Result";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as S from "effect/Schema";
import * as Stream from "effect/Stream";
import * as Str from "effect/String";
import * as Tracer from "effect/Tracer";
import { makeDesktopDocument } from "../../src/renderer/src/runtime/DesktopAtomRuntime.entry.js";
import { makeInvocationOwner } from "../../src/renderer/src/runtime/RendererInvocation.entry.js";
import { makeRecovery } from "../../src/renderer/src/runtime/StreamRecovery.atoms.js";
import { DownloadRegistration, makeSubscriptionSession } from "../../src/renderer/src/runtime/Subscription.atoms.js";
import { subscriptionCommands } from "../../src/renderer/src/runtime/SubscriptionClient.service.js";
import { retainSelectedId, sameSubscriptionList } from "../../src/renderer/src/runtime/SubscriptionList.model.js";
import {
  DeliveryError,
  ElectronRpcCapacityError,
  failure,
} from "../../src/renderer/src/transport/DocumentDelivery.errors.js";
import { makeDeliveryGate } from "../../src/renderer/src/transport/DocumentDelivery.service.js";
import { Input, Output } from "../../src/renderer/src/transport/ElectronRpc.model.js";
import { SubscriptionOperationError } from "../../src/shared/subscriptions/Subscription.errors.js";
import {
  DesktopSubscription,
  DesktopSubscriptionMutation,
  UpdateSubscription,
} from "../../src/shared/subscriptions/Subscription.model.js";
import { runtime } from "../TransportRuntime.entry.js";
import { fromPromise } from "./SubscriptionRenderer.driver.js";
import type {
  SubscriptionChangesElement,
  SubscriptionListResult,
  SubscriptionView,
} from "../../src/renderer/src/runtime/SubscriptionClient.service.js";
import type { Cut, Token } from "../../src/renderer/src/transport/DocumentDelivery.model.js";
import type { CreateSubscription, ResolvedFeed } from "../../src/shared/subscriptions/Subscription.model.js";

const token = (serial: number): Token => ({
  document: "document",
  client: "renderer",
  generation: 1,
  family: "subscriptions",
  serial,
});

const row = (id: string, title = id) =>
  DesktopSubscription.make({
    id,
    title,
    sourceUrl: "https://fixture.invalid",
    feedUrl: "https://fixture.invalid/rss",
    platform: "custom",
    keywords: [],
    tags: [],
    onlyDownloadLatest: false,
    autoDownload: false,
    enabled: true,
    status: "idle",
    createdAt: 0,
    updatedAt: 0,
    sourceKind: "feed",
    categories: [],
    items: [],
  });

const done = <A>(value: A, cuts: ReadonlyArray<Cut> = []) => ({
  exit: { _tag: "Success" as const, value },
  cuts,
});

const failed = (error: SubscriptionOperationError, cuts: ReadonlyArray<Cut> = []) => ({
  exit: { _tag: "Failure" as const, error },
  cuts,
});

const logged = (message: unknown): string => {
  if (A.isArray(message) === false) return String(message);
  const parts: Array<string> = [];
  for (const part of message) parts.push(String(part));
  return A.join(parts, " ");
};

const spin = Effect.fn("spin")(function* (ready: () => boolean) {
  for (let index = 0; index < 40 && ready() === false; index++) yield* Effect.yieldNow;
});

const harness = (downloadToken = (token: Token): Effect.Effect<Token> => Effect.succeed(token)) => {
  const gate = makeDeliveryGate();
  const order: Array<string> = [];
  const calls: Array<string> = [];
  const emitters: Array<{
    readonly offer: (event: SubscriptionChangesElement) => void;
    readonly fail: (error: DeliveryError | ElectronRpcCapacityError) => void;
  }> = [];
  let view: ReadonlyArray<SubscriptionView> = [];
  let registration = O.none<{ readonly token: Token; readonly epoch: string }>();
  let viewReads = 0;
  let registrationReads = 0;
  let viewWrites = 0;
  let acknowledgements = 0;
  const pendingLists: Array<(completion: SubscriptionListResult) => void> = [];
  let created: CreateSubscription | undefined;
  let refreshed:
    | { readonly id?: string | undefined; readonly subscriptions: Token; readonly downloads: Token }
    | undefined;
  let resolved = "";
  let holdResolve: Deferred.Deferred<void> | undefined;
  let updateResult: Effect.Effect<
    ReturnType<typeof done<DesktopSubscriptionMutation | undefined>>,
    DeliveryError
  > = Effect.succeed(done(undefined));
  let createResult: Effect.Effect<
    ReturnType<typeof done<ReturnType<typeof row>>> | ReturnType<typeof failed>,
    DeliveryError
  > = Effect.succeed(done(row("created")));
  const download = token(9);
  const recovery = makeRecovery();
  const client = {
    list: Effect.fn("SubscriptionClient.list")(() => {
      calls.push("list");
      return Effect.callback<SubscriptionListResult, DeliveryError>((resume) => {
        pendingLists.push((completion) => {
          resume(Effect.succeed(completion));
        });
      });
    }),
    resolve: Effect.fn("SubscriptionClient.resolve")((url: string) => {
      calls.push("resolve");
      resolved = url;
      const value: ResolvedFeed = {
        sourceUrl: url,
        feedUrl: url,
        platform: "custom",
        sourceKind: "feed",
        availableCategories: [],
      };
      const body = Effect.succeed(done(value));
      if (holdResolve === undefined) return body;
      return Deferred.await(holdResolve).pipe(Effect.andThen(() => body));
    }),
    create: Effect.fn("SubscriptionClient.create")(
      (input: { readonly payload: CreateSubscription; readonly subscriptions: Token; readonly downloads: Token }) => {
        calls.push("create");
        created = input.payload;
        return createResult;
      }
    ),
    update: Effect.fn("SubscriptionClient.update")(() => {
      calls.push("update");
      return updateResult;
    }),
    remove: Effect.fn("SubscriptionClient.remove")(() => {
      calls.push("remove");
      return Effect.succeed(done(true));
    }),
    refresh: Effect.fn("SubscriptionClient.refresh")(
      (input: { readonly id?: string | undefined; readonly subscriptions: Token; readonly downloads: Token }) => {
        calls.push("refresh");
        refreshed = input;
        return Effect.succeed(done(undefined));
      }
    ),
    queueItem: Effect.fn("SubscriptionClient.queueItem")(() => {
      calls.push("queueItem");
      return Effect.succeed(done(false));
    }),
    changes: Stream.suspend(() =>
      Stream.callback<SubscriptionChangesElement, DeliveryError | ElectronRpcCapacityError>((queue) =>
        Effect.acquireRelease(
          Effect.sync(() => {
            calls.push("changes");
            emitters.push({
              offer: (event) => {
                Queue.offerUnsafe(queue, event);
              },
              fail: (error) => {
                Queue.failCauseUnsafe(queue, Cause.fail(error));
              },
            });
          }),
          () =>
            Effect.sync(() => {
              calls.push("released");
            })
        )
      )
    ),
  };
  const session = makeSubscriptionSession({
    acknowledge: (effect) => {
      acknowledgements += 1;
      return effect;
    },
    client,
    delivery: {
      awaitCuts: (cuts) => {
        order.push("await");
        return gate.awaitCuts(cuts);
      },
      applied: (cut) => {
        order.push(`applied:${cut.through}`);
        gate.applied(cut);
      },
      end: (cut) => {
        order.push(`end:${cut.token.serial}`);
        gate.end(cut);
      },
    },
    downloads: DownloadRegistration.of({ token: downloadToken(download) }),
    recovery,
    state: {
      readView: () => {
        viewReads += 1;
        return view;
      },
      writeView: (next) => {
        order.push("write");
        viewWrites += 1;
        view = next;
      },
      readRegistration: () => {
        registrationReads += 1;
        return registration;
      },
      writeRegistration: (next) => {
        registration = next;
      },
    },
  });
  return {
    session,
    order,
    calls,
    emitters,
    pendingLists,
    download,
    gate,
    recovery,
    setUpdate: (
      effect: Effect.Effect<ReturnType<typeof done<DesktopSubscriptionMutation | undefined>>, DeliveryError>
    ) => {
      updateResult = effect;
    },
    setCreate: (
      effect: Effect.Effect<ReturnType<typeof done<ReturnType<typeof row>>> | ReturnType<typeof failed>, DeliveryError>
    ) => {
      createResult = effect;
    },
    holdResolve: () => {
      holdResolve = Deferred.makeUnsafe<void>();
      return holdResolve;
    },
    read: () => ({ view, registration, viewReads, registrationReads, viewWrites, created, refreshed, resolved }),
    acknowledgements: () => acknowledgements,
  };
};

it.effect("initial view is empty and serialized equality keeps key order", () =>
  Effect.sync(() => {
    strictEqual(retainSelectedId({ selected: null, ids: [] }), null);
    strictEqual(retainSelectedId({ selected: "gone", ids: [] }), null);
    strictEqual(retainSelectedId({ selected: "kept", ids: ["kept"] }), "kept");
    strictEqual(sameSubscriptionList({ current: [{ id: "a", title: "t" }], next: [{ title: "t", id: "a" }] }), false);
    strictEqual(sameSubscriptionList({ current: [{ id: "a" }], next: [{ id: "a" }] }), true);
    strictEqual(sameSubscriptionList({ current: [Object("a")], next: ["a"] }), true);
    strictEqual(sameSubscriptionList({ current: ["\u2028"], next: ["\u2028"] }), true);
    const circular: Array<unknown> = [];
    circular.push(circular);
    strictEqual(sameSubscriptionList({ current: circular, next: circular }), false);
    strictEqual(sameSubscriptionList({ current: circular, next: [{ id: "a" }] }), false);
  })
);

it.effect("load waits for registration and its own cut before one publication", () =>
  Effect.scoped(
    Effect.gen(function* () {
      const world = harness();
      const fiber = yield* Effect.forkScoped(world.session.load());
      yield* spin(() => world.emitters.length === 1);
      strictEqual(world.read().view.length, 0);
      strictEqual(world.calls.includes("list"), false);
      const current = token(1);
      world.emitters[0]?.offer({ _tag: "Registered", token: current, epoch: "epoch-1" });
      yield* spin(() => world.pendingLists.length === 1);
      strictEqual(world.read().viewWrites, 0);
      const cut = { token: current, epoch: "epoch-1", through: 1 };
      world.pendingLists[0]?.(done([row("a", "Alpha")], [cut]));
      yield* Effect.yieldNow;
      strictEqual(world.read().viewWrites, 0);
      world.emitters[0]?.offer({
        _tag: "Observation",
        token: current,
        epoch: "epoch-1",
        sequence: 1,
        value: [row("a", "Alpha")],
      });
      yield* Fiber.join(fiber);
      strictEqual(world.read().view[0]?.title, "Alpha");
      const appliedAt = world.order.indexOf("applied:1");
      const writtenAt = world.order.indexOf("write");
      strictEqual(writtenAt >= 0 && appliedAt > writtenAt, true);
      deepStrictEqual(
        A.filter(world.order, (entry) => Str.startsWith("applied")(entry)),
        ["applied:0", "applied:1"]
      );
      strictEqual(A.filter(world.calls, (call) => call === "list").length, 1);
      strictEqual(world.acknowledgements(), 1);
      strictEqual(world.calls.includes("resolve"), false);
    })
  )
);

it.effect("failed list keeps the token and a later observation recovers the view", () =>
  Effect.scoped(
    Effect.gen(function* () {
      const messages: Array<string> = [];
      const logging = Logger.make((entry) => {
        messages.push(logged(entry.message));
      });
      const world = harness();
      const fiber = yield* Effect.forkScoped(world.session.load().pipe(Effect.withLogger(logging)));
      yield* spin(() => world.emitters.length === 1);
      const current = token(1);
      world.emitters[0]?.offer({ _tag: "Registered", token: current, epoch: "epoch-1" });
      yield* spin(() => world.pendingLists.length === 1);
      world.pendingLists[0]?.(
        failed(SubscriptionOperationError.make({ operation: "list", legacyMessage: "unavailable" }))
      );
      yield* Fiber.join(fiber);
      strictEqual(world.read().registration._tag, "Some");
      strictEqual(world.read().view.length, 0);
      strictEqual(
        A.some(messages, (message) => Str.includes("unavailable")(message)),
        true
      );
      const reads = world.read().viewReads;
      world.emitters[0]?.offer({
        _tag: "Observation",
        token: current,
        epoch: "epoch-1",
        sequence: 1,
        value: [row("a", "Alpha")],
      });
      yield* Effect.yieldNow;
      strictEqual(world.read().view[0]?.title, "Alpha");
      strictEqual(world.read().viewReads, reads + 1);
    })
  )
);

it.effect("create normalizes comma lists and does not append", () =>
  Effect.scoped(
    Effect.gen(function* () {
      const world = harness();
      const fiber = yield* Effect.forkScoped(
        world.session.create({ url: "https://fixture.invalid", keywords: " a, b,a, ,B ", tags: "x, x" })
      );
      yield* spin(() => world.emitters.length === 1);
      world.emitters[0]?.offer({ _tag: "Registered", token: token(1), epoch: "epoch-1" });
      const created = yield* Fiber.join(fiber);
      strictEqual(created.id, "created");
      deepStrictEqual(world.read().created?.keywords, ["a", "b", "B"]);
      deepStrictEqual(world.read().created?.tags, ["x"]);
      strictEqual(world.read().view.length, 0);
      strictEqual(world.calls.includes("create"), true);
      strictEqual(world.calls.includes("list"), false);
    })
  )
);

const renamed = () =>
  DesktopSubscriptionMutation.make({
    id: "a",
    title: "Renamed",
    sourceUrl: "https://fixture.invalid",
    feedUrl: "https://fixture.invalid/rss",
    platform: "custom",
    keywords: [],
    tags: [],
    onlyDownloadLatest: false,
    autoDownload: false,
    enabled: true,
    status: "idle",
    createdAt: 0,
    updatedAt: 0,
    sourceKind: "feed",
    categories: [],
    items: [],
  });

it.effect("update replaces an existing row before it returns and ignores a missing update", () =>
  Effect.scoped(
    Effect.gen(function* () {
      const world = harness();
      const current = token(1);
      const first = yield* Effect.forkScoped(world.session.load());
      yield* spin(() => world.emitters.length === 1);
      world.emitters[0]?.offer({ _tag: "Registered", token: current, epoch: "epoch-1" });
      yield* spin(() => world.pendingLists.length === 1);
      world.pendingLists[0]?.(done([row("a", "Alpha")]));
      yield* Fiber.join(first);
      const replacement = renamed();
      const held = { token: current, epoch: "epoch-1", through: 4 };
      world.setUpdate(Effect.succeed(done(replacement, [held])));
      const reads = world.read().viewReads;
      const writes = world.read().viewWrites;
      const updating = yield* Effect.forkScoped(
        world.session.update({ id: "a", updates: UpdateSubscription.make({ title: "Renamed" }) })
      );
      yield* Effect.yieldNow;
      yield* Effect.yieldNow;
      strictEqual(world.read().viewWrites, writes);
      world.gate.applied(held);
      const updated = yield* Fiber.join(updating);
      strictEqual(updated?.title, "Renamed");
      strictEqual(world.read().view[0]?.title, "Renamed");
      strictEqual(world.read().viewReads, reads + 1);
      strictEqual(world.read().viewWrites, writes + 1);
      world.setUpdate(Effect.succeed(done(undefined)));
      const ignored = yield* world.session.update({ id: "a", updates: UpdateSubscription.make({}) });
      strictEqual(ignored, undefined);
      strictEqual(world.read().viewWrites, writes + 1);
      strictEqual(world.read().view.length, 1);
    })
  )
);

it.effect("remove, refresh and queue leave the view, and resolve does not watch", () =>
  Effect.scoped(
    Effect.gen(function* () {
      const world = harness();
      const current = token(1);
      const first = yield* Effect.forkScoped(world.session.load());
      yield* spin(() => world.emitters.length === 1);
      world.emitters[0]?.offer({ _tag: "Registered", token: current, epoch: "epoch-1" });
      yield* spin(() => world.pendingLists.length === 1);
      world.pendingLists[0]?.(done([row("a", "Alpha")]));
      yield* Fiber.join(first);
      yield* world.session.remove("a");
      yield* world.session.refresh(undefined);
      yield* world.session.queueItem({ id: "a", itemId: "item" });
      strictEqual(world.read().view.length, 1);
      const refreshed = world.read().refreshed;
      strictEqual(refreshed !== undefined && Reflect.getOwnPropertyDescriptor(refreshed, "id") !== undefined, false);
      const resolved = yield* world.session.resolve("  https://fixture.invalid/raw  ");
      strictEqual(resolved.sourceUrl, "  https://fixture.invalid/raw  ");
      strictEqual(A.filter(world.calls, (call) => call === "changes").length, 1);
      strictEqual(world.calls.includes("resolve"), true);
    })
  )
);

it.effect("an older load overwrites a newer publication", () =>
  Effect.scoped(
    Effect.gen(function* () {
      const world = harness();
      const current = token(1);
      const older = yield* Effect.forkScoped(world.session.load());
      const newer = yield* Effect.forkScoped(world.session.load());
      yield* spin(() => world.emitters.length === 1);
      world.emitters[0]?.offer({ _tag: "Registered", token: current, epoch: "epoch-1" });
      yield* spin(() => world.pendingLists.length === 2);
      world.pendingLists[1]?.(done([row("new", "New")]));
      yield* Fiber.join(newer);
      strictEqual(world.read().view[0]?.id, "new");
      world.pendingLists[0]?.(done([row("old", "Old")]));
      yield* Fiber.join(older);
      strictEqual(world.read().view[0]?.id, "old");
    })
  )
);

it.effect("one repair replaces the token and a second end settles without another watch", () =>
  Effect.scoped(
    Effect.gen(function* () {
      const world = harness();
      const first = yield* Effect.forkScoped(world.session.load());
      yield* spin(() => world.emitters.length === 1);
      world.emitters[0]?.offer({ _tag: "Registered", token: token(1), epoch: "epoch-1" });
      yield* spin(() => world.pendingLists.length === 1);
      world.pendingLists[0]?.(done([]));
      yield* Fiber.join(first);
      world.emitters[0]?.fail(failure("ended"));
      yield* spin(() => world.emitters.length === 2);
      world.emitters[0]?.offer({
        _tag: "Observation",
        token: token(1),
        epoch: "epoch-1",
        sequence: 1,
        value: [row("stale")],
      });
      world.emitters[1]?.offer({ _tag: "Registered", token: token(2), epoch: "epoch-2" });
      yield* Effect.yieldNow;
      const registration = world.read().registration;
      strictEqual(registration._tag === "Some" ? registration.value.token.serial : 0, 2);
      strictEqual(world.read().view.length, 0);
      world.emitters[1]?.fail(failure("ended"));
      yield* spin(() => world.read().registration._tag === "None");
      yield* Effect.yieldNow;
      yield* Effect.yieldNow;
      yield* Effect.yieldNow;
      yield* Effect.yieldNow;
      yield* Effect.yieldNow;
      yield* Effect.yieldNow;
      yield* Effect.yieldNow;
      yield* Effect.yieldNow;
      strictEqual(A.filter(world.calls, (call) => call === "changes").length, 2);
      const reloaded = yield* Effect.forkScoped(world.session.load());
      yield* spin(() => world.emitters.length === 3);
      world.emitters[2]?.offer({ _tag: "Registered", token: token(3), epoch: "epoch-3" });
      yield* spin(() => world.pendingLists.length === 2);
      world.pendingLists[1]?.(done([]));
      yield* Fiber.join(reloaded);
      world.emitters[2]?.fail(failure("ended"));
      yield* spin(() => world.emitters.length === 4);
      strictEqual(A.filter(world.calls, (call) => call === "changes").length, 4);
    })
  )
);

it.effect("capacity failure blocks another watch and keeps the original error class", () =>
  Effect.scoped(
    Effect.gen(function* () {
      const world = harness();
      const first = yield* Effect.forkScoped(world.session.load());
      yield* spin(() => world.emitters.length === 1);
      const capacity = ElectronRpcCapacityError.make({
        resource: "streams",
        scope: "document",
        message: "full",
      });
      world.emitters[0]?.offer({ _tag: "Registered", token: token(1), epoch: "epoch-1" });
      yield* spin(() => world.pendingLists.length === 1);
      world.pendingLists[0]?.(done([]));
      yield* Fiber.join(first);
      world.emitters[0]?.fail(capacity);
      yield* spin(() => world.read().registration._tag === "None");
      yield* world.session.load();
      strictEqual(A.filter(world.calls, (call) => call === "changes").length, 1);
      strictEqual(S.is(ElectronRpcCapacityError)(capacity), true);
      strictEqual(Object.getPrototypeOf(capacity), ElectronRpcCapacityError.prototype);
    })
  )
);

it.effect("a dispatched create failure keeps the operation prototype and is not replayed", () =>
  Effect.scoped(
    Effect.gen(function* () {
      const world = harness();
      const error = SubscriptionOperationError.make({
        operation: "create",
        legacyMessage: "SUBSCRIPTION_DUPLICATE_FEED_URL",
      });
      const rejected = failed(error);
      world.setCreate(Effect.succeed(rejected));
      const result = yield* world.session
        .create({ url: "https://fixture.invalid" })
        .pipe(Effect.result, Effect.forkScoped);
      yield* spin(() => world.emitters.length === 1);
      world.emitters[0]?.offer({ _tag: "Registered", token: token(1), epoch: "epoch-1" });
      const outcome = yield* Fiber.join(result);
      strictEqual(Result.isFailure(outcome), true);
      if (Result.isFailure(outcome)) {
        strictEqual(outcome.failure, error);
        strictEqual(Object.getPrototypeOf(outcome.failure), SubscriptionOperationError.prototype);
      }
      strictEqual(A.filter(world.calls, (call) => call === "create").length, 1);
      const lost = failure("DeliveryLost");
      world.setCreate(Effect.fail(lost));
      const delivered = yield* world.session.create({ url: "https://fixture.invalid" }).pipe(Effect.result);
      strictEqual(Result.isFailure(delivered) && delivered.failure, lost);
      strictEqual(Object.getPrototypeOf(lost), DeliveryError.prototype);
      strictEqual(A.filter(world.calls, (call) => call === "create").length, 2);
    })
  )
);

it.effect("resolve settlement waits for the invocation and keeps the raw url", () =>
  Effect.scoped(
    Effect.gen(function* () {
      const managed = yield* runtime;
      const owner = makeInvocationOwner({ runtime: managed });
      const world = harness();
      const gate = world.holdResolve();
      const arrived = Deferred.makeUnsafe<string, DeliveryError>();
      owner.invoke({
        effect: world.session.resolve("  https://fixture.invalid/raw  "),
        settle: (exit) => {
          if (Exit.isSuccess(exit)) Deferred.doneUnsafe(arrived, Effect.succeed(exit.value.sourceUrl));
          else Deferred.doneUnsafe(arrived, Effect.fail(failure("Protocol")));
        },
      });
      yield* Effect.yieldNow;
      strictEqual(Deferred.isDoneUnsafe(arrived), false);
      strictEqual(world.read().resolved, "  https://fixture.invalid/raw  ");
      strictEqual(world.calls.includes("changes"), false);
      yield* Deferred.succeed(gate, undefined);
      const value = yield* Deferred.await(arrived);
      strictEqual(value, "  https://fixture.invalid/raw  ");
      strictEqual(Deferred.isDoneUnsafe(arrived), true);
      owner.close(() => {});
    })
  )
);

it.effect("load and changes spans are opened and a cut failure is logged once", () =>
  Effect.scoped(
    Effect.gen(function* () {
      const names: Array<string> = [];
      const messages: Array<string> = [];
      const tracer = Tracer.make({
        span(options) {
          names.push(options.name);
          return new Tracer.NativeSpan(options);
        },
      });
      const logging = Logger.make((entry) => {
        messages.push(logged(entry.message));
      });
      const world = harness();
      const fiber = yield* Effect.forkScoped(
        world.session.load().pipe(Effect.provideService(Tracer.Tracer, tracer), Effect.withLogger(logging))
      );
      yield* spin(() => world.emitters.length === 1);
      const current = token(4);
      world.emitters[0]?.offer({ _tag: "Registered", token: current, epoch: "epoch-4" });
      yield* spin(() => world.pendingLists.length === 1);
      world.pendingLists[0]?.(done([row("a")], [{ token: current, epoch: "epoch-4", through: 9 }]));
      world.emitters[0]?.fail(failure("ended"));
      yield* Fiber.join(fiber);
      strictEqual(names.includes("Subscriptions.load"), true);
      strictEqual(names.includes("Subscriptions.watch"), true);
      strictEqual(names.includes("Subscriptions.changes"), true);
      strictEqual(A.filter(messages, (message) => Str.startsWith("Failed to load subscriptions:")(message)).length, 1);
      strictEqual(world.read().view.length, 0);
    })
  )
);

it.effect("a url-only create owns the same keys as the legacy create atom", () =>
  Effect.scoped(
    Effect.gen(function* () {
      const world = harness();
      const fiber = yield* Effect.forkScoped(world.session.create({ url: "https://fixture.invalid/only" }));
      yield* spin(() => world.emitters.length === 1);
      world.emitters[0]?.offer({ _tag: "Registered", token: token(1), epoch: "epoch-1" });
      yield* Fiber.join(fiber);
      const created = world.read().created;
      const legacyKeys = [
        "autoDownload",
        "categories",
        "checkIntervalMs",
        "downloadContainer",
        "downloadDirectory",
        "downloadQuality",
        "downloadType",
        "enabled",
        "keywords",
        "namingTemplate",
        "onlyDownloadLatest",
        "tags",
        "url",
      ];
      strictEqual(created !== undefined, true);
      if (created !== undefined) {
        strictEqual(Object.getOwnPropertyNames(created).length, legacyKeys.length);
        for (const key of legacyKeys) {
          strictEqual(Reflect.getOwnPropertyDescriptor(created, key) !== undefined, true);
        }
        const keywords = Reflect.getOwnPropertyDescriptor(created, "keywords")?.value;
        const tags = Reflect.getOwnPropertyDescriptor(created, "tags")?.value;
        strictEqual(A.isArray(keywords) && keywords.length === 0, true);
        strictEqual(A.isArray(tags) && tags.length === 0, true);
        strictEqual(Reflect.getOwnPropertyDescriptor(created, "onlyDownloadLatest")?.value, undefined);
        strictEqual(Reflect.getOwnPropertyDescriptor(created, "onlyDownloadLatest")?.enumerable, true);
        deepStrictEqual(Object.getOwnPropertyNames(created), [
          "url",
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
          "categories",
          "checkIntervalMs",
        ]);
        for (const key of Object.getOwnPropertyNames(created)) {
          strictEqual(Reflect.getOwnPropertyDescriptor(created, key)?.enumerable, true);
        }
      }
    })
  )
);

it.effect("a stale recovery attempt does not publish during a live watch", () =>
  Effect.scoped(
    Effect.gen(function* () {
      const world = harness();
      const first = yield* Effect.forkScoped(world.session.load());
      yield* spin(() => world.emitters.length === 1);
      const current = token(1);
      world.emitters[0]?.offer({ _tag: "Registered", token: current, epoch: "epoch-1" });
      yield* spin(() => world.pendingLists.length === 1);
      world.pendingLists[0]?.(done([row("a", "Alpha")]));
      yield* Fiber.join(first);
      world.recovery.begin("intruder");
      world.emitters[0]?.offer({
        _tag: "Observation",
        token: current,
        epoch: "epoch-1",
        sequence: 1,
        value: [row("a", "Intruder")],
      });
      yield* Effect.yieldNow;
      strictEqual(world.read().view[0]?.title, "Alpha");
    })
  )
);

it.effect("a changes stream that ends before registration settles the waiting load", () =>
  Effect.scoped(
    Effect.gen(function* () {
      const world = harness();
      let finished = false;
      const fiber = yield* Effect.forkScoped(
        world.session.load().pipe(
          Effect.ensuring(
            Effect.sync(() => {
              finished = true;
            })
          )
        )
      );
      yield* spin(() => world.emitters.length === 1);
      world.emitters[0]?.fail(failure("ended"));
      for (let index = 0; index < 8 && finished === false; index++) yield* Effect.yieldNow;
      strictEqual(finished, true);
      strictEqual(A.filter(world.calls, (call) => call === "changes").length, 1);
      yield* Fiber.join(fiber);
    })
  )
);

it.effect("capacity refusal is the delivery failure the waiter receives", () =>
  Effect.scoped(
    Effect.gen(function* () {
      const world = harness();
      const capacity = ElectronRpcCapacityError.make({
        resource: "streams",
        scope: "document",
        message: "full",
      });
      const waiting = yield* Effect.forkScoped(world.session.remove("a").pipe(Effect.result));
      yield* spin(() => world.emitters.length === 1);
      world.emitters[0]?.fail(capacity);
      const outcome = yield* Fiber.join(waiting);
      strictEqual(Result.isFailure(outcome), true);
      if (Result.isFailure(outcome)) {
        strictEqual(S.is(DeliveryError)(outcome.failure), true);
        if (S.is(DeliveryError)(outcome.failure)) strictEqual(outcome.failure.reason, "Capacity");
        strictEqual(outcome.failure === capacity, false);
      }
      strictEqual(A.filter(world.calls, (call) => call === "changes").length, 1);
    })
  )
);

it.effect("close interrupts the drain, publishes nothing afterwards, and repeats as a no-op", () =>
  Effect.scoped(
    Effect.gen(function* () {
      const messages: Array<string> = [];
      const logging = Logger.make((entry) => {
        messages.push(logged(entry.message));
      });
      const world = harness();
      const fiber = yield* Effect.forkScoped(world.session.load().pipe(Effect.withLogger(logging)));
      yield* spin(() => world.emitters.length === 1);
      const current = token(1);
      world.emitters[0]?.offer({ _tag: "Registered", token: current, epoch: "epoch-1" });
      yield* spin(() => world.pendingLists.length === 1);
      world.pendingLists[0]?.(done([row("a", "Alpha")]));
      yield* Fiber.join(fiber);
      const writes = world.read().viewWrites;
      yield* world.session.close().pipe(Effect.withLogger(logging));
      yield* spin(() => world.calls.includes("released"));
      world.emitters[0]?.offer({
        _tag: "Observation",
        token: current,
        epoch: "epoch-1",
        sequence: 1,
        value: [row("a", "After")],
      });
      yield* Effect.yieldNow;
      strictEqual(world.read().viewWrites, writes);
      strictEqual(world.read().view[0]?.title, "Alpha");
      yield* world.session.close();
      strictEqual(A.filter(world.calls, (call) => call === "released").length, 1);
      strictEqual(A.filter(world.calls, (call) => call === "changes").length, 1);
      strictEqual(messages.includes("Subscription changes ended"), false);
      const changes = A.filter(world.calls, (call) => call === "changes").length;
      const loaded = yield* world.session.load().pipe(Effect.timeout("1 second"), Effect.result);
      strictEqual(Result.isFailure(loaded), true);
      if (Result.isFailure(loaded)) {
        strictEqual(S.is(DeliveryError)(loaded.failure), true);
        if (S.is(DeliveryError)(loaded.failure)) strictEqual(loaded.failure.reason, "DocumentClosed");
      }
      strictEqual(A.filter(world.calls, (call) => call === "changes").length, changes);
    })
  )
);

it.effect("a non-interrupt changes end logs that the stream ended", () =>
  Effect.scoped(
    Effect.gen(function* () {
      const messages: Array<string> = [];
      const logging = Logger.make((entry) => {
        messages.push(logged(entry.message));
      });
      const world = harness();
      const fiber = yield* Effect.forkScoped(world.session.load().pipe(Effect.withLogger(logging)));
      yield* spin(() => world.emitters.length === 1);
      world.emitters[0]?.offer({ _tag: "Registered", token: token(1), epoch: "epoch-1" });
      yield* spin(() => world.pendingLists.length === 1);
      world.pendingLists[0]?.(done([]));
      yield* Fiber.join(fiber);
      world.emitters[0]?.fail(failure("ended"));
      yield* spin(() => messages.includes("Subscription changes ended"));
      strictEqual(messages.includes("Subscription changes ended"), true);
    })
  )
);

it.effect("resolve settles on the same microtask turn as a legacy promise", () =>
  Effect.scoped(
    Effect.gen(function* () {
      const managed = yield* runtime;
      const owner = makeInvocationOwner({ runtime: managed });
      const world = harness();
      let invocationSettled = false;
      let oracleSettled = false;
      const invocation = owner.invokePromise(world.session.resolve("https://fixture.invalid/promise"));
      const oracle = Promise.resolve("legacy");
      invocation.then(
        () => {
          invocationSettled = true;
        },
        () => {
          invocationSettled = true;
        }
      );
      oracle.then(() => {
        oracleSettled = true;
      });
      strictEqual(invocationSettled, false);
      strictEqual(oracleSettled, false);
      yield* fromPromise(Promise.resolve(undefined));
      strictEqual(oracleSettled, true);
      strictEqual(invocationSettled, true);
      strictEqual(world.calls.includes("changes"), false);
      strictEqual(world.read().resolved, "https://fixture.invalid/promise");
      owner.close(() => {});
    })
  )
);

it.effect("the document subscription service is the AtomRpc client on the document protocol", () =>
  Effect.gen(function* () {
    const connected = Deferred.makeUnsafe<void>();
    let connects = 0;
    const bridge = {
      connect: () => {
        connects += 1;
        Deferred.doneUnsafe(connected, Effect.void);
        return Promise.resolve({ session: "proof", generation: 1, version: 1 });
      },
      disconnect: () => {},
      send: () => {},
      subscribe: () => () => {},
    };
    const document = makeDesktopDocument({ bridge, sendLog: () => {} });
    const service = document.subscriptions;
    strictEqual(typeof service.mutation, "function");
    strictEqual(typeof service.query, "function");
    strictEqual(typeof service.runtime.fn, "function");
    strictEqual(service.runtime.factory, document.factory);
    const probe = service.runtime.atom(
      Effect.gen(function* () {
        const client = yield* service;
        return typeof client;
      })
    );
    document.registry.mount(probe);
    yield* Deferred.await(connected);
    yield* spin(() => AsyncResult.isSuccess(document.registry.get(probe)));
    const result = document.registry.get(probe);
    strictEqual(connects, 1);
    strictEqual(AsyncResult.isSuccess(result) && result.value === "function", true);
    const closed = document.close();
    if (closed !== undefined) yield* fromPromise(closed);
  })
);

it.effect("document subscription commands list with Subscriptions.List and consume one Changes element", () =>
  Effect.gen(function* () {
    const sent: Array<string> = [];
    let receive: ((frame: unknown) => void) | undefined;
    const connected = Deferred.makeUnsafe<void>();
    const bridge = {
      connect: () => {
        Deferred.doneUnsafe(connected, Effect.void);
        return Promise.resolve({ session: "proof", generation: 1, version: 1 });
      },
      disconnect: () => {},
      send: (frame: string) => {
        sent.push(frame);
      },
      subscribe: (listener: (frame: unknown) => void) => {
        receive = listener;
        return () => {
          if (receive === listener) receive = undefined;
        };
      },
    };
    const document = makeDesktopDocument({ bridge, sendLog: () => {} });
    const requests = () => {
      const found: Array<{ readonly client: number; readonly id: string | number; readonly tag: string }> = [];
      for (const frame of sent) {
        const parsed = S.decodeResult(S.fromJsonString(Input))(frame);
        if (Result.isFailure(parsed) || parsed.success.message._tag !== "Request") continue;
        found.push({
          client: parsed.success.client,
          id: parsed.success.message.id,
          tag: parsed.success.message.tag,
        });
      }
      return found;
    };
    const probe = document.subscriptions.runtime.atom(
      Effect.gen(function* () {
        const client = yield* document.subscriptions;
        const commands = subscriptionCommands(client);
        yield* Effect.forkScoped(commands.list(token(1)));
        let consumed = 0;
        let elementTag = "";
        yield* commands.changes.pipe(
          Stream.take(1),
          Stream.runForEach((element) =>
            Effect.sync(() => {
              consumed += 1;
              elementTag = element._tag;
            })
          )
        );
        return { consumed, elementTag };
      })
    );
    document.registry.mount(probe);
    yield* Deferred.await(connected);
    for (let index = 0; index < 200; index++) {
      const tags = A.map(requests(), (entry) => entry.tag);
      if (A.contains(tags, "Subscriptions.List") && A.contains(tags, "Subscriptions.Changes")) break;
      yield* Effect.yieldNow;
    }
    const listed = A.filter(requests(), (entry) => entry.tag === "Subscriptions.List");
    const watched = A.filter(requests(), (entry) => entry.tag === "Subscriptions.Changes");
    strictEqual(listed.length > 0, true);
    strictEqual(watched.length, 1);
    const listener = receive;
    const request = watched[0];
    if (listener !== undefined && request !== undefined) {
      const encoded = S.encodeResult(S.fromJsonString(Output))({
        version: 1,
        session: "proof",
        client: request.client,
        message: {
          _tag: "Chunk",
          requestId: request.id,
          values: [
            {
              _tag: "Registered",
              token: token(1),
              epoch: "epoch-1",
            },
          ],
        },
      });
      if (Result.isSuccess(encoded)) listener(encoded.success);
    }
    for (let index = 0; index < 200 && AsyncResult.isSuccess(document.registry.get(probe)) === false; index++) {
      yield* Effect.yieldNow;
    }
    const result = document.registry.get(probe);
    strictEqual(
      AsyncResult.isSuccess(result),
      true,
      AsyncResult.isFailure(result)
        ? Cause.pretty(result.cause)
        : `pending requests ${A.join(
            A.map(requests(), (entry) => entry.tag),
            ","
          )}`
    );
    if (AsyncResult.isSuccess(result)) {
      strictEqual(result.value.consumed, 1);
      strictEqual(result.value.elementTag, "Registered");
    }
    const closed = document.close();
    if (closed !== undefined) yield* fromPromise(closed);
  })
);

it.effect(
  "retires a failed Changes replacement and retries on a later load without replaying a dispatched update",
  () =>
    Effect.scoped(
      Effect.gen(function* () {
        const world = harness();
        yield* Effect.addFinalizer(() => world.session.close());
        const updates = UpdateSubscription.make({ title: "Changed" });
        const sent = yield* Deferred.make<void>();
        const response = yield* Deferred.make<void>();
        world.setUpdate(
          Deferred.succeed(sent, undefined).pipe(Effect.andThen(Deferred.await(response)), Effect.as(done(undefined)))
        );
        const dispatched = yield* Effect.forkScoped(world.session.update({ id: "a", updates }));
        yield* spin(() => world.emitters.length === 1);
        world.emitters[0]?.offer({ _tag: "Registered", token: token(1), epoch: "epoch-1" });
        yield* Deferred.await(sent);
        world.emitters[0]?.fail(failure("RegistrationClosed"));
        yield* spin(() => world.emitters.length === 2);
        const first = yield* Effect.forkScoped(world.session.update({ id: "b", updates }).pipe(Effect.result));
        const second = yield* Effect.forkScoped(world.session.remove("c").pipe(Effect.result));
        yield* Effect.yieldNow;
        strictEqual(A.filter(world.calls, (call) => call === "changes").length, 2);
        deepStrictEqual(
          A.filter(world.calls, (call) => call === "update" || call === "remove"),
          ["update"]
        );
        world.emitters[1]?.fail(failure("AcquisitionFailed"));
        const refused = yield* Fiber.join(first);
        const alsoRefused = yield* Fiber.join(second);
        strictEqual(
          Result.isFailure(refused) && S.is(DeliveryError)(refused.failure) && refused.failure.reason,
          "AcquisitionFailed"
        );
        strictEqual(
          Result.isFailure(alsoRefused) && S.is(DeliveryError)(alsoRefused.failure) && alsoRefused.failure.reason,
          "AcquisitionFailed"
        );
        strictEqual(A.filter(world.calls, (call) => call === "released").length, 2);
        strictEqual(world.read().registration._tag, "None");
        const poll = yield* Effect.forkScoped(world.session.load());
        yield* spin(() => world.emitters.length === 3);
        world.emitters[1]?.offer({ _tag: "Registered", token: token(2), epoch: "stale" });
        yield* Effect.yieldNow;
        strictEqual(world.read().registration._tag, "None");
        world.emitters[2]?.offer({ _tag: "Registered", token: token(3), epoch: "epoch-3" });
        yield* spin(() => world.pendingLists.length === 1);
        world.pendingLists[0]?.(done([row("recovered")]));
        yield* Fiber.join(poll);
        yield* Deferred.succeed(response, undefined);
        yield* Fiber.join(dispatched);
        strictEqual(world.read().view[0]?.id, "recovered");
        deepStrictEqual(
          A.filter(world.calls, (call) => call === "update" || call === "remove"),
          ["update"]
        );
        strictEqual(A.filter(world.calls, (call) => call === "changes").length, 3);
      })
    )
);

it.effect("dispatches a mutation with the replacement Changes token after waiting for Downloads", () =>
  Effect.scoped(
    Effect.gen(function* () {
      const enteredDownloads = Deferred.makeUnsafe<void>();
      const releaseDownloads = Deferred.makeUnsafe<void>();
      const world = harness((download) =>
        Deferred.succeed(enteredDownloads, undefined).pipe(
          Effect.andThen(Deferred.await(releaseDownloads)),
          Effect.as(download)
        )
      );
      yield* Effect.addFinalizer(() => world.session.close());
      const call = yield* Effect.forkScoped(world.session.refresh("a"));
      yield* spin(() => world.emitters.length === 1);
      world.emitters[0]?.offer({ _tag: "Registered", token: token(1), epoch: "epoch-1" });
      yield* Deferred.await(enteredDownloads);
      world.emitters[0]?.fail(failure("RegistrationClosed"));
      yield* spin(() => world.emitters.length === 2);
      yield* Deferred.succeed(releaseDownloads, undefined);
      yield* Effect.yieldNow;
      strictEqual(world.calls.includes("refresh"), false);
      world.emitters[1]?.offer({ _tag: "Registered", token: token(2), epoch: "epoch-2" });
      yield* Fiber.join(call);
      deepStrictEqual(world.read().refreshed, {
        id: "a",
        subscriptions: token(2),
        downloads: world.download,
      });
      strictEqual(A.filter(world.calls, (label) => label === "refresh").length, 1);
    })
  )
);
