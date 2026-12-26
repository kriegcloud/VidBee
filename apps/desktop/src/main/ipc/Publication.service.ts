import * as A from "effect/Array";
import * as Effect from "effect/Effect";
import * as O from "effect/Option";
import * as P from "effect/Predicate";
import * as Result from "effect/Result";
import { failure } from "../../renderer/src/transport/DocumentDelivery.errors.js";
import { measureValue } from "../../renderer/src/transport/ElectronRpc.model.js";
import { makeObservationBudget } from "../../renderer/src/transport/RpcObservation.model.js";
import type { RetentionAccount } from "../../renderer/src/transport/ElectronRpc.model.js";

/**
 * Runs one source-owned recipient step, preserving legacy listener order and isolating migrated delivery and reporting failures so later legacy recipients still run.
 *
 * **Example** (Use publishRecipient with its owner)
 *
 * ```ts
 * import { publishRecipient } from "./Publication.service.js"
 * import * as Effect from "effect/Effect"
 * const delivered: string[] = [];
 * export const publish = publishRecipient({ value: "update", legacy: (value) => { delivered.push(value); }, migrated: () => Effect.void, report: () => Effect.void }).pipe(Effect.as(delivered));
 * // Running publish yields ["update"] after the legacy recipient has been called.
 * ```
 *
 * @category utilities
 * @since 0.0.0
 */
export const publishRecipient = Effect.fn("Publication.recipient")(function* <A>(input: {
  readonly value: A;
  readonly legacy?: (value: A) => void;
  readonly migrated?: (value: A) => Effect.Effect<void>;
  readonly report: (cause: import("effect/Cause").Cause<never>) => Effect.Effect<void>;
}) {
  // The original exception still stops the original publisher at this point.
  if (input.legacy !== undefined) yield* Effect.sync(() => input.legacy?.(input.value));
  if (input.migrated !== undefined)
    yield* Effect.suspend(() => input.migrated?.(input.value) ?? Effect.void).pipe(
      Effect.catchCause((cause) => Effect.suspend(() => input.report(cause)).pipe(Effect.ignoreCause))
    );
});

// The most one event may charge. The charge is the size of the native copy, because
// the tagged wire form needs several times more and only exists while it is sent.
const publicationBytes = 64 * 1024 * 1024;
// The same rules as `pack` followed by `unpack`, as one walk without the wire form.
const frozenCopy = (input: unknown): O.Option<unknown> => {
  const budget = makeObservationBudget();
  const ancestors = A.empty<object>();
  let refused = false;
  const refuse = () => {
    refused = true;
  };
  const visit = (value: unknown, depth: number): unknown => {
    if (!budget(depth)) return refuse();
    if (P.isString(value)) return budget(depth, value.length * 6) ? value : refuse();
    if (value === undefined || value === null || P.isBoolean(value)) return value;
    if (P.isNumber(value) || P.isBigInt(value)) return value;
    if (!P.isObjectOrArray(value) || ancestors.includes(value)) return refuse();
    const isArray = A.isArray(value);
    const prototype: unknown = Reflect.getPrototypeOf(value);
    if (!isArray && prototype !== null && prototype !== Object.prototype) return refuse();
    const keys = Reflect.ownKeys(value);
    if (isArray && keys.length !== value.length + 1) return refuse();
    ancestors.push(value);
    const items: Array<unknown> = [];
    const target: Record<string, unknown> = {};
    for (const key of keys) {
      if (isArray && key === "length") continue;
      // A gap and an extra property together keep the number of keys.
      if (isArray && key !== `${items.length}`) return refuse();
      const descriptor = Reflect.getOwnPropertyDescriptor(value, key);
      if (!P.isString(key) || descriptor === undefined || !("value" in descriptor) || descriptor.enumerable !== true)
        return refuse();
      if (!isArray && !budget(depth, key.length * 6)) return refuse();
      const child = visit(descriptor.value, depth + 1);
      if (refused) return undefined;
      if (isArray) items.push(child);
      else if (key === "__proto__") Reflect.defineProperty(target, key, { value: child, enumerable: true });
      else target[key] = child;
    }
    ancestors.pop();
    return Object.freeze(isArray ? items : target);
  };
  const copy = visit(input, 0);
  return refused ? O.none() : O.some(copy);
};

/**
 * Captures an immutable, observation-preserving publication at the existing source send point; the returned release callback owns the snapshot charge until delivery or discard.
 *
 * **Example** (Use snapshotPublication with its owner)
 *
 * ```ts
 * import { snapshotPublication } from "./Publication.service.js"
 * import { makeRetentionLedger } from "../../renderer/src/transport/ElectronRpc.model.js";
 * export const captured = snapshotPublication({ value: { state: "ready" }, account: makeRetentionLedger().forWindow("window") });
 * if (captured._tag === "Success") captured.success.release();
 * ```
 *
 * @category utilities
 * @since 0.0.0
 */
export const snapshotPublication = <A>({
  value,
  account,
}: {
  readonly value: A;
  readonly account: RetentionAccount;
}) => {
  const bytes = measureValue(value);
  if (bytes === undefined || bytes > publicationBytes) return Result.fail(failure("ObservationEncodingFailed"));
  const retained = account.reserve(bytes);
  if (retained === undefined) return Result.fail(failure("ObservationCapacity"));
  const copy = frozenCopy(value);
  // The walk refuses each value that it cannot copy as the same observation.
  const result = O.filter(copy, (_copy): _copy is A => true);
  if (O.isNone(result)) {
    retained.release();
    return Result.fail(failure("ObservationEncodingFailed"));
  }
  return Result.succeed({ value: result.value, bytes, release: retained.release });
};
