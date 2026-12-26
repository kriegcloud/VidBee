import { $DesktopId } from "@vidbee/identity/packages";
import * as A from "effect/Array";
import * as Effect from "effect/Effect";
import * as O from "effect/Option";
import * as P from "effect/Predicate";
import * as R from "effect/Record";
import * as References from "effect/References";
import * as Result from "effect/Result";
import * as S from "effect/Schema";
import * as Getter from "effect/SchemaGetter";
import * as Issue from "effect/SchemaIssue";
import * as Parser from "effect/SchemaParser";
import * as Tracer from "effect/Tracer";
import { RendererTraceSelection } from "../../../shared/RendererTracePolicy.service.js";
import { failure } from "./DocumentDelivery.errors.js";
import type { RendererTracePolicy } from "../../../shared/RendererTracePolicy.model.js";
import type { DeliveryError } from "./DocumentDelivery.errors.js";

const $TransportId = $DesktopId.create("renderer/src/transport/RpcObservation.model");

/**
 * Decoded representation validated by {@link WireValue}; use the runtime codec at untrusted boundaries before passing values to typed consumers.
 *
 * @category type-level
 * @since 0.0.0
 */
export type WireValue =
  | { readonly t: "u" }
  | { readonly t: "null" }
  | { readonly t: "s"; readonly v: string }
  | { readonly t: "b"; readonly v: boolean }
  | { readonly t: "n"; readonly v: string }
  | { readonly t: "i"; readonly v: string }
  | { readonly t: "a"; readonly v: ReadonlyArray<WireValue> }
  | { readonly t: "o"; readonly v: ReadonlyArray<readonly [string, WireValue]> };
/**
 * Validates the recursive tagged observation tree used to preserve native JavaScript observations across JSON, including undefined, exceptional numbers and ordered object keys.
 *
 * **Details**
 *
 * The example handles a non-JSON value at the boundary; decoding fails before a capability handler receives a value.
 *
 * **Example** (Handle invalid boundary input)
 *
 * ```ts
 * import { WireValue } from "./RpcObservation.model.js"
 * import * as S from "effect/Schema"
 * import * as Result from "effect/Result"
 * export const decoded = S.decodeUnknownResult(WireValue)(Symbol("not-wire-data"));
 * Result.isFailure(decoded) // => true
 * ```
 *
 * @category utilities
 * @since 0.0.0
 */
export const WireValue: S.Codec<WireValue> = S.suspend(() =>
  S.Union([
    S.Struct({ t: S.Literal("u") }),
    S.Struct({ t: S.Literal("null") }),
    S.Struct({ t: S.Literal("s"), v: S.String }),
    S.Struct({ t: S.Literal("b"), v: S.Boolean }),
    S.Struct({ t: S.Literal("n"), v: S.String }),
    S.Struct({ t: S.Literal("i"), v: S.String }),
    S.Struct({ t: S.Literal("a"), v: S.Array(WireValue) }),
    S.Struct({ t: S.Literal("o"), v: S.Array(S.Tuple([S.String, WireValue])) }),
  ])
).pipe(
  $TransportId.annoteSchema("WireValue", { description: "Wire Value boundary in the desktop transport contract." })
);
const numericToken = (value: number) => (Object.is(value, -0) ? "-0" : value.toString());
// A 32-byte minimum per counted node bounds traversal by the existing 64-MiB
// observation ceiling. The former independent 65,536-node limit rejected a
// 440-KiB structured settings document; the byte account now also bounds nodes.
const observationBytes = 64 * 1024 * 1024;
const minimumNodeBytes = 32;
/**
 * Counts the nodes and the text of one observation against the depth and size that the wire form allows.
 *
 * **Example** (Count one short text)
 *
 * ```ts
 * import { makeObservationBudget } from "./RpcObservation.model.js"
 * export const fits = makeObservationBudget()(0, "hello".length * 6);
 * fits // => true
 * ```
 *
 * @category utilities
 * @since 0.0.0
 */
