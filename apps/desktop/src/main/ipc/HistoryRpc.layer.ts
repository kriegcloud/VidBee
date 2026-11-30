import * as Effect from "effect/Effect";
import { failure } from "../../renderer/src/transport/DocumentDelivery.errors.js";
import { measureValue } from "../../renderer/src/transport/ElectronRpc.model.js";
import { DownloadsFailure } from "../../shared/Downloads.model.js";
import { HistoryRpcs } from "../../shared/History.rpc.js";
import { traceRendererCall } from "../../shared/RendererTracePolicy.service.js";
import { History } from "../lib/History.service.js";
import { OperationCohortSelection } from "../runtime/ApplicationOperations.service.js";
import { observeLegacyOwner } from "./LegacyRejectionBoundary.layer.js";
import { DownloadsFamily, TranscriptFamily } from "./RegistrationPolicy.model.js";
import type { Cut } from "../../renderer/src/transport/DocumentDelivery.model.js";
import type { LegacyOwnerRejection } from "../lib/LegacyOwnerRejection.model.js";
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
export const makeHistoryRpcHandlers = Effect.fnUntraced(function* (owner: {
  readonly subscriptions: ReturnType<typeof makeSubscriptions>;
  readonly operations: OperationOwner;
  readonly originAccount: string;
}) {
  const history = yield* History;
  const cohort = yield* OperationCohortSelection;
  const complete = Effect.fnUntraced(function* <Value>(
    action: () => Effect.Effect<Value, MainFailure | LegacyOwnerRejection>,
    mutation: boolean,
    channel: string
  ) {
    // Bind before accepting native work, and retain these exact incarnations.
    const dependencies = yield* Effect.forEach(
      mutation ? [DownloadsFamily, TranscriptFamily] : [],
      (family) => owner.subscriptions.bindOptional(family),
      { concurrency: 1 }
    );
    const execute = Effect.fnUntraced(function* () {
      const exit = yield* observeLegacyOwner({
        operation: channel,
        kind: "persistence",
        boundary: { channel, kind: "registrar" },
        body: action,
      }).pipe(
        Effect.catch((error) =>
          Effect.succeed({
            _tag: "Failure",
            error: DownloadsFailure.make({
              operation: error.operation,
              message: error._tag === "MainFailure" ? error.legacyMessage : "Legacy handler rejection",
              kind: "persistence",
            }),
          } satisfies { readonly _tag: "Failure"; readonly error: DownloadsFailure })
        )
      );
      const cuts: Cut[] = [];
      for (const dependency of dependencies) cuts.push(...(yield* dependency.capture));
      return { exit, cuts };
    }, traceRendererCall("HistoryRpc.execute"));
    const operation = yield* owner.operations.accept<
      Effect.Success<ReturnType<typeof execute>>,
      Effect.Error<ReturnType<typeof execute>>
    >({
      cohort,
      originAccount: owner.originAccount,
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
      }, traceRendererCall("HistoryRpc.run")),
    });
    return yield* Effect.flatten(operation.logical);
  }, traceRendererCall("HistoryRpc.complete"));
  return HistoryRpcs.of({
    "History.GetHistory": Effect.fnUntraced(function* ({ token }) {
      yield* owner.subscriptions.requireFamily(token, DownloadsFamily);
      return yield* complete(() => history.getHistory, false, "history.getHistory");
    }, traceRendererCall("HistoryRpc.GetHistory")),
    "History.GetHistoryById": ({ id }) => complete(() => history.getHistoryById(id), false, "history.getHistoryById"),
    "History.AddHistoryItem": ({ item }) =>
      complete(() => history.addHistoryItem(item), false, "history.addHistoryItem"),
    "History.RemoveHistoryItem": ({ id }) =>
      complete(() => history.removeHistoryItem(id), true, "history.removeHistoryItem"),
    "History.RemoveHistoryItems": ({ ids }) =>
      complete(() => history.removeHistoryItems(ids), true, "history.removeHistoryItems"),
    "History.RemoveHistoryByPlaylistId": ({ playlistId }) =>
      complete(() => history.removeHistoryByPlaylistId(playlistId), true, "history.removeHistoryByPlaylistId"),
    "History.ClearHistory": () => complete(() => history.clearHistory, true, "history.clearHistory"),
    "History.GetHistoryCount": () => complete(() => history.getHistoryCount, false, "history.getHistoryCount"),
  });
}, traceRendererCall("HistoryRpc.make"));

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
