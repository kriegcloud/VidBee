import { $DesktopId } from "@vidbee/identity/packages";
import { TRANSCRIBABLE_TASK_KINDS } from "@vidbee/task-queue/types";
import {
  captionRecordNeedsSpeakers,
  groupTranscriptHeads,
  latestTranscriptHead,
  recordForTranscriptSource,
  resolveTranscriptHeads,
} from "@vidbee/transcription";
import { DEFAULT_ASR_TIER, isAsrTierId, parseAsrTier } from "@vidbee/transcription/asr-tiers";
import { captionLanguageKey, parseCaptionTrack } from "@vidbee/transcription/captions";
import { DEFAULT_SPEAKER_COUNT, parseSpeakerCount } from "@vidbee/transcription/speaker-count";
import * as A from "effect/Array";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as HashMap from "effect/HashMap";
import * as HashSet from "effect/HashSet";
import * as O from "effect/Option";
import * as P from "effect/Predicate";
import * as Ref from "effect/Ref";
import * as Scheduler from "effect/Scheduler";
import * as Str from "effect/String";
import { transcriptHostFailure } from "./TranscriptHost.driver.js";
import { buildTranscriptListSnapshot, isRediarizeTask, stageFromTask } from "./transcript-list-snapshot.js";
import { transcriptStageHistory } from "./transcript-stage-history.js";
import type { TaskQueueEvent } from "@vidbee/task-queue/Events.model";
import type { Task, TaskCreationMetadata } from "@vidbee/task-queue/Task.model";
import type { TranscriptStageTiming } from "@vidbee/transcription";
import type { CaptionTrack } from "@vidbee/transcription/Caption.model";
import type { EnqueueTranscriptionInput } from "@vidbee/transcription/Enqueue.model";
import type { AsrTierId, SpeakerCount, TranscriptionProvider } from "@vidbee/transcription/Literal.model";
import type { Partials } from "@vidbee/transcription/Partials.service";
import type { StoredTranscriptHead, StoredTranscriptRecord } from "@vidbee/transcription/Transcript.model";
import type { StoreError } from "@vidbee/transcription/TranscriptStore.service";
import type * as Cause from "effect/Cause";
import type { Cues, Detail } from "../../shared/Transcript.model.js";
import type { MainFailure } from "./DesktopTranscript.errors.js";
import type { TranscriptContent, TranscriptHost } from "./DesktopTranscript.service.js";
import type { TranscriptListSnapshot, TranscriptViewModel } from "./transcript-list-snapshot.js";
import type { readTranscriptQueueIndex, TranscriptQueueChildren } from "./transcript-queue-index.js";

const $I = $DesktopId.create("main/lib/TranscriptHost.layer");

type Host = TranscriptHost["Service"];
type ContentHost = Omit<Host, keyof TranscriptCommands>;
type ReadView<View> = (
  downloadId: string,
  options: { importSidecars: boolean; scanSidecars: boolean }
) => Effect.Effect<View, MainFailure>;
interface Selection {
  readonly selected: StoredTranscriptHead | null;
  readonly sourceFilePath: string | null;
  readonly sources: Detail["sources"];
}
type Content = TranscriptContent["Service"];

type ViewOptions = Parameters<ReadView<TranscriptViewModel<string>>>[1] & {
  readonly heads?: StoredTranscriptHead[];
  readonly transcription?: TranscriptQueueChildren;
};
interface ViewPrimitives {
  readonly fileName: (path: string) => string;
  readonly importSidecar: (downloadId: string, sourceFilePath: string) => HostEffect<void>;
  readonly listHeads: (downloadId: string) => HostEffect<StoredTranscriptHead[]>;
  readonly prepareStore: HostEffect<void>;
  readonly queue: HostEffect<Pick<CommandQueue, "get" | "children" | "active">>;
  readonly remembered: (downloadId: string) => HostEffect<string | undefined>;
  readonly scanSidecars: (sourceFilePath: string) => HostEffect<readonly CaptionTrack[]>;
  readonly sourceFile: (download: Readonly<Task>) => HostEffect<string | null>;
}

/**
 * Resolve the selected row via the borrowed queue, store and media observations.
 *
 * **Example** (Compose desktop view reads)
 *
 * ```ts
 * import { makeTranscriptViewReader } from "./TranscriptHost.layer.js"
 * void makeTranscriptViewReader
 * ```
 *
 * @category constructors
 * @since 0.0.0
 */