export const makeObservationBudget = () => {
  let nodes = 0;
  let bytes = 0;
  return (depth: number, textBytes = 32) => {
    nodes++;
    bytes += textBytes < minimumNodeBytes ? minimumNodeBytes : textBytes;
    return depth <= 64 && nodes <= observationBytes / minimumNodeBytes && bytes <= observationBytes;
  };
};
// The native tracer exports nothing. Without another tracer nobody can see a
// span per node, so the direct walks below replace the traced ones.
const nodesAreTraced = Effect.zipWith(
  Tracer.Tracer,
  References.TracerEnabled,
  (tracer, enabled) => enabled && tracer !== Tracer.nativeTracer
);
/** The same rules, order and failures as `packCore`, without an Effect per node. */
const packTree = (input: unknown): Result.Result<WireValue, DeliveryError> => {
  const budget = makeObservationBudget();
  const ancestors = A.empty<object>();
  let refusal = "";
  const refuse = (reason: string) => {
    refusal = reason;
    return undefined;
  };
  const visit = (value: unknown, depth: number): WireValue | undefined => {
    if (!budget(depth)) return refuse("ObservationCapacity");
    if (value === undefined) return { t: "u" };
    if (value === null) return { t: "null" };
    if (P.isString(value))
      return budget(depth, value.length * 6) ? { t: "s", v: value } : refuse("ObservationCapacity");
    if (P.isBoolean(value)) return { t: "b", v: value };
    if (P.isNumber(value)) return { t: "n", v: numericToken(value) };
    if (P.isBigInt(value)) return { t: "i", v: value.toString() };
    if (!P.isObjectOrArray(value) || ancestors.includes(value)) return refuse("UnsupportedObservation");
    ancestors.push(value);
    if (A.isArray(value)) {
      if (Reflect.ownKeys(value).length !== value.length + 1) return refuse("UnsupportedArrayProperties");
      const children: Array<unknown> = [];
      for (let i = 0; i < value.length; i++) {
        const descriptor = Reflect.getOwnPropertyDescriptor(value, i);
        if (descriptor === undefined || !("value" in descriptor) || descriptor.enumerable !== true)
          return refuse("UnsupportedArrayIndex");
        children.push(descriptor.value);
      }
      const items: Array<WireValue> = [];
      for (const child of children) {
        const item = visit(child, depth + 1);
        if (item === undefined) return undefined;
        items.push(item);
      }
      ancestors.pop();
      return { t: "a", v: items };
    }
    const prototype: unknown = Reflect.getPrototypeOf(value);
    if (prototype !== null && prototype !== Object.prototype) return refuse("UnsupportedPrototype");
    const entries: Array<readonly [string, WireValue]> = [];
    for (const key of Reflect.ownKeys(value)) {
      const descriptor = Reflect.getOwnPropertyDescriptor(value, key);
      if (!P.isString(key) || descriptor === undefined || !("value" in descriptor) || descriptor.enumerable !== true)
        return refuse("UnsupportedDescriptor");
      if (!budget(depth, key.length * 6)) return refuse("ObservationCapacity");
      const item = visit(descriptor.value, depth + 1);
      if (item === undefined) return undefined;
      entries.push([key, item]);
    }
    ancestors.pop();
    return { t: "o", v: entries };
  };
  const packed = visit(input, 0);
  return packed === undefined ? Result.fail(failure(refusal)) : Result.succeed(packed);
};
/**
 * Packs a native observation into bounded JSON-safe tags, preserving exceptional numbers, undefined and object key order; cycles and unsupported descriptors fail visibly.
 *
 * **Example** (Use pack with its owner)
 *
 * ```ts
 * import { pack } from "./RpcObservation.model.js"
 * import * as Effect from "effect/Effect"
 * export const packedTag = pack({ value: undefined, count: -0 }).pipe(Effect.map((wire) => wire.t));
 * // Running packedTag yields "o" for this ordered object observation.
 * ```
 *
 * @category utilities
 * @since 0.0.0
 */
