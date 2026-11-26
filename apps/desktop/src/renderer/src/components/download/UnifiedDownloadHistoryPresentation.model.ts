import { LiteralKit } from "@vidbee/schema/LiteralKit";
import * as Arr from "effect/Array";
import * as Cause from "effect/Cause";
import * as Effect from "effect/Effect";
import { dual } from "effect/Function";
import * as HashSet from "effect/HashSet";
import * as Option from "effect/Option";
import * as S from "effect/Schema";
import * as Str from "effect/String";
import type { DownloadHistoryConfirmAction } from "./DownloadRowOperations.model";

/**
 * Outcome when opening a row context menu changes selection.
 *
 * **Example** (Keep current selection)
 *
 * ```ts
 * import { DownloadHistoryContextMenuSelectDecisionSchema } from "./UnifiedDownloadHistoryPresentation.model.js"
 * DownloadHistoryContextMenuSelectDecisionSchema.Type // => "keep" | "select" | "clear"
 * ```
 *
 * @category models
 * @since 0.0.0
 */
export const DownloadHistoryContextMenuSelectDecisionSchema = LiteralKit(["keep", "select", "clear"]);
/**
 * Context-menu selection outcome inferred from {@link DownloadHistoryContextMenuSelectDecisionSchema}.
 *
 * @category models
 * @since 0.0.0
 */
export type DownloadHistoryContextMenuSelectDecision = typeof DownloadHistoryContextMenuSelectDecisionSchema.Type;

/**
 * Keyboard shortcut outcome for unified download history selection.
 *
 * **Example** (Escape clears selection)
 *
 * ```ts
 * import { DownloadHistorySelectionKeyActionSchema } from "./UnifiedDownloadHistoryPresentation.model.js"
 * DownloadHistorySelectionKeyActionSchema.Type // => "none" | "clear-selection" | "select-all"
 * ```
 *
 * @category models
 * @since 0.0.0
 */
export const DownloadHistorySelectionKeyActionSchema = LiteralKit(["none", "clear-selection", "select-all"]);
/**
 * Keyboard selection action inferred from {@link DownloadHistorySelectionKeyActionSchema}.
 *
 * @category models
 * @since 0.0.0
 */
export type DownloadHistorySelectionKeyAction = typeof DownloadHistorySelectionKeyActionSchema.Type;

const hasValue = (value: unknown): boolean => Boolean(value);

type HistoryRecordShape = {
  readonly id: string;
  readonly entryType?: string;
  readonly origin?: string;
  readonly url?: string | null;
  readonly status?: string;
  readonly title?: string;
  readonly downloadPath?: string;
  readonly progress?: { readonly percent: number };
  readonly error?: unknown;
};

type ListRowShape = {
  readonly kind: string;
  readonly record?: { readonly id: string };
};

const downloadHistoryVisibleIdsBody = (filtered: readonly HistoryRecordShape[]): readonly string[] => {
  const ids: string[] = [];
  for (const record of filtered) {
    if (record.entryType === "history") {
      ids.push(record.id);
    }
  }
  return ids;
};

/**
 * History record ids still visible after platform and origin filtering.
 *
 * **Example** (History rows only)
 *
 * ```ts
 * import { downloadHistoryVisibleIds } from "./UnifiedDownloadHistoryPresentation.model.js"
 * downloadHistoryVisibleIds([{ id: "h1", entryType: "history" }]) // => ["h1"]
 * ```
 *
 * @category utilities
 * @since 0.0.0
 */
export const downloadHistoryVisibleIds = downloadHistoryVisibleIdsBody;

/**
 * Filter downloads by platform and origin, matching unified history toolbar state.
 *
 * **Example** (Agent origin filter)
 *
 * ```ts
 * import { downloadHistoryFilteredRecords } from "./UnifiedDownloadHistoryPresentation.model.js"
 * const rows = [{ id: "h1", entryType: "history", origin: "agent", url: "https://a" }]
 * downloadHistoryFilteredRecords(rows, "all", "agent", () => true).length // => 1
 * ```
 *
 * @category utilities
 * @since 0.0.0
 */