export const makeTranscriptViewReader = (ops: ViewPrimitives) =>
  Effect.fnUntraced(function* (downloadTaskId: string, options: ViewOptions) {
    const queue = yield* ops.queue;
    yield* ops.prepareStore;
    const initialHeads = options.heads ?? (yield* ops.listHeads(downloadTaskId));
    const download = yield* queue.get(downloadTaskId);
    const children = options.transcription?.children ?? (yield* queue.children(downloadTaskId));
    const active =
      options.transcription === undefined ? yield* queue.active(downloadTaskId) : options.transcription.active;
    const latestTask = children[0];
    const latestTaskId = latestTask?.id ?? null;
    const latestBeforeImport = latestTranscriptHead(initialHeads, latestTaskId);
    const sourceFilePath =
      download == null ? (latestBeforeImport?.sourceFilePath ?? null) : yield* ops.sourceFile(download);
    let heads = initialHeads;
    if (options.importSidecars && latestBeforeImport === null && sourceFilePath !== null && sourceFilePath.length > 0) {
      yield* ops.importSidecar(downloadTaskId, sourceFilePath);
      heads = yield* ops.listHeads(downloadTaskId);
    }
    const preferredKey = yield* ops.remembered(downloadTaskId);
    const tracks =
      options.scanSidecars && sourceFilePath !== null && sourceFilePath.length > 0
        ? yield* ops.scanSidecars(sourceFilePath)
        : [];
    const resolved = resolveTranscriptHeads({
      asrActive: active != null && !isRediarizeTask(active),
      heads,
      latestTaskId,
      preferredKey,
      tracks,
    });
    const taskTitle = Str.trim(download?.input.title ?? "");
    const fileTitle = () => {
      const name = sourceFilePath !== null && sourceFilePath.length > 0 ? Str.trim(ops.fileName(sourceFilePath)) : "";
      return name.length > 0 ? name : null;
    };
    return {
      active,
      download,
      downloadTaskId,
      latest: resolved.latest,
      selected: resolved.selected,
      sourceFilePath,
      sources: resolved.sources,
      task: active ?? latestTask,
      title: taskTitle.length > 0 ? taskTitle : fileTitle(),
    } satisfies TranscriptViewModel<string>;
  });

/**
 * Project the detail with the current stage and only the chosen record hydrated.
 *
 * **Example** (Use the desktop detail projector)
 *
 * ```ts
 * import { projectTranscriptDetail } from "./TranscriptHost.layer.js"
 * export const project = projectTranscriptDetail
 * ```
 *
 * @category projections
 * @since 0.0.0
 */
export const projectTranscriptDetail = <Record extends StoredTranscriptRecord, Stage extends string>({
  view,
  record,
  partial,
}: {
  readonly view: TranscriptViewModel<string>;
  readonly record: Record | null;
  readonly partial:
    | {
        readonly stage: Stage | null;
        readonly stageHistory?: TranscriptStageTiming[];
      }
    | null
    | undefined;
}) => {
  const stage = partial?.stage ?? stageFromTask(view.task);
  const list = buildTranscriptListSnapshot(
    view,
    stage,
    transcriptStageHistory(view.task, stage, partial?.stageHistory)
  );
  return { ...list, record, sources: view.sources, transcriptId: record?.id ?? null };
};

interface StatusPrimitives {
  readonly index: HostEffect<ReturnType<typeof readTranscriptQueueIndex>>;
  readonly listHeads: HostEffect<StoredTranscriptHead[]>;
  readonly partialByTask: Partials["Service"]["getByTask"];
  readonly readView: ReturnType<typeof makeTranscriptViewReader>;
}
/**
 * Read library status from one page sequence and the already grouped transcript heads.
 *
 * **Example** (Compose status map reads)
 *
 * ```ts
 * import { makeTranscriptStatusMap } from "./TranscriptHost.layer.js"
 * void makeTranscriptStatusMap
 * ```
 *
 * @category constructors
 * @since 0.0.0
 */