const packCore = Effect.fnUntraced(function* (input: unknown) {
  const selection = yield* Effect.serviceOption(RendererTraceSelection);
  const tracePolicy = O.getOrElse(selection, (): RendererTracePolicy => "Foundation");
  const budget = makeObservationBudget();
  const visitCore = Effect.fnUntraced(function* (
    value: unknown,
    ancestors: ReadonlyArray<object>,
    depth: number
  ): Effect.fn.Return<WireValue, import("./DocumentDelivery.errors.ts").DeliveryError> {
    if (!budget(depth)) return yield* failure("ObservationCapacity");
    if (value === undefined) return { t: "u" };
    if (value === null) return { t: "null" };
    if (P.isString(value)) {
      if (!budget(depth, value.length * 6)) return yield* failure("ObservationCapacity");
      return { t: "s", v: value };
    }
    if (P.isBoolean(value)) return { t: "b", v: value };
    if (P.isNumber(value)) return { t: "n", v: numericToken(value) };
    if (P.isBigInt(value)) return { t: "i", v: value.toString() };
    if (!P.isObjectOrArray(value) || A.contains(ancestors, value)) return yield* failure("UnsupportedObservation");
    const next = A.append(ancestors, value);
    if (A.isArray(value)) {
      if (Reflect.ownKeys(value).length !== value.length + 1) return yield* failure("UnsupportedArrayProperties");
      for (let i = 0; i < value.length; i++) {
        const descriptor = Reflect.getOwnPropertyDescriptor(value, i.toString());
        if (descriptor === undefined || !("value" in descriptor) || descriptor.enumerable !== true)
          return yield* failure("UnsupportedArrayIndex");
      }
      return { t: "a", v: yield* Effect.forEach(value, (child) => visit(child, next, depth + 1), { concurrency: 1 }) };
    }
    const prototype: unknown = Reflect.getPrototypeOf(value);
    if (prototype !== null && prototype !== Object.prototype) return yield* failure("UnsupportedPrototype");
    const entries: Array<readonly [string, WireValue]> = [];
    for (const key of Reflect.ownKeys(value)) {
      const descriptor = Reflect.getOwnPropertyDescriptor(value, key);
      if (!P.isString(key) || descriptor === undefined || !("value" in descriptor) || descriptor.enumerable !== true)
        return yield* failure("UnsupportedDescriptor");
      if (!budget(depth, key.length * 6)) return yield* failure("ObservationCapacity");
      const child: unknown = descriptor.value;
      entries.push([key, yield* visit(child, next, depth + 1)]);
    }
    return { t: "o", v: entries };
  });
  const visitNamed = Effect.fn("RpcObservation.packNode")(visitCore);
  const visit = tracePolicy === "Foundation" ? visitNamed : visitCore;
  return yield* visit(input, [], 0);
});
const packNamed = Effect.fn("RpcObservation.pack")(packCore);
/** @since 0.0.0
 * Applies the locally captured tracing selection to observation packing.
 *
 * **Example** (Use the policy-selected packer)
 * ```ts
 * pack(undefined);
 * ```
 * @category codecs
 */
export const pack = Effect.fnUntraced(function* (input: unknown) {
  const selection = yield* Effect.serviceOption(RendererTraceSelection);
  const tracePolicy = O.getOrElse(selection, (): RendererTracePolicy => "Foundation");
  if (!(yield* nodesAreTraced)) return yield* Effect.fromResult(packTree(input));
  return yield* tracePolicy === "Foundation" ? packNamed(input) : packCore(input);
});
/** The same rules, order and failures as `unpackCore`, without an Effect per node. */
const unpackTree = (input: WireValue): Result.Result<unknown, DeliveryError> => {
  const budget = makeObservationBudget();
  let refusal: string | undefined;
  const refuse = (reason: string) => {
    refusal = reason;
  };
  const visit = (node: WireValue, depth: number): unknown => {
    if (!budget(depth)) return refuse("ObservationCapacity");
    if (node.t === "u") return undefined;
    if (node.t === "null") return null;
    if (node.t === "s") return budget(depth, node.v.length * 6) ? node.v : refuse("ObservationCapacity");
    if (node.t === "b") return node.v;
    if (node.t === "n") {
      const value = Number(node.v);
      return numericToken(value) === node.v ? value : refuse("NoncanonicalNumber");
    }
    if (node.t === "i") {
      const value = Result.getOrUndefined(Result.try(() => BigInt(node.v)));
      return value?.toString() === node.v ? value : refuse("NoncanonicalBigInt");
    }
    if (node.t === "a") {
      const items: Array<unknown> = [];
      for (const child of node.v) {
        items.push(visit(child, depth + 1));
        if (refusal !== undefined) return undefined;
      }
      return items;
    }
    // Own keys first: they show a duplicate, and a later write to an own
    // "__proto__" key does not reach the prototype.
    const target: Record<string, unknown> = {};
    for (const [key] of node.v) {
      if (R.has(target, key)) return refuse("DuplicateObservationKey");
      if (key === "__proto__")
        Reflect.defineProperty(target, key, { value: undefined, configurable: true, enumerable: true, writable: true });
      else target[key] = undefined;
    }
    for (const [key, child] of node.v) {
      if (!budget(depth, key.length * 6)) return refuse("ObservationCapacity");
      target[key] = visit(child, depth + 1);
      if (refusal !== undefined) return undefined;
    }
    return target;
  };
  const value = visit(input, 0);
  return refusal === undefined ? Result.succeed(value) : Result.fail(failure(refusal));
};
/**
 * Reconstructs a native observation from its bounded tagged tree without JSON normalization of undefined or exceptional numeric values.
 *
 * **Example** (Use unpack with its owner)
 *
 * ```ts
 * import { unpack } from "./RpcObservation.model.js"
 * export const decoded = unpack({ t: "u" });
 * // Running decoded yields undefined, rather than omitting the observation.
 * ```
 *
 * @category utilities
 * @since 0.0.0
 */
