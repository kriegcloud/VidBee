import { it } from "@effect/vitest";
import * as Cause from "effect/Cause";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Fiber from "effect/Fiber";
import * as Atom from "effect/reactivity/Atom";
import * as Registry from "effect/reactivity/AtomRegistry";
import * as RpcSerialization from "effect/rpc/RpcSerialization";
import * as S from "effect/Schema";
import { expect } from "vitest";
import { makeSubscriptions } from "../src/main/ipc/DocumentSubscriptions.service.js";
import {
  CaptureCardFamily,
  CaptureMermaidFamily,
  CaptureReadyFamilies,
  DownloadsFamily,
} from "../src/main/ipc/RegistrationPolicy.model.js";
import { makeJsonSyntax } from "../src/main/lib/JsonSyntax.driver.js";
import { JsonSyntaxFailure } from "../src/main/lib/JsonSyntax.errors.js";
import { OriginalFailure, originalFailure, unwrapOriginal } from "../src/main/lib/OriginalFailure.errors.js";
import { invokePrivateAtom } from "../src/renderer/src/runtime/Invocation.atoms.js";
import { makeInvocationOwner } from "../src/renderer/src/runtime/RendererInvocation.entry.js";
import { DeliveryError } from "../src/renderer/src/transport/DocumentDelivery.errors.js";
import { Completion, Subscription } from "../src/renderer/src/transport/DocumentDelivery.model.js";
import { makeDeliveryGate } from "../src/renderer/src/transport/DocumentDelivery.service.js";
import { ObservedValue } from "../src/renderer/src/transport/RpcObservation.model.js";
import { runtime } from "./TransportRuntime.entry.js";

const identity = { document: "d", client: "c", generation: 1, epoch: "epoch" };
const ownerOf = () => makeSubscriptions({ identity, onTerminal: () => {} });
const guarded = <A, E>(effect: Effect.Effect<A, E>, application: Effect.Effect<unknown>) =>
  effect.pipe(
    Effect.tap(() => application),
    Effect.exit
  );

it.effect("registration barrier rejects invalid families before any application prefix", () =>
  Effect.scoped(
    Effect.gen(function* () {
      const owner = ownerOf();
      let prefixes = 0;
      const application = Effect.sync(() => {
        prefixes++;
        return false;
      });
      expect(prefixes).toBe(0);
      let suspended = false;
      const downloads = yield* owner.acquire(
        DownloadsFamily,
        () => {
          suspended = owner.installing(DownloadsFamily);
        },
        () => ({ value: 1, bytes: 1 })
      );
      expect(suspended).toBe(true);
      expect(owner.installing(DownloadsFamily)).toBe(false);
      const card = yield* owner.acquire(
        CaptureCardFamily,
        () => {},
        () => ({ value: 1, bytes: 1 })
      );
      const mermaid = yield* owner.acquire(
        CaptureMermaidFamily,
        () => {},
        () => ({ value: 1, bytes: 1 })
      );
      const unrelated = yield* guarded(owner.requireFamily(card.token, DownloadsFamily), application);
      const duplicate = yield* guarded(
        owner.requireExactFamilies([card.token, { ...card.token, serial: card.token.serial }], CaptureReadyFamilies),
        application
      );
      const missing = yield* guarded(owner.requireExactFamilies([card.token], CaptureReadyFamilies), application);
      const foreign = yield* guarded(
        owner.requireFamily({ ...downloads.token, client: "other" }, DownloadsFamily),
        application
      );
      const stale = yield* guarded(
        owner.requireFamily({ ...downloads.token, generation: 0 }, DownloadsFamily),
        application
      );
      expect(prefixes).toBe(0);
      expect(Exit.isFailure(unrelated)).toBe(true);
      expect(Exit.isFailure(duplicate)).toBe(true);
      expect(Exit.isFailure(missing)).toBe(true);
      expect(Exit.isFailure(foreign)).toBe(true);
      expect(Exit.isFailure(stale)).toBe(true);
      const acknowledged = yield* owner.requireFamily(downloads.token, DownloadsFamily).pipe(
        Effect.as(false),
        Effect.tap(() => application)
      );
      expect(acknowledged).toBe(false);
      expect(prefixes).toBe(1);
      const ready = yield* owner.requireExactFamilies([card.token, mermaid.token], CaptureReadyFamilies).pipe(
        Effect.asVoid,
        Effect.tap(() => application)
      );
      expect(ready).toBeUndefined();
      expect(prefixes).toBe(2);
      const replacement = yield* owner.acquire(
        DownloadsFamily,
        () => {},
        () => ({ value: 2, bytes: 1 })
      );
      const replaced = yield* guarded(owner.requireFamily(downloads.token, DownloadsFamily), application);
      expect(Exit.isFailure(replaced)).toBe(true);
      yield* replacement.close;
      const closed = yield* guarded(owner.requireFamily(replacement.token, DownloadsFamily), application);
      expect(Exit.isFailure(closed)).toBe(true);
      expect(prefixes).toBe(2);
      yield* owner.disconnect;
    })
  )
);

