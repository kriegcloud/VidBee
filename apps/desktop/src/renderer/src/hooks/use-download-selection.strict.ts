import * as Arr from "effect/Array";
import { dual } from "effect/Function";
import * as MutableHashSet from "effect/MutableHashSet";
import { useCallback, useEffect, useRef, useState } from "react";

/**
 * Modifiers shared by row, checkbox, keyboard and marquee selection.
 *
 * @category models
 * @since 0.0.0
 */
export interface DownloadSelectionModifiers {
  readonly anchorId?: string;
  readonly range?: boolean;
  readonly toggle?: boolean;
}

const remember = (ids: readonly string[]): readonly string[] => {
  const seen = MutableHashSet.empty<string>();
  const next: string[] = [];
  for (const id of ids) {
    if (MutableHashSet.has(seen, id)) continue;
    MutableHashSet.add(seen, id);
    next.push(id);
  }
  return next;
};

const contains = (ids: readonly string[], id: string): boolean => {
  for (const current of ids) {
    if (current === id) return true;
  }
  return false;
};

const allowedOnly = (ids: readonly string[], allowed: readonly string[]): readonly string[] => {
  const keep = MutableHashSet.empty<string>();
  for (const id of allowed) MutableHashSet.add(keep, id);
  const next: string[] = [];
  for (const id of ids) {
    if (MutableHashSet.has(keep, id)) next.push(id);
  }
  return next.length === ids.length ? ids : next;
};

/**
 * Keep row, checkbox, keyboard and marquee selection on the same ordered id list.
 *
 * **Example** (Start with nothing selected)
 *
 * ```ts
 * import { useDownloadSelection } from "./use-download-selection.strict.js"
 * export const useSelection = useDownloadSelection;
 * void useSelection
 * ```
 *
 * @category hooks
 * @since 0.0.0
 */
export const useDownloadSelection: {
  (
    orderedIds: readonly string[],
    rangeIds: readonly string[]
  ): {
    readonly allSelected: boolean;
    readonly clearSelection: () => void;
    readonly selectAll: () => void;
    readonly selectedIds: readonly string[];
    readonly selectIds: (ids: readonly string[]) => void;
    readonly selectItem: (id: string, modifiers?: DownloadSelectionModifiers) => void;
    readonly setSelectedIds: (next: readonly string[] | ((current: readonly string[]) => readonly string[])) => void;
    readonly toggleSelectAll: () => void;
  };
  (
    rangeIds: readonly string[]
  ): (orderedIds: readonly string[]) => {
    readonly allSelected: boolean;
    readonly clearSelection: () => void;
    readonly selectAll: () => void;
    readonly selectedIds: readonly string[];
    readonly selectIds: (ids: readonly string[]) => void;
    readonly selectItem: (id: string, modifiers?: DownloadSelectionModifiers) => void;
    readonly setSelectedIds: (next: readonly string[] | ((current: readonly string[]) => readonly string[])) => void;
    readonly toggleSelectAll: () => void;
  };
} = dual(2, (orderedIds: readonly string[], rangeIds: readonly string[]) => {
  const [selectedIds, setSelectedIds] = useState<readonly string[]>([]);
  const anchorRef = useRef<string | null>(null);
  const allSelected = orderedIds.length > 0 && Arr.every(orderedIds, (id) => contains(selectedIds, id));

  useEffect(() => {
    const allowed = MutableHashSet.empty<string>();
    for (const id of orderedIds) MutableHashSet.add(allowed, id);
    if (anchorRef.current !== null && !MutableHashSet.has(allowed, anchorRef.current)) {
      anchorRef.current = null;
    }
    setSelectedIds((previous) => allowedOnly(previous, orderedIds));
  }, [orderedIds]);

  const clearSelection = useCallback((): void => {
    anchorRef.current = null;
    setSelectedIds([]);
  }, []);

  const selectIds = useCallback(
    (ids: readonly string[]): void => {
      const next = allowedOnly(ids, orderedIds);
      const first = next[0];
      anchorRef.current = first === undefined ? null : first;
      setSelectedIds(remember(next));
    },
    [orderedIds]
  );

  const selectItem = (id: string, modifiers: DownloadSelectionModifiers = {}): void => {
    const range = modifiers.range ?? false;
    const toggle = modifiers.toggle ?? true;
    if (!contains(orderedIds, id)) return;
    if (range) {
      const currentAnchor = anchorRef.current;
      const anchored =
        currentAnchor !== null && currentAnchor !== "" && contains(rangeIds, currentAnchor)
          ? currentAnchor
          : (modifiers.anchorId ?? id);
      anchorRef.current = anchored;
      const anchorIndex = anchored !== "" ? rangeIds.indexOf(anchored) : -1;
      const targetIndex = rangeIds.indexOf(id);
      if (anchorIndex >= 0 && targetIndex >= 0) {
        const ids = rangeIds.slice(Math.min(anchorIndex, targetIndex), Math.max(anchorIndex, targetIndex) + 1);
        setSelectedIds((previous) => remember([...(toggle ? previous : []), ...ids]));
        return;
      }
    }
    anchorRef.current = id;
    setSelectedIds((previous) => {
      if (!toggle) return [id];
      if (contains(previous, id)) return Arr.filter(previous, (current) => current !== id);
      return remember([...previous, id]);
    });
  };

  const selectAll = (): void => {
    const firstRange = rangeIds[0];
    const firstOrdered = orderedIds[0];
    anchorRef.current = firstRange ?? firstOrdered ?? null;
    setSelectedIds(remember(orderedIds));
  };

  const toggleSelectAll = (): void => {
    if (allSelected) clearSelection();
    else selectAll();
  };

  const replaceSelected = (next: readonly string[] | ((current: readonly string[]) => readonly string[])): void => {
    setSelectedIds((previous) => remember(typeof next === "function" ? next(previous) : next));
  };

  return {
    allSelected,
    clearSelection,
    selectAll,
    selectedIds,
    selectIds,
    selectItem,
    setSelectedIds: replaceSelected,
    toggleSelectAll,
  };
});
