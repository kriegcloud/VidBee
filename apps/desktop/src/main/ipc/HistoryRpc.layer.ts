import * as Effect from "effect/Effect";
import * as Result from "effect/Result";
import { failure } from "../../renderer/src/transport/DocumentDelivery.errors.js";
import { measureValue } from "../../renderer/src/transport/ElectronRpc.model.js";
import { DownloadsFailure } from "../../shared/Downloads.model.js";
import { HistoryRpcs } from "../../shared/History.rpc.js";
import { History } from "../lib/History.service.js";
import { OperationCohortSelection } from "../runtime/ApplicationOperations.service.js";
import { DownloadsFamily, TranscriptFamily } from "./RegistrationPolicy.model.js";
import type { Cut } from "../../renderer/src/transport/DocumentDelivery.model.js";
import type { MainFailure } from "../lib/MainFailure.errors.js";
import type { OperationOwner } from "../runtime/ApplicationOperations.service.js";
import type { makeSubscriptions } from "./DocumentSubscriptions.service.js";

/**
 * Binds history RPCs to one authenticated logical client's existing subscription
 * owner and the application operation owner. Composition supplies the origin
 * account; no queue, subscription ledger or application runtime is allocated here.
 *
 * **Example** (Bind one client's history handlers)
 *
 * ```ts
 * import { makeHistoryRpcHandlers } from "./HistoryRpc.layer.js"
 * void makeHistoryRpcHandlers
 * // Supply the authenticated client's subscriptions and application operations.
 * ```
 *
 * @category constructors
 * @since 0.0.0
 */
export const makeHistoryRpcHandlers = Effect.fn("HistoryRpc.make")(function* (owner: {
  readonly subscriptions: ReturnType<typeof makeSubscriptions>;
  readonly operations: OperationOwner;
  readonly originAccount: string;
}) {
  const history = yield* History;
  const cohort = yield* OperationCohortSelection;
  const complete = Effect.fn("HistoryRpc.complete")(function* <Value>(
    action: Effect.Effect<Value, MainFailure>,
    mutation: boolean
  ) {
    // Bind before accepting native work, and retain these exact incarnations.
    const dependencies = yield* Effect.forEach(
      mutation ? [DownloadsFamily, TranscriptFamily] : [],
      (family) => owner.subscriptions.bindOptional(family),
      { concurrency: 1 }
    );
    const execute = Effect.fn("HistoryRpc.execute")(function* () {
      const result = yield* Effect.result(action);
      const exit:
        | { readonly _tag: "Success"; readonly value: Value }
        | { readonly _tag: "Failure"; readonly error: DownloadsFailure } = Result.isSuccess(result)
        ? { _tag: "Success", value: result.success }
        : {
            _tag: "Failure",
            error: DownloadsFailure.make({
              operation: result.failure.operation,
              message: result.failure.legacyMessage,
              kind: "persistence",
            }),
          };
      const cuts: Cut[] = [];
      for (const dependency of dependencies) cuts.push(...(yield* dependency.capture));
      return { exit, cuts };
    });
    const operation = yield* owner.operations.accept<
      Effect.Success<ReturnType<typeof execute>>,
      Effect.Error<ReturnType<typeof execute>>
    >({
      cohort,
      originAccount: owner.originAccount,
      reserveBytes: 4096,
      run: Effect.fn("HistoryRpc.run")(function* (handle) {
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
  return HistoryRpcs.of({
    "History.GetHistory": Effect.fn("HistoryRpc.GetHistory")(function* ({ token }) {
      yield* owner.subscriptions.requireFamily(token, DownloadsFamily);
      return yield* complete(history.getHistory, false);
    }),
    "History.GetHistoryById": ({ id }) =>
      complete(
        Effect.suspend(() => history.getHistoryById(id)),
        false
      ),
    "History.AddHistoryItem": ({ item }) =>
      complete(
        Effect.suspend(() => history.addHistoryItem(item)),
        false
      ),
    "History.RemoveHistoryItem": ({ id }) =>
      complete(
        Effect.suspend(() => history.removeHistoryItem(id)),
        true
      ),
    "History.RemoveHistoryItems": ({ ids }) =>
      complete(
        Effect.suspend(() => history.removeHistoryItems(ids)),
        true
      ),
    "History.RemoveHistoryByPlaylistId": ({ playlistId }) =>
      complete(
        Effect.suspend(() => history.removeHistoryByPlaylistId(playlistId)),
        true
      ),
    "History.ClearHistory": () => complete(history.clearHistory, true),
    "History.GetHistoryCount": () => complete(history.getHistoryCount, false),
  });
});

/**
 * Provides the frozen eight history RPC handlers without changing production
 * mounting; the caller must create this Layer separately for each logical client.
 *
 * **Example** (Provide a client's handler Layer)
 *
 * ```ts
 * import { historyRpcLayer } from "./HistoryRpc.layer.js"
 * void historyRpcLayer
 * // Provide History and pass the client's authenticated owners at composition.
 * ```
 *
 * @category layers
 * @since 0.0.0
 */
export const historyRpcLayer = (owner: Parameters<typeof makeHistoryRpcHandlers>[0]) =>
  HistoryRpcs.toLayer(makeHistoryRpcHandlers(owner));
