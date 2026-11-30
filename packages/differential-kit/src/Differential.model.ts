import { $DifferentialKitId } from "@vidbee/identity/packages";
import { LiteralKit } from "@vidbee/schema/LiteralKit";
import * as S from "effect/Schema";

const $I = $DifferentialKitId.create("Differential.model");

const NonNegativeInt = S.Int.check(S.isGreaterThanOrEqualTo(0)).pipe(
  $I.annoteSchema("NonNegativeInt", { description: "Count or microtask index beginning at zero." })
);

/**
 * Separates inputs ordinary callers can supply from inputs only synthetic fixtures construct.
 *
 * **Example** (Validate Reachability)
 *
 * ```ts
 * import { Reachability } from "@vidbee/differential-kit"
 * import * as S from "effect/Schema"
 * const valid = S.is(Reachability)("production-reachable")
 * ```
 *
 * @category schemas
 * @since 0.0.0
 */
export const Reachability = LiteralKit(["production-reachable", "exotic-only"]).pipe(
  $I.annoteSchema("Reachability", {
    description: "Separates inputs ordinary callers can supply from inputs only synthetic fixtures construct.",
  })
);
/**
 * Decoded value of {@link Reachability}.
 *
 * @category models
 * @since 0.0.0
 */
export type Reachability = typeof Reachability.Type;
/**
 * Explains how a caller can reach a differential scenario.
 *
 * **Example** (Construct ReachabilityEvidence)
 *
 * ```ts
 * import { ReachabilityEvidence } from "@vidbee/differential-kit"
 * const example = ReachabilityEvidence.make({ tag: "production-reachable", reason: "Read from persisted storage" })
 * ```
 *
 * @category schemas
 * @since 0.0.0
 */
export class ReachabilityEvidence extends S.Opaque<ReachabilityEvidence, { readonly brand: unique symbol }>()(
  S.Struct({ tag: Reachability, reason: S.NonEmptyString }).pipe(
    $I.annoteSchema("ReachabilityEvidence", { description: "Explains how a caller can reach a differential scenario." })
  )
) {}

/**
 * Keeps a concrete input and its reachability evidence together in a comparison.
 *
 * **Example** (Construct InputVector)
 *
 * ```ts
 * import { InputVector } from "@vidbee/differential-kit"
 * const example = InputVector.make({ id: "null-input", input: null, tag: "production-reachable", reason: "Read from storage" })
 * ```
 *
 * @category schemas
 * @since 0.0.0
 */
export class InputVector extends S.Opaque<InputVector, { readonly brand: unique symbol }>()(
  S.Struct({
    id: S.NonEmptyString,
    input: S.Unknown,
    ...ReachabilityEvidence.fields,
  }).pipe(
    $I.annoteSchema("InputVector", {
      description: "Keeps a concrete input and its reachability evidence together in a comparison.",
    })
  )
) {}

/**
 * Selects the expected shape when generating wrong-kind matrix values.
 *
 * **Example** (Validate InputKind)
 *
 * ```ts
 * import { InputKind } from "@vidbee/differential-kit"
 * import * as S from "effect/Schema"
 * const valid = S.is(InputKind)("object")
 * ```
 *
 * @category schemas
 * @since 0.0.0
 */
export const InputKind = LiteralKit(["string", "number", "boolean", "array", "object"]).pipe(
  $I.annoteSchema("InputKind", { description: "Selects the expected shape when generating wrong-kind matrix values." })
);
/**
 * Decoded value of {@link InputKind}.
 *
 * @category models
 * @since 0.0.0
 */
export type InputKind = typeof InputKind.Type;
/**
 * Describes a valid value, the field to vary, and the boundary lengths to exercise.
 *
 * **Example** (Construct InputDeclaration)
 *
 * ```ts
 * import { InputDeclaration } from "@vidbee/differential-kit"
 * const example = InputDeclaration.make({ kind: "string", valid: { name: "Ada" }, path: ["name"], boundaryLengths: [1, 10] })
 * ```
 *
 * @category schemas
 * @since 0.0.0
 */
export class InputDeclaration extends S.Opaque<InputDeclaration, { readonly brand: unique symbol }>()(
  S.Struct({
    kind: InputKind,
    valid: S.Unknown,
    path: S.optionalKey(S.String.pipe(S.Array)),
    boundaryLengths: S.optionalKey(NonNegativeInt.pipe(S.Array)),
  }).pipe(
    $I.annoteSchema("InputDeclaration", {
      description: "Describes a valid value, the field to vary, and the boundary lengths to exercise.",
    })
  )
) {}

