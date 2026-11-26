import vm from "node:vm";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { expect, it } from "@effect/vitest";
import * as Cause from "effect/Cause";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as HashMap from "effect/HashMap";
import * as O from "effect/Option";
import * as ChildProcess from "effect/process/ChildProcess";
import { ChildProcessSpawner } from "effect/process/ChildProcessSpawner";
import { transformSync } from "esbuild";
import { makeIpcCoalescer, makeScopedIpcCoalescer } from "../src/main/lib/IpcCoalescer.layer.js";
import { IpcCoalescerTimers } from "../src/main/lib/IpcCoalescer.service.js";
import type { IpcCoalescer } from "../src/main/lib/IpcCoalescer.service.js";

interface LegacyOwner {
  clear(key: string): void;
  dispose(): void;
  flush(key: string): void;
  push(key: string, value: string | undefined): void;
}
interface LegacyModule {
  createKeyedCoalescer(options: {
    intervalMs: number;
    merge(pending: string | undefined, next: string | undefined): string | undefined;
    emit(key: string, value: string | undefined): void;
  }): LegacyOwner;
}

const scenario = Effect.fnUntraced(function* (append: boolean, reentrant: boolean) {
  const spawner = yield* ChildProcessSpawner;
  const source = yield* spawner.string(
    ChildProcess.make("git", ["show", "1427e7aa:apps/desktop/src/main/lib/ipc-coalescer.ts"])
  );
  const baseTrace: unknown[] = [];
  const portTrace: unknown[] = [];
  let baseTimers = HashMap.empty<number, () => void>();
  let portTimers = HashMap.empty<number, Effect.Effect<void>>();
  let baseSerial = 0;
  let portSerial = 0;
  const baseModule: { exports: LegacyModule } = {
    exports: {
      createKeyedCoalescer: () => {
        throw new Error("Base export missing");
      },
    },
  };
  vm.runInNewContext(transformSync(source, { loader: "ts", format: "cjs" }).code, {
    module: baseModule,
    exports: baseModule.exports,
    setTimeout: (action: () => void, ms: number) => {
      const id = ++baseSerial;
      baseTimers = HashMap.set(baseTimers, id, action);
      baseTrace.push(["timer", id, ms]);
      return id;
    },
    clearTimeout: (id: number) => {
      baseTrace.push(["cancel", id]);
      baseTimers = HashMap.remove(baseTimers, id);
    },
  });
  const timers = IpcCoalescerTimers.of({
    after: Effect.fn("IpcCoalescerTimers.after")((ms, action) =>
      Effect.sync(() => {
        const id = ++portSerial;
        portTimers = HashMap.set(portTimers, id, action);
        portTrace.push(["timer", id, ms]);
        return Effect.sync(() => {
          portTrace.push(["cancel", id]);
          portTimers = HashMap.remove(portTimers, id);
        });
      })
    ),
  });
  const mergeError = new Error("merge failed");
  const emitError = new Error("emit failed");
  const merge = (pending: string | undefined, next: string | undefined) => {
    if (next === "fail") throw mergeError;
    return append ? (pending ?? "") + (next ?? "") : next;
  };
  let baseReentered = false;
  let portReentered = false;
  const base = baseModule.exports.createKeyedCoalescer({
    intervalMs: 200,
    merge,
    emit: (key, value) => {
      baseTrace.push(["emit", key, value]);
      if (key === "emit-failure") throw emitError;
      if (reentrant && !baseReentered) {
        baseReentered = true;
        base.push(key, "recursive");
        base.push("other", "other");
      }
    },
  });
  const port: IpcCoalescer<string | undefined> = yield* makeIpcCoalescer({
    intervalMs: 200,
    merge,
    emit: Effect.fnUntraced(function* (key, value) {
      portTrace.push(["emit", key, value]);
      if (key === "emit-failure") return yield* Effect.die(emitError);
      if (reentrant && !portReentered) {
        portReentered = true;
        yield* port.push(key, "recursive");
        yield* port.push("other", "other");
      }
    }),
  }).pipe(Effect.provideService(IpcCoalescerTimers, timers));
  const compare = () => expect(portTrace).toEqual(baseTrace);
  for (const [key, value] of [
    ["a", "one"],
    ["a", "two"],
    ["b", "three"],
  ]) {
    if (key === undefined) throw new Error("Malformed scenario");
    base.push(key, value);
    yield* port.push(key, value);
    compare();
  }
  base.flush("a");
  yield* port.flush("a");
  compare();
  base.clear("b");
  yield* port.clear("b");
  compare();
  // A timer removes its own registration before invoking the callback.
  for (let id = 1; id <= baseSerial; id += 1) {
    const baseAction = HashMap.get(baseTimers, id);
    const portAction = HashMap.get(portTimers, id);
    expect(O.isSome(portAction)).toBe(O.isSome(baseAction));
    if (O.isSome(baseAction) && O.isSome(portAction)) {
      baseTimers = HashMap.remove(baseTimers, id);
      portTimers = HashMap.remove(portTimers, id);
      baseAction.value();
      yield* portAction.value;
      compare();
    }
  }
  base.push("undefined", undefined);
  yield* port.push("undefined", undefined);
  base.flush("undefined");
  yield* port.flush("undefined");
  compare();
  base.flush("missing");
  yield* port.flush("missing");
  base.flush("undefined");
  yield* port.flush("undefined");
  compare();
  expect(() => base.push("failed-merge", "fail")).toThrow(mergeError);
  const mergeExit = yield* Effect.exit(port.push("failed-merge", "fail"));
  expect(Exit.isFailure(mergeExit)).toBe(true);
  if (Exit.isFailure(mergeExit)) expect(Cause.squash(mergeExit.cause)).toBe(mergeError);
  compare();
  base.push("emit-failure", "pending");
  yield* port.push("emit-failure", "pending");
  expect(() => base.flush("emit-failure")).toThrow(emitError);
  const emitExit = yield* Effect.exit(port.flush("emit-failure"));
  expect(Exit.isFailure(emitExit)).toBe(true);
  if (Exit.isFailure(emitExit)) expect(Cause.squash(emitExit.cause)).toBe(emitError);
  compare();
  base.flush("emit-failure");
  yield* port.flush("emit-failure");
  compare();
  base.push("discard-two", "other");
  yield* port.push("discard-two", "other");
  base.push("discard", "pending");
  yield* port.push("discard", "pending");
  base.dispose();
  yield* port.dispose;
  compare();
  base.flush("discard");
  yield* port.flush("discard");
  compare();
  expect(HashMap.size(portTimers)).toBe(HashMap.size(baseTimers));
});