export const makeTranscriptStatusMap = Effect.fnUntraced(function* (ops: StatusPrimitives) {
  const storedHeads = yield* ops.listHeads;
  const grouped = groupTranscriptHeads(storedHeads);
  const { childrenByParent, tasks } = yield* ops.index;
  const emptyChildren: TranscriptQueueChildren = { active: undefined, children: [] };
  const out: Record<string, TranscriptListSnapshot<string, string>> = {};
  const put = Effect.fnUntraced(function* (downloadTaskId: string, skipEmpty: boolean) {
    if (out[downloadTaskId] != null) return;
    const view = yield* ops.readView(downloadTaskId, {
      heads: O.getOrElse(HashMap.get(grouped, downloadTaskId), () => []),
      importSidecars: false,
      scanSidecars: false,
      transcription: O.getOrElse(HashMap.get(childrenByParent, downloadTaskId), () => emptyChildren),
    });
    const partial = view.task == null ? null : yield* ops.partialByTask(view.task.id);
    const stage = partial?.stage ?? stageFromTask(view.task);
    const snapshot = buildTranscriptListSnapshot(
      view,
      stage,
      transcriptStageHistory(view.task, stage, partial?.stageHistory)
    );
    if (!skipEmpty || snapshot.listState !== "none") out[downloadTaskId] = snapshot;
  });
  for (const task of tasks) {
    if (task.kind === "transcription" && task.parentId != null && task.parentId.length > 0) {
      yield* put(task.parentId, false);
    }
    if (HashSet.has(TRANSCRIBABLE_TASK_KINDS, task.kind) && task.status === "completed") {
      yield* put(task.id, true);
    }
  }
  for (const downloadTaskId of A.dedupe(A.map(storedHeads, (head) => head.downloadTaskId))) {
    const heads = O.getOrElse(HashMap.get(grouped, downloadTaskId), () => []);
    if (A.some(heads, (head) => head.supersededAt == null)) yield* put(downloadTaskId, false);
  }
  return out;
});

/**
 * Read partials from the download index before consulting the active queue child.
 *
 * **Example** (Compose partial reads)
 *
 * ```ts
 * import { makeTranscriptPartialReader } from "./TranscriptHost.layer.js"
 * void makeTranscriptPartialReader
 * ```
 *
 * @category constructors
 * @since 0.0.0
 */
export const makeTranscriptPartialReader = (ops: {
  readonly byDownload: Partials["Service"]["getByDownload"];
  readonly byTask: Partials["Service"]["getByTask"];
  readonly queue: HostEffect<Pick<CommandQueue, "active">>;
}): Host["getTranscriptPartials"] =>
  Effect.fnUntraced(function* (downloadId) {
    const partial = yield* ops.byDownload(downloadId);
    if (partial != null) return partial.segments;
    const queue = yield* ops.queue;
    const active = yield* queue.active(downloadId);
    if (active == null) return [];
    return (yield* ops.byTask(active.id))?.segments ?? [];
  });

/**
 * Publish one change after delivering pending partials and running automatic transcript skills.
 *
 * **Example** (Compose publication)
 *
 * ```ts
 * import { makeTranscriptPublisher } from "./TranscriptHost.layer.js"
 * void makeTranscriptPublisher
 * ```
 *
 * @category constructors
 * @since 0.0.0
 */
export const makeTranscriptPublisher = (ops: {
  readonly flushPartials: (downloadId: string) => HostEffect<void>;
  readonly runSkills: (snapshot: Detail) => HostEffect<void>;
  readonly sendUpdate: (snapshot: Detail) => HostEffect<void>;
}): Host["broadcastTranscript"] =>
  Effect.fnUntraced(function* (snapshot) {
    yield* ops.flushPartials(snapshot.downloadTaskId);
    yield* ops.runSkills(snapshot);
    yield* ops.sendUpdate(snapshot);
  });

/**
 * Deliver full transcript updates for the queue changes that own them.
 *
 * **Example** (Attach the transcript queue listener)
 *
 * ```ts
 * import { makeTranscriptQueueSubscription } from "./TranscriptHost.layer.js"
 * void makeTranscriptQueueSubscription
 * ```
 *
 * @category constructors
 * @since 0.0.0
 */
export const makeTranscriptQueueSubscription = (ops: {
  readonly subscribe: (listen: (event: TaskQueueEvent) => HostEffect<void>) => HostEffect<void>;
  readonly get: CommandQueue["get"];
  readonly broadcast: Host["broadcastTranscriptForDownload"];
}): Host["subscribeTranscriptBroadcasts"] =>
  ops.subscribe(
    Effect.fnUntraced(function* (event) {
      if (event.type !== "transition" && event.type !== "snapshot-changed") return;
      const id = event.type === "transition" ? event.taskId : event.task.id;
      const task = yield* ops.get(id);
      if (task == null) return;
      const downloadId = task.kind === "transcription" ? task.parentId : task.id;
      if (downloadId == null || downloadId.length === 0) return;
      if (task.kind !== "transcription" && event.type === "snapshot-changed") return;
      yield* ops.broadcast(downloadId);
    })
  );