export const downloadHistoryFilteredRecords: {
  <T extends HistoryRecordShape>(
    records: readonly T[],
    platformFilter: string,
    originFilter: string,
    matchesPlatform: (url: string | null | undefined, filter: string) => boolean
  ): readonly T[];
  <T extends HistoryRecordShape>(
    platformFilter: string,
    originFilter: string,
    matchesPlatform: (url: string | null | undefined, filter: string) => boolean
  ): (records: readonly T[]) => readonly T[];
} = dual(
  4,
  <T extends HistoryRecordShape>(
    records: readonly T[],
    platformFilter: string,
    originFilter: string,
    matchesPlatform: (url: string | null | undefined, filter: string) => boolean
  ): readonly T[] =>
    Arr.filter(
      records,
      (record) =>
        matchesPlatform(record.url, platformFilter) &&
        (originFilter === "all" || (record.origin ?? "manual") === originFilter)
    )
);

const shouldResetDownloadPlatformFilterBody = (
  platformFilter: string,
  allFilterKey: string,
  platformKeys: readonly { readonly key: string }[]
): boolean => {
  if (platformFilter === allFilterKey) return false;
  return !Arr.some(platformKeys, (platform) => platform.key === platformFilter);
};

/**
 * Reset the platform filter when the active key no longer appears in counts.
 *
 * **Example** (Missing platform key)
 *
 * ```ts
 * import { shouldResetDownloadPlatformFilter } from "./UnifiedDownloadHistoryPresentation.model.js"
 * shouldResetDownloadPlatformFilter("yt", "all", [{ key: "all" }]) // => true
 * ```
 *
 * @category utilities
 * @since 0.0.0
 */
export const shouldResetDownloadPlatformFilter: {
  (platformFilter: string, allFilterKey: string, platformKeys: readonly { readonly key: string }[]): boolean;
  (allFilterKey: string, platformKeys: readonly { readonly key: string }[]): (platformFilter: string) => boolean;
} = dual(3, shouldResetDownloadPlatformFilterBody);

const downloadHistorySelectableIdsBody = (
  locationKeys: Iterable<string>,
  visibleHistoryIds: readonly string[]
): readonly string[] => {
  const matching = HashSet.fromIterable(visibleHistoryIds);
  const ids: string[] = [];
  for (const id of locationKeys) {
    if (HashSet.has(matching, id)) ids.push(id);
  }
  return ids;
};

/**
 * Selectable history row ids intersected with list model locations.
 *
 * **Example** (Intersect locations)
 *
 * ```ts
 * import { downloadHistorySelectableIds } from "./UnifiedDownloadHistoryPresentation.model.js"
 * downloadHistorySelectableIds(["h1", "q1"], ["h1"]) // => ["h1"]
 * ```
 *
 * @category utilities
 * @since 0.0.0
 */
export const downloadHistorySelectableIds: {
  (locationKeys: Iterable<string>, visibleHistoryIds: readonly string[]): readonly string[];
  (visibleHistoryIds: readonly string[]): (locationKeys: Iterable<string>) => readonly string[];
} = dual(2, downloadHistorySelectableIdsBody);

const downloadHistoryRangeIdsBody = (
  rows: readonly ListRowShape[],
  selectableIds: readonly string[]
): readonly string[] => {
  const selectable = HashSet.fromIterable(selectableIds);
  return Arr.flatMap(rows, (row) =>
    row.kind === "task" && row.record !== undefined && HashSet.has(selectable, row.record.id) ? [row.record.id] : []
  );
};

/**
 * Ordered task row ids that participate in range selection.
 *
 * **Example** (Task row in range)
 *
 * ```ts
 * import { downloadHistoryRangeIds } from "./UnifiedDownloadHistoryPresentation.model.js"
 * downloadHistoryRangeIds([{ kind: "task", record: { id: "h1" } }], ["h1"]) // => ["h1"]
 * ```
 *
 * @category utilities
 * @since 0.0.0
 */
