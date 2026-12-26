import { $DesktopId } from "@vidbee/identity/packages";
import { LiteralKit } from "@vidbee/schema/LiteralKit";
import { TaskStatus } from "@vidbee/task-queue/Task.model";
import * as S from "effect/Schema";
import { ListState } from "./Transcript.model.js";
import { YtDlpKernelState } from "./types/ytdlp-kernel.js";

const $I = $DesktopId.create("shared/DesktopEvents.model");
const id = S.NonEmptyString.check(S.isMaxLength(300)).pipe(
  $I.annoteSchema("id", { description: "The id of a record that a tool can read." })
);
const count = S.Int.check(S.isGreaterThanOrEqualTo(0)).pipe(
  $I.annoteSchema("count", { description: "A non-negative number of records." })
);

/**
 * Everything the event log can report. Each kind says that something changed and where to look, never the content.
 *
 * **Example** (Follow only downloads)
 *
 * ```ts
 * import type { DesktopEventKind } from "./DesktopEvents.model.js"
 * export const kinds: ReadonlyArray<DesktopEventKind> = ["taskChanged", "taskRemoved", "startFailed"]
 * ```
 *
 * @category schemas
 * @since 0.0.0
 */
export const DesktopEventKind = LiteralKit([
  "deepLink",
  "mediaOpened",
  "taskChanged",
  "taskRemoved",
  "startFailed",
  "transcriptChanged",
  "modelsChanged",
  "engineChanged",
  "mapRunChanged",
  "mapsChanged",
  "partyLibraryChanged",
  "partyBatchChanged",
  "partyCollectionChanged",
  "partyHealthChanged",
  "agentChanged",
  "promptRunChanged",
  "subscriptionsChanged",
  "settingsChanged",
  "aiSettingsChanged",
  "creditsChanged",
]).pipe($I.annoteSchema("DesktopEventKind", { description: "The part of the application that changed." }));
/**
 * Decoded event kind. See {@link DesktopEventKind} for the codec.
 *
 * @category models
 * @since 0.0.0
 */
export type DesktopEventKind = typeof DesktopEventKind.Type;

/**
 * The moments in the life of a conversation that an agent can act on. Streamed text and tool output are left out,
 * because `get_agent_events` replays them by itself.
 *
 * **Example** (Recognize a run that waits for a person)
 *
 * ```ts
 * import type { AgentMoment } from "./DesktopEvents.model.js"
 * export const waits = (moment: AgentMoment) => moment === "tool.approval-requested"
 * ```
 *
 * @category schemas
 * @since 0.0.0
 */
export const AgentMoment = LiteralKit([
  "run.started",
  "run.completed",
  "run.aborted",
  "run.error",
  "run.interrupted",
  "tool.approval-requested",
  "tool.approved",
  "tool.denied",
  "thread.created",
  "thread.deleted",
  "thread.renamed",
  "thread.branch-selected",
]).pipe($I.annoteSchema("AgentMoment", { description: "A start, an end, an approval or a change of a conversation." }));
/**
 * Decoded moment of a conversation. See {@link AgentMoment} for the codec.
 *
 * @category models
 * @since 0.0.0
 */
export type AgentMoment = typeof AgentMoment.Type;

/**
 * What changed: a kind with ids and short states only. Titles, file paths, error texts and chat or transcript text
 * never get in here, because the log is kept for every agent. The one address, the target of an opened link, loses
 * its sign-in when it is recorded, and is null when it was too long to keep.
 *
 * **Example** (Describe a finished download)
 *
 * ```ts
 * import type { DesktopChange } from "./DesktopEvents.model.js"
 * export const finished: DesktopChange = {
 *   kind: "taskChanged",
 *   taskId: "task-quartz",
 *   from: "processing",
 *   to: "completed"
 * }
 * ```
 *
 * @category schemas
 * @since 0.0.0
 */
