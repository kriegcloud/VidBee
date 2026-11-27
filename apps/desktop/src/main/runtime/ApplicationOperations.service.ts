import * as Context from "effect/Context";
import type * as Effect from "effect/Effect";
import type * as Exit from "effect/Exit";
import type { DeliveryError } from "../../renderer/src/transport/DocumentDelivery.errors.js";
import type { OperationCohort } from "./ApplicationOperations.model.js";

/**
 * Chooses the cohort for handlers constructed by a transport server; standalone
 * application handlers retain foundation lifetime unless explicitly provided.
 *
 * **Example** (Select a server cohort)
 * ```ts
 * import { OperationCohortSelection } from "./ApplicationOperations.service.js";
 * import * as Effect from "effect/Effect";
 * const selected = Effect.provideService(Effect.void, OperationCohortSelection, "transport");
 * void selected;
 * ```
 * @category services
 * @since 0.0.0
 */
export const OperationCohortSelection = Context.Reference<typeof OperationCohort.Type>(
  "vidbee/main/runtime/OperationCohortSelection",
  { defaultValue: () => "foundation" }
);

/**
 * Separates logical result availability from native release. Growth, cleanup registration and completion are refused after settlement begins; released fails if cleanup ownership could not be discharged.
 *
 * @category type-level
 * @since 0.0.0
 */
export interface OperationHandle<A, E> {
  readonly complete: (exit: Exit.Exit<A, E>) => Effect.Effect<void, DeliveryError>;
  readonly grow: (bytes: number) => Effect.Effect<void, DeliveryError>;
  readonly logical: Effect.Effect<Exit.Exit<A, E>>;
  readonly originAccount: string;
  readonly registerCleanup: (cleanup: Effect.Effect<void>) => Effect.Effect<void, DeliveryError>;
  readonly released: Effect.Effect<void, DeliveryError>;
}
/**
 * Accepts application-scoped native work with settlement ownership established before the handle is returned; closeAdmission rejects foundation work and drain waits for foundation ownership to settle. Transport work remains process-lived, including after foundation disposal.
 *
 * @category type-level
 * @since 0.0.0
 */
export interface OperationOwner {
  readonly accept: <A, E>(options: {
    readonly cohort?: typeof OperationCohort.Type;
    readonly originAccount: string;
    readonly reserveBytes: number;
    readonly run: (handle: OperationHandle<A, E>) => Effect.Effect<void>;
  }) => Effect.Effect<OperationHandle<A, E>, DeliveryError>;
  readonly closeAdmission: Effect.Effect<void>;
  readonly drain: Effect.Effect<void, DeliveryError>;
}
/**
 * Provides application-owned work that survives individual renderer requests; close admission before draining during shutdown, and await released when native ownership must be settled.
 *
 * **Example** (Use ApplicationOperations with its owner)
 *
 * ```ts
 * import { ApplicationOperations } from "./ApplicationOperations.service.js"
 * import * as Effect from "effect/Effect"
 * export const shutdown = ApplicationOperations.use((owner) => owner.closeAdmission.pipe(Effect.andThen(owner.drain)));
 * // Provide the application owner and run shutdown before disposing its scope.
 * ```
 *
 * @category services
 * @since 0.0.0
 */
export class ApplicationOperations extends Context.Service<ApplicationOperations, OperationOwner>()(
  "vidbee/main/runtime/ApplicationOperations.service/ApplicationOperations"
) {}