export const downloadHistoryRangeIds: {
  (rows: readonly ListRowShape[], selectableIds: readonly string[]): readonly string[];
  (selectableIds: readonly string[]): (rows: readonly ListRowShape[]) => readonly string[];
} = dual(2, downloadHistoryRangeIdsBody);

const downloadHistorySelectedRecordsBody = <T extends HistoryRecordShape>(
  historyRecords: readonly T[],
  selectableIds: readonly string[],
  selectedIds: ReadonlySet<string>
): readonly T[] =>
  Arr.flatMap(selectableIds, (id) => {
    const record = Option.getOrUndefined(Arr.findFirst(historyRecords, (row) => row.id === id));
    return record !== undefined && selectedIds.has(id) ? [record] : [];
  });

/**
 * Selected history records in toolbar order.
 *
 * **Example** (One selected row)
 *
 * ```ts
 * import { downloadHistorySelectedRecords } from "./UnifiedDownloadHistoryPresentation.model.js"
 * void downloadHistorySelectedRecords
 * ```
 *
 * @category utilities
 * @since 0.0.0
 */
export const downloadHistorySelectedRecords: {
  <T extends HistoryRecordShape>(
    historyRecords: readonly T[],
    selectableIds: readonly string[],
    selectedIds: ReadonlySet<string>
  ): readonly T[];
  <T extends HistoryRecordShape>(
    selectableIds: readonly string[],
    selectedIds: ReadonlySet<string>
  ): (historyRecords: readonly T[]) => readonly T[];
} = dual(3, downloadHistorySelectedRecordsBody);

const downloadHistoryContextMenuSelectDecisionBody = (
  id: string,
  selectedIds: ReadonlySet<string>,
  selectableIds: readonly string[]
): DownloadHistoryContextMenuSelectDecision => {
  if (selectedIds.has(id)) return "keep";
  if (Arr.contains(selectableIds, id)) return "select";
  return "clear";
};

/**
 * Decide whether opening a row context menu should change the selection.
 *
 * **Example** (Keep current selection)
 *
 * ```ts
 * import { downloadHistoryContextMenuSelectDecision } from "./UnifiedDownloadHistoryPresentation.model.js"
 * void downloadHistoryContextMenuSelectDecision
 * ```
 *
 * @category utilities
 * @since 0.0.0
 */
export const downloadHistoryContextMenuSelectDecision: {
  (
    id: string,
    selectedIds: ReadonlySet<string>,
    selectableIds: readonly string[]
  ): DownloadHistoryContextMenuSelectDecision;
  (
    selectedIds: ReadonlySet<string>,
    selectableIds: readonly string[]
  ): (id: string) => DownloadHistoryContextMenuSelectDecision;
} = dual(3, downloadHistoryContextMenuSelectDecisionBody);

const downloadHistoryConfirmDialogCopyBody = (
  action: DownloadHistoryConfirmAction | null,
  t: (key: string, opts?: Record<string, unknown>) => string
): { readonly title: string; readonly description: string; readonly actionLabel: string } | null => {
  const hasAction = Boolean(action);
  if (action === null || !hasAction) return null;
  if (action.type === "delete-selected") {
    return {
      title: t("history.confirmDeleteSelectedTitle"),
      description: t("history.confirmDeleteSelectedDescription", { count: action.ids.length }),
      actionLabel: t("history.removeAction"),
    };
  }
  if (action.type === "delete-playlist") {
    return {
      title: t("history.confirmDeletePlaylistTitle"),
      description: t("history.confirmDeletePlaylistDescription", {
        count: action.ids.length,
        title: action.title,
      }),
      actionLabel: t("history.removeAction"),
    };
  }
  return null;
};

/**
 * Copy for the history confirm dialog from the queued action.
 *
 * **Example** (Delete selected copy)
 *
 * ```ts
 * import { downloadHistoryConfirmDialogCopy } from "./UnifiedDownloadHistoryPresentation.model.js"
 * downloadHistoryConfirmDialogCopy({ type: "delete-selected", ids: ["h1"] }, (key) => key)?.title
 * // => "history.confirmDeleteSelectedTitle"
 * ```
 *
 * @category utilities
 * @since 0.0.0
 */
