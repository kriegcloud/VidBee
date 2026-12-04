import { Buffer } from "node:buffer";
import { isDeepStrictEqual, types } from "node:util";
import * as A from "effect/Array";
import * as Option from "effect/Option";
import * as R from "effect/Record";
import { Comparison, Difference, FailureObservation } from "./Differential.model.js";
import type { DifferenceField, Outcome, Snapshot } from "./Differential.model.js";
import type { DifferentialKit } from "./Differential.service.js";

const isError = (value: unknown): value is Error => types.isNativeError(value) || value instanceof Error;

const typedArrayPrototype: object = Object.getPrototypeOf(Uint8Array.prototype);
const typedArrayBrand = Object.getOwnPropertyDescriptor(typedArrayPrototype, Symbol.toStringTag)?.get;
const viewPrototypes: Readonly<Record<string, object>> = {
  Int8Array: Int8Array.prototype,
  Uint8Array: Uint8Array.prototype,
  Uint8ClampedArray: Uint8ClampedArray.prototype,
  Int16Array: Int16Array.prototype,
  Uint16Array: Uint16Array.prototype,
  Int32Array: Int32Array.prototype,
  Uint32Array: Uint32Array.prototype,
  BigInt64Array: BigInt64Array.prototype,
  BigUint64Array: BigUint64Array.prototype,
  ...(typeof Float16Array === "undefined" ? {} : { Float16Array: Float16Array.prototype }),
  Float32Array: Float32Array.prototype,
  Float64Array: Float64Array.prototype,
};

const expectNativePrototype = (valid: boolean): void => {
  if (!valid) throw new TypeError("Project custom built-in instances to observable data before recording them");
};

const nativeViewBrand = (value: ArrayBufferView, prototype: unknown): string => {
  if (Buffer.isBuffer(value)) {
    expectNativePrototype(prototype === Buffer.prototype);
    return "Buffer";
  }
  if (types.isDataView(value)) {
    expectNativePrototype(prototype === DataView.prototype);
    return "[object DataView]";
  }
  const brand: unknown = typedArrayBrand?.call(value);
  if (typeof brand !== "string") throw new TypeError("Missing native typed array brand");
  expectNativePrototype(prototype === viewPrototypes[brand]);
  return `[object ${brand}]`;
};

const captureValue = (value: unknown, references: Array<object>): Snapshot => {
  if ((typeof value !== "object" && typeof value !== "function") || value === null) {
    return [typeof value, value];
  }
  if (typeof value === "function" || types.isProxy(value)) {
    throw new TypeError("Project opaque functions or proxies to observable data before recording them");
  }
  const seen = references.indexOf(value);
  if (seen >= 0) {
    return ["reference", seen];
  }
  references.push(value);
  const error = isError(value);
  const entries = A.flatMap(Reflect.ownKeys(value), (key) => {
    if (error && key === "stack") {
      return [];
    }
    const descriptor = Object.getOwnPropertyDescriptor(value, key);
    if (descriptor === undefined) {
      return [];
    }
    if (!("value" in descriptor)) {
      throw new TypeError("Project opaque accessor properties to observable data before recording them");
    }
    return [
      [
        key,
        descriptor.enumerable,
        descriptor.configurable,
        descriptor.writable,
        captureValue(descriptor.value, references),
      ],
    ];
  });
  if (error) {
    return ["error", errorClass(value), value.name, value.message, entries];
  }
  const prototype: unknown = Object.getPrototypeOf(value);
  if (types.isDate(value)) {
    expectNativePrototype(prototype === Date.prototype);
    return ["date", Date.prototype.getTime.call(value), entries];
  }
  if (types.isArrayBufferView(value)) {
    const brand = nativeViewBrand(value, prototype);
    const bytes = new Uint8Array(value.buffer, value.byteOffset, value.byteLength);
    return ["bytes", brand, Array.from(bytes), entries];
  }
  if (types.isArrayBuffer(value)) {
    expectNativePrototype(prototype === ArrayBuffer.prototype);
    return ["array-buffer", Array.from(new Uint8Array(value)), entries];
  }
  if (types.isMap(value)) {
    expectNativePrototype(prototype === Map.prototype);
    return [
      "map",
      A.map(A.fromIterable<readonly [unknown, unknown]>(value), ([key, item]) => [
        captureValue(key, references),
        captureValue(item, references),
      ]),
      entries,
    ];
  }
  if (types.isSet(value)) {
    expectNativePrototype(prototype === Set.prototype);
    return ["set", A.map(A.fromIterable<unknown>(value), (item) => captureValue(item, references)), entries];
  }
  if (types.isRegExp(value)) {
    expectNativePrototype(prototype === RegExp.prototype);
    return ["regexp", value.source, value.flags, entries];
  }
  if (A.isArray(value)) {
    expectNativePrototype(prototype === Array.prototype);
    return ["array", value.length, entries];
  }
  if (prototype === null || prototype === Object.prototype) {
    return ["record", prototype === null ? "null-prototype" : "object-prototype", entries];
  }
  throw new TypeError("Project opaque objects to observable data before recording them");
};