export const DesktopChange = S.Union([
  S.Struct({
    kind: S.Literal("deepLink"),
    url: S.NullOr(S.String.check(S.isMaxLength(4096))),
    type: LiteralKit(["single", "playlist"]),
    oneClick: S.Boolean,
  }),
  S.Struct({
    kind: S.Literal("mediaOpened"),
    taskIds: S.Array(id).check(S.isMaxLength(20)),
    accepted: count,
    rejected: count,
  }),
  S.Struct({ kind: S.Literal("taskChanged"), taskId: id, from: S.NullOr(TaskStatus), to: TaskStatus }),
  S.Struct({ kind: LiteralKit(["taskRemoved", "startFailed"]), taskId: id }),
  S.Struct({ kind: S.Literal("transcriptChanged"), downloadId: id, status: ListState }),
  S.Struct({ kind: S.Literal("engineChanged"), state: YtDlpKernelState }),
  S.Struct({
    kind: S.Literal("mapRunChanged"),
    runId: id,
    partyId: S.NullOr(id),
    phase: LiteralKit(["loading", "mapping", "downloading", "finished", "cancelled", "paused"]),
    problem: S.NullOr(LiteralKit(["storageError", "invalid"])),
    errorCount: count,
  }),
  S.Struct({ kind: S.Literal("partyLibraryChanged"), complete: S.Boolean }),
  S.Struct({
    kind: S.Literal("partyBatchChanged"),
    batchId: id,
    phase: LiteralKit(["running", "paused", "complete", "cancelled"]),
  }),
  S.Struct({ kind: S.Literal("partyCollectionChanged"), collectionId: id }),
  S.Struct({ kind: S.Literal("agentChanged"), threadId: id, runId: S.NullOr(id), moment: AgentMoment }),
  S.Struct({
    kind: S.Literal("promptRunChanged"),
    downloadId: id,
    promptId: id,
    status: LiteralKit(["idle", "running", "completed", "aborted", "error"]),
  }),
  S.Struct({
    kind: LiteralKit([
      "modelsChanged",
      "mapsChanged",
      "partyHealthChanged",
      "subscriptionsChanged",
      "settingsChanged",
      "aiSettingsChanged",
      "creditsChanged",
    ]),
  }),
]).pipe($I.annoteSchema("DesktopChange", { description: "One change of the application as ids and short states." }));
/**
 * Decoded change. See {@link DesktopChange} for the codec.
 *
 * @category models
 * @since 0.0.0
 */
export type DesktopChange = typeof DesktopChange.Type;

/**
 * One recorded change with its place in the log. Ids count up from 1 in each run of the application.
 *
 * **Example** (List the ids of the changed downloads)
 *
 * ```ts
 * import type { DesktopEvent } from "./DesktopEvents.model.js"
 * export const taskOf = ({ change }: DesktopEvent) => ("taskId" in change ? change.taskId : null)
 * ```
 *
 * @category schemas
 * @since 0.0.0
 */
export const DesktopEvent = S.Struct({
  id: S.Int.check(S.isGreaterThanOrEqualTo(1)),
  at: S.String,
  change: DesktopChange,
}).pipe($I.annoteSchema("DesktopEvent", { description: "A change, its number and the ISO time it was recorded." }));
/**
 * Decoded event. See {@link DesktopEvent} for the codec.
 *
 * @category models
 * @since 0.0.0
 */
export type DesktopEvent = typeof DesktopEvent.Type;

/**
 * A question for the changes after a cursor. The answer never waits for new changes.
 *
 * **Example** (Continue after an earlier answer)
 *
 * ```ts
 * import type { DesktopEventPage, DesktopEventsRequest } from "./DesktopEvents.model.js"
 * export const following = ({ next }: DesktopEventPage): DesktopEventsRequest => ({ after: next, limit: 50 })
 * ```
 *
 * @category schemas
 * @since 0.0.0
 */