export const downloadHistoryConfirmDialogCopy: {
  (
    action: DownloadHistoryConfirmAction | null,
    t: (key: string, opts?: Record<string, unknown>) => string
  ): { readonly title: string; readonly description: string; readonly actionLabel: string } | null;
  (
    t: (key: string, opts?: Record<string, unknown>) => string
  ): (
    action: DownloadHistoryConfirmAction | null
  ) => { readonly title: string; readonly description: string; readonly actionLabel: string } | null;
} = dual(2, downloadHistoryConfirmDialogCopyBody);

const downloadHistoryPruneSelectedIdsBody = (
  prev: ReadonlySet<string>,
  ids: readonly string[]
): readonly string[] | undefined => {
  if (ids.length === 0) return undefined;
  let working = HashSet.fromIterable(prev);
  let changed = false;
  for (const id of ids) {
    if (HashSet.has(working, id)) {
      working = HashSet.remove(working, id);
      changed = true;
    }
  }
  if (!changed) return undefined;
  return Arr.filter(Arr.fromIterable(prev), (value) => HashSet.has(working, value));
};

/**
 * Remove deleted ids from a React selection set, returning undefined when unchanged.
 *
 * **Example** (Prune one id)
 *
 * ```ts
 * import { downloadHistoryPruneSelectedIds } from "./UnifiedDownloadHistoryPresentation.model.js"
 * void downloadHistoryPruneSelectedIds
 * ```
 *
 * @category utilities
 * @since 0.0.0
 */
export const downloadHistoryPruneSelectedIds: {
  (prev: ReadonlySet<string>, ids: readonly string[]): readonly string[] | undefined;
  (ids: readonly string[]): (prev: ReadonlySet<string>) => readonly string[] | undefined;
} = dual(2, downloadHistoryPruneSelectedIdsBody);

const DownloadHistorySelectionKeyInputSchema = S.Struct({
  defaultPrevented: S.Boolean,
  confirmActionActive: S.Boolean,
  editableTarget: S.Boolean,
  targetIsElement: S.Boolean,
  inListScope: S.Boolean,
  inOverlayRole: S.Boolean,
  key: S.String,
  metaKey: S.Boolean,
  ctrlKey: S.Boolean,
  selectedCount: S.Finite,
  selectableCount: S.Finite,
});

/**
 * Key event descriptor for unified history selection shortcuts.
 *
 * @category models
 * @since 0.0.0
 */
export type DownloadHistorySelectionKeyInput = typeof DownloadHistorySelectionKeyInputSchema.Type;

const downloadHistorySelectionKeyActionBody = (
  input: DownloadHistorySelectionKeyInput
): DownloadHistorySelectionKeyAction => {
  if (input.defaultPrevented || input.confirmActionActive || input.editableTarget) return "none";
  if (!input.targetIsElement || !input.inListScope) return "none";
  if (input.inOverlayRole) return "none";
  if (input.key === "Escape" && input.selectedCount > 0) return "clear-selection";
  if ((input.metaKey || input.ctrlKey) && Str.toLowerCase(input.key) === "a" && input.selectableCount > 0) {
    return "select-all";
  }
  return "none";
};

/**
 * Pure keyboard guard for unified download history selection.
 *
 * **Example** (Escape clears selection)
 *
 * ```ts
 * import { downloadHistorySelectionKeyAction } from "./UnifiedDownloadHistoryPresentation.model.js"
 * downloadHistorySelectionKeyAction({
 *   defaultPrevented: false,
 *   confirmActionActive: false,
 *   editableTarget: false,
 *   targetIsElement: true,
 *   inListScope: true,
 *   inOverlayRole: false,
 *   key: "Escape",
 *   metaKey: false,
 *   ctrlKey: false,
 *   selectedCount: 1,
 *   selectableCount: 1,
 * }) // => "clear-selection"
 * ```
 *
 * @category utilities
 * @since 0.0.0
 */
