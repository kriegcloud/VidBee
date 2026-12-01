import { Buffer } from "node:buffer";
import { expect, it } from "@effect/vitest";
import * as A from "effect/Array";
import * as Cause from "effect/Cause";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as S from "effect/Schema";
import { DifferentialKit, differentialKitLayer, InputVector, snapshot, TraceItem } from "../src/index.js";
import type { Observations } from "../src/index.js";

const production = {
  tag: "production-reachable",
  reason: "The persisted request is read without runtime validation.",
} as const;
const exotic = { tag: "exotic-only", reason: "Only the fixture installs a custom Promise boundary." } as const;
const vector = InputVector.make({ id: "case", input: undefined, ...production });

it.layer(differentialKitLayer)((it) => {
  it.effect(
    "matrix changes only the selected property of a null-prototype record",
    Effect.fnUntraced(function* () {
      const kit = yield* DifferentialKit;
      const hidden = Symbol("hidden");
      const input = { label: "live" };
      Object.setPrototypeOf(input, null);
      Object.defineProperty(input, hidden, { value: 7 });
      const cases = kit.matrix({ kind: "string", valid: input, path: ["label"], classify: () => production });
      for (const id of ["omitted-key", "explicit-undefined"]) {
        const candidate = A.findFirst(cases, (row) => row.id === id);
        if (candidate._tag !== "Some" || typeof candidate.value.input !== "object" || candidate.value.input === null) {
          throw new Error("Missing matrix candidate");
        }
        const output = candidate.value.input;
        expect(Object.getPrototypeOf(output)).toBeNull();
        expect(Object.getOwnPropertyDescriptor(output, hidden)).toEqual(Object.getOwnPropertyDescriptor(input, hidden));
        expect(Object.getOwnPropertyDescriptor(output, "label") !== undefined).toBe(id === "explicit-undefined");
      }
    })
  );

  it.effect(
    "compares sibling aliases and cycles with independent reference numbering",
    Effect.fnUntraced(function* () {
      const kit = yield* DifferentialKit;
      const create = (shared: boolean) => {
        const child = { n: 1 };
        const graph = { a: child, b: shared ? child : { n: 1 }, cycle: {} };
        graph.cycle = graph;
        return graph;
      };
      const base = yield* kit.observe({ invoke: () => create(true) });
      const equivalent = yield* kit.observe({ invoke: () => create(true) });
      const split = yield* kit.observe({ invoke: () => create(false) });
      expect(kit.compare([{ vector, base, head: equivalent }]).productionReachable).toBe(0);
      expect(kit.compare([{ vector, base, head: split }]).differences).toMatchObject([{ field: "value" }]);
    })
  );

  it("requires a projection for custom array prototypes", () => {
    class CustomArray extends Array<number> {}
    expect(snapshot([1, 2])[0]).toBe("array");
    expect(() => snapshot(new CustomArray(1, 2))).toThrow(TypeError);
  });

  it("requires projections for custom Date, collection and byte view prototypes", () => {
    class CustomDate extends Date {}
    class CustomSet extends Set<number> {}
    class CustomBytes extends Uint8Array {}
    for (const value of [new CustomDate(0), new CustomSet([1]), new CustomBytes([1])]) {
      expect(() => snapshot(value)).toThrow(TypeError);
    }
    const signed = Int8Array.of(1);
    const unsigned = Uint8Array.of(1);
    for (const value of [signed, unsigned]) {
      Object.defineProperty(value, Symbol.toStringTag, { value: "same tag" });
    }
    expect(snapshot(signed)).not.toEqual(snapshot(unsigned));
  });

  it.effect(
    "generates the one-field matrix with evidence and distinct own-undefined and omission",
    Effect.fnUntraced(function* () {
      const kit = yield* DifferentialKit;
      const valid = { payload: { label: "live", stable: true }, untouched: "same" };
      const cases = kit.matrix({
        kind: "string",
        valid,
        path: ["payload", "label"],
        boundaryLengths: [1, 4, 5],
        classify: (id) => (id === "nan" ? exotic : production),
      });
      expect(A.map(cases, ({ id }) => id)).toEqual([
        "valid",
        "null",
        "explicit-undefined",
        "omitted-key",
        "wrong-number",
        "wrong-boolean",
        "empty-string",
        "empty-array",
        "empty-object",
        "nan",
        "positive-infinity",
        "negative-infinity",
        "negative-zero",
        "array",
        "nested",
        "string-length-1",
        "array-length-1",
        "string-length-4",
        "array-length-4",
        "string-length-5",
        "array-length-5",
      ]);
      expect(cases[2]?.input).toStrictEqual({ payload: { label: undefined, stable: true }, untouched: "same" });
      expect(cases[3]?.input).toStrictEqual({ payload: { stable: true }, untouched: "same" });
      expect(cases[9]).toMatchObject({ ...exotic, input: { payload: { label: Number.NaN } } });
      expect(cases[12]).toMatchObject({ input: { payload: { label: -0 } } });
      expect(cases[18]).toMatchObject({ input: { payload: { label: ["x", "x", "x", "x"] } } });
      expect(valid.payload.label).toBe("live");
    })
  );

  it.effect(
    "ports the I4a lossless output control and finds shape, ordering, event and log plants",
    Effect.fnUntraced(function* () {
      const kit = yield* DifferentialKit;
      const values: Array<unknown> = new Array(2);
      values[1] = undefined;
      const original = {
        undefined,
        explicitNull: null,
        nan: Number.NaN,
        negativeZero: -0,
        bytes: Uint8Array.of(0, 128, 255),
        values,
      };
      const base = yield* kit.observe({
        invoke: ({ emit, log }) => {
          emit("opened", 1);
          log("warn", "opening");
          return original;
        },
      });
      const identical = yield* kit.observe({
        invoke: ({ emit, log }) => {
          emit("opened", 1);
          log("warn", "opening");
          const second: Array<unknown> = new Array(2);
          second[1] = undefined;
          return { ...original, bytes: Uint8Array.of(0, 128, 255), values: second };
        },
      });
      expect(kit.compare([{ vector, base, head: identical }])).toEqual({
        productionReachable: 0,
        exoticOnly: 0,
        differences: [],
      });

      const omitAndReorder = yield* kit.observe({
        invoke: ({ emit, log }) => {
          log("info", "opening");
          emit("opened", 1);
          return {
            explicitNull: null,
            nan: Number.NaN,
            negativeZero: 0,
            bytes: original.bytes,
            values: [undefined, undefined],
          };
        },
      });
      const onlyKeyOrder = yield* kit.observe({
        invoke: ({ emit, log }) => {
          emit("opened", 1);
          log("warn", "opening");
          const { explicitNull, ...rest } = original;
          return { explicitNull, ...rest };
        },
      });
      const comparison = kit.compare([
        { vector, base, head: omitAndReorder },
        { vector: InputVector.make({ ...vector, ...exotic }), base, head: onlyKeyOrder },
      ]);
      expect(A.map(comparison.differences, ({ field, vector: { tag, reason } }) => [field, tag, reason])).toEqual([
        ["trace", production.tag, production.reason],
        ["value", production.tag, production.reason],
        ["value", exotic.tag, exotic.reason],
      ]);
      expect(comparison).toMatchObject({ productionReachable: 2, exoticOnly: 1 });

      const present = yield* kit.observe({ invoke: () => ({ key: undefined }) });
      const omitted = yield* kit.observe({ invoke: () => ({}) });
      expect(kit.compare([{ vector, base: present, head: omitted }]).differences).toMatchObject([{ field: "value" }]);
    })
  );

  it.effect(
    "preserves Date brands, timestamps, and visible property descriptors",
    Effect.fnUntraced(function* () {
      const kit = yield* DifferentialKit;
      const date = yield* kit.observe({ invoke: () => DateTime.toDateUtc(DateTime.makeUnsafe(0)) });
      expect(date.settlement).toMatchObject({ kind: "returned", value: ["date", 0, []] });
      const differentDate = yield* kit.observe({ invoke: () => DateTime.toDateUtc(DateTime.makeUnsafe(1)) });
      const plain = yield* kit.observe({ invoke: () => ({}) });
      const noPrototype = yield* kit.observe({ invoke: () => Object.create(null) });
      const visible = yield* kit.observe({ invoke: () => ({ key: 1 }) });
      const hidden = yield* kit.observe({
        invoke: () => Object.defineProperty({ key: 1 }, "key", { enumerable: false }),
      });
      for (const [base, head] of [
        [date, plain],
        [date, differentDate],
        [plain, noPrototype],
        [visible, hidden],
      ] as const) {
        expect(kit.compare([{ vector, base, head }]).differences).toMatchObject([{ field: "value" }]);
      }
    })
  );

  it.effect(
    "encodes the original trace kinds through LiteralKit",
    Effect.fnUntraced(function* () {
      const kind = TraceItem.fields.kind;
      expect(kind).toHaveProperty("Enum", { event: "event", log: "log", settlement: "settlement" });
      for (const value of ["event", "log", "settlement"] as const) {
        const encoded = yield* S.encodeEffect(kind)(value);
        expect(encoded).toBe(value);
      }
    })
  );

  it.effect(
    "distinguishes configurable and writable property descriptors independently",
    Effect.fnUntraced(function* () {
      const kit = yield* DifferentialKit;
      const base = yield* kit.observe({ invoke: () => ({ key: 1 }) });
      for (const flags of [{ configurable: false }, { writable: false }]) {
        const head = yield* kit.observe({ invoke: () => Object.defineProperty({ key: 1 }, "key", flags) });
        expect(kit.compare([{ vector, base, head }]).differences).toMatchObject([{ field: "value" }]);
      }
    })
  );

  it.effect(
    "requires a projection for opaque functions",
    Effect.fnUntraced(function* () {
      const kit = yield* DifferentialKit;
      const result = yield* Effect.exit(kit.observe({ invoke: () => () => 1 }));
      expect(Exit.isFailure(result) && result.cause.toString()).toContain("Project opaque functions");
    })
  );

  it.effect(
    "distinguishes Buffer from otherwise identical Uint8Array bytes",
    Effect.fnUntraced(function* () {
      const kit = yield* DifferentialKit;
      const base = yield* kit.observe({ invoke: () => Buffer.from([65]) });
      const head = yield* kit.observe({ invoke: () => Uint8Array.of(65) });
      expect(kit.compare([{ vector, base, head }]).differences).toMatchObject([{ field: "value" }]);
    })
  );

  it.effect(
    "requires a projection for custom classes and accessors, including traced values",
    Effect.fnUntraced(function* () {
      const kit = yield* DifferentialKit;
      class OpaqueValue {
        readonly value = 1;
      }
      const result = yield* Effect.exit(kit.observe({ invoke: () => new OpaqueValue() }));
      const traced = yield* Effect.exit(
        kit.observe({
          invoke: ({ emit }) =>
            emit("hidden", {
              get key() {
                return 1;
              },
            }),
        })
      );
      for (const exit of [result, traced]) {
        expect(Exit.isFailure(exit) && exit.cause.toString()).toContain("Project opaque");
      }
    })
  );

  it.effect(
    "detects same-message replacement, wrapping, cause and loss of injected reference",
    Effect.fnUntraced(function* () {
      const kit = yield* DifferentialKit;
      const source = new TypeError("original", { cause: { code: "driver" } });
      const capture = (error: unknown, identities = {}) =>
        kit.observe({
          invoke: () => {
            throw error;
          },
          identities,
        });
      const base = yield* capture(source);
      const same = yield* capture(source);
      expect(kit.compare([{ vector, base, head: same }]).differences).toEqual([]);
      const replacement = yield* capture(new TypeError("original", { cause: { code: "driver" } }));
      expect(A.map(kit.compare([{ vector, base, head: replacement }]).differences, ({ field }) => field)).toEqual([
        "failure.identity",
      ]);
      const wrapper = yield* capture(new Error("wrapped", { cause: source }));
      expect(A.map(kit.compare([{ vector, base, head: wrapper }]).differences, ({ field }) => field)).toEqual([
        "failure.class",
        "failure.message",
        "failure.cause",
        "failure.value",
        "failure.identity",
      ]);
      const separateFake = new TypeError("original", { cause: { code: "driver" } });
      const basedOnFake = yield* capture(source, { injected: source });
      const matchedFake = yield* capture(separateFake, { injected: separateFake });
      const lostFake = yield* capture(replacement, { injected: separateFake });
      expect(kit.compare([{ vector, base: basedOnFake, head: matchedFake }]).differences).toEqual([]);
      expect(
        A.some(
          kit.compare([{ vector, base: basedOnFake, head: lostFake }]).differences,
          ({ field }) => field === "failure.identity"
        )
      ).toBe(true);
    })
  );

  it.effect(
    "detects a rejection moved one microtask later relative to publication",
    Effect.fnUntraced(function* () {
      const kit = yield* DifferentialKit;
      const failure = new Error("late");
      const events = ({ emit }: Observations) => {
        emit("invoke");
        queueMicrotask(() => emit("publication"));
      };
      const base = yield* kit.observe({
        invoke: (trace) => {
          events(trace);
          return Promise.reject(failure);
        },
      });
      const late = yield* kit.observe({
        invoke: (trace) => {
          events(trace);
          return Promise.resolve().then(() => {
            throw failure;
          });
        },
      });
      expect(base.trace).toMatchObject([
        { name: "invoke", turn: 0 },
        { name: "publication", turn: 1 },
        { name: "rejected", turn: 1 },
      ]);
      expect(late.settlement).toMatchObject({ turn: 2, failure: { raw: failure } });
      expect(A.map(kit.compare([{ vector, base, head: late }]).differences, ({ field }) => field)).toEqual([
        "settlement.turn",
        "trace",
      ]);

      const swapped = yield* kit.observe({
        invoke: ({ emit }) => {
          emit("invoke");
          queueMicrotask(() => queueMicrotask(() => emit("publication")));
          return Promise.reject(failure);
        },
      });
      expect(swapped.settlement.turn).toBe(1);
      expect(swapped.trace).toMatchObject([{ name: "invoke" }, { name: "rejected" }]);
      expect(kit.compare([{ vector, base, head: swapped }]).differences).toMatchObject([{ field: "trace" }]);
    })
  );

  it.effect(
    "captures R3 Promise subclasses, receiver-sensitive thenables and own then",
    Effect.fnUntraced(function* () {
      const kit = yield* DifferentialKit;
      class CuePromise<T> extends Promise<T> {}
      const native = yield* kit.observe({ invoke: () => Promise.resolve("payload") });
      const subclass = yield* kit.observe({ invoke: () => CuePromise.resolve("payload") });
      expect(native.settlement).toMatchObject({ kind: "resolved", turn: 1 });
      expect(subclass.settlement).toMatchObject({ kind: "resolved", turn: 3 });
      expect(
        kit.compare([{ vector: InputVector.make({ ...vector, ...exotic }), base: subclass, head: native }]).exoticOnly
      ).toBeGreaterThan(0);

      const thenable = ({ emit }: Observations) => ({
        payload: "payload",
        then(resolve: (value: string) => void) {
          emit("then");
          resolve(this.payload);
        },
      });
      const adopted = yield* kit.observe({ invoke: thenable });
      const premature = yield* kit.observe({
        invoke: (trace) => {
          const object = thenable(trace);
          object.then(() => undefined);
          return Promise.resolve(object.payload);
        },
      });
      expect(adopted.trace).toMatchObject([
        { name: "then", turn: 1 },
        { name: "resolved", turn: 2 },
      ]);
      expect(premature.trace).toMatchObject([
        { name: "then", turn: 0 },
        { name: "resolved", turn: 1 },
      ]);
      expect(kit.compare([{ vector, base: adopted, head: premature }]).productionReachable).toBeGreaterThan(0);

      const rejection = new Error("own-then");
      const boundary = (trace: Observations) => {
        const promise = Promise.resolve("payload");
        const ownThen = () => {
          trace.emit("own.then");
          throw rejection;
        };
        return { promise: Object.defineProperty(promise, "then", { value: ownThen }), ownThen };
      };
      const ownResult = yield* Effect.result(kit.observe({ invoke: (trace) => boundary(trace).promise }));
      expect(ownResult._tag).toBe("Success");
      const own = yield* Effect.fromResult(ownResult);
      const direct = yield* kit.observe({ invoke: (trace) => boundary(trace).ownThen() });
      expect(own.trace).toMatchObject([{ name: "resolved", turn: 1 }]);
      expect(direct.settlement).toMatchObject({ kind: "thrown", failure: { raw: rejection } });
      expect(
        kit.compare([{ vector: InputVector.make({ ...vector, ...exotic }), base: own, head: direct }]).exoticOnly
      ).toBeGreaterThan(0);
    })
  );

  it.effect(
    "records publication beyond settlement when asked to continue the trace",
    Effect.fnUntraced(function* () {
      const kit = yield* DifferentialKit;
      const observed = yield* kit.observe({
        afterSettlementTurns: 2,
        invoke: ({ emit }) => {
          queueMicrotask(() => queueMicrotask(() => emit("publication")));
          return Promise.resolve("receipt");
        },
      });
      expect(observed.trace).toMatchObject([
        { name: "resolved", turn: 1 },
        { name: "publication", turn: 2 },
      ]);
    })
  );

  it.effect(
    "fails bounded observation of a deferred thenable that never settles",
    Effect.fnUntraced(function* () {
      const kit = yield* DifferentialKit;
      const result = yield* Effect.exit(kit.observe({ invoke: () => ({ then: () => undefined }), maxTurns: 3 }));
      expect(Exit.isFailure(result)).toBe(true);
      if (Exit.isFailure(result)) {
        expect(Cause.findErrorOption(result.cause)).toMatchObject({
          value: { detail: "Invocation did not settle within 3 microtask turns" },
        });
      }
    })
  );
});
