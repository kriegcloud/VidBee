import * as Effect from "effect/Effect";
import * as Result from "effect/Result";
import * as Str from "effect/String";
import { failure } from "../../renderer/src/transport/DocumentDelivery.errors.js";
import { measureValue } from "../../renderer/src/transport/ElectronRpc.model.js";
import { DownloadsFailure } from "../../shared/Downloads.model.js";
import { ApplicationOperations, OperationCohortSelection } from "../runtime/ApplicationOperations.service.js";
import { ElectronRpcServer } from "./ElectronRpcServer.layer.js";
import type { DeliveryError } from "../../renderer/src/transport/DocumentDelivery.errors.js";
import type { FailureKind } from "../../shared/Downloads.model.js";
import type { MainFailure } from "../lib/MainFailure.errors.js";

/**
 * Accepts unary native work in the application owner. These groups have no observation dependencies; failures remain inside Completion.
 *
 * **Example** (Read the makeCompletionRpc adapter)
 *
 * ```ts
 * import { makeCompletionRpc } from "./CompletionRpc.layer.js";
 * void makeCompletionRpc;
 * ```
 *
 * @category constructors
 * @since 0.0.0
 */
export const makeCompletionRpc = Effect.fnUntraced(function* () {
  const server = yield* ElectronRpcServer;
  const operations = yield* ApplicationOperations;
  const cohort = yield* OperationCohortSelection;
  return Effect.fnUntraced(function* <A>(
    headers: Readonly<Record<string, string>>,
    body: () => Effect.Effect<A, MainFailure>,
    kind: FailureKind
  ) {
    const lease = yield* server.requestLease(headers);
    const execute = Effect.fnUntraced(function* () {
      const result = yield* Effect.result(Effect.suspend(body));
      return {
        exit: Result.isSuccess(result)
          ? ({ _tag: "Success", value: result.success } satisfies { readonly _tag: "Success"; readonly value: A })
          : ({
              _tag: "Failure",
              error: DownloadsFailure.make({
                operation: result.failure.operation,
                message: result.failure.legacyMessage,
                kind,
              }),
            } satisfies { readonly _tag: "Failure"; readonly error: DownloadsFailure }),
        cuts: [],
      };
    });
    const operation = yield* operations.accept<Effect.Success<ReturnType<typeof execute>>, DeliveryError>({
      cohort,
      originAccount: Str.split(lease.request.session, "/")[0] ?? "",
      reserveBytes: 4096,
      run: Effect.fnUntraced(function* (handle) {
        const exit = yield* Effect.exit(
          execute().pipe(
            Effect.tap((reply) => {
              const bytes = measureValue(reply);
              return bytes === undefined
                ? Effect.fail(failure("ObservationCapacity"))
                : bytes > 4096
                  ? handle.grow(bytes - 4096)
                  : Effect.void;
            })
          )
        );
        yield* handle.complete(exit).pipe(Effect.orDie);
      }),
    });
    return yield* Effect.flatten(operation.logical);
  });
});