/**
 * Carries a generated input before the scenario supplies reachability evidence.
 *
 * **Example** (Construct CandidateInput)
 *
 * ```ts
 * import { CandidateInput } from "@vidbee/differential-kit"
 * const example = CandidateInput.make({ id: "omitted", input: {} })
 * ```
 *
 * @category schemas
 * @since 0.0.0
 */
export class CandidateInput extends S.Opaque<CandidateInput, { readonly brand: unique symbol }>()(
  S.Struct({ id: S.NonEmptyString, input: S.Unknown }).pipe(
    $I.annoteSchema("CandidateInput", {
      description: "Carries a generated input before the scenario supplies reachability evidence.",
    })
  )
) {}

/**
 * Stores an ordered in-memory representation of an observable value.
 *
 * **Example** (Validate Snapshot)
 *
 * ```ts
 * import { Snapshot } from "@vidbee/differential-kit"
 * import * as S from "effect/Schema"
 * const valid = S.is(Snapshot)(["number", -0])
 * ```
 *
 * @category schemas
 * @since 0.0.0
 */
export const Snapshot = S.Array(S.Unknown).pipe(
  $I.annoteSchema("Snapshot", { description: "Stores an ordered in-memory representation of an observable value." })
);
/**
 * Decoded value of {@link Snapshot}.
 *
 * @category models
 * @since 0.0.0
 */
export type Snapshot = typeof Snapshot.Type;

/**
 * Locates an event, log, or settlement among the observed microtask turns.
 *
 * **Example** (Construct TraceItem)
 *
 * ```ts
 * import { TraceItem } from "@vidbee/differential-kit"
 * const example = TraceItem.make({ kind: "event", name: "opened", turn: 0, args: [] })
 * ```
 *
 * @category schemas
 * @since 0.0.0
 */
export class TraceItem extends S.Opaque<TraceItem, { readonly brand: unique symbol }>()(
  S.Struct({
    kind: LiteralKit(["event", "log", "settlement"]),
    name: S.String,
    turn: NonNegativeInt,
    args: Snapshot,
  }).pipe(
    $I.annoteSchema("TraceItem", {
      description: "Locates an event, log, or settlement among the observed microtask turns.",
    })
  )
) {}

/**
 * Keeps the thrown reference and structural failure evidence available to the comparator.
 *
 * **Example** (Construct FailureObservation)
 *
 * ```ts
 * import { FailureObservation } from "@vidbee/differential-kit"
 * const example = FailureObservation.make({ raw: "cancelled", cause: [], value: ["string", "cancelled"] })
 * ```
 *
 * @category schemas
 * @since 0.0.0
 */
export class FailureObservation extends S.Opaque<FailureObservation, { readonly brand: unique symbol }>()(
  S.Struct({
    raw: S.Unknown,
    className: S.optionalKey(S.String),
    message: S.optionalKey(S.String),
    cause: Snapshot,
    identity: S.optionalKey(S.String),
    value: Snapshot,
  }).pipe(
    $I.annoteSchema("FailureObservation", {
      description: "Keeps the thrown reference and structural failure evidence available to the comparator.",
    })
  )
) {}

const SettlementKind = LiteralKit(["returned", "resolved", "thrown", "rejected"]).pipe(
  $I.annoteSchema("SettlementKind", { description: "Delivery boundary where the invocation finished." })
);

/**
 * Distinguishes synchronous returns and throws from Promise resolution and rejection.
 *
 * **Example** (Construct Settlement)
 *
 * ```ts
 * import { Settlement } from "@vidbee/differential-kit"
 * const example = Settlement.make({ kind: "returned", value: ["number", 1], turn: 0 })
 * ```
 *
 * @category schemas
 * @since 0.0.0
 */
export const Settlement = SettlementKind.toTaggedUnion("kind")({
  returned: { value: Snapshot, turn: NonNegativeInt },
  resolved: { value: Snapshot, turn: NonNegativeInt },
  thrown: { failure: FailureObservation, turn: NonNegativeInt },
  rejected: { failure: FailureObservation, turn: NonNegativeInt },
}).pipe(
  $I.annoteSchema("Settlement", {
    description: "Distinguishes synchronous returns and throws from Promise resolution and rejection.",
  })
);
/**
 * Decoded value of {@link Settlement}.
 *
 * @category models
 * @since 0.0.0
 */