export const DesktopEventsRequest = S.Struct({
  after: S.optionalKey(
    S.NonEmptyString.check(S.isMaxLength(128)).annotate({
      description: "The value next of the last answer, unchanged. Leave it out in the first call.",
    })
  ),
  kinds: S.optionalKey(
    S.Array(DesktopEventKind)
      .check(S.isMinLength(1), S.isMaxLength(DesktopEventKind.literals.length))
      .annotate({ description: "Only these kinds. Keep the same kinds from call to call. All kinds when left out." })
  ),
  limit: S.optionalKey(
    S.Int.check(S.isBetween({ minimum: 1, maximum: 200 })).annotate({
      description: "The most events to return, 1 to 200. 50 when left out.",
    })
  ),
}).pipe($I.annoteSchema("DesktopEventsRequest", { description: "A cursor, the wanted kinds and a page size." }));
/**
 * Decoded question. See {@link DesktopEventsRequest} for the codec.
 *
 * @category models
 * @since 0.0.0
 */
export type DesktopEventsRequest = typeof DesktopEventsRequest.Type;

/**
 * What to read again after a gap. `lost` says what no tool can bring back, or null when the tools give the full state.
 *
 * **Example** (List the tools to call)
 *
 * ```ts
 * import * as A from "effect/Array"
 * import type { DesktopEventRecovery } from "./DesktopEvents.model.js"
 * export const tools = (rows: ReadonlyArray<DesktopEventRecovery>) => A.dedupe(A.flatMap(rows, (row) => row.tools))
 * ```
 *
 * @category schemas
 * @since 0.0.0
 */
export const DesktopEventRecovery = S.Struct({
  kinds: S.Array(DesktopEventKind),
  tools: S.Array(S.String),
  lost: S.NullOr(S.String),
}).pipe(
  $I.annoteSchema("DesktopEventRecovery", { description: "The tools that give the present state of some kinds." })
);
/**
 * Decoded recovery row. See {@link DesktopEventRecovery} for the codec.
 *
 * @category models
 * @since 0.0.0
 */
export type DesktopEventRecovery = typeof DesktopEventRecovery.Type;

/**
 * The changes after the cursor, oldest first. `gap` is null unless changes of the wanted kinds were lost: `evicted`
 * when the log had no room for them, `restarted` when the cursor comes from an earlier run of the application.
 *
 * **Example** (Find out whether the state must be read again)
 *
 * ```ts
 * import type { DesktopEventPage } from "./DesktopEvents.model.js"
 * export const mustReload = ({ gap }: DesktopEventPage) => gap !== null
 * ```
 *
 * @category schemas
 * @since 0.0.0
 */
export const DesktopEventPage = S.Struct({
  events: S.Array(DesktopEvent),
  next: S.String,
  more: S.Boolean,
  gap: S.NullOr(
    S.Struct({
      reason: LiteralKit(["evicted", "restarted"]),
      kinds: S.Array(DesktopEventKind),
      resync: S.Array(DesktopEventRecovery),
    })
  ),
}).pipe(
  $I.annoteSchema("DesktopEventPage", {
    description: "Events after a cursor, the next cursor, whether more wait, and what was lost.",
  })
);
/**
 * Decoded answer. See {@link DesktopEventPage} for the codec.
 *
 * @category models
 * @since 0.0.0
 */
export type DesktopEventPage = typeof DesktopEventPage.Type;

/**
 * The cursor was not made by this log. A cursor of an earlier run is not an error but a gap.
 *
 * **Example** (Refuse a cursor)
 *
 * ```ts
 * import { DesktopEventCursorProblem } from "./DesktopEvents.model.js"
 * export const problem = DesktopEventCursorProblem.make({
 *   message: "Unknown cursor. Call again without after."
 * })
 * ```
 *
 * @category errors
 * @since 0.0.0
 */
export class DesktopEventCursorProblem extends S.TaggedError<
  DesktopEventCursorProblem,
  { readonly brand: unique symbol }
>()(
  "DesktopEventCursorProblem",
  { message: S.String },
  $I.annoteError("DesktopEventCursorProblem", { description: "A cursor that no answer of the event log contained." })
) {}
