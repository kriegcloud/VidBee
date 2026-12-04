import { $DesktopId } from "@vidbee/identity/packages";
import { LiteralKit } from "@vidbee/schema/LiteralKit";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as S from "effect/Schema";
import { HistoryRpcs } from "../../../shared/History.rpc.js";
import { traceRendererCall } from "../../../shared/RendererTracePolicy.service.js";
import { DesktopRpcClient } from "../transport/ElectronRpcClient.layer.js";
import { acknowledgeCommand, acknowledgementFailure } from "./Downloads.atoms.js";
import type { Token } from "../transport/DocumentDelivery.model.js";
import type { AcknowledgementFailure, CompletionPolicy, DownloadCompletion } from "./Downloads.atoms.js";

const $History = $DesktopId.create("renderer/src/store/History.atoms");
/**
 * Names the history list read. Hydration waits for that reply's own cuts and does not join an event watermark.
 *
 * **Example** (Accept the history list command)
 *
 * ```ts
 * import { HistoryListProcedure } from "./History.atoms.js"
 * import * as S from "effect/Schema"
 * import * as Result from "effect/Result"
 * export const decoded = S.decodeResult(HistoryListProcedure)("History.GetHistory");
 * Result.isSuccess(decoded) // => true
 * ```
 *
 * @category schemas
 * @since 0.0.0
 */
export const HistoryListProcedure = LiteralKit(["History.GetHistory"]).pipe(
  $History.annoteSchema("HistoryListProcedure", {
    description: "History list read. Hydration waits for that reply's own cuts.",
  })
);

/**
 * Names the single-row history read used after a terminal download.
 *
 * **Example** (Accept the history-by-id command)
 *
 * ```ts
 * import { HistoryByIdProcedure } from "./History.atoms.js"
 * import * as S from "effect/Schema"
 * import * as Result from "effect/Result"
 * export const decoded = S.decodeResult(HistoryByIdProcedure)("History.GetHistoryById");
 * Result.isSuccess(decoded) // => true
 * ```
 *
 * @category schemas
 * @since 0.0.0
 */
export const HistoryByIdProcedure = LiteralKit(["History.GetHistoryById"]).pipe(
  $History.annoteSchema("HistoryByIdProcedure", {
    description: "Single-row history read used after a terminal download.",
  })
);

/**
 * IR-5 switch. Production leaves it unset so two hydrations finish in the order their own cuts arrive.
 *
 * **Example** (Build the detached policy)
 *
 * ```ts
 * import { HydrationPolicy } from "./History.atoms.js"
 * export const detached = HydrationPolicy.make({});
 * detached.joinWatermark // => undefined
 * ```
 *
 * @category schemas
 * @since 0.0.0
 */
export class HydrationPolicy extends S.Class<HydrationPolicy, { readonly brand: unique symbol }>(
  $History`HydrationPolicy`
)(
  {
    joinWatermark: S.Boolean.pipe(S.optional),
  },
  $History.annoteClass("HydrationPolicy", {
    description: "When set, hydration waits for a shared watermark before either row is exposed.",
  })
) {}

/**
 * Runs history removals one after another. A later failure is exposed only after that step's cuts.
 *
 * **Example** (Run no removals)
 *
 * ```ts
 * import { removeHistorySerial } from "./History.atoms.js"
 * export const empty = removeHistorySerial([]);
 * void empty
 * ```
 *
 * @category effects
 * @since 0.0.0
 */
export const removeHistorySerial = Effect.fnUntraced(function* (
  steps: ReadonlyArray<Effect.Effect<DownloadCompletion, AcknowledgementFailure>>,
  policy?: CompletionPolicy
) {
  let value: unknown = false;
  for (const step of steps) {
    value = yield* acknowledgeCommand(step, policy);
    // The next cut must be registered on a later turn. A continuation that
    // suspends again inside the current cut's resume never reaches the gate.
    yield* Effect.yieldNow;
  }
  return value;
}, traceRendererCall("History.removeSerial"));

/**
 * Forks history reads and records the order their own completions are exposed. A shared watermark is not joined unless the policy says so.
 *
 * **Example** (Hydrate no rows)
 *
 * ```ts
 * import { hydrateHistory } from "./History.atoms.js"
 * export const none = hydrateHistory([]);
 * void none
 * ```
 *
 * @category effects
 * @since 0.0.0
 */
export const hydrateHistory = Effect.fnUntraced(function* (
  reads: ReadonlyArray<Effect.Effect<DownloadCompletion, AcknowledgementFailure>>,
  policy?: HydrationPolicy,
  watermark?: Effect.Effect<void, AcknowledgementFailure>
) {
  const order: number[] = [];
  const values: unknown[] = [];
  const exposeOne = Effect.fnUntraced(function* (
    read: Effect.Effect<DownloadCompletion, AcknowledgementFailure>,
    current: number
  ) {
    const value = yield* acknowledgeCommand(read);
    order.push(current);
    values.push(value);
    return value;
  }, traceRendererCall("History.hydrateOne"));
  if (policy?.joinWatermark === true) {
    for (let index = 0; index < reads.length; index += 1) {
      const read = reads[index];
      if (read === undefined) continue;
      yield* exposeOne(read, index);
    }
    if (watermark !== undefined) yield* watermark;
    return { order, values };
  }
  const fibers: Array<Fiber.Fiber<unknown, AcknowledgementFailure>> = [];
  for (let index = 0; index < reads.length; index += 1) {
    const read = reads[index];
    if (read === undefined) continue;
    const child = yield* Effect.forkChild(exposeOne(read, index));
    fibers.push(child);
  }
  for (const fiber of fibers) yield* Fiber.join(fiber);
  return { order, values };
}, traceRendererCall("History.hydrate"));

/**
 * Reads the history list through the document client.
 *
 * **Example** (Name the list command)
 *
 * ```ts
 * import { readHistory, HistoryListProcedure } from "./History.atoms.js"
 * export const procedure = HistoryListProcedure.literals[0];
 * void readHistory
 * procedure // => "History.GetHistory"
 * ```
 *
 * @category effects
 * @since 0.0.0
 */
export const readHistory = Effect.fnUntraced(function* (token: Token) {
  const transport = yield* DesktopRpcClient;
  const client = yield* transport.makeClient(HistoryRpcs);
  return yield* acknowledgeCommand(
    client["History.GetHistory"]({ token }).pipe(Effect.mapError((error) => acknowledgementFailure(error)))
  );
}, traceRendererCall("History.readHistory"));

/**
 * Reads one history row through the document client.
 *
 * **Example** (Name the by-id command)
 *
 * ```ts
 * import { readHistoryById, HistoryByIdProcedure } from "./History.atoms.js"
 * export const procedure = HistoryByIdProcedure.literals[0];
 * void readHistoryById
 * procedure // => "History.GetHistoryById"
 * ```
 *
 * @category effects
 * @since 0.0.0
 */
export const readHistoryById = Effect.fnUntraced(function* (id: string) {
  const transport = yield* DesktopRpcClient;
  const client = yield* transport.makeClient(HistoryRpcs);
  return yield* acknowledgeCommand(
    client["History.GetHistoryById"]({ id }).pipe(Effect.mapError((error) => acknowledgementFailure(error)))
  );
}, traceRendererCall("History.readHistoryById"));
