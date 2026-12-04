import { $DesktopId } from "@vidbee/identity/packages";
import * as S from "effect/Schema";

const $I = $DesktopId.create("main/lib/Kernel.model");
/** Persisted executable metadata, decoded at the existing state-file read/write boundary.
 * **Example** (Recognize component data)
 * ```ts
 * import * as Str from "effect/String"
 * import { KernelComponent } from "./Kernel.model.js"
 * import * as S from "effect/Schema"
 * S.is(KernelComponent)({ relativePath: "yt-dlp", sha256: Str.repeat(64)("a"), version: "1" }) // => true
 * ```
 * @category schemas
 * @since 0.0.0
 */
export class KernelComponent extends S.Opaque<KernelComponent, { readonly brand: unique symbol }>()(
  S.Struct({
    relativePath: S.String.check(S.isMinLength(1)),
    sha256: S.String.check(S.isPattern(/^[a-f0-9]{64}$/)),
    size: S.optional(S.Finite.check(S.isInt(), S.isGreaterThanOrEqualTo(0))),
    version: S.String.check(S.isMinLength(1)),
  }).pipe(
    $I.annoteSchema("KernelComponent", { description: "Persisted executable path, digest, optional size and version." })
  )
) {}
/** Persisted active or previous bundle.
 * **Example** (Inspect bundle fields)
 * ```ts
 * import { KernelBundle } from "./Kernel.model.js"
 * KernelBundle.fields.id // string identity codec
 * ```
 * @category schemas
 * @since 0.0.0
 */
export class KernelBundle extends S.Opaque<KernelBundle, { readonly brand: unique symbol }>()(
  S.Struct({ id: S.String.check(S.isMinLength(1)), ytDlp: KernelComponent }).pipe(
    $I.annoteSchema("KernelBundle", { description: "One immutable kernel bundle." })
  )
) {}
/** Version-two kernel pointer and persisted retry schedule; excess keys strip as before.
 * **Example** (Reject an old state version)
 * ```ts
 * import { KernelPersistentState } from "./Kernel.model.js"
 * import * as S from "effect/Schema"
 * S.is(KernelPersistentState)({ schemaVersion: 1 }) // => false
 * ```
 * @category schemas
 * @since 0.0.0
 */
export class KernelPersistentState extends S.Opaque<KernelPersistentState, { readonly brand: unique symbol }>()(
  S.Struct({
    active: KernelBundle,
    failureCount: S.Finite.check(S.isInt(), S.isGreaterThanOrEqualTo(0)),
    nextCheckAt: S.Finite.check(S.isGreaterThanOrEqualTo(0)),
    previous: S.NullOr(KernelBundle),
    schemaVersion: S.Literal(2),
  }).pipe(
    $I.annoteSchema("KernelPersistentState", {
      description: "Version-two active/previous pointers and retry schedule.",
    })
  )
) {}
/** Result of the bounded command process.
 * **Example** (Recognize command output)
 * ```ts
 * import { KernelCommandResult } from "./Kernel.model.js"
 * import * as S from "effect/Schema"
 * S.is(KernelCommandResult)({ stdout: "version", stderr: "" }) // => true
 * ```
 * @category schemas
 * @since 0.0.0
 */
export class KernelCommandResult extends S.Opaque<KernelCommandResult, { readonly brand: unique symbol }>()(
  S.Struct({ stdout: S.String, stderr: S.String }).pipe(
    $I.annoteSchema("KernelCommandResult", { description: "Bounded stdout and stderr from a kernel probe." })
  )
) {}
/** Paths activated atomically after validation.
 * **Example** (Recognize activation paths)
 * ```ts
 * import { KernelActivation } from "./Kernel.model.js"
 * import * as S from "effect/Schema"
 * S.is(KernelActivation)({ jsRuntimePath: "/node", ytDlpPath: "/yt-dlp" }) // => true
 * ```
 * @category schemas
 * @since 0.0.0
 */
export class KernelActivation extends S.Opaque<KernelActivation, { readonly brand: unique symbol }>()(
  S.Struct({ jsRuntimePath: S.String, ytDlpPath: S.String }).pipe(
    $I.annoteSchema("KernelActivation", { description: "Verified yt-dlp and JS runtime paths." })
  )
) {}

/** Construction/encoded view of KernelActivation; validation remains at its established boundary.
 * @category models
 * @since 0.0.0
 */
export type KernelActivationInput = typeof KernelActivation.Encoded;

/** Construction/encoded view of KernelComponent; validation remains at its established boundary.
 * @category models
 * @since 0.0.0
 */
export type KernelComponentInput = typeof KernelComponent.Encoded;

/** Construction/encoded view of KernelBundle; validation remains at its established boundary.
 * @category models
 * @since 0.0.0
 */
export type KernelBundleInput = typeof KernelBundle.Encoded;

/** Construction/encoded view of KernelPersistentState; validation remains at its established boundary.
 * @category models
 * @since 0.0.0
 */
export type KernelPersistentStateInput = typeof KernelPersistentState.Encoded;

/** Construction/encoded view of KernelCommandResult; validation remains at its established boundary.
 * @category models
 * @since 0.0.0
 */
export type KernelCommandResultInput = typeof KernelCommandResult.Encoded;
