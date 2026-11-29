import { LiteralKit } from "@vidbee/schema/LiteralKit";
import * as S from "effect/Schema";

const NonNegativeInt = S.Int.check(S.isGreaterThanOrEqualTo(0));

export const Reachability = LiteralKit(["production-reachable", "exotic-only"]);
export const ReachabilityEvidence = S.Struct({ tag: Reachability, reason: S.NonEmptyString });

export const InputVector = S.Struct({
  id: S.NonEmptyString,
  input: S.Unknown,
  ...ReachabilityEvidence.fields,
});
export type InputVector = typeof InputVector.Type;

export const InputKind = LiteralKit(["string", "number", "boolean", "array", "object"]);
export const InputDeclaration = S.Struct({
  kind: InputKind,
  valid: S.Unknown,
  path: S.optionalKey(S.String.pipe(S.Array)),
  boundaryLengths: S.optionalKey(NonNegativeInt.pipe(S.Array)),
});
export type InputDeclaration = typeof InputDeclaration.Type;

export const CandidateInput = S.Struct({ id: S.NonEmptyString, input: S.Unknown });
export type CandidateInput = typeof CandidateInput.Type;

export const Snapshot = S.Array(S.Unknown);
export type Snapshot = typeof Snapshot.Type;

export const TraceItem = S.Struct({
  kind: LiteralKit(["event", "log", "settlement"]),
  name: S.String,
  turn: NonNegativeInt,
  args: Snapshot,
});
export type TraceItem = typeof TraceItem.Type;

export const FailureObservation = S.Struct({
  raw: S.Unknown,
  className: S.optionalKey(S.String),
  message: S.optionalKey(S.String),
  cause: Snapshot,
  identity: S.optionalKey(S.String),
  value: Snapshot,
});

export const Settlement = S.Union([
  S.Struct({
    kind: LiteralKit(["returned", "resolved"]),
    value: Snapshot,
    turn: NonNegativeInt,
  }),
  S.Struct({
    kind: LiteralKit(["thrown", "rejected"]),
    failure: FailureObservation,
    turn: NonNegativeInt,
  }),
]);
export type Settlement = typeof Settlement.Type;

export const Outcome = S.Struct({ settlement: Settlement, trace: S.Array(TraceItem) });
export type Outcome = typeof Outcome.Type;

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
]);
export const Difference = S.Struct({
  vector: InputVector,
  field: DifferenceField,
  base: S.Unknown,
  head: S.Unknown,
});
export type Difference = typeof Difference.Type;

export const Comparison = S.Struct({
  differences: S.Array(Difference),
  productionReachable: NonNegativeInt,
  exoticOnly: NonNegativeInt,
});
export type Comparison = typeof Comparison.Type;

export const GitWorkspace = S.Struct({
  root: S.NonEmptyString,
  scratch: S.NonEmptyString,
  paths: S.NonEmptyArray(S.NonEmptyString),
});
export type GitWorkspace = typeof GitWorkspace.Type;

export const ModuleRequest = S.Struct({
  revision: S.NonEmptyString,
  entry: S.NonEmptyString,
  headEntry: S.optionalKey(S.NonEmptyString),
});
export type ModuleRequest = typeof ModuleRequest.Type;

export const ModulePair = S.Struct({
  commit: S.NonEmptyString,
  base: S.Unknown,
  head: S.Unknown,
});
export type ModulePair = typeof ModulePair.Type;

export const Plant = S.Struct({
  id: S.NonEmptyString,
  file: S.NonEmptyString,
  before: S.NonEmptyString,
  after: S.String,
  failure: S.NonEmptyString,
});
export type Plant = typeof Plant.Type;

export const PlantRequest = S.Struct({
  ...GitWorkspace.fields,
  log: S.NonEmptyString,
  command: S.NonEmptyArray(S.NonEmptyString),
  plants: S.Array(Plant),
});
export type PlantRequest = typeof PlantRequest.Type;

export const PlantResult = S.Struct({
  id: S.NonEmptyString,
  status: LiteralKit(["killed", "survived", "inconclusive"]),
  exit: S.NullOr(S.Int),
});
export type PlantResult = typeof PlantResult.Type;