it.effect("completion waits for its cut while detached reads settle in reverse", () =>
  Effect.scoped(
    Effect.gen(function* () {
      const owner = ownerOf();
      const gate = makeDeliveryGate();
      let published = false;
      const downloads = yield* owner.acquire(
        DownloadsFamily,
        (publish) => {
          publish({ kind: "Queued" });
          published = true;
        },
        (value) => ({ value, bytes: 16 })
      );
      expect(published).toBe(true);
      const binding = yield* owner.bind([downloads.token]);
      const cuts = yield* binding.capture;
      const order: Array<string> = [];
      const reply = yield* gate.awaitCuts(cuts).pipe(
        Effect.flatMap(() => Effect.sync(() => order.push("reply"))),
        Effect.forkScoped
      );
      const releaseA = yield* Deferred.make<void>();
      const releaseB = yield* Deferred.make<void>();
      const readA = yield* Deferred.await(releaseA).pipe(
        Effect.flatMap(() => Effect.sync(() => order.push("A"))),
        Effect.forkScoped
      );
      const readB = yield* Deferred.await(releaseB).pipe(
        Effect.flatMap(() => Effect.sync(() => order.push("B"))),
        Effect.forkScoped
      );
      yield* Deferred.succeed(releaseB, undefined);
      yield* Fiber.await(readB);
      yield* Deferred.succeed(releaseA, undefined);
      yield* Fiber.await(readA);
      expect(order).toEqual(["B", "A"]);
      expect(reply.pollUnsafe()).toBeUndefined();
      for (const cut of cuts) gate.applied(cut);
      yield* Fiber.await(reply);
      expect(order).toEqual(["B", "A", "reply"]);
      const cut = cuts[0];
      if (cut === undefined) return yield* Effect.die("capture produced no cut");
      gate.end(cut);
      const ended = yield* Effect.exit(
        gate.awaitCuts([{ token: cut.token, epoch: cut.epoch, through: cut.through + 1 }])
      );
      expect(Exit.isFailure(ended)).toBe(true);
    })
  )
);