const unpackCore = Effect.fnUntraced(function* (input: WireValue) {
  const selection = yield* Effect.serviceOption(RendererTraceSelection);
  const tracePolicy = O.getOrElse(selection, (): RendererTracePolicy => "Foundation");
  const budget = makeObservationBudget();
  const visitCore = Effect.fnUntraced(function* (
    node: WireValue,
    depth: number
  ): Effect.fn.Return<unknown, import("./DocumentDelivery.errors.ts").DeliveryError> {
    if (!budget(depth)) return yield* failure("ObservationCapacity");
    if (node.t === "u") return undefined;
    if (node.t === "null") return null;
    if (node.t === "s") {
      if (!budget(depth, node.v.length * 6)) return yield* failure("ObservationCapacity");
      return node.v;
    }
    if (node.t === "b") return node.v;
    if (node.t === "n") {
      const value = Number(node.v);
      if (numericToken(value) !== node.v) return yield* failure("NoncanonicalNumber");
      return value;
    }
    if (node.t === "i") {
      const value = yield* Effect.try({ try: () => BigInt(node.v), catch: () => failure("NoncanonicalBigInt") });
      if (value.toString() !== node.v) return yield* failure("NoncanonicalBigInt");
      return value;
    }
    if (node.t === "a") return yield* Effect.forEach(node.v, (child) => visit(child, depth + 1), { concurrency: 1 });
    const keys = A.map(node.v, ([key]) => key);
    if (A.dedupe(keys).length !== keys.length) return yield* failure("DuplicateObservationKey");
    const entries = yield* Effect.forEach(
      node.v,
      (tracePolicy === "Foundation" ? Effect.fn("RpcObservation.entry") : Effect.fnUntraced)(function* ([key, child]) {
        if (!budget(depth, key.length * 6)) return yield* failure("ObservationCapacity");
        const value = yield* visit(child, depth + 1);
        const entry: readonly [string, unknown] = [key, value];
        return entry;
      }),
      { concurrency: 1 }
    );
    return R.fromEntries(entries);
  });
  const visitNamed = Effect.fn("RpcObservation.unpackNode")(visitCore);
  const visit = tracePolicy === "Foundation" ? visitNamed : visitCore;
  return yield* visit(input, 0);
});
const unpackNamed = Effect.fn("RpcObservation.unpack")(unpackCore);
/** @since 0.0.0
 * Applies the locally captured tracing selection to observation unpacking.
 *
 * **Example** (Use the policy-selected unpacker)
 * ```ts
 * unpack({ t: "u" });
 * ```
 * @category codecs
 */
