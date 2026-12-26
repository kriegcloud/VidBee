import { $DesktopId } from "@vidbee/identity/packages";
import { LiteralKit } from "@vidbee/schema/LiteralKit";
import { dual } from "effect/Function";
import * as MutableHashMap from "effect/MutableHashMap";
import * as MutableHashSet from "effect/MutableHashSet";
import * as O from "effect/Option";
import * as Result from "effect/Result";
import * as S from "effect/Schema";

const $Ledger = $DesktopId.create("renderer/src/store/DownloadLedger.model");

/**
 * Names the two download rows that share one task id. Hash order is not row order.
 *
 * **Example** (Reject an unknown entry kind)
 *
 * ```ts
 * import { DownloadEntryKind } from "./DownloadLedger.model.js"
 * import * as S from "effect/Schema"
 * import * as Result from "effect/Result"
 * export const decoded = S.decodeUnknownResult(DownloadEntryKind)("other");
 * Result.isFailure(decoded) // => true
 * ```
 *
 * @category schemas
 * @since 0.0.0
 */
export const DownloadEntryKind = LiteralKit(["active", "history"]).pipe(
  $Ledger.annoteSchema("DownloadEntryKind", {
    description: "Active or history side of one download task.",
  })
);
/**
 * Decoded active-or-history tag.
 *
 * @category type-level
 * @since 0.0.0
 */
export type DownloadEntryKind = typeof DownloadEntryKind.Type;

/**
 * Identifies which side of a task the ledger stores. Stored rows stay plain copies, because decoding a partial task would drop fields the list still renders.
 *
 * **Example** (Build an active identity)
 *
 * ```ts
 * import { LedgerIdentity } from "./DownloadLedger.model.js"
 * export const active = LedgerIdentity.make({ entryType: "active" });
 * active.entryType // => "active"
 * ```
 *
 * @category schemas
 * @since 0.0.0
 */
export class LedgerIdentity extends S.Class<LedgerIdentity, { readonly brand: unique symbol }>($Ledger`LedgerIdentity`)(
  {
    entryType: DownloadEntryKind,
  },
  $Ledger.annoteClass("LedgerIdentity", {
    description: "Active or history side of one download task.",
  })
) {}

/**
 * Structural task snapshot. Keys are copied, not decoded.
 *
 * @category models
 * @since 0.0.0
 */
export interface DownloadSnapshot {
  readonly [key: string]: unknown;
}

/**
 * Known progress fields. `indeterminate` is accepted and then dropped by the legacy merge. Values stay unknown until this schema decodes them, so a string percent and a numeric speed are kept.
 *
 * **Example** (Keep a string percent)
 *
 * ```ts
 * import { DownloadLiveProgress } from "./DownloadLedger.model.js"
 * import * as S from "effect/Schema"
 * import * as Result from "effect/Result"
 * export const decoded = S.decodeResult(DownloadLiveProgress)({ percent: "12" });
 * Result.isSuccess(decoded) // => true
 * ```
 *
 * @category schemas
 * @since 0.0.0
 */
export const DownloadLiveProgress = S.Struct({
  currentSpeed: S.Unknown.pipe(S.optional),
  downloaded: S.Unknown.pipe(S.optional),
  eta: S.Unknown.pipe(S.optional),
  indeterminate: S.Unknown.pipe(S.optional),
  percent: S.Unknown.pipe(S.optional),
  total: S.Unknown.pipe(S.optional),
}).pipe(
  $Ledger.annoteSchema("DownloadLiveProgress", {
    description: "Known progress fields kept off the structural download row.",
  })
);
/**
 * Decoded live progress.
 *
 * @category type-level
 * @since 0.0.0
 */
export type DownloadLiveProgress = typeof DownloadLiveProgress.Type;

/**
 * Live overlay kept off the structural row. Both the unbound split and the bound projection decode with this schema.
 *
 * **Example** (Keep an empty speed)
 *
 * ```ts
 * import { DownloadLivePatch } from "./DownloadLedger.model.js"
 * import * as S from "effect/Schema"
 * import * as Result from "effect/Result"
 * export const decoded = S.decodeResult(DownloadLivePatch)({ speed: "" });
 * Result.isSuccess(decoded) // => true
 * ```
 *
 * @category schemas
 * @since 0.0.0
 */