interface AttachedCoordinator {
  readonly flush: HostEffect<void>;
  readonly start: HostEffect<void>;
  readonly stop: HostEffect<void>;
}

/**
 * Own the synchronous startup, stop and model-fill decisions for the attached host.
 *
 * **Example** (Compose host startup)
 *
 * ```ts
 * import { makeTranscriptLifecycle } from "./TranscriptHost.layer.js"
 * void makeTranscriptLifecycle
 * ```
 *
 * @category constructors
 * @since 0.0.0
 */
export const makeTranscriptLifecycle = (ops: {
  readonly startHostGpuProbe: HostEffect<void>;
  readonly createCoordinator: HostEffect<AttachedCoordinator>;
  readonly subscribeModels: (publish: HostEffect<void>) => HostEffect<() => void>;
  readonly publishModels: HostEffect<void>;
  readonly providerIsCloud: HostEffect<boolean>;
  readonly startFill: (ready: HostEffect<void>) => HostEffect<void>;
}): Pick<
  Host,
  "startAutoTranscription" | "stopAutoTranscription" | "flushDeferredAutoTranscriptions" | "startIdleMinimalModelFill"
> => {
  const coordinator = Ref.makeUnsafe<AttachedCoordinator | null>(null);
  const unsubscribeModelProgress = Ref.makeUnsafe<(() => void) | null>(null);
  const fillStarted = Ref.makeUnsafe(false);
  const flushDeferredAutoTranscriptions = Effect.gen(function* () {
    yield* ops.publishModels;
    const active = yield* Ref.get(coordinator);
    if (active !== null) yield* active.flush;
  });
  return {
    startAutoTranscription: Effect.gen(function* () {
      yield* ops.startHostGpuProbe;
      const previous = yield* Ref.get(coordinator);
      if (previous !== null) return;
      const next = yield* ops.createCoordinator;
      yield* Ref.set(coordinator, next);
      yield* next.start;
    }),
    stopAutoTranscription: Effect.gen(function* () {
      const active = yield* Ref.get(coordinator);
      if (active !== null) yield* active.stop;
      yield* Ref.set(coordinator, null);
    }),
    flushDeferredAutoTranscriptions,
    startIdleMinimalModelFill: Effect.gen(function* () {
      const previous = yield* Ref.get(unsubscribeModelProgress);
      if (previous === null) {
        const unsubscribe = yield* ops.subscribeModels(ops.publishModels);
        yield* Ref.set(unsubscribeModelProgress, unsubscribe);
        yield* ops.publishModels;
      }
      const cloud = yield* ops.providerIsCloud;
      if (cloud) return;
      const started = yield* Ref.get(fillStarted);
      if (started) return;
      yield* Ref.set(fillStarted, true);
      yield* ops.startFill(flushDeferredAutoTranscriptions);
    }),
  };
};

/**
 * Complete caption import and publish only when a caption record was stored.
 *
 * **Example** (Compose completion before signaling)
 *
 * ```ts
 * import { makeFinishedCaptionImport } from "./TranscriptHost.layer.js"
 * void makeFinishedCaptionImport
 * ```
 *
 * @category constructors
 * @since 0.0.0
 */
export const makeFinishedCaptionImport = (ops: {
  readonly importCaptions: Host["importCaptionsForFinishedDownload"];
  readonly overlay: Host["overlayCaptionSpeakersIfNeeded"];
  readonly host: Pick<Host, "getTranscriptSnapshot" | "broadcastTranscript">;
  readonly automatic: HostEffect<boolean>;
}): Host["importCaptionsForFinishedDownload"] =>
  Effect.fnUntraced(function* (downloadId, sourcePath) {
    const imported = yield* ops.importCaptions(downloadId, sourcePath);
    if (!imported) return false;
    const automatic = yield* ops.automatic;
    if (automatic) yield* ops.overlay(downloadId);
    const snapshot = yield* ops.host.getTranscriptSnapshot(downloadId);
    yield* ops.host.broadcastTranscript(snapshot);
    return true;
  });

/**
 * Imports every selected file before publishing each successful transcript in result order.
 *
 * **Example** (Compose the host import operation)
 *
 * ```ts
 * import { makeTranscriptImporter } from "./TranscriptHost.layer.js"
 * void makeTranscriptImporter
 * ```
 *
 * @category constructors
 * @since 0.0.0
 */
