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
import * as S from "effect/Schema";
import * as Stream from "effect/Stream";
import * as Str from "effect/String";
import * as Tracer from "effect/Tracer";
import { makeInvocationOwner } from "../../src/renderer/src/runtime/RendererInvocation.entry.js";
import { DownloadRegistration, makeSubscriptionSession } from "../../src/renderer/src/runtime/Subscription.atoms.js";
import { SubscriptionClient } from "../../src/renderer/src/runtime/SubscriptionClient.service.js";
import { retainSelectedId, sameSubscriptionList } from "../../src/renderer/src/runtime/SubscriptionList.model.js";
import {
  DeliveryError,
  ElectronRpcCapacityError,
  failure,
} from "../../src/renderer/src/transport/DocumentDelivery.errors.js";
import { makeDeliveryGate } from "../../src/renderer/src/transport/DocumentDelivery.service.js";
import { SubscriptionOperationError } from "../../src/shared/subscriptions/Subscription.errors.js";
import {
  DesktopSubscription,
  DesktopSubscriptionMutation,
  UpdateSubscription,
} from "../../src/shared/subscriptions/Subscription.model.js";
import { runtime } from "../TransportRuntime.entry.js";
import type {
  SubscriptionChangesEvent,
  SubscriptionCompletion,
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

const done = <A>(value: A, cuts: ReadonlyArray<Cut> = []): SubscriptionCompletion<A> => ({
  exit: { _tag: "Success", value },
  cuts,
});

const failed = <A>(error: SubscriptionOperationError, cuts: ReadonlyArray<Cut> = []): SubscriptionCompletion<A> => ({
  exit: { _tag: "Failure", error },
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

const harness = () => {
  const gate = makeDeliveryGate();
  const order: Array<string> = [];
  const calls: Array<string> = [];
  const emitters: Array<{
    readonly offer: (event: SubscriptionChangesEvent) => void;
    readonly fail: (error: DeliveryError | ElectronRpcCapacityError) => void;
  }> = [];
  let view: ReadonlyArray<SubscriptionView> = [];
  let registration = O.none<{ readonly token: Token; readonly epoch: string }>();
  let viewReads = 0;
  let registrationReads = 0;
  let viewWrites = 0;
  const pendingLists: Array<(completion: SubscriptionListResult) => void> = [];
  let created: CreateSubscription | undefined;
  let refreshed:
    | { readonly id?: string | undefined; readonly subscriptions: Token; readonly downloads: Token }
    | undefined;
  let resolved = "";
  let holdResolve: Deferred.Deferred<void> | undefined;
  let updateResult: Effect.Effect<
    SubscriptionCompletion<DesktopSubscriptionMutation | undefined>,
    DeliveryError
  > = Effect.succeed(done(undefined));
  let createResult: Effect.Effect<SubscriptionCompletion<DesktopSubscription>, DeliveryError> = Effect.succeed(
    done(row("created"))
  );
  const download = token(9);
  const client = SubscriptionClient.of({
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
    changes: Stream.suspend(() => {
      calls.push("changes");
      return Stream.callback<SubscriptionChangesEvent, DeliveryError | ElectronRpcCapacityError>((queue) =>
        Effect.sync(() => {
          emitters.push({
            offer: (event) => {
              Queue.offerUnsafe(queue, event);
            },
            fail: (error) => {
              Queue.failCauseUnsafe(queue, Cause.fail(error));
            },
          });
        })
      );
    }),
  });
  const session = makeSubscriptionSession({
    client,
    downloads: DownloadRegistration.of({ token: Effect.succeed(download) }),
    state: {
      readView: () => {
        viewReads += 1;
        return view;
      },
      writeView: (next) => {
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
    setUpdate: (
      effect: Effect.Effect<SubscriptionCompletion<DesktopSubscriptionMutation | undefined>, DeliveryError>
    ) => {
      updateResult = effect;
    },
    setCreate: (effect: Effect.Effect<SubscriptionCompletion<DesktopSubscription>, DeliveryError>) => {
      createResult = effect;
    },
    holdResolve: () => {
      holdResolve = Deferred.makeUnsafe<void>();
      return holdResolve;
    },
    read: () => ({ view, registration, viewReads, registrationReads, viewWrites, created, refreshed, resolved }),
  };
};

it.effect("initial view is empty and serialized equality keeps key order", () =>
  Effect.sync(() => {
    strictEqual(retainSelectedId({ selected: null, ids: [] }), null);
    strictEqual(retainSelectedId({ selected: "gone", ids: [] }), null);
    strictEqual(retainSelectedId({ selected: "kept", ids: ["kept"] }), "kept");
    strictEqual(sameSubscriptionList({ current: [{ id: "a", title: "t" }], next: [{ title: "t", id: "a" }] }), false);
    strictEqual(sameSubscriptionList({ current: [{ id: "a" }], next: [{ id: "a" }] }), true);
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
      deepStrictEqual(
        A.filter(world.order, (entry) => Str.startsWith("applied")(entry)),
        ["applied:0", "applied:1"]
      );
      strictEqual(A.filter(world.calls, (call) => call === "list").length, 1);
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
      strictEqual(messages.includes("Failed to load subscriptions:"), true);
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
      world.setUpdate(Effect.succeed(done(replacement)));
      const reads = world.read().viewReads;
      const writes = world.read().viewWrites;
      const updated = yield* world.session.update({ id: "a", updates: UpdateSubscription.make({ title: "Renamed" }) });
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
      strictEqual(A.filter(world.calls, (call) => call === "changes").length, 2);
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
      const rejected = failed<DesktopSubscription>(error);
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
      strictEqual(A.filter(messages, (message) => message === "Failed to load subscriptions:").length, 1);
      strictEqual(world.read().view.length, 0);
    })
  )
);