export const DownloadLivePatch = S.Struct({
  progress: DownloadLiveProgress.pipe(S.optional),
  speed: S.NullOr(S.String).pipe(S.optional),
  ytDlpLog: S.NullOr(S.String).pipe(S.optional),
}).pipe(
  $Ledger.annoteSchema("DownloadLivePatch", {
    description: "Live overlay kept off the structural download row.",
  })
);
/**
 * Decoded live overlay.
 *
 * @category type-level
 * @since 0.0.0
 */
export type DownloadLivePatch = typeof DownloadLivePatch.Type;

/**
 * Decode one live overlay. The unbound split and the bound projection both call this.
 *
 * **Example** (Drop a value that is not a record)
 *
 * ```ts
 * import { carryLivePatch } from "./DownloadLedger.model.js"
 * export const empty = carryLivePatch("speed");
 * empty.speed // => undefined
 * ```
 *
 * @category utilities
 * @since 0.0.0
 */
export const carryLivePatch = (value: unknown): DownloadLivePatch => {
  const decoded = S.decodeUnknownResult(DownloadLivePatch)(value);
  if (Result.isFailure(decoded)) return {};
  return decoded.success;
};

/**
 * Tells the Jotai projection which maps changed. `playlist` is omitted when playlist cleanup must not run, and when present it is the same array the caller passed.
 *
 * @category models
 * @since 0.0.0
 */
export interface LedgerWrite {
  readonly live: boolean;
  readonly playlist?: string[];
  readonly records: boolean;
}

/**
 * Regression switches for IR-5. Production omits them. Each switch keeps today's behavior when unset.
 *
 * @category models
 * @since 0.0.0
 */
export interface LedgerPolicy {
  readonly keepIndeterminate?: boolean;
  readonly retainRemoved?: boolean;
}

const isFinalStatus = (status: unknown): boolean =>
  status === "completed" || status === "error" || status === "cancelled";

const recordKey = (entryType: DownloadEntryKind, id: string): string => `${entryType}:${id}`;

const taskId = (item: DownloadSnapshot): string => {
  const id = item.id;
  return typeof id === "string" ? id : `${id}`;
};

type SplitResult = {
  readonly live: DownloadLivePatch;
  readonly structural: DownloadSnapshot;
};

let splitChanges: ((changes: DownloadSnapshot) => SplitResult) | undefined;
let mergePatch:
  | ((current: DownloadLivePatch | undefined, incoming: DownloadLivePatch) => DownloadLivePatch | null)
  | undefined;

/**
 * Install the one live-field split shared with the legacy projection. The ledger does not keep a second type guard.
 *
 * **Example** (Register the projection split)
 *
 * ```ts
 * import { registerDownloadSplit } from "./DownloadLedger.model.js"
 * registerDownloadSplit(
 *   () => ({ live: {}, structural: {} }),
 *   () => null
 * );
 * ```
 *
 * @category utilities
 * @since 0.0.0
 */
export const registerDownloadSplit: {
  (
    split: (changes: DownloadSnapshot) => SplitResult,
    merge: (current: DownloadLivePatch | undefined, incoming: DownloadLivePatch) => DownloadLivePatch | null
  ): void;
  (
    merge: (current: DownloadLivePatch | undefined, incoming: DownloadLivePatch) => DownloadLivePatch | null
  ): (split: (changes: DownloadSnapshot) => SplitResult) => void;
} = dual(
  2,
  (
    split: (changes: DownloadSnapshot) => SplitResult,
    merge: (current: DownloadLivePatch | undefined, incoming: DownloadLivePatch) => DownloadLivePatch | null
  ): void => {
    splitChanges = split;
    mergePatch = merge;
  }
);

const requireSplit = (): {
  readonly merge: (current: DownloadLivePatch | undefined, incoming: DownloadLivePatch) => DownloadLivePatch | null;
  readonly split: (changes: DownloadSnapshot) => SplitResult;
} => {
  if (splitChanges === undefined || mergePatch === undefined) {
    throw new Error("download split is not registered");
  }
  return { split: splitChanges, merge: mergePatch };
};

