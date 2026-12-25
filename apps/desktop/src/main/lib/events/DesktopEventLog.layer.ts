import { removeSignIns } from "@vidbee/task-queue/classifier";
import * as A from "effect/Array";
import { uuidV4Unsafe } from "effect/crypto/SecureRandom";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as HashSet from "effect/HashSet";
import * as Layer from "effect/Layer";
import * as MutableHashMap from "effect/MutableHashMap";
import * as O from "effect/Option";
import * as Order from "effect/Order";
import * as S from "effect/Schema";
import { DesktopChange, DesktopEventCursorProblem, DesktopEventKind } from "../../../shared/DesktopEvents.model.js";
import { DesktopEventLog } from "./DesktopEventLog.service.js";
import type {
  DesktopEvent,
  DesktopEventPage,
  DesktopEventRecovery,
  DesktopEventsRequest,
} from "../../../shared/DesktopEvents.model.js";
import type { DesktopEventLogShape } from "./DesktopEventLog.service.js";

const defaultPage = 50;
const longestAddress = 4096;
const decode = S.decodeUnknownEffect(DesktopChange);

// These are few, and nothing else remembers them. They get their own list, so that busy downloads cannot push them out.
const rare = HashSet.make<ReadonlyArray<DesktopEventKind>>("deepLink", "mediaOpened", "mapRunChanged");
// Of these only the latest matters: the tool that reads the state shows it in full.
const latestOnly = HashSet.make<ReadonlyArray<DesktopEventKind>>(
  "transcriptChanged",
  "modelsChanged",
  "engineChanged",
  "mapsChanged",
  "partyLibraryChanged",
  "partyBatchChanged",
  "partyCollectionChanged",
  "partyHealthChanged",
  "promptRunChanged",
  "subscriptionsChanged",
  "settingsChanged",
  "aiSettingsChanged",
  "creditsChanged"
);
/** The record that a change of a latest-only kind is about. */
const subject = (change: DesktopChange): string => {
  if (change.kind === "transcriptChanged") return change.downloadId;
  if (change.kind === "promptRunChanged") return `${change.downloadId} ${change.promptId}`;
  if (change.kind === "partyBatchChanged") return change.batchId;
  return change.kind === "partyCollectionChanged" ? change.collectionId : "";
};
const replaces = (change: DesktopChange, { change: older }: DesktopEvent) =>
  HashSet.has(latestOnly, change.kind) && older.kind === change.kind && subject(older) === subject(change);

const recovery: ReadonlyArray<DesktopEventRecovery> = [
  {
    kinds: ["deepLink", "mediaOpened"],
    tools: ["list_tasks"],
    lost: "The opened links and files themselves. What they started is a task.",
  },
  {
    kinds: ["taskChanged", "taskRemoved", "startFailed"],
    tools: ["list_tasks", "get_task", "list_active_downloads", "list_download_history"],
    lost: null,
  },
  {
    kinds: ["transcriptChanged", "modelsChanged"],
    tools: ["list_transcripts", "get_transcript", "get_transcription_model_prep"],
    lost: null,
  },
  { kinds: ["engineChanged"], tools: ["get_app_status", "inspect_media_engine"], lost: null },
  {
    kinds: ["mapRunChanged", "mapsChanged"],
    tools: ["get_map_queue", "list_mapping_jobs", "list_party_mapped_posts"],
    lost: "How a mapping run ended that another run has replaced since.",
  },
  {
    kinds: ["partyLibraryChanged", "partyBatchChanged", "partyCollectionChanged", "partyHealthChanged"],
    tools: ["get_party_status", "list_party_download_batches", "list_party_collections", "get_party_health"],
    lost: null,
  },
  {
    kinds: ["agentChanged", "promptRunChanged"],
    tools: ["list_agent_threads", "get_agent_events", "get_ai_prompt_run"],
    lost: "Conversations that were deleted.",
  },
  { kinds: ["subscriptionsChanged"], tools: ["list_subscriptions"], lost: null },
  { kinds: ["settingsChanged", "aiSettingsChanged"], tools: ["get_settings", "get_ai_settings"], lost: null },
  // MERGE: the account lane adds get_ai_credits. Use { kinds: ["creditsChanged"], tools: ["get_ai_credits"], lost: null }.
  { kinds: ["creditsChanged"], tools: [], lost: "No tool reads the credits yet." },
];

