import { it } from "@effect/vitest";
import * as Arr from "effect/Array";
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
  exactFamilySelection,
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
const registrationClosed = (exit: Exit.Exit<unknown, unknown>) => {
  expect(Exit.isFailure(exit)).toBe(true);
  if (!Exit.isFailure(exit)) return;
  const error = Cause.squash(exit.cause);
  expect(S.is(DeliveryError)(error)).toBe(true);
  if (S.is(DeliveryError)(error)) expect(error.reason).toBe("RegistrationClosed");
};
const namedFamilies = (count: number) => Array.from({ length: count }, (_item, index) => `family-${index}`);

it.effect("registration barrier rejects invalid families before any application prefix", () =>
  Effect.scoped(
    Effect.gen(function* () {
      const managed = yield* runtime;
      const owner = ownerOf();
      let prefixes = 0;
      const application = Effect.sync(() => {
        prefixes++;
        return false;
      });
      const sixteen = namedFamilies(16);
      const seventeen = namedFamilies(17);
      expect(exactFamilySelection([], [])).toBe(true);
      expect(
        exactFamilySelection(
          [{ family: DownloadsFamily }, { family: "transcript" }],
          [DownloadsFamily, DownloadsFamily]
        )
      ).toBe(false);
      expect(
        exactFamilySelection(
          Arr.map(sixteen, (family) => ({ family })),
          sixteen
        )
      ).toBe(true);
      expect(
        exactFamilySelection(
          Arr.map(seventeen, (family) => ({ family })),
          seventeen
        )
      ).toBe(false);
      expect(
        exactFamilySelection([CaptureCardFamily, CaptureMermaidFamily])([
          { family: CaptureCardFamily },
          { family: CaptureMermaidFamily },
        ])
      ).toBe(true);
      expect(
        exactFamilySelection([DownloadsFamily, DownloadsFamily])([
          { family: DownloadsFamily },
          { family: "transcript" },
        ])
      ).toBe(false);
      expect(
        exactFamilySelection(
          [{ family: CaptureCardFamily }, { family: CaptureMermaidFamily }, { family: DownloadsFamily }],
          CaptureReadyFamilies
        )
      ).toBe(false);
      expect(
        exactFamilySelection([{ family: CaptureMermaidFamily }, { family: CaptureCardFamily }], CaptureReadyFamilies)
      ).toBe(true);
      expect(exactFamilySelection([{ family: "Downloads" }], [DownloadsFamily])).toBe(false);
      const emptyReady = yield* guarded(owner.requireExactFamilies([], CaptureReadyFamilies), application);
      registrationClosed(emptyReady);
      expect(prefixes).toBe(0);
      let suspended = false;
      let duringInstalling = false;
      let duringPrefixes = -1;
      let duringFamily: Exit.Exit<unknown, unknown> | undefined;
      let duringActive: Exit.Exit<unknown, unknown> | undefined;
      const installingToken = { ...identity, family: DownloadsFamily, serial: 1 };
      const downloads = yield* owner.acquire(
        DownloadsFamily,
        () => {
          suspended = owner.installing(DownloadsFamily);
          duringInstalling = owner.installing(DownloadsFamily);
          duringFamily = managed.runSync(guarded(owner.requireFamily(installingToken, DownloadsFamily), application));
          duringActive = managed.runSync(guarded(owner.requireActive(installingToken), application));
          duringPrefixes = prefixes;
        },
        () => ({ value: 1, bytes: 1 })
      );
      expect(suspended).toBe(true);
      expect(duringInstalling).toBe(true);
      expect(duringPrefixes).toBe(0);
      if (duringFamily === undefined || duringActive === undefined)
        return yield* Effect.die("install did not read the guards");
      registrationClosed(duringFamily);
      registrationClosed(duringActive);
      expect(downloads.token).toEqual(installingToken);
      expect(owner.installing(DownloadsFamily)).toBe(false);
      const admitted = yield* guarded(owner.requireFamily(downloads.token, DownloadsFamily), application);
      expect(Exit.isSuccess(admitted)).toBe(true);
      expect(prefixes).toBe(1);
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
      expect(prefixes).toBe(1);
      registrationClosed(unrelated);
      registrationClosed(duplicate);
      registrationClosed(missing);
      registrationClosed(foreign);
      registrationClosed(stale);
      const ready = yield* owner.requireExactFamilies([card.token, mermaid.token], CaptureReadyFamilies).pipe(
        Effect.asVoid,
        Effect.tap(() => application)
      );
      expect(ready).toBeUndefined();
      expect(prefixes).toBe(2);
      const extraToken = yield* guarded(
        owner.requireExactFamilies([card.token, mermaid.token, downloads.token], CaptureReadyFamilies),
        application
      );
      registrationClosed(extraToken);
      expect(prefixes).toBe(2);
      const foreignPair = yield* guarded(
        owner.requireExactFamilies([{ ...card.token, client: "other" }, mermaid.token], CaptureReadyFamilies),
        application
      );
      const stalePair = yield* guarded(
        owner.requireExactFamilies([{ ...card.token, generation: 0 }, mermaid.token], CaptureReadyFamilies),
        application
      );
      expect(prefixes).toBe(2);
      registrationClosed(foreignPair);
      registrationClosed(stalePair);
      yield* card.close;
      const closedPair = yield* guarded(
        owner.requireExactFamilies([card.token, mermaid.token], CaptureReadyFamilies),
        application
      );
      registrationClosed(closedPair);
      const replacement = yield* owner.acquire(
        DownloadsFamily,
        () => {},
        () => ({ value: 2, bytes: 1 })
      );
      const replaced = yield* guarded(owner.requireFamily(downloads.token, DownloadsFamily), application);
      registrationClosed(replaced);
      yield* replacement.close;
      const closed = yield* guarded(owner.requireFamily(replacement.token, DownloadsFamily), application);
      registrationClosed(closed);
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
      const managed = yield* runtime;
      const endedFiber = managed.runFork(
        gate.awaitCuts([{ token: cut.token, epoch: cut.epoch, through: cut.through + 1 }])
      );
      if (endedFiber.pollUnsafe() === undefined) {
        yield* Effect.callback<void>((resume) => {
          setImmediate(() => {
            resume(Effect.void);
          });
        });
      }
      const ended = endedFiber.pollUnsafe();
      expect(ended !== undefined && Exit.isFailure(ended)).toBe(true);
      if (ended !== undefined && Exit.isFailure(ended)) {
        const error = Cause.squash(ended.cause);
        expect(S.is(DeliveryError)(error) && error.reason === "DeliveryLost").toBe(true);
      }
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

it.effect("private atom helper keeps one atom per call and production close settles before dispose", () =>
  Effect.scoped(
    Effect.gen(function* () {
      const registry = Registry.make();
      let mounts = 0;
      const counted: Registry.AtomRegistry = new Proxy(registry, {
        get: (target, key) => {
          if (key === "mount")
            return <A>(atom: Atom.Atom<A>) => {
              mounts++;
              return target.mount(atom);
            };
          const value: unknown = Reflect.get(target, key, target);
          return typeof value === "function" ? value.bind(target) : value;
        },
      });
      const release = yield* Deferred.make<void>();
      let makes = 0;
      const seen: Array<{ readonly make: number; readonly input: string }> = [];
      const atoms: Array<Atom.Atom<unknown>> = [];
      const make = () => {
        const makeId = ++makes;
        const atom = Atom.fn((input: string) =>
          Effect.gen(function* () {
            seen.push({ make: makeId, input });
            yield* Deferred.await(release);
            return input;
          })
        );
        atoms.push(atom);
        return atom;
      };
      const firstFiber = yield* invokePrivateAtom({ registry: counted, make, input: "A" }).pipe(Effect.forkScoped);
      const secondFiber = yield* invokePrivateAtom({ registry: counted, make, input: "B" }).pipe(Effect.forkScoped);
      yield* Effect.yieldNow;
      expect(makes).toBe(2);
      expect(mounts).toBe(2);
      for (const atom of atoms) expect(registry.getNodes().has(atom)).toBe(true);
      expect(seen).toContainEqual({ make: 1, input: "A" });
      expect(seen).toContainEqual({ make: 2, input: "B" });
      yield* Deferred.succeed(release, undefined);
      const firstResult = yield* Fiber.join(firstFiber);
      const secondResult = yield* Fiber.join(secondFiber);
      expect(firstResult).toBe("A");
      expect(secondResult).toBe("B");
      yield* Effect.callback<void>((resume) => {
        setImmediate(() => {
          resume(Effect.void);
        });
      });
      for (const atom of atoms) expect(registry.getNodes().has(atom)).toBe(false);
      const managed = yield* runtime;
      const invocation = makeInvocationOwner({ runtime: managed });
      const departed: Array<Exit.Exit<unknown, DeliveryError>> = [];
      const closeOrder: Array<string> = [];
      invocation.invoke({
        effect: Effect.never,
        settle: (exit) => {
          closeOrder.push("settle");
          departed.push(exit);
        },
      });
      invocation.close(() => {
        closeOrder.push("dispose");
        expect(closeOrder).toEqual(["settle", "dispose"]);
      });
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