const writeOf = (records: boolean, live: boolean, playlist?: string[]): LedgerWrite =>
  playlist === undefined ? { records, live } : { records, live, playlist };

const ownKeys = (value: DownloadSnapshot): string[] => {
  const keys: string[] = [];
  for (const key in value) keys.push(key);
  return keys;
};

const sameShallowRecord = (existing: DownloadSnapshot, next: DownloadSnapshot): boolean => {
  const leftKeys = ownKeys(existing);
  const rightKeys = ownKeys(next);
  if (leftKeys.length !== rightKeys.length) return false;
  for (const key of rightKeys) {
    if (!Object.is(existing[key], next[key])) return false;
  }
  return true;
};

const toActiveRecord = (item: DownloadSnapshot): DownloadSnapshot => ({
  ...item,
  entryType: "active",
});

/** Copy the history fields the legacy store copies, including explicit empty progress and speed. */
const toHistoryRecord = (item: DownloadSnapshot): DownloadSnapshot => ({
  id: item.id,
  url: item.url,
  title: item.title,
  thumbnail: item.thumbnail,
  type: item.type,
  status: item.status,
  progress: undefined,
  error: item.error,
  ytDlpCommand: item.ytDlpCommand,
  downloadPath: item.downloadPath,
  speed: undefined,
  duration: item.duration,
  fileSize: item.fileSize,
  createdAt: item.createdAt ?? item.downloadedAt,
  startedAt: item.startedAt,
  completedAt: item.completedAt,
  description: item.description,
  channel: item.channel,
  uploader: item.uploader,
  viewCount: item.viewCount,
  tags: item.tags,
  origin: item.origin,
  agentConversation: item.agentConversation,
  parentId: item.parentId,
  taskKind: item.taskKind,
  subscriptionId: item.subscriptionId,
  selectedFormat: item.selectedFormat,
  playlistId: item.playlistId,
  playlistTitle: item.playlistTitle,
  playlistIndex: item.playlistIndex,
  playlistSize: item.playlistSize,
  mediaKind: item.mediaKind,
  batchId: item.batchId,
  batchKind: item.batchKind,
  batchTitle: item.batchTitle,
  batchCategory: item.batchCategory,
  batchOrder: item.batchOrder,
  batchSourceCount: item.batchSourceCount,
  batchAssetCount: item.batchAssetCount,
  outputDirectory: item.outputDirectory,
  fileCount: item.fileCount,
  downloadedCount: item.downloadedCount,
  skippedCount: item.skippedCount,
  failedCount: item.failedCount,
  totalSize: item.totalSize,
  savedFileName: item.savedFileName,
  filePath: item.filePath,
  resolvedFormatId: item.resolvedFormatId,
  subtitleStatus: item.subtitleStatus,
  subtitleLanguages: item.subtitleLanguages,
  cookieSources: item.cookieSources,
  configuredCookieSources: item.configuredCookieSources,
  entryType: "history",
  downloadedAt: item.downloadedAt,
});

const livePatchHasFields = (patch: DownloadLivePatch): boolean =>
  patch.progress !== undefined || patch.speed !== undefined || patch.ytDlpLog !== undefined;

interface MutableLiveProgress {
  currentSpeed?: unknown;
  downloaded?: unknown;
  eta?: unknown;
  indeterminate?: unknown;
  percent?: unknown;
  total?: unknown;
}

const mergeProgress = (
  current: DownloadLiveProgress | undefined,
  incoming: DownloadLiveProgress | undefined,
  keepIndeterminate: boolean
): DownloadLiveProgress | undefined => {
  if (incoming === undefined) return current;
  const next: MutableLiveProgress = { percent: current?.percent ?? 0 };
  if (current?.currentSpeed !== undefined) next.currentSpeed = current.currentSpeed;
  if (current?.eta !== undefined) next.eta = current.eta;
  if (current?.downloaded !== undefined) next.downloaded = current.downloaded;
  if (current?.total !== undefined) next.total = current.total;
  if (keepIndeterminate && current?.indeterminate !== undefined) next.indeterminate = current.indeterminate;
  if (incoming.percent !== undefined) next.percent = incoming.percent;
  if (incoming.currentSpeed !== undefined) next.currentSpeed = incoming.currentSpeed;
  if (incoming.eta !== undefined) next.eta = incoming.eta;
  if (incoming.downloaded !== undefined) next.downloaded = incoming.downloaded;
  if (incoming.total !== undefined) next.total = incoming.total;
  if (keepIndeterminate && incoming.indeterminate !== undefined) next.indeterminate = incoming.indeterminate;
  return next;
};

