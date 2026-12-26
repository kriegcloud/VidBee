import * as Context from "effect/Context";
import type * as Effect from "effect/Effect";
import type * as S from "effect/Schema";
import type {
  DesktopChange,
  DesktopEventCursorProblem,
  DesktopEventPage,
  DesktopEventsRequest,
} from "../../../shared/DesktopEvents.model.js";

/**
 * The operations of the event log. `publish` refuses a change that does not fit the schema. `read` copies events and
 * never takes them away, so any number of agents can follow the log side by side.
 *
 * @category models
 * @since 0.0.0
 */
export interface DesktopEventLogShape {
  readonly publish: (change: DesktopChange) => Effect.Effect<void, S.SchemaError>;
  readonly read: (request: DesktopEventsRequest) => Effect.Effect<DesktopEventPage, DesktopEventCursorProblem>;
}
/**
 * Remembers the latest changes of this run of the application, so that agents can ask what they missed.
 *
 * **Example** (Report changed settings)
 *
 * ```ts
 * import * as Effect from "effect/Effect"
 * import { DesktopEventLog } from "./DesktopEventLog.service.js"
 * export const settingsChanged = Effect.flatMap(DesktopEventLog, (log) => log.publish({ kind: "settingsChanged" }))
 * ```
 *
 * @category services
 * @since 0.0.0
 */
export class DesktopEventLog extends Context.Service<DesktopEventLog, DesktopEventLogShape>()(
  "vidbee/main/lib/events/DesktopEventLog.service/DesktopEventLog"
) {}