export const unpack = Effect.fnUntraced(function* (input: WireValue) {
  const selection = yield* Effect.serviceOption(RendererTraceSelection);
  const tracePolicy = O.getOrElse(selection, (): RendererTracePolicy => "Foundation");
  if (!(yield* nodesAreTraced)) return yield* Effect.fromResult(unpackTree(input));
  return yield* tracePolicy === "Foundation" ? unpackNamed(input) : unpackCore(input);
});
// The same check as the `WireValue` union, as one walk. Deeper trees than
// `makeObservationBudget` allows are refused here already.
const isWireTree = (input: unknown, depth = 0): input is WireValue => {
  if (depth > 64 || !P.isObject(input)) return false;
  const { t: tag, v: value } = input;
  if (tag === "u" || tag === "null") return true;
  if (tag === "s" || tag === "n" || tag === "i") return P.isString(value);
  if (tag === "b") return P.isBoolean(value);
  if ((tag !== "a" && tag !== "o") || !A.isArray(value)) return false;
  for (const entry of value) {
    if (tag === "a") {
      if (!isWireTree(entry, depth + 1)) return false;
    } else if (!A.isArray(entry) || entry.length !== 2 || !P.isString(entry[0]) || !isWireTree(entry[1], depth + 1))
      return false;
  }
  return true;
};
const WireTree: S.Codec<WireValue> = S.declareConstructor<WireValue, WireValue>()(
  [WireValue],
  // A refused tree goes through the union, which words the error.
  ([wire]) =>
    (input, _ast, options) =>
      isWireTree(input) ? Effect.succeed(input) : Parser.decodeUnknownEffect(wire)(input, options),
  // A tree of tags is plain JSON, so the JSON codec needs no other form.
  { toCodecJson: () => undefined }
).pipe($TransportId.annoteSchema("WireTree", { description: "Wire Tree boundary in the desktop transport contract." }));
/**
 * Converts a bounded tagged observation tree to its native JavaScript value and back; packing rejects cycles, accessors and unsupported objects instead of silently normalizing them.
 *
 * **Details**
 *
 * The example handles a non-JSON value at the boundary; decoding fails before a capability handler receives a value.
 *
 * **Example** (Handle invalid boundary input)
 *
 * ```ts
 * import { ObservedValue } from "./RpcObservation.model.js"
 * import * as S from "effect/Schema"
 * import * as Result from "effect/Result"
 * export const decoded = S.decodeUnknownResult(ObservedValue)(Symbol("not-wire-data"));
 * Result.isFailure(decoded) // => true
 * ```
 *
 * @category utilities
 * @since 0.0.0
 */
export const ObservedValue: S.Codec<unknown, WireValue> = WireTree.pipe(
  S.decodeTo(S.Unknown, {
    decode: Getter.transformEffect((input, options) =>
      unpack(input).pipe(
        Effect.mapError(() => new Issue.InvalidValue({ expected: "canonical bounded observation" }, input, options))
      )
    ),
    encode: Getter.transformEffect((input, options) =>
      pack(input).pipe(
        Effect.mapError(() => new Issue.InvalidValue({ expected: "supported bounded observation" }, input, options))
      )
    ),
  }),
  $TransportId.annoteSchema("ObservedValue", {
    description: "Observed Value boundary in the desktop transport contract.",
  })
);
/**
 * Decoded representation validated by {@link ObservedValue}; use the runtime codec at untrusted boundaries before passing values to typed consumers.
 *
 * @category type-level
 * @since 0.0.0
 */
export type ObservedValue = typeof ObservedValue.Type;
/**
 * Adds an observation-preserving wire representation to a projected view: required view fields are validated while additional native fields and key order survive the round trip.
 *
 * **Example** (Use RpcObserved with its owner)
 *
 * ```ts
 * import { RpcObserved } from "./RpcObservation.model.js"
 * import * as S from "effect/Schema"
 * import * as Result from "effect/Result"
 * export const codec = RpcObserved(S.Struct({ name: S.String }));
 * export const encoded = S.encodeResult(codec)({ name: "ready" });
 * if (Result.isSuccess(encoded)) {
 *   const decoded = S.decodeResult(codec)(encoded.success);
 *   if (Result.isSuccess(decoded)) decoded.success.name // => "ready"
 * }
 * ```
 *
 * @category utilities
 * @since 0.0.0
 */
export const RpcObserved = <A, I, RD, RE>(view: S.Codec<A, I, RD, RE>) =>
  ObservedValue.pipe(S.decodeTo(S.declare((input: unknown): input is A => S.is(S.toType(view))(input))));