const sameDownloadProgress = (
  left: DownloadLiveProgress | undefined,
  right: DownloadLiveProgress | undefined,
  keepIndeterminate: boolean
): boolean => {
  if (left === right) return true;
  if (left === undefined || right === undefined) return left === undefined && right === undefined;
  return (
    left.percent === right.percent &&
    left.currentSpeed === right.currentSpeed &&
    left.eta === right.eta &&
    left.downloaded === right.downloaded &&
    left.total === right.total &&
    (!keepIndeterminate || left.indeterminate === right.indeterminate)
  );
};

const sameLivePatch = (
  left: DownloadLivePatch | undefined,
  right: DownloadLivePatch,
  keepIndeterminate: boolean
): boolean => {
  if (left === undefined) return false;
  return (
    sameDownloadProgress(left.progress, right.progress, keepIndeterminate) &&
    left.speed === right.speed &&
    left.ytDlpLog === right.ytDlpLog
  );
};

interface MutableLivePatch {
  progress?: DownloadLiveProgress;
  speed?: string | null;
  ytDlpLog?: string | null;
}

const mergeLivePatch = (
  current: DownloadLivePatch | undefined,
  incoming: DownloadLivePatch,
  keepIndeterminate: boolean
): DownloadLivePatch | undefined => {
  const next: MutableLivePatch = {};
  if (current?.speed !== undefined) next.speed = current.speed;
  if (current?.ytDlpLog !== undefined) next.ytDlpLog = current.ytDlpLog;
  if (incoming.speed !== undefined) next.speed = incoming.speed;
  if (incoming.ytDlpLog !== undefined) next.ytDlpLog = incoming.ytDlpLog;
  const progress = mergeProgress(current?.progress, incoming.progress, keepIndeterminate);
  if (progress !== undefined) next.progress = progress;
  if (sameLivePatch(current, next, keepIndeterminate)) return undefined;
  return next;
};

const sameChangedFields = (existing: DownloadSnapshot, changes: DownloadSnapshot): boolean => {
  for (const key in changes) {
    const value = changes[key];
    if (value === undefined) continue;
    if (!Object.is(existing[key], value)) return false;
  }
  return true;
};

const forget = (order: readonly string[], keys: MutableHashSet.MutableHashSet<string>): string[] => {
  const next: string[] = [];
  for (const item of order) if (!MutableHashSet.has(keys, item)) next.push(item);
  return next;
};

/**
 * Owns the one structural map and the one live-patch map. Row order is an explicit array because hash iteration is not insertion order.
 *
 * **Example** (Add one active row)
 *
 * ```ts
 * import { makeDownloadLedger } from "./DownloadLedger.model.js"
 * export const ledger = makeDownloadLedger();
 * export const wrote = ledger.addDownload({ id: "a", createdAt: 1, status: "pending" });
 * wrote.records // => true
 * ```
 *
 * @category models
 * @since 0.0.0
 */