export type Settlement = typeof Settlement.Type;

/**
 * Combines a single invocation's settlement with its ordered side effects.
 *
 * **Example** (Construct Outcome)
 *
 * ```ts
 * import { Outcome } from "@vidbee/differential-kit"
 * const example = Outcome.make({ settlement: { kind: "returned", value: ["number", 1], turn: 0 }, trace: [] })
 * ```
 *
 * @category schemas
 * @since 0.0.0
 */
export class Outcome extends S.Opaque<Outcome, { readonly brand: unique symbol }>()(
  S.Struct({ settlement: Settlement, trace: S.Array(TraceItem) }).pipe(
    $I.annoteSchema("Outcome", {
      description: "Combines a single invocation's settlement with its ordered side effects.",
    })
  )
) {}

/**
 * Identifies the observed contract that diverged between revisions.
 *
 * **Example** (Validate DifferenceField)
 *
 * ```ts
 * import { DifferenceField } from "@vidbee/differential-kit"
 * import * as S from "effect/Schema"
 * const valid = S.is(DifferenceField)("failure.identity")
 * ```
 *
 * @category schemas
 * @since 0.0.0
 */
export const DifferenceField = LiteralKit([
  "settlement.kind",
  "settlement.turn",
  "value",
  "failure.identity",
  "failure.class",
  "failure.message",
  "failure.cause",
  "failure.value",
  "trace",
]).pipe(
  $I.annoteSchema("DifferenceField", {
    description: "Identifies the observed contract that diverged between revisions.",
  })
);
/**
 * Decoded value of {@link DifferenceField}.
 *
 * @category models
 * @since 0.0.0
 */
export type DifferenceField = typeof DifferenceField.Type;
/**
 * Relates a changed observation to the vector that exposed it.
 *
 * **Example** (Construct Difference)
 *
 * ```ts
 * import { Difference } from "@vidbee/differential-kit"
 * const example = Difference.make({ vector: { id: "empty", input: "", tag: "production-reachable", reason: "Accepted from IPC" }, field: "value", base: [], head: ["x"] })
 * ```
 *
 * @category schemas
 * @since 0.0.0
 */
export class Difference extends S.Opaque<Difference, { readonly brand: unique symbol }>()(
  S.Struct({
    vector: InputVector,
    field: DifferenceField,
    base: S.Unknown,
    head: S.Unknown,
  }).pipe(
    $I.annoteSchema("Difference", { description: "Relates a changed observation to the vector that exposed it." })
  )
) {}

/**
 * Collects differences and counts them according to scenario reachability.
 *
 * **Example** (Construct Comparison)
 *
 * ```ts
 * import { Comparison } from "@vidbee/differential-kit"
 * const example = Comparison.make({ differences: [], productionReachable: 0, exoticOnly: 0 })
 * ```
 *
 * @category schemas
 * @since 0.0.0
 */
export class Comparison extends S.Opaque<Comparison, { readonly brand: unique symbol }>()(
  S.Struct({
    differences: S.Array(Difference),
    productionReachable: NonNegativeInt,
    exoticOnly: NonNegativeInt,
  }).pipe(
    $I.annoteSchema("Comparison", {
      description: "Collects differences and counts them according to scenario reachability.",
    })
  )
) {}

/**
 * Sets the repository, disposable scratch area, and historical paths to materialize.
 *
 * **Example** (Construct GitWorkspace)
 *
 * ```ts
 * import { GitWorkspace } from "@vidbee/differential-kit"
 * const example = GitWorkspace.make({ root: "/checkout", scratch: "/checkout/.cache/parity", paths: ["src"] })
 * ```
 *
 * @category schemas
 * @since 0.0.0
 */
export class GitWorkspace extends S.Opaque<GitWorkspace, { readonly brand: unique symbol }>()(
  S.Struct({
    root: S.NonEmptyString,
    scratch: S.NonEmptyString,
    paths: S.NonEmptyArray(S.NonEmptyString),
  }).pipe(
    $I.annoteSchema("GitWorkspace", {
      description: "Sets the repository, disposable scratch area, and historical paths to materialize.",
    })
  )
) {}