it.effect("syntax driver retains the thrown parser value and completion JSON keeps false", () =>
  Effect.gen(function* () {
    const original = Object.assign(new Error("filesystem original"), { code: "EIO" });
    const carried = originalFailure({
      original,
      operation: "file",
      legacyMessage: original.message,
    });
    expect(unwrapOriginal(carried)).toBe(original);
    expect(carried.legacyMessage).toBe("filesystem original");
    expect(unwrapOriginal({ original, cause: original, _tag: "unrelated" })).toEqual({
      original,
      cause: original,
      _tag: "unrelated",
    });
    const retained = new SyntaxError("retained parser value");
    const syntax = makeJsonSyntax((text) => {
      if (text === "false") return false;
      throw retained;
    });
    const parsed = yield* syntax.parse("false");
    expect(parsed).toBe(false);
    const failed = yield* Effect.exit(syntax.parse("{bad"));
    expect(Exit.isFailure(failed)).toBe(true);
    if (Exit.isFailure(failed)) {
      const error = Cause.squash(failed.cause);
      expect(S.is(JsonSyntaxFailure)(error)).toBe(true);
      if (S.is(JsonSyntaxFailure)(error)) {
        expect(error.defect).toBe(retained);
        expect(error.operation).toBe("JsonSyntax.parse");
      }
    }
    const completion = Completion({ success: S.Boolean, error: S.Struct({ message: S.String }) });
    const completionJson = S.fromJsonString(RpcSerialization.json.codecFor(completion));
    const falseReply = { exit: { _tag: "Success" as const, value: false }, cuts: [] };
    const encodedFalse = yield* S.encodeEffect(completionJson)(falseReply);
    const decoded = yield* S.decodeEffect(completionJson)(encodedFalse);
    expect(decoded).toEqual(falseReply);
    const failureReply = {
      exit: { _tag: "Failure" as const, error: { message: "removed" } },
      cuts: [],
    };
    const encodedFailure = yield* S.encodeEffect(completionJson)(failureReply);
    const decodedFailure = yield* S.decodeEffect(completionJson)(encodedFailure);
    expect(decodedFailure).toEqual(failureReply);
    const subscriptionJson = S.fromJsonString(RpcSerialization.json.codecFor(Subscription(S.Struct({ id: S.String }))));
    const registered = {
      _tag: "Registered" as const,
      token: { document: "d", client: "c", generation: 1, family: DownloadsFamily, serial: 1 },
      epoch: "epoch",
    };
    const encodedRegistered = yield* S.encodeEffect(subscriptionJson)(registered);
    const decodedRegistered = yield* S.decodeEffect(subscriptionJson)(encodedRegistered);
    expect(decodedRegistered).toEqual(registered);
    const observationJson = S.fromJsonString(ObservedValue);
    const encodedObservation = yield* S.encodeEffect(observationJson)({
      progress: Number.NaN,
      omitted: undefined,
      negativeZero: -0,
    });
    const restored: unknown = yield* S.decodeEffect(observationJson)(encodedObservation);
    if (typeof restored !== "object" || restored === null) return yield* Effect.die("observation was not an object");
    expect("progress" in restored && Object.is(restored.progress, Number.NaN)).toBe(true);
    expect("negativeZero" in restored && Object.is(restored.negativeZero, -0)).toBe(true);
    expect("omitted" in restored && restored.omitted === undefined).toBe(true);
  })
);

it.effect("private invocation atoms isolate results and teardown rejects a late call", () =>
  Effect.scoped(
    Effect.gen(function* () {
      const registry = Registry.make();
      const make = () => Atom.fn((input: string) => Effect.succeed(input));
      const first = yield* invokePrivateAtom({ registry, make, input: "A" });
      const second = yield* invokePrivateAtom({ registry, make, input: "B" });
      expect(first).toBe("A");
      expect(second).toBe("B");
      const managed = yield* runtime;
      const invocation = makeInvocationOwner({ runtime: managed });
      const departed: Array<Exit.Exit<unknown, DeliveryError>> = [];
      invocation.invoke({
        effect: Effect.never,
        settle: (exit) => {
          departed.push(exit);
        },
      });
      invocation.close(() => {});
      const closedExit = departed[0];
      expect(closedExit !== undefined && Exit.isFailure(closedExit)).toBe(true);
      if (closedExit !== undefined && Exit.isFailure(closedExit)) {
        const error = Cause.squash(closedExit.cause);
        expect(S.is(DeliveryError)(error) && error.reason === "DocumentClosed").toBe(true);
      }
      const late: Array<Exit.Exit<unknown, DeliveryError>> = [];
      invocation.invoke({
        effect: Effect.void,
        settle: (exit) => {
          late.push(exit);
        },
      });
      const lateExit = late[0];
      expect(lateExit !== undefined && Exit.isFailure(lateExit)).toBe(true);
      if (lateExit !== undefined && Exit.isFailure(lateExit)) {
        const error = Cause.squash(lateExit.cause);
        expect(S.is(DeliveryError)(error) && error.reason === "InvocationCapacity").toBe(true);
      }
      registry.dispose();
    })
  )
);

it.effect("original queue and filesystem carriers keep class, code and message", () =>
  Effect.sync(() => {
    const original = Object.assign(new TypeError("queue log"), { code: "ELOG" });
    const carried = originalFailure({ original, operation: "log", legacyMessage: original.message });
    expect(S.is(OriginalFailure)(carried)).toBe(true);
    expect(unwrapOriginal(carried)).toBe(original);
    expect(Object.getPrototypeOf(original)).toBe(TypeError.prototype);
    expect(original.code).toBe("ELOG");
    expect(carried.legacyMessage).toBe(original.message);
  })
);