export const makeDownloadLedger = (policy: LedgerPolicy = {}) => {
  const keepIndeterminate = policy.keepIndeterminate === true;
  const retainRemoved = policy.retainRemoved === true;
  const records = MutableHashMap.empty<string, DownloadSnapshot>();
  let recordOrder: string[] = [];
  const live = MutableHashMap.empty<string, DownloadLivePatch>();
  let liveOrder: string[] = [];
  let recordsGeneration = 0;
  let liveGeneration = 0;

  const readRecord = (key: string): DownloadSnapshot | undefined => {
    const found = MutableHashMap.get(records, key);
    return O.isSome(found) ? found.value : undefined;
  };
  const readLive = (id: string): DownloadLivePatch | undefined => {
    const found = MutableHashMap.get(live, id);
    return O.isSome(found) ? found.value : undefined;
  };
  const putRecord = (key: string, value: DownloadSnapshot) => {
    const existed = MutableHashMap.has(records, key);
    MutableHashMap.set(records, key, value);
    if (!existed) recordOrder.push(key);
  };
  // One pass over the order for all keys, so clearing a long history stays linear.
  const deleteRecords = (keys: Iterable<string>) => {
    const removed = MutableHashSet.empty<string>();
    for (const key of keys) {
      if (!MutableHashMap.has(records, key)) continue;
      MutableHashMap.remove(records, key);
      MutableHashSet.add(removed, key);
    }
    if (MutableHashSet.size(removed) > 0) recordOrder = forget(recordOrder, removed);
  };
  const touchRecords = () => {
    recordsGeneration += 1;
  };
  const putLive = (id: string, patch: DownloadLivePatch) => {
    const existed = MutableHashMap.has(live, id);
    MutableHashMap.set(live, id, patch);
    if (!existed) liveOrder.push(id);
    liveGeneration += 1;
  };
  const dropLive = (ids: Iterable<string>): boolean => {
    const removed = MutableHashSet.empty<string>();
    for (const id of ids) {
      if (!MutableHashMap.has(live, id)) continue;
      MutableHashMap.remove(live, id);
      MutableHashSet.add(removed, id);
    }
    if (MutableHashSet.size(removed) === 0) return false;
    liveOrder = forget(liveOrder, removed);
    liveGeneration += 1;
    return true;
  };
  const entriesOf = <Value>(
    order: readonly string[],
    read: (key: string) => Value | undefined
  ): ReadonlyArray<readonly [string, Value]> => {
    const entries: Array<readonly [string, Value]> = [];
    for (const key of order) {
      const value = read(key);
      if (value !== undefined) entries.push([key, value]);
    }
    return entries;
  };

  const addDownload = (item: DownloadSnapshot): LedgerWrite => {
    const id = taskId(item);
    deleteRecords([recordKey("history", id)]);
    putRecord(recordKey("active", id), toActiveRecord(item));
    touchRecords();
    return writeOf(true, false);
  };

  const updateDownload = (update: { readonly id: string; readonly changes: DownloadSnapshot }): LedgerWrite => {
    const existing = readRecord(recordKey("active", update.id));
    if (existing === undefined) return writeOf(false, false);
    const tools = requireSplit();
    const split = tools.split(update.changes);
    let liveChanged = false;
    if (livePatchHasFields(split.live)) {
      const nextPatch = keepIndeterminate
        ? mergeLivePatch(readLive(update.id), split.live, true)
        : tools.merge(readLive(update.id), split.live);
      if (nextPatch != null) {
        putLive(update.id, nextPatch);
        liveChanged = true;
      }
    }
    if (ownKeys(split.structural).length === 0 || sameChangedFields(existing, split.structural)) {
      return writeOf(false, liveChanged);
    }
    putRecord(recordKey("active", update.id), { ...existing, ...split.structural });
    touchRecords();
    return writeOf(true, liveChanged);
  };

  const removeDownload = (id: string): LedgerWrite => {
    const key = recordKey("active", id);
    if (!retainRemoved) {
      if (readRecord(key) === undefined) return writeOf(false, dropLive([id]));
      deleteRecords([key]);
    }
    touchRecords();
    return writeOf(true, dropLive([id]));
  };

  const clearCompleted = (): LedgerWrite => {
    const removed: string[] = [];
    const keys: string[] = [];
    for (const [key, item] of entriesOf(recordOrder, readRecord)) {
      if (item.entryType === "active" && item.status === "completed") {
        keys.push(key);
        removed.push(taskId(item));
      }
    }
    if (!retainRemoved) deleteRecords(keys);
    touchRecords();
    return writeOf(true, dropLive(removed));
  };

  const addHistory = (item: DownloadSnapshot): LedgerWrite => {
    const id = taskId(item);
    const activeKey = recordKey("active", id);
    const active = readRecord(activeKey);
    if (active !== undefined && !isFinalStatus(item.status)) return writeOf(false, false);
    const nextRecord = toHistoryRecord(item);
    const historyKey = recordKey("history", id);
    const existingHistory = readRecord(historyKey);
    const keepsActive = active !== undefined && isFinalStatus(item.status);
    if (!keepsActive && existingHistory !== undefined && sameShallowRecord(existingHistory, nextRecord)) {
      return writeOf(false, false);
    }
    if (keepsActive) deleteRecords([activeKey]);
    putRecord(historyKey, nextRecord);
    touchRecords();
    return writeOf(true, isFinalStatus(item.status) ? dropLive([id]) : false);
  };

  const replaceHistory = (items: ReadonlyArray<DownloadSnapshot>): LedgerWrite => {
    const clearIds: string[] = [];
    const historyKeys: string[] = [];
    const finished = MutableHashSet.empty<string>();
    for (const [key, item] of entriesOf(recordOrder, readRecord)) {
      if (item.entryType !== "history") continue;
      historyKeys.push(key);
      clearIds.push(taskId(item));
    }
    deleteRecords(historyKeys);
    let changed = historyKeys.length > 0;
    for (const item of items) {
      const id = taskId(item);
      const activeKey = recordKey("active", id);
      if (readRecord(activeKey) !== undefined) {
        if (!isFinalStatus(item.status)) continue;
        MutableHashMap.remove(records, activeKey);
        MutableHashSet.add(finished, activeKey);
        clearIds.push(id);
      } else if (isFinalStatus(item.status)) clearIds.push(id);
      putRecord(recordKey("history", id), toHistoryRecord(item));
      changed = true;
    }
    if (!changed) return writeOf(false, false);
    if (MutableHashSet.size(finished) > 0) recordOrder = forget(recordOrder, finished);
    touchRecords();
    return writeOf(true, dropLive(clearIds));
  };

  const removeHistory = (ids: string[]): LedgerWrite => {
    if (ids.length === 0) return writeOf(false, false);
    if (!retainRemoved) {
      const keys: string[] = [];
      for (const id of ids) keys.push(recordKey("history", id));
      deleteRecords(keys);
    }
    touchRecords();
    return writeOf(true, dropLive(ids), ids);
  };

  const removeHistoryByPlaylist = (playlistId: string): LedgerWrite => {
    if (playlistId === "") return writeOf(false, false);
    const ids: string[] = [];
    for (const [, item] of entriesOf(recordOrder, readRecord)) {
      if (item.entryType === "history" && item.playlistId === playlistId) ids.push(taskId(item));
    }
    return removeHistory(ids);
  };

  const clearHistory = (): LedgerWrite => {
    const removed: string[] = [];
    const keys: string[] = [];
    for (const [key, item] of entriesOf(recordOrder, readRecord)) {
      if (item.entryType !== "history") continue;
      keys.push(key);
      removed.push(taskId(item));
    }
    if (!retainRemoved) deleteRecords(keys);
    touchRecords();
    return writeOf(true, dropLive(removed));
  };

  const clearHistoryByStatus = (status: string): LedgerWrite => {
    const ids: string[] = [];
    for (const [, item] of entriesOf(recordOrder, readRecord)) {
      if (item.entryType === "history" && item.status === status) ids.push(taskId(item));
    }
    return removeHistory(ids);
  };

  return {
    get recordsGeneration() {
      return recordsGeneration;
    },
    get liveGeneration() {
      return liveGeneration;
    },
    recordEntries: (): ReadonlyArray<readonly [string, DownloadSnapshot]> => entriesOf(recordOrder, readRecord),
    liveEntries: (): ReadonlyArray<readonly [string, DownloadLivePatch]> => {
      const entries: Array<readonly [string, DownloadLivePatch]> = [];
      for (const key of liveOrder) {
        const value = readLive(key);
        if (value !== undefined) entries.push([key, value]);
      }
      return entries;
    },
    addDownload,
    updateDownload,
    removeDownload,
    clearCompleted,
    addHistory,
    replaceHistory,
    removeHistory,
    removeHistoryByPlaylist,
    clearHistory,
    clearHistoryByStatus,
  };
};

/**
 * One download ledger. The projection reads `recordEntries` and `liveEntries` in array order.
 *
 * @category models
 * @since 0.0.0
 */
export type DownloadLedger = ReturnType<typeof makeDownloadLedger>;