export const makeTranscriptImporter = (ops: {
  readonly importPaths: Host["importLocalMediaForTranscription"];
  readonly host: Pick<Host, "getTranscriptSnapshot" | "broadcastTranscript">;
}): Host["importLocalMediaForTranscription"] =>
  Effect.fnUntraced(function* (paths) {
    const result = yield* ops.importPaths(paths);
    for (const item of result.imported) {
      const snapshot = yield* ops.host.getTranscriptSnapshot(item.downloadId);
      yield* ops.host.broadcastTranscript(snapshot);
    }
    return result;
  });

/**
 * Composes native store-backed reads and edits over the shared desktop host observations.
 *
 * **Example** (Compose native content)
 *
 * ```ts
 * import { withTranscriptContent } from "./TranscriptHost.layer.js"
 * void withTranscriptContent
 * ```
 *
 * @category constructors
 * @since 0.0.0
 */
export const withTranscriptContent = <View extends Selection>({
  host,
  content,
  readView,
  project,
  projectCues,
  scanSidecars,
  skillsNeedText,
  originalStoreFailure,
}: {
  host: ContentHost;
  content: Effect.Effect<Content, MainFailure>;
  readView: ReadView<View>;
  project: (view: View, record: StoredTranscriptRecord | null) => Effect.Effect<Detail, MainFailure>;
  projectCues: (input: Parameters<typeof Cues.make>[0]) => Cues;
  scanSidecars: ViewPrimitives["scanSidecars"];
  skillsNeedText: (downloadId: string, resultKind: string) => HostEffect<boolean>;
  originalStoreFailure: (cause: Cause.Cause<StoreError>) => unknown;
}): ContentHost => {
  const runStore = <A>(operation: string, action: (store: Content) => Effect.Effect<A, StoreError>) =>
    content.pipe(
      Effect.flatMap((store) =>
        action(store).pipe(
          Effect.provideService(Scheduler.PreventSchedulerYield, true),
          Effect.catchCause((cause) =>
            Effect.fail(transcriptHostFailure({ operation, original: originalStoreFailure(cause) }))
          )
        )
      )
    );
  const load = Effect.fnUntraced(function* (view: View, operation: string) {
    const selected = view.selected;
    const record = selected === null ? null : yield* runStore(operation, (store) => store.getById(selected.id));
    return yield* project(view, record);
  });
  const snapshot = Effect.fnUntraced(function* (downloadId: string, options: ViewOptions) {
    const view = yield* readView(downloadId, options);
    return yield* load(view, options.importSidecars ? "getTranscriptSnapshot" : "readTranscriptDetail");
  });
  const edit = Effect.fnUntraced(function* <A>(
    downloadId: string,
    operation: string,
    message: string,
    mutate: (store: Content, transcriptId: string) => Effect.Effect<A | null, StoreError>
  ) {
    const current = yield* snapshot(downloadId, { importSidecars: true, scanSidecars: true });
    const target = current.record?.id ?? current.transcriptId;
    if (target === null || target.length === 0)
      return yield* transcriptHostFailure({ operation, original: new Error("Transcript is not ready to edit") });
    const result = yield* runStore(operation, (store) => mutate(store, target));
    if (result === null) return yield* transcriptHostFailure({ operation, original: new Error(message) });
    const next = yield* snapshot(downloadId, { importSidecars: true, scanSidecars: true });
    yield* host.broadcastTranscript(next);
    return { result, next };
  });
  return {
    ...host,
    readTranscriptDetail: (downloadId) => snapshot(downloadId, { importSidecars: false, scanSidecars: true }),
    getTranscriptSnapshot: (downloadId) => snapshot(downloadId, { importSidecars: true, scanSidecars: true }),
    broadcastTranscriptForDownload: Effect.fnUntraced(function* (downloadId) {
      const view = yield* readView(downloadId, { importSidecars: false, scanSidecars: false });
      const head = view.selected;
      const needsText = head !== null && (yield* skillsNeedText(downloadId, head.resultKind));
      // The message carries no segments, so they are read only when a skill may start.
      const next =
        head === null || needsText
          ? yield* load(view, "readTranscriptDetail")
          : yield* project(view, { ...head, segments: [], speakers: [] });
      yield* host.broadcastTranscript(next);
    }),
    readTranscriptPlaybackCues: Effect.fnUntraced(function* (downloadId) {
      const { selected, sources } = yield* readView(downloadId, { importSidecars: false, scanSidecars: true });
      if (selected === null) return null;
      const selectedOption = O.getOrUndefined(A.findFirst(sources, (source) => source.selected));
      const segments = yield* runStore("readTranscriptPlaybackCues", (store) => store.listPlaybackCues(selected.id));
      return projectCues({
        language: selected.language,
        segments,
        sourceKind: selected.sourceKind,
        snapshotSourceKind: selectedOption?.kind ?? selected.sourceKind,
        transcriptId: selected.id,
        updatedAt: selected.updatedAt,
      });
    }),
    readTranscriptSourceCues: Effect.fnUntraced(function* (downloadId, key) {
      const operation = "readTranscriptSourceCues";
      const view = yield* readView(downloadId, { importSidecars: false, scanSidecars: true });
      const source = O.getOrUndefined(A.findFirst(view.sources, (option) => option.key === key));
      if (source === undefined) return [];
      const heads = yield* runStore(operation, (store) => store.listHeadsForDownload(downloadId));
      const stored = recordForTranscriptSource(source, heads, null);
      if (stored !== null) {
        return yield* runStore(operation, (store) => store.listPlaybackCues(stored.id));
      }
      const path = view.sourceFilePath;
      if (source.kind !== "captions" || path === null || path.length === 0) return [];
      const language = captionLanguageKey(source.language);
      const tracks = yield* scanSidecars(path);
      const track = O.getOrUndefined(A.findFirst(tracks, (item) => captionLanguageKey(item.language) === language));
      return track === undefined ? [] : parseCaptionTrack(track.text, track.format);
    }),
    updateTranscriptSegment: (downloadId, segmentId, patch) =>
      edit(downloadId, "updateTranscriptSegment", "Caption could not be updated", (store, id) =>
        store.updateSegment(id, segmentId, patch)
      ).pipe(Effect.map(({ next }) => next)),
    deleteTranscriptSegments: (downloadId, segmentIds) =>
      edit(downloadId, "deleteTranscriptSegments", "Captions could not be deleted", (store, id) =>
        store.deleteSegments(id, segmentIds)
      ).pipe(Effect.map(({ next }) => next)),
    insertTranscriptSegment: (downloadId, input) =>
      edit(downloadId, "insertTranscriptSegment", "Caption could not be added", (store, id) =>
        store.insertSegment(id, input)
      ).pipe(Effect.map(({ result, next }) => ({ segmentId: result.segmentId, snapshot: next }))),
  };
};