export const downloadHistorySelectionKeyAction = downloadHistorySelectionKeyActionBody;

const DownloadHistoryBackgroundClickInputSchema = S.Struct({
  contained: S.Boolean,
  interactiveTarget: S.Boolean,
  metaKey: S.Boolean,
  ctrlKey: S.Boolean,
  shiftKey: S.Boolean,
});

/**
 * Background click descriptor for clearing list selection.
 *
 * @category models
 * @since 0.0.0
 */
export type DownloadHistoryBackgroundClickInput = typeof DownloadHistoryBackgroundClickInputSchema.Type;

const downloadHistoryBackgroundClickClearsSelectionBody = (input: DownloadHistoryBackgroundClickInput): boolean => {
  if (!input.contained) return false;
  if (input.interactiveTarget) return false;
  return !(input.metaKey || input.ctrlKey || input.shiftKey);
};

/**
 * Whether a scrollport background click should clear the selection.
 *
 * **Example** (Interactive target blocks clear)
 *
 * ```ts
 * import { downloadHistoryBackgroundClickClearsSelection } from "./UnifiedDownloadHistoryPresentation.model.js"
 * downloadHistoryBackgroundClickClearsSelection({
 *   contained: true,
 *   interactiveTarget: true,
 *   metaKey: false,
 *   ctrlKey: false,
 *   shiftKey: false,
 * }) // => false
 * ```
 *
 * @category utilities
 * @since 0.0.0
 */
export const downloadHistoryBackgroundClickClearsSelection = downloadHistoryBackgroundClickClearsSelectionBody;

/**
 * Retry every failed download in one profile or playlist group.
 *
 * **Example** (No failed rows)
 *
 * ```ts
 * import { runDownloadHistoryRetryGroupFailed } from "./UnifiedDownloadHistoryPresentation.model.js"
 * void runDownloadHistoryRetryGroupFailed
 * ```
 *
 * @category effects
 * @since 0.0.0
 */
export const runDownloadHistoryRetryGroupFailed = Effect.fn("runDownloadHistoryRetryGroupFailed")(function* (input: {
  readonly records: readonly HistoryRecordShape[];
  readonly retryDownload: (id: string) => Effect.Effect<boolean, never>;
  readonly addDownload: (record: HistoryRecordShape) => void;
  readonly t: (key: string, opts?: Record<string, unknown>) => string;
  readonly toast: {
    readonly info: (key: string) => void;
    readonly success: (key: string, opts?: Record<string, unknown>) => void;
  };
  readonly logError: (error: unknown) => void;
}) {
  const failed = Arr.filter(input.records, (record) => record.status === "error" && Boolean(record.url));
  if (failed.length === 0) return;
  let retried = 0;
  const retryRecord = Effect.fnUntraced(function* (record: HistoryRecordShape) {
    const ok = yield* input.retryDownload(record.id);
    if (!ok) return;
    input.addDownload({ ...record, error: undefined, progress: { percent: 0 }, status: "pending" });
    retried += 1;
  });
  for (const record of failed) {
    yield* retryRecord(record).pipe(
      Effect.catchCause((cause) => Effect.sync(() => input.logError(Cause.squash(cause))))
    );
  }
  if (retried === 0) {
    yield* Effect.sync(() => input.toast.info(input.t("notifications.downloadAlreadyQueued")));
    return;
  }
  yield* Effect.sync(() => input.toast.success(input.t("playlist.groupRetriedFailed", { count: retried })));
});

/**
 * Execute a queued history confirm action.
 *
 * **Example** (Delete selected action)
 *
 * ```ts
 * import { runDownloadHistoryConfirmAction } from "./UnifiedDownloadHistoryPresentation.model.js"
 * void runDownloadHistoryConfirmAction
 * ```
 *
 * @category effects
 * @since 0.0.0
 */
