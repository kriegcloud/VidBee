import { LiteralKit } from "@vidbee/schema/LiteralKit";
import * as Effect from "effect/Effect";
import * as P from "effect/Predicate";
import * as S from "effect/Schema";
import { LegacyRejectionObservation } from "../../shared/LegacyRejection.model.js";
import { LegacyOwnerRejection } from "./LegacyOwnerRejection.model.js";

/**
 * Distinguishes installed handler diagnostics, including the direct PDF override.
 *
 * **Example** (Use the contract)
 * ```ts
 * import { LegacyBoundaryKind } from "./LegacyRejection.driver.js";
 * LegacyBoundaryKind.make("registrar");
 * ```
 * @category schemas
 * @since 0.0.0
 */
export const LegacyBoundaryKind = LiteralKit(["registrar", "decorator", "directOverride"]);

/**
 * Static main-owned handler descriptor, never taken from request payloads.
 *
 * **Example** (Use the contract)
 * ```ts
 * import { LegacyBoundary } from "./LegacyRejection.driver.js";
 * LegacyBoundary.make({ channel: "fs.saveMarkdownPdf", kind: "directOverride" });
 * ```
 * @category schemas
 * @since 0.0.0
 */
export const LegacyBoundary = S.Struct({ channel: S.String, kind: LegacyBoundaryKind });

/**
 * Reproduces diagnostic order and the one receiver-bound Electron coercion. Non-string custom results are outside this contract and fail explicitly.
 *
 * **Example** (Use the contract)
 * ```ts
 * import { observeLegacyRejection } from "./LegacyRejection.driver.js";
 * export const observe = () => observeLegacyRejection({ boundary: { channel: "fs.openFile", kind: "registrar" }, original: new Error("failed") });
 * ```
 * @category drivers
 * @since 0.0.0
 */
export const observeLegacyRejection = ({
  boundary,
  original,
  diagnostic = (prefix: string, value: unknown) => Reflect.apply(console.error, console, [prefix, value]),
}: {
  readonly boundary: typeof LegacyBoundary.Type;
  readonly original: unknown;
  readonly diagnostic?: (prefix: string, value: unknown) => void;
}): LegacyRejectionObservation => {
  if (boundary.kind !== "directOverride") diagnostic(`Error in IPC method ${boundary.channel}:`, original);
  diagnostic(`Error occurred in handler for '${boundary.channel}':`, original);
  let text: unknown;
  try {
    // Object boxes primitives without changing the receiver used by the method call.
    // Reflect.get is necessary because the rejected value remains unknown.
    const method: unknown =
      original === null || original === undefined ? undefined : Reflect.get(Object(original), "toString");
    if (!P.isFunction(method)) return LegacyRejectionObservation.make({ _tag: "SerializationFailed" });
    text = Reflect.apply(method, original, []);
  } catch {
    return LegacyRejectionObservation.make({ _tag: "SerializationFailed" });
  }
  if (typeof text !== "string") throw new TypeError("Legacy rejection toString returned a non-string value");
  return text.length === 0
    ? LegacyRejectionObservation.make({ _tag: "AbsentResult" })
    : LegacyRejectionObservation.make({ _tag: "Text", text });
};

/**
 * Adopts an escape-only host result with native Promise resolution, without coercing its rejection.
 *
 * **Example** (Use the contract)
 * ```ts
 * import { tryLegacyHost } from "./LegacyRejection.driver.js";
 * export const call = tryLegacyHost({ operation: "read", body: () => Promise.resolve(1) });
 * ```
 * @category drivers
 * @since 0.0.0
 */
export const tryLegacyHost = <A>({
  operation,
  body,
}: {
  readonly operation: string;
  readonly body: () => A | PromiseLike<A>;
}) =>
  Effect.tryPromise({
    try: () => Promise.resolve(body()),
    catch: (original) => LegacyOwnerRejection.make({ operation, original }),
  });

/**
 * Adopts an escape-only synchronous host call without coercing its rejection.
 *
 * **Example** (Use the contract)
 * ```ts
 * import { tryLegacySync } from "./LegacyRejection.driver.js";
 * export const call = tryLegacySync({ operation: "read", body: () => 1 });
 * ```
 * @category drivers
 * @since 0.0.0
 */
export const tryLegacySync = <A>({ operation, body }: { readonly operation: string; readonly body: () => A }) =>
  Effect.try({ try: body, catch: (original) => LegacyOwnerRejection.make({ operation, original }) });

/**
 * Retains the native Promise catch boundary: synchronous acquisition throws bypass recovery.
 *
 * **Example** (Recover a rejected read)
 * ```ts
 * import { tryLegacyHostRecover } from "./LegacyRejection.driver.js";
 * export const read = tryLegacyHostRecover({ operation: "read", body: () => Promise.reject(null), recover: () => null });
 * ```
 * @category drivers
 * @since 0.0.0
 */
export const tryLegacyHostRecover = <A, B>({
  operation,
  body,
  recover,
}: {
  readonly operation: string;
  readonly body: () => Promise<A>;
  readonly recover: (original: unknown) => B | PromiseLike<B>;
}) => tryLegacyHost({ operation, body: () => body().catch(recover) });