/**
 * Invocation-local observation performed only when Retry takes the forced-start branch.
 *
 * **Example** (Mark a forced retry)
 *
 * ```ts
 * import { OnForcedTranscriptRetry } from "./TranscriptHost.layer.js"
 * void OnForcedTranscriptRetry
 * ```
 *
 * @category references
 * @since 0.0.0
 */
export const OnForcedTranscriptRetry = Context.Reference<Effect.Effect<void>>($I`OnForcedTranscriptRetry`, {
  defaultValue: () => Effect.void,
});

type HostEffect<Value> = Effect.Effect<Value, MainFailure>;
interface CommandQueue {
  readonly active: (downloadId: string) => HostEffect<Readonly<Task> | undefined>;
  readonly cancel: (id: string) => HostEffect<void>;
  readonly children: (downloadId: string) => HostEffect<readonly Readonly<Task>[]>;
  readonly enqueue: (input: EnqueueTranscriptionInput) => HostEffect<void>;
  readonly get: (id: string) => HostEffect<Readonly<Task> | undefined>;
  readonly retry: (id: string) => HostEffect<void>;
}
interface CommandPrimitives {
  readonly activate: (downloadId: string, recordId: string) => HostEffect<void>;
  readonly adopt: <A>(effect: HostEffect<A>) => HostEffect<A>;
  readonly announceOverlay: (downloadId: string) => HostEffect<void>;
  readonly announceRediarize: (downloadId: string, speakerCount: SpeakerCount) => HostEffect<void>;
  readonly awaitCommand: <A>(effect: HostEffect<A>) => HostEffect<A>;
  readonly clearLiveAsrView: (downloadId: string) => HostEffect<void>;
  readonly cloudModel: HostEffect<string>;
  readonly latestRecord: (downloadId: string) => HostEffect<StoredTranscriptRecord | null>;
  readonly listHeads: (downloadId: string) => HostEffect<StoredTranscriptHead[]>;
  readonly prepareStore: HostEffect<void>;
  readonly provider: HostEffect<TranscriptionProvider>;
  readonly queue: HostEffect<CommandQueue>;
  readonly remember: (downloadId: string, key: string) => HostEffect<void>;
  readonly sourceFile: (download: Readonly<Task>) => HostEffect<string | null>;
  readonly switchCaption: (input: { downloadId: string; language: string; sourceFilePath: string }) => HostEffect<void>;
  readonly updateDefaultTier: (downloadId: string, tier: AsrTierId) => HostEffect<void>;
}
type TranscriptCommands = Pick<
  Host,
  | "selectTranscriptSource"
  | "startTranscriptionForDownload"
  | "retryTranscription"
  | "cancelTranscription"
  | "overlayCaptionSpeakersIfNeeded"
  | "rediarizeTranscription"
  | "upgradeAndRetranscribe"