/**
 * Selects a historical revision and the source entry for each side.
 *
 * **Example** (Construct ModuleRequest)
 *
 * ```ts
 * import { ModuleRequest } from "@vidbee/differential-kit"
 * const example = ModuleRequest.make({ revision: "HEAD^", entry: "src/old.ts", headEntry: "src/current.ts" })
 * ```
 *
 * @category schemas
 * @since 0.0.0
 */
export class ModuleRequest extends S.Opaque<ModuleRequest, { readonly brand: unique symbol }>()(
  S.Struct({
    revision: S.NonEmptyString,
    entry: S.NonEmptyString,
    headEntry: S.optionalKey(S.NonEmptyString),
  }).pipe(
    $I.annoteSchema("ModuleRequest", {
      description: "Selects a historical revision and the source entry for each side.",
    })
  )
) {}

/**
 * Returns independently evaluated exports and the resolved base commit.
 *
 * **Example** (Construct ModulePair)
 *
 * ```ts
 * import { ModulePair } from "@vidbee/differential-kit"
 * const example = ModulePair.make({ commit: "fixture-commit", base: { count: 1 }, head: { count: 2 } })
 * ```
 *
 * @category schemas
 * @since 0.0.0
 */
export class ModulePair extends S.Opaque<ModulePair, { readonly brand: unique symbol }>()(
  S.Struct({
    commit: S.NonEmptyString,
    base: S.Unknown,
    head: S.Unknown,
  }).pipe(
    $I.annoteSchema("ModulePair", {
      description: "Returns independently evaluated exports and the resolved base commit.",
    })
  )
) {}

/**
 * Defines a unique source replacement and the exact Vitest file and case expected to fail.
 *
 * **Example** (Construct Plant)
 *
 * ```ts
 * import { Plant } from "@vidbee/differential-kit"
 * const example = Plant.make({ id: "drop-null", file: "src/parser.ts", before: "return null", after: "return 0", failureFile: "test/parser.test.ts", failure: "preserves null" })
 * ```
 *
 * @category schemas
 * @since 0.0.0
 */
export class Plant extends S.Opaque<Plant, { readonly brand: unique symbol }>()(
  S.Struct({
    id: S.NonEmptyString,
    file: S.NonEmptyString,
    before: S.NonEmptyString,
    after: S.String,
    failureFile: S.NonEmptyString,
    failure: S.NonEmptyString,
  }).pipe(
    $I.annoteSchema("Plant", {
      description: "Defines a unique source replacement and the exact Vitest file and case expected to fail.",
    })
  )
) {}

/**
 * Defines the files, focused Vitest command, log path and mutations for a disposable run.
 *
 * **Example** (Construct PlantRequest)
 *
 * ```ts
 * import { PlantRequest } from "@vidbee/differential-kit"
 * const example = PlantRequest.make({ root: "/checkout", scratch: "/checkout/.cache/plants", paths: ["src", "test"], log: "plants.log", command: ["bunx", "--bun", "vitest", "run"], plants: [] })
 * ```
 *
 * @category schemas
 * @since 0.0.0
 */
export class PlantRequest extends S.Opaque<PlantRequest, { readonly brand: unique symbol }>()(
  S.Struct({
    ...GitWorkspace.fields,
    log: S.NonEmptyString,
    command: S.NonEmptyArray(S.NonEmptyString),
    timeoutMs: S.optionalKey(S.Int.check(S.isGreaterThan(0), S.isLessThanOrEqualTo(2_147_483_647))),
    plants: S.Array(Plant),
  }).pipe(
    $I.annoteSchema("PlantRequest", {
      description: "Defines the files, focused Vitest command, log path and mutations for a disposable run.",
    })
  )
) {}

/**
 * Records whether a selected test demonstrated a defect, along with the process exit.
 *
 * **Example** (Construct PlantResult)
 *
 * ```ts
 * import { PlantResult } from "@vidbee/differential-kit"
 * const example = PlantResult.make({ id: "drop-null", status: "killed", exit: 1 })
 * ```
 *
 * @category schemas
 * @since 0.0.0
 */
export class PlantResult extends S.Opaque<PlantResult, { readonly brand: unique symbol }>()(
  S.Struct({
    id: S.NonEmptyString,
    status: LiteralKit(["killed", "survived", "inconclusive"]),
    exit: S.NullOr(S.Int),
  }).pipe(
    $I.annoteSchema("PlantResult", {
      description: "Records whether a selected test demonstrated a defect, along with the process exit.",
    })
  )
) {}