/**
 * Build a log in memory. The numbers are the most events that the list of rare kinds and the list of all other kinds
 * keep. `run` names this run of the application: a cursor with another name comes from an earlier one.
 *
 * **Example** (Keep very few events)
 *
 * ```ts
 * import { makeDesktopEventLog } from "./DesktopEventLog.layer.js"
 * export const log = makeDesktopEventLog({ run: "run-quartz", rareLimit: 1, otherLimit: 3 })
 * ```
 *
 * @category services
 * @since 0.0.0
 */
export const makeDesktopEventLog = (options: {
  readonly run: string;
  readonly rareLimit: number;
  readonly otherLimit: number;
}): DesktopEventLogShape => {
  const { run } = options;
  let last = 0;
  let rareEvents: ReadonlyArray<DesktopEvent> = [];
  let otherEvents: ReadonlyArray<DesktopEvent> = [];
  // The highest number that was dropped of each kind. A cursor before it has missed something.
  const dropped = MutableHashMap.empty<DesktopEventKind, number>();

  const add = (events: ReadonlyArray<DesktopEvent>, event: DesktopEvent, limit: number) => {
    const all = A.append(
      A.filter(events, (older) => !replaces(event.change, older)),
      event
    );
    const excess = Math.max(0, all.length - limit);
    for (const { id, change } of A.take(all, excess)) MutableHashMap.set(dropped, change.kind, id);
    return A.drop(all, excess);
  };
  const positionOf = (cursor: string): number | "restarted" | null => {
    const parts = /^(.+)\.(\d{1,15})$/.exec(cursor);
    if (parts === null) return null;
    if (parts[1] !== run) return "restarted";
    const position = Number(parts[2]);
    return position <= last ? position : null;
  };

  return {
    publish: Effect.fnUntraced(function* (input) {
      const url = input.kind === "deepLink" && input.url !== null ? removeSignIns(input.url) : null;
      const change = yield* decode(
        input.kind === "deepLink" ? { ...input, url: url === null || url.length > longestAddress ? null : url } : input
      );
      const at = yield* Effect.map(DateTime.now, DateTime.formatIso);
      last += 1;
      const event = { id: last, at, change };
      if (HashSet.has(rare, change.kind)) rareEvents = add(rareEvents, event, options.rareLimit);
      else otherEvents = add(otherEvents, event, options.otherLimit);
    }),
    read: Effect.fnUntraced(function* ({ after, kinds, limit = defaultPage }: DesktopEventsRequest) {
      const position = after === undefined ? last : positionOf(after);
      if (position === null) {
        return yield* DesktopEventCursorProblem.make({
          message: "This is not a cursor of get_desktop_events. Call it again without after, then keep its next.",
        });
      }
      const asked = A.filter(DesktopEventKind.literals, (kind) => kinds === undefined || A.contains(kinds, kind));
      const matching = A.sort(
        A.filter(A.appendAll(rareEvents, otherEvents), ({ change }) => A.contains(asked, change.kind)),
        Order.mapInput(Order.Number, (event: DesktopEvent) => event.id)
      );
      const from = position === "restarted" ? 0 : position;
      const waiting = A.filter(matching, ({ id }) => id > from);
      const events = after === undefined ? A.takeRight(matching, limit) : A.take(waiting, limit);
      const more = after !== undefined && waiting.length > events.length;
      const missed =
        position === "restarted"
          ? asked
          : A.filter(asked, (kind) => O.exists(MutableHashMap.get(dropped, kind), (id) => id > from));
      const gap: DesktopEventPage["gap"] = A.isReadonlyArrayEmpty(missed)
        ? null
        : {
            reason: position === "restarted" ? "restarted" : "evicted",
            kinds: missed,
            resync: A.filter(recovery, (row) => A.some(row.kinds, (kind) => A.contains(missed, kind))),
          };
      // Without more, the cursor also passes the events of other kinds, so the next call has little to look at.
      const end = more
        ? O.getOrElse(
            O.map(A.last(events), ({ id }) => id),
            () => from
          )
        : last;
      return { events, next: `${run}.${end}`, more, gap };
    }),
  };
};

/**
 * One log for one run of the application. It is not saved, because the state that every event points to is.
 *
 * **Example** (Read the newest events)
 *
 * ```ts
 * import * as Effect from "effect/Effect"
 * import { layer } from "./DesktopEventLog.layer.js"
 * import { DesktopEventLog } from "./DesktopEventLog.service.js"
 * export const newest = Effect.flatMap(DesktopEventLog, (log) => log.read({})).pipe(Effect.provide(layer))
 * ```
 *
 * @category layers
 * @since 0.0.0
 */
export const layer = Layer.sync(DesktopEventLog)(() =>
  makeDesktopEventLog({ run: uuidV4Unsafe(), rareLimit: 200, otherLimit: 2000 })
);