/**
 * Captures own keys and supported value brands in their observable order.
 *
 * **Example** (Compare a sparse array)
 *
 * ```ts
 * import { snapshot } from "@vidbee/differential-kit"
 * import { strictEqual } from "node:assert"
 * import { isDeepStrictEqual } from "node:util"
 * strictEqual(isDeepStrictEqual(snapshot([, "id"]), snapshot([undefined, "id"])), false)
 * ```
 *
 * @category testing
 * @since 0.0.0
 */
export const snapshot = (value: unknown): Snapshot => captureValue(value, []);

const errorClass = (value: Error): string => value.constructor.name;

export const failure = ({
  raw,
  identities,
}: {
  readonly raw: unknown;
  readonly identities: Readonly<Record<string, unknown>>;
}): FailureObservation => {
  const identity = Option.getOrUndefined(
    A.findFirst(R.toEntries(identities), ([, reference]) => Object.is(raw, reference))
  )?.[0];
  const error = isError(raw);
  return FailureObservation.make({
    raw,
    ...(error ? { className: errorClass(raw), message: raw.message } : {}),
    ...(identity === undefined ? {} : { identity }),
    cause: snapshot(error ? raw.cause : undefined),
    value: snapshot(raw),
  });
};

type Failure = FailureObservation;

const sameIdentity = (base: Failure, head: Failure): boolean =>
  base.identity === undefined && head.identity === undefined
    ? Object.is(base.raw, head.raw)
    : base.identity === head.identity;

const values = (base: Outcome, head: Outcome) => {
  const left = base.settlement;
  const right = head.settlement;
  const checks: Array<readonly [DifferenceField, unknown, unknown]> = [
    ["settlement.kind", left.kind, right.kind],
    ["settlement.turn", left.turn, right.turn],
    ["trace", base.trace, head.trace],
  ];
  if ("value" in left && "value" in right) {
    checks.push(["value", left.value, right.value]);
  }
  if ("failure" in left && "failure" in right) {
    const before = left.failure;
    const after = right.failure;
    checks.push(
      ["failure.class", before.className, after.className],
      ["failure.message", before.message, after.message],
      ["failure.cause", before.cause, after.cause],
      ["failure.value", before.value, after.value]
    );
  }
  return checks;
};

export const compare: typeof DifferentialKit.Service.compare = (rows) => {
  const differences = A.flatMap(rows, ({ vector, base, head }) => {
    const changed = A.flatMap(values(base, head), ([field, left, right]) =>
      isDeepStrictEqual(left, right) ? [] : [Difference.make({ vector, field, base: left, head: right })]
    );
    if (
      "failure" in base.settlement &&
      "failure" in head.settlement &&
      !sameIdentity(base.settlement.failure, head.settlement.failure)
    ) {
      return [
        ...changed,
        Difference.make({
          vector,
          field: "failure.identity",
          base: base.settlement.failure.raw,
          head: head.settlement.failure.raw,
        }),
      ];
    }
    return changed;
  });
  const productionReachable = A.filter(differences, ({ vector }) => vector.tag === "production-reachable").length;
  return Comparison.make({ differences, productionReachable, exoticOnly: differences.length - productionReachable });
};