export const runDownloadHistoryConfirmAction = Effect.fn("runDownloadHistoryConfirmAction")(function* (input: {
  readonly confirmAction: DownloadHistoryConfirmAction;
  readonly alsoDeleteFiles: boolean;
  readonly historyRecords: readonly HistoryRecordShape[];
  readonly removeHistoryItems: (ids: readonly string[]) => Effect.Effect<void, never>;
  readonly removeHistoryByPlaylist: (playlistId: string) => Effect.Effect<void, never>;
  readonly removeHistoryRecords: (ids: readonly string[]) => void;
  readonly removeHistoryRecordsByPlaylist: (playlistId: string) => void;
  readonly deleteHistoryFiles: (records: readonly HistoryRecordShape[]) => Effect.Effect<void, never>;
  readonly onPruneSelected: (ids: readonly string[]) => void;
  readonly t: (key: string, opts?: Record<string, unknown>) => string;
  readonly toast: {
    readonly success: (key: string, opts?: Record<string, unknown>) => void;
    readonly error: (key: string) => void;
  };
  readonly logError: (message: string, error: unknown) => void;
}) {
  const { confirmAction } = input;
  if (confirmAction.type === "delete-selected") {
    yield* input.removeHistoryItems(confirmAction.ids).pipe(
      Effect.tap(() =>
        Effect.sync(() => {
          input.removeHistoryRecords([...confirmAction.ids]);
        })
      )
    );
    if (input.alsoDeleteFiles) {
      const idSet = HashSet.fromIterable(confirmAction.ids);
      const recordsToDelete = Arr.filter(input.historyRecords, (record) => HashSet.has(idSet, record.id));
      yield* input.deleteHistoryFiles(recordsToDelete);
    }
    yield* Effect.sync(() => input.onPruneSelected(confirmAction.ids));
    yield* Effect.sync(() =>
      input.toast.success(input.t("notifications.itemsRemoved", { count: confirmAction.ids.length }))
    );
    return;
  }
  if (confirmAction.type === "delete-playlist") {
    const idSet = HashSet.fromIterable(confirmAction.ids);
    const playlistRecords = Arr.filter(input.historyRecords, (record) => HashSet.has(idSet, record.id));
    yield* input.removeHistoryByPlaylist(confirmAction.playlistId).pipe(
      Effect.tap(() =>
        Effect.sync(() => {
          input.removeHistoryRecordsByPlaylist(confirmAction.playlistId);
        })
      )
    );
    yield* input.deleteHistoryFiles(playlistRecords);
    yield* Effect.sync(() => input.onPruneSelected(confirmAction.ids));
    yield* Effect.sync(() =>
      input.toast.success(input.t("notifications.playlistHistoryRemoved", { count: confirmAction.ids.length }))
    );
  }
});

/**
 * Delete eligible history files serially and report the failed record IDs in order.
 *
 * **Example** (Composition wiring)
 *
 * ```ts
 * import { deleteDownloadHistoryFiles } from "./UnifiedDownloadHistoryPresentation.model.js"
 * void deleteDownloadHistoryFiles
 * ```
 * @category effects
 * @since 0.0.0
 */
export const deleteDownloadHistoryFiles = Effect.fn("deleteDownloadHistoryFiles")(function* <
  T extends HistoryRecordShape,
>(input: {
  readonly records: readonly T[];
  readonly downloadPath: string | undefined;
  readonly paths: (record: T, downloadPath: string) => readonly string[];
  readonly remove: (paths: readonly string[]) => Effect.Effect<boolean, never>;
  readonly warn: (ids: readonly string[]) => void;
}) {
  const failedIds: string[] = [];
  for (const record of input.records) {
    if (record.title === undefined || !hasValue(record.title)) continue;
    const downloadPath = record.downloadPath || input.downloadPath;
    if (downloadPath === undefined || !hasValue(downloadPath)) continue;
    const deleted = yield* input.remove(input.paths(record, downloadPath));
    if (!deleted) failedIds.push(record.id);
  }
  if (failedIds.length > 0) input.warn(failedIds);
});
