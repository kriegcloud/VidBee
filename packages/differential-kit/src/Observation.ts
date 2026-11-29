import { Buffer } from "node:buffer";
import { isDeepStrictEqual, types } from "node:util";
import * as A from "effect/Array";
import * as Option from "effect/Option";
import * as R from "effect/Record";
import { Comparison, Difference, FailureObservation } from "./Differential.model.js";
import type { DifferenceField, Outcome, Snapshot } from "./Differential.model.js";
import type { DifferentialKit } from "./Differential.service.js";

const isError = (value: unknown): value is Error => types.isNativeError(value) || value instanceof Error;

const captureValue = (value: unknown, ancestors: ReadonlyArray<object>): Snapshot => {
  if ((typeof value !== "object" && typeof value !== "function") || value === null) {
    return [typeof value, value];
  }
  if (typeof value === "function" || types.isProxy(value)) {
    throw new TypeError("Project opaque functions or proxies to observable data before recording them");
  }
  const ancestor = ancestors.indexOf(value);
  if (ancestor >= 0) {
    return ["ancestor", ancestor];
  }
  const next = [...ancestors, value];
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
      [key, descriptor.enumerable, descriptor.configurable, descriptor.writable, captureValue(descriptor.value, next)],
    ];
  });
  if (error) {
    return ["error", errorClass(value), value.name, value.message, entries];
  }
  if (types.isDate(value)) {
    return ["date", Date.prototype.getTime.call(value), entries];
  }
  if (types.isArrayBufferView(value)) {
    const bytes = new Uint8Array(value.buffer, value.byteOffset, value.byteLength);
    return [
      "bytes",
      Buffer.isBuffer(value) ? "Buffer" : Object.prototype.toString.call(value),
      Array.from(bytes),
      entries,
    ];
  }
  if (types.isArrayBuffer(value)) {
    return ["array-buffer", Array.from(new Uint8Array(value)), entries];
  }
  if (types.isMap(value)) {
    return [
      "map",
      A.map(A.fromIterable<readonly [unknown, unknown]>(value), ([key, item]) => [
        captureValue(key, next),
        captureValue(item, next),
      ]),
      entries,
    ];
  }
  if (types.isSet(value)) {
    return ["set", A.map(A.fromIterable<unknown>(value), (item) => captureValue(item, next)), entries];
  }
  if (types.isRegExp(value)) {
    return ["regexp", value.source, value.flags, entries];
  }
  if (A.isArray(value)) {
    return ["array", value.length, entries];
  }
  const prototype: unknown = Object.getPrototypeOf(value);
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
