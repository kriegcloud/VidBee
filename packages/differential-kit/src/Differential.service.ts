import * as Context from "effect/Context";
import type * as Effect from "effect/Effect";
import type { DifferentialError } from "./Differential.errors.js";
import type {
  Comparison,
  InputDeclaration,
  InputVector,
  Outcome,
  PlantRequest,
  PlantResult,
  ReachabilityEvidence,
} from "./Differential.model.js";

export interface Observations {
  readonly emit: (event: string, ...args: ReadonlyArray<unknown>) => void;
  readonly log: (method: string, ...args: ReadonlyArray<unknown>) => void;
}

export interface ObserveOptions {
  readonly afterSettlementTurns?: number;
  readonly identities?: Readonly<Record<string, unknown>>;
  readonly maxTurns?: number;
}

export class DifferentialKit extends Context.Service<
  DifferentialKit,
  {
    readonly matrix: (
      declaration: InputDeclaration & {
        readonly classify: (id: string, input: unknown) => typeof ReachabilityEvidence.Type;
      }
    ) => ReadonlyArray<InputVector>;
    readonly observe: (
      request: ObserveOptions & { readonly invoke: (observations: Observations) => unknown }
    ) => Effect.Effect<Outcome, DifferentialError>;
    readonly compare: (
      rows: ReadonlyArray<{ readonly vector: InputVector; readonly base: Outcome; readonly head: Outcome }>
    ) => Comparison;
    readonly plants: (request: PlantRequest) => Effect.Effect<ReadonlyArray<PlantResult>, DifferentialError>;
  }
>()("@vidbee/differential-kit/Differential.service/DifferentialKit") {}