it.layer(NodeServices.layer)((it) => {
  for (const append of [false, true]) {
    for (const reentrant of [false, true]) {
      it.effect(
        `matches base timers, ordered emissions, reentry and disposal: append=${append}, reentrant=${reentrant}`,
        () => scenario(append, reentrant)
      );
    }
  }
});

for (const interrupted of [false, true]) {
  it.effect(`scoped owner cancels without publishing on release: interrupted=${interrupted}`, () =>
    Effect.gen(function* () {
      const trace: unknown[] = [];
      const scoped = Effect.scoped(
        Effect.gen(function* () {
          const owner = yield* makeScopedIpcCoalescer({
            intervalMs: 250,
            merge: (_pending: number | undefined, next: number) => next,
            emit: (key, value) =>
              Effect.sync(() => {
                trace.push(["emit", key, value]);
              }),
          });
          yield* owner.push("first", 1);
          yield* owner.push("first", 2);
          yield* owner.push("second", 3);
          if (interrupted) return yield* Effect.interrupt;
        })
      ).pipe(
        Effect.provideService(IpcCoalescerTimers, {
          after: (ms, _action) =>
            Effect.sync(() => {
              trace.push(["schedule", ms]);
              return Effect.sync(() => {
                trace.push(["cancel", ms]);
              });
            }),
        })
      );
      const exit = yield* Effect.exit(scoped);
      expect(Exit.isFailure(exit)).toBe(interrupted);
      if (Exit.isFailure(exit)) expect(Cause.hasInterrupts(exit.cause)).toBe(true);
      expect(trace).toEqual([
        ["schedule", 250],
        ["schedule", 250],
        ["cancel", 250],
        ["cancel", 250],
      ]);
    })
  );
}