>;

/**
 * Runs selection, admission, retry, and cancellation over explicit borrowed host primitives.
 *
 * **Example** (Compose host actions)
 *
 * ```ts
 * import { makeTranscriptCommands } from "./TranscriptHost.layer.js"
 * void makeTranscriptCommands
 * ```
 *
 * @category constructors
 * @since 0.0.0
 */
export const makeTranscriptCommands = ({
  host,
  ops,
}: {
  host: Pick<Host, "getTranscriptSnapshot" | "broadcastTranscript" | "readUiLanguage" | "readActiveAsrTier">;
  ops: CommandPrimitives;
}): TranscriptCommands => {
  const refresh = Effect.fnUntraced(function* (id: string) {
    const snapshot = yield* host.getTranscriptSnapshot(id);
    yield* host.broadcastTranscript(snapshot);
    return snapshot;
  });
  const startTranscriptionForDownload = Effect.fnUntraced(function* (
    downloadId: string,
    force?: boolean,
    asrTier?: AsrTierId,
    speakerCount?: SpeakerCount,
    creation?: TaskCreationMetadata
  ) {
    const operation = "startTranscriptionForDownload";
    const queue = yield* ops.queue;
    const download = yield* queue.get(downloadId);
    if (download === undefined)
      return yield* transcriptHostFailure({ operation, original: new Error(`download not found: ${downloadId}`) });
    const source = yield* ops.sourceFile(download);
    if (source === null || source.length === 0)
      return yield* transcriptHostFailure({ operation, original: new Error("source file missing") });
    if (!P.isTruthy(force)) {
      const latest = yield* ops.latestRecord(downloadId);
      if (latest?.sourceKind === "captions" && latest.resultKind === "transcript") return yield* refresh(downloadId);
    }
    yield* ops.prepareStore;
    yield* ops.awaitCommand(
      queue.enqueue({
        creation,
        downloadTaskId: downloadId,
        sourceFilePath: source,
        title: download.input.title,
        trigger: P.isTruthy(force) ? "force" : "manual",
        asrTier: asrTier ?? (yield* host.readActiveAsrTier),
        provider: P.isTruthy(asrTier) ? "local" : yield* ops.provider,
        cloudModelId: yield* ops.cloudModel,
        language: yield* host.readUiLanguage,
        speakerCount: parseSpeakerCount(speakerCount, DEFAULT_SPEAKER_COUNT),
      })
    );
    yield* ops.remember(downloadId, "asr");
    return yield* refresh(downloadId);
  });
  const preferredTier = Effect.fnUntraced(function* (downloadId: string) {
    const heads = yield* ops.listHeads(downloadId);
    const latest = O.getOrUndefined(A.findFirst(heads, (row) => row.sourceKind === "asr" && isAsrTierId(row.asrTier)));
    return isAsrTierId(latest?.asrTier) ? latest.asrTier : yield* host.readActiveAsrTier;
  });
  const rememberCaption = (record: StoredTranscriptRecord) =>
    ops.remember(record.downloadTaskId, `captions:${captionLanguageKey(record.language)}`);
  const overlayCaptionSpeakersIfNeeded = Effect.fnUntraced(function* (downloadId: string) {
    if ((yield* ops.provider) === "cloud") return false;
    const queue = yield* ops.queue;
    if ((yield* queue.active(downloadId)) !== undefined) return false;
    const record = yield* ops.latestRecord(downloadId);
    if (record === null || !captionRecordNeedsSpeakers(record)) return false;
    const download = yield* queue.get(downloadId);
    const source = download === undefined ? record.sourceFilePath : yield* ops.sourceFile(download);
    if (source === null || source.length === 0) return false;
    yield* rememberCaption(record);
    yield* ops.announceOverlay(downloadId);
    yield* ops.prepareStore;
    yield* ops.awaitCommand(
      queue.enqueue({
        downloadTaskId: downloadId,
        sourceFilePath: source,
        title: download?.input.title,
        trigger: "force",
        rediarize: true,
        asrTier: yield* preferredTier(downloadId),
        language: yield* host.readUiLanguage,
        speakerCount: DEFAULT_SPEAKER_COUNT,
      })
    );
    return true;
  });
  return {
    startTranscriptionForDownload,
    overlayCaptionSpeakersIfNeeded,
    upgradeAndRetranscribe: Effect.fnUntraced(function* (downloadId, tier) {
      yield* ops.updateDefaultTier(downloadId, tier);
      return yield* ops.adopt(startTranscriptionForDownload(downloadId, true, tier));
    }),
    rediarizeTranscription: Effect.fnUntraced(function* (downloadId, speakerCount) {
      const operation = "rediarizeTranscription";
      const queue = yield* ops.queue;
      const download = yield* queue.get(downloadId);
      if (download === undefined)
        return yield* transcriptHostFailure({ operation, original: new Error(`download not found: ${downloadId}`) });
      const source = yield* ops.sourceFile(download);
      if (source === null || source.length === 0)
        return yield* transcriptHostFailure({ operation, original: new Error("source file missing") });
      yield* ops.announceRediarize(downloadId, speakerCount);
      const viewed = (yield* host.getTranscriptSnapshot(downloadId)).record;
      if (viewed !== null) yield* ops.activate(downloadId, viewed.id);
      const current = viewed ?? (yield* ops.latestRecord(downloadId));
      yield* ops.prepareStore;
      yield* ops.awaitCommand(
        queue.enqueue({
          downloadTaskId: downloadId,
          sourceFilePath: source,
          title: download.input.title,
          trigger: "force",
          rediarize: true,
          asrTier: yield* preferredTier(downloadId),
          language: yield* host.readUiLanguage,
          speakerCount: parseSpeakerCount(speakerCount, DEFAULT_SPEAKER_COUNT),
        })
      );
      yield* current?.sourceKind === "captions" ? rememberCaption(current) : ops.remember(downloadId, "asr");
      return yield* refresh(downloadId);
    }),
    selectTranscriptSource: Effect.fnUntraced(function* (downloadId, key) {
      const snapshot = yield* host.getTranscriptSnapshot(downloadId);
      const source = O.getOrUndefined(A.findFirst(snapshot.sources, (item) => item.key === key));
      if (source === undefined) return snapshot;
      yield* ops.remember(downloadId, key);
      if (source.kind === "asr") {
        const heads = yield* ops.listHeads(downloadId);
        const stored = O.getOrUndefined(
          A.findFirst(heads, (row) => row.sourceKind === "asr" && row.resultKind === "transcript")
        );
        if (stored !== undefined) yield* ops.activate(downloadId, stored.id);
        return yield* refresh(downloadId);
      }
      const path = snapshot.sourceFilePath;
      if (path !== null && path.length > 0)
        yield* ops.switchCaption({
          downloadId,
          language: source.language ?? "und",
          sourceFilePath: path,
        });
      yield* ops.awaitCommand(overlayCaptionSpeakersIfNeeded(downloadId));
      return yield* refresh(downloadId);
    }),
    retryTranscription: Effect.fnUntraced(function* (downloadId) {
      const queue = yield* ops.queue;
      const [latest] = yield* queue.children(downloadId);
      if (latest === undefined || (latest.status !== "failed" && latest.status !== "cancelled"))
        return yield* ops.adopt(startTranscriptionForDownload(downloadId, false));
      if (
        parseAsrTier(latest.input.options?.asrTier, DEFAULT_ASR_TIER) !== (yield* host.readActiveAsrTier) ||
        (latest.input.options?.provider ?? "local") !== (yield* ops.provider) ||
        ((yield* ops.provider) === "cloud" && latest.input.options?.cloudModelId !== (yield* ops.cloudModel))
      ) {
        yield* yield* OnForcedTranscriptRetry;
        return yield* ops.adopt(startTranscriptionForDownload(downloadId, true));
      }
      yield* ops.awaitCommand(queue.retry(latest.id));
      return yield* refresh(downloadId);
    }),
    cancelTranscription: Effect.fnUntraced(function* (downloadId) {
      const queue = yield* ops.queue;
      const active = yield* queue.active(downloadId);
      if (active !== undefined) {
        const current = yield* ops.queue;
        yield* ops.awaitCommand(current.cancel(active.id));
      }
      yield* ops.clearLiveAsrView(downloadId);
      return yield* refresh(downloadId);
    }),
  };
};
