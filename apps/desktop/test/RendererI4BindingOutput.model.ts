import * as A from "effect/Array";
import * as S from "effect/Schema";

/**
 * JSON file boundary for the tagged, ordered observations emitted by a scenario.
 *
 * **Example** (Decode a child receipt)
 * ```ts
 * import * as A from "effect/Array";
import * as S from "effect/Schema"
 * import { ScenarioOutput } from "./RendererI4BindingOutput.model.js"
 * const decode = S.decodeUnknownSync(ScenarioOutput)
 * ```
 * @category schemas
 * @since 0.0.0
 */
export const ScenarioOutput = S.Json.pipe(S.Array, S.fromJsonString);

const observeValue = (value: unknown, ancestors: ReadonlyArray<object>): S.Json => {
  if (value === undefined) return ["undefined"];
  if (value === null) return ["null"];
  if (typeof value === "number") {
    return ["number", Object.is(value, -0) ? "-0" : String(value)];
  }
  if (typeof value === "bigint") return ["bigint", String(value)];
  if (typeof value === "string" || typeof value === "boolean") return [typeof value, value];
  if (typeof value === "symbol") return ["symbol", String(value)];
  if (typeof value === "function") return ["function", value.name, value.length];
  const ancestor = ancestors.indexOf(value);
  if (ancestor >= 0) return ["ancestor", ancestor];
  if (value instanceof Uint8Array) return ["bytes", Array.from(value)];
  if (value instanceof ArrayBuffer) return ["array-buffer", Array.from(new Uint8Array(value))];
  if (value instanceof Date) return ["date", String(value.valueOf())];
  const next = [...ancestors, value];
  const entries: Array<S.Json> = [];
  for (const key of Reflect.ownKeys(value)) {
    if (Object.prototype.propertyIsEnumerable.call(value, key)) {
      entries.push([
        typeof key === "string" ? key : observeValue(key, next),
        observeValue(Reflect.get(value, key), next),
      ]);
    }
  }
  if (value instanceof Error) {
    return [
      "error",
      value.name,
      value.message,
      observeValue(value.stack, next),
      observeValue(value.cause, next),
      entries,
    ];
  }
  return A.isArray(value) ? ["array", value.length, entries] : ["object", entries];
};

/**
 * Record values before the JSON boundary can omit or coerce them. Object entry
 * and array key order are intentional. A cycle points to its original ancestor.
 *
 * **Example** (Keep a present undefined key)
 * ```ts
 * import { observe } from "./RendererI4BindingOutput.model.js"
 * observe({ present: undefined })
 * ```
 * @category testing
 * @since 0.0.0
 */
export const observe = (value: unknown): S.Json => observeValue(value, []);
