import { $DifferentialKitId } from "@vidbee/identity/packages";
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

const $I = $DifferentialKitId.create("Differential.service");

/**
 * Captures event and log arguments synchronously at the call site.
 *
 * @category models
 * @since 0.0.0
 */
export interface Observations {
  readonly emit: (event: string, ...args: ReadonlyArray<unknown>) => void;
  readonly log: (method: string, ...args: ReadonlyArray<unknown>) => void;
}

/**
 * Sets microtask limits and exact references for an observed scenario.
 *
 * @category models
 * @since 0.0.0
 */
export interface ObserveOptions {
  readonly afterSettlementTurns?: number;
  readonly identities?: Readonly<Record<string, unknown>>;
  readonly maxTurns?: number;
}

/**
 * Records, compares, and mutation-tests behavior observed in port scenarios.
 *
 * **Example** (Observe a synchronous result)
 *
 * ```ts
 * import { DifferentialKit } from "@vidbee/differential-kit"
 * import { Effect } from "effect"
 * const observed = DifferentialKit.use((kit) => kit.observe({ invoke: () => ["a", "b"] }))
 * const outcome = observed.pipe(Effect.map(({ settlement }) => settlement.kind))
 * ```
 *
 * @category services
 * @since 0.0.0
 */
export class DifferentialKit extends Context.Service<
  DifferentialKit,
  {
    readonly matrix: (
      declaration: typeof InputDeclaration.Encoded & {
        readonly classify: (id: string, input: unknown) => typeof ReachabilityEvidence.Encoded;
      }
    ) => ReadonlyArray<InputVector>;
    readonly observe: (
      request: ObserveOptions & { readonly invoke: (observations: Observations) => unknown }
    ) => Effect.Effect<Outcome, DifferentialError>;
    readonly compare: (
      rows: ReadonlyArray<{ readonly vector: InputVector; readonly base: Outcome; readonly head: Outcome }>
    ) => Comparison;
    readonly plants: (
      request: typeof PlantRequest.Encoded
    ) => Effect.Effect<ReadonlyArray<PlantResult>, DifferentialError>;
  }
>()($I`DifferentialKit`) {}
