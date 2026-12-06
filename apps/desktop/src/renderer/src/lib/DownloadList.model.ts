import { LiteralKit } from "@vidbee/schema/LiteralKit";
import * as Effect from "effect/Effect";
import { dual } from "effect/Function";
import * as MutableHashMap from "effect/MutableHashMap";
import * as MutableHashSet from "effect/MutableHashSet";
import * as Option from "effect/Option";
import * as Str from "effect/String";
import { postKeyOf } from "./MediaKind.model.js";

/** JavaScript truthiness as a boolean, so zero and empty strings stay absent. */
const present = (value: unknown): boolean => {
  if (value === null || value === undefined || value === false || value === "" || value === 0) return false;
  if (typeof value === "number" && (Number.isNaN(value) || Object.is(value, -0))) return false;
  return true;
};

const firstPresent = <A, B>(left: A, right: B): A | B => (present(left) ? left : right);

const textOr = (value: unknown, fallback: string): string => (typeof value === "string" ? value : fallback);

const numberOr = (value: unknown, fallback: number): number => (typeof value === "number" ? value : fallback);

/**
 * Names the locate steps a filtered download can take.
 *
 * **Example** (Accept a wait)
 *
 * ```ts
 * import { LocateStepKind } from "./DownloadList.model.js"
 * import * as S from "effect/Schema"
 * import * as Result from "effect/Result"
 * export const decoded = S.decodeResult(LocateStepKind)("wait");
 * Result.isSuccess(decoded) // => true
 * ```
 *
 * @category schemas
 * @since 0.0.0
 */
export const LocateStepKind = LiteralKit(["stop", "wait", "expand", "scroll"]);

/**
 * Alignment the history list already uses for a transfer target.
 *
 * **Example** (Accept center)
 *
 * ```ts
 * import { LocateAlign } from "./DownloadList.model.js"
 * import * as S from "effect/Schema"
 * import * as Result from "effect/Result"
 * export const decoded = S.decodeResult(LocateAlign)("center");
 * Result.isSuccess(decoded) // => true
 * ```
 *
 * @category schemas
 * @since 0.0.0
 */
export const LocateAlign = LiteralKit(["auto", "center"]);

/**
 * One locate decision. `expand.request` is false after the first expansion.
 *
 * **Example** (Stop without a download id)
 *
 * ```ts
 * import { nextLocateStep } from "./DownloadList.model.js"
 * nextLocateStep({
 *   downloadId: undefined,
 *   aborted: false,
 *   expired: false,
 *   location: undefined,
 *   groupExpanded: true,
 *   expandRequested: false,
 *   rowIndex: undefined,
 *   mounted: false,
 *   align: "auto",
 * }).step.kind // => "stop"
 * ```
 *
 * @category models
 * @since 0.0.0
 */
export type LocateStep =
  | { readonly kind: "stop" }
  | { readonly kind: "wait" }
  | { readonly kind: "expand"; readonly request: boolean }
  | {
      readonly kind: "scroll";
      readonly index: number;
      readonly align: typeof LocateAlign.Type;
      readonly done: boolean;
    };

/**
 * Choose the next locate step from observations the caller already took.
 * The caller decides when each getter runs.
 *
 * **Example** (A collapsed group expands once)
 *
 * ```ts
 * import { nextLocateStep } from "./DownloadList.model.js"
 * nextLocateStep({
 *   downloadId: "row",
 *   aborted: false,
 *   expired: false,
 *   location: { groupId: "group" },
 *   groupExpanded: false,
 *   expandRequested: false,
 *   rowIndex: undefined,
 *   mounted: false,
 *   align: "center",
 * }).step // => { kind: "expand", request: true }
 * ```
 *
 * @category utilities
 * @since 0.0.0
 */
export const nextLocateStep = (input: {
  readonly downloadId: string | undefined;
  readonly aborted: boolean;
  readonly expired: boolean;
  readonly location: { readonly groupId: string | null } | undefined;
  readonly groupExpanded: boolean;
  readonly expandRequested: boolean;
  readonly rowIndex: number | undefined;
  readonly mounted: boolean;
  readonly align: typeof LocateAlign.Type;
}): { readonly step: LocateStep; readonly expandRequested: boolean } => {
  if (!present(input.downloadId) || input.aborted || input.expired) {
    return { step: { kind: "stop" }, expandRequested: input.expandRequested };
  }
  if (input.location === undefined) return { step: { kind: "stop" }, expandRequested: input.expandRequested };
  if (present(input.location.groupId) && !input.groupExpanded) {
    return {
      step: { kind: "expand", request: !input.expandRequested },
      expandRequested: true,
    };
  }
  if (input.rowIndex === undefined) return { step: { kind: "wait" }, expandRequested: input.expandRequested };
  return {
    step: { kind: "scroll", index: input.rowIndex, align: input.align, done: input.mounted },
    expandRequested: input.expandRequested,
  };
};

/**
 * One observation the Effect locate loop reads before asking for the next step.
 *
 * **Example** (A mounted row)
 *
 * ```ts
 * import type { LocateObservation } from "./DownloadList.model.js"
 * const observed: LocateObservation = {
 *   downloadId: "row",
 *   aborted: false,
 *   expired: false,
 *   location: { groupId: null },
 *   groupExpanded: true,
 *   rowIndex: 1,
 *   mounted: true,
 *   align: "auto",
 * };
 * observed.rowIndex // => 1
 * ```
 *
 * @category models
 * @since 0.0.0
 */
export interface LocateObservation {
  readonly aborted: boolean;
  readonly align: typeof LocateAlign.Type;
  readonly downloadId: string | undefined;
  readonly expired: boolean;
  readonly groupExpanded: boolean;
  readonly location: { readonly groupId: string | null } | undefined;
  readonly mounted: boolean;
  readonly rowIndex: number | undefined;
}

/**
 * Reveal one filtered download. The Effect and the public async loop share `nextLocateStep`.
 *
 * **Example** (Name the effect)
 *
 * ```ts
 * import { locateTransfer } from "./DownloadList.model.js"
 * void locateTransfer
 * ```
 *
 * @category effects
 * @since 0.0.0
 */
export const locateTransfer = Effect.fn("DownloadList.locate")(function* (input: {
  readonly read: () => LocateObservation;
  readonly expandGroup: (groupId: string) => Effect.Effect<void>;
  readonly scrollToIndex: (index: number, align: typeof LocateAlign.Type) => Effect.Effect<void>;
  readonly wait: Effect.Effect<void>;
}) {
  let expandRequested = false;
  while (true) {
    const observed = input.read();
    const decision = nextLocateStep({ ...observed, expandRequested });
    expandRequested = decision.expandRequested;
    if (decision.step.kind === "stop") return;
    if (decision.step.kind === "expand") {
      const groupId = observed.location?.groupId;
      if (decision.step.request && groupId !== undefined && groupId !== null && groupId !== "") {
        yield* input.expandGroup(groupId);
      }
      yield* input.wait;
      continue;
    }
    if (decision.step.kind === "wait") {
      yield* input.wait;
      continue;
    }
    yield* input.scrollToIndex(decision.step.index, decision.step.align);
    const mounted = input.read();
    const after = nextLocateStep({ ...mounted, expandRequested });
    expandRequested = after.expandRequested;
    if (after.step.kind === "scroll" && after.step.done) return;
    yield* input.wait;
  }
});

/**
 * A download row the task tree and the list model can group.
 *
 * **Example** (A root row)
 *
 * ```ts
 * import type { DownloadTreeRecord } from "./DownloadList.model.js"
 * const record: DownloadTreeRecord = { id: "a", url: "https://example.test/a", title: "A", createdAt: 1 };
 * record.id // => "a"
 * ```
 *
 * @category models
 * @since 0.0.0
 */
export interface DownloadTreeRecord {
  readonly batchId?: string | null;
  readonly batchOrder?: number | null;
  readonly batchTitle?: string | null;
  readonly createdAt: number;
  readonly entryType?: string;
  readonly id: string;
  readonly parentId?: string | null;
  readonly playlistId?: string | null;
  readonly playlistIndex?: number | null;
  readonly playlistSize?: number | null;
  readonly playlistTitle?: string | null;
  readonly title: string;
  readonly url: string;
}

/**
 * Ordered task tree. Child groups keep the order children were first attached.
 *
 * **Example** (An empty tree)
 *
 * ```ts
 * import { buildDownloadTaskTreeOrdered } from "./DownloadList.model.js"
 * buildDownloadTaskTreeOrdered([], [], []).roots.length // => 0
 * ```
 *
 * @category models
 * @since 0.0.0
 */
export interface DownloadTaskTreeOrdered<T> {
  readonly childGroups: ReadonlyArray<{ readonly id: string; readonly children: ReadonlyArray<T> }>;
  readonly childrenOf: (id: string) => ReadonlyArray<T>;
  readonly contextIds: ReadonlyArray<string>;
  readonly matchingIds: ReadonlyArray<string>;
  readonly roots: ReadonlyArray<T>;
}

const optionValue = <A>(option: Option.Option<A>): A | undefined => (Option.isSome(option) ? option.value : undefined);

const uniqueIds = (records: ReadonlyArray<{ readonly id: string }>): ReadonlyArray<string> => {
  const seen = MutableHashSet.empty<string>();
  const ids: Array<string> = [];
  for (const record of records) {
    if (MutableHashSet.has(seen, record.id)) continue;
    MutableHashSet.add(seen, record.id);
    ids.push(record.id);
  }
  return ids;
};

/**
 * Include source ancestors as context while keeping only matching records selectable.
 * Inclusion order is the match, then its parent, then that parent. Later duplicate ids win the lookup.
 *
 * **Example** (A child pulls its parent in first-seen order)
 *
 * ```ts
 * import { buildDownloadTaskTreeOrdered } from "./DownloadList.model.js"
 * const parent = { id: "parent", url: "https://example.test/p", title: "P", createdAt: 1 };
 * const child = { id: "child", parentId: "parent", url: "https://example.test/c", title: "C", createdAt: 2 };
 * buildDownloadTaskTreeOrdered([parent, child], [child], []).roots[0]?.id // => "parent"
 * ```
 *
 * @category utilities
 * @since 0.0.0
 */
const buildDownloadTaskTreeBody = <T extends DownloadTreeRecord>(
  records: ReadonlyArray<T>,
  matches: ReadonlyArray<T>,
  contexts: ReadonlyArray<T>
): DownloadTaskTreeOrdered<T> => {
  const byId = MutableHashMap.empty<string, T>();
  for (const record of records) MutableHashMap.set(byId, record.id, record);
  const included = MutableHashSet.empty<string>();
  const includedOrder: Array<T> = [];
  const includeChain = (start: T): void => {
    let current: T | undefined = start;
    while (current !== undefined && !MutableHashSet.has(included, current.id)) {
      MutableHashSet.add(included, current.id);
      includedOrder.push(current);
      const parentId: string | null | undefined = current.parentId;
      if (!present(parentId)) {
        current = undefined;
        continue;
      }
      current = optionValue(MutableHashMap.get(byId, parentId));
    }
  };
  for (const match of matches) includeChain(match);
  for (const context of contexts) includeChain(context);
  const children = MutableHashMap.empty<string, Array<T>>();
  const childGroups: Array<{ id: string; children: Array<T> }> = [];
  const roots: Array<T> = [];
  for (const record of includedOrder) {
    const parentId = record.parentId;
    if (typeof parentId === "string" && parentId !== "" && MutableHashSet.has(included, parentId)) {
      const existing = MutableHashMap.get(children, parentId);
      const siblings = optionValue(existing) ?? [];
      siblings.push(record);
      if (Option.isNone(existing)) {
        MutableHashMap.set(children, parentId, siblings);
        childGroups.push({ id: parentId, children: siblings });
      }
    } else roots.push(record);
  }
  return {
    roots,
    childGroups,
    matchingIds: uniqueIds(matches),
    contextIds: uniqueIds(contexts),
    childrenOf: (id) => optionValue(MutableHashMap.get(children, id)) ?? [],
  };
};

/** Include ancestors in order. The two-argument form is the pipeable overload.
 *
 * **Example** (An empty record list has no roots)
 *
 * ```ts
 * import { buildDownloadTaskTreeOrdered } from "./DownloadList.model.js"
 * buildDownloadTaskTreeOrdered([], [], []).roots.length // => 0
 * ```
 *
 * @category utilities
 * @since 0.0.0
 */
export const buildDownloadTaskTreeOrdered: {
  <T extends DownloadTreeRecord>(
    matches: ReadonlyArray<T>,
    contexts: ReadonlyArray<T>
  ): (records: ReadonlyArray<T>) => DownloadTaskTreeOrdered<T>;
  <T extends DownloadTreeRecord>(
    records: ReadonlyArray<T>,
    matches: ReadonlyArray<T>,
    contexts: ReadonlyArray<T>
  ): DownloadTaskTreeOrdered<T>;
} = dual(3, buildDownloadTaskTreeBody);

/**
 * One visible or indexed list row.
 *
 * **Example** (A task row key)
 *
 * ```ts
 * import type { DownloadListTaskModel } from "./DownloadList.model.js"
 * const row: DownloadListTaskModel<{ readonly id: string }> = {
 *   kind: "task",
 *   key: "task:a",
 *   depth: 0,
 *   record: { id: "a" },
 * };
 * row.key // => "task:a"
 * ```
 *
 * @category models
 * @since 0.0.0
 */
export interface DownloadListTaskModel<T> {
  readonly depth: number;
  readonly key: string;
  readonly kind: "task";
  readonly record: T;
}

/**
 * A playlist, batch, or saved-profile header.
 *
 * **Example** (A playlist header)
 *
 * ```ts
 * import type { DownloadListPlaylistModel } from "./DownloadList.model.js"
 * const row: DownloadListPlaylistModel<{ readonly id: string }> = {
 *   kind: "playlist",
 *   isPlaylist: true,
 *   key: "group:p",
 *   groupId: "p",
 *   title: "Playlist",
 *   platformLabel: null,
 *   platformDomain: null,
 *   totalCount: 1,
 *   records: [],
 * };
 * row.isPlaylist // => true
 * ```
 *
 * @category models
 * @since 0.0.0
 */
export interface DownloadListPlaylistModel<T> {
  readonly groupId: string;
  readonly isPlaylist: boolean;
  readonly key: string;
  readonly kind: "playlist";
  readonly platformDomain: string | null;
  readonly platformLabel: string | null;
  readonly records: ReadonlyArray<T>;
  readonly title: string;
  readonly totalCount: number;
}

/**
 * Header of the items one source post saved, nested inside a profile or batch group.
 * Only posts with two or more items get one; single-item posts stay plain task rows.
 *
 * **Example** (A gallery post header)
 *
 * ```ts
 * import type { DownloadListPostModel } from "./DownloadList.model.js"
 * const row: DownloadListPostModel<{ readonly id: string }> = {
 *   kind: "post",
 *   key: "post:g#post:example.test/p/1",
 *   groupId: "g#post:example.test/p/1",
 *   parentGroupId: "g",
 *   postKey: "example.test/p/1",
 *   url: "https://example.test/p/1",
 *   records: [{ id: "a" }, { id: "b" }],
 * };
 * row.records.length // => 2
 * ```
 *
 * @category models
 * @since 0.0.0
 */
export interface DownloadListPostModel<T> {
  readonly groupId: string;
  readonly key: string;
  readonly kind: "post";
  readonly parentGroupId: string;
  readonly postKey: string;
  readonly records: ReadonlyArray<T>;
  readonly url: string;
}

/**
 * One rendered list row: a task, a playlist header, or a post header inside a group.
 *
 * @category models
 * @since 0.0.0
 */
export type DownloadListRowModel<T> =
  | DownloadListTaskModel<T>
  | DownloadListPlaylistModel<T>
  | DownloadListPostModel<T>;

const postGroupSeparator = "#post:";

/**
 * Expansion id of a post sub-group. It embeds the parent group id so a locator
 * can expand both levels from the one id a location carries.
 *
 * **Example** (Post inside a profile group)
 *
 * ```ts
 * import { postGroupIdOf } from "./DownloadList.model.js"
 * postGroupIdOf({ parentGroupId: "creator", postKey: "onlyfans.com/1/creator" })
 * // => "creator#post:onlyfans.com/1/creator"
 * ```
 *
 * @category utilities
 * @since 0.0.0
 */
export const postGroupIdOf = (input: { readonly parentGroupId: string; readonly postKey: string }): string =>
  `${input.parentGroupId}${postGroupSeparator}${input.postKey}`;

/**
 * Parent group of a post sub-group id, or `null` for any other group id.
 *
 * **Example** (Back to the profile group)
 *
 * ```ts
 * import { parentGroupIdOf } from "./DownloadList.model.js"
 * parentGroupIdOf("creator#post:onlyfans.com/1/creator") // => "creator"
 * parentGroupIdOf("creator") // => null
 * ```
 *
 * @category utilities
 * @since 0.0.0
 */
export const parentGroupIdOf = (groupId: string): string | null => {
  const index = Option.getOrElse(Str.lastIndexOf(postGroupSeparator)(groupId), () => -1);
  return index > 0 ? Str.slice(0, index)(groupId) : null;
};

/**
 * Filtered task position before playlist expansion hides any rows.
 *
 * **Example** (A grouped location)
 *
 * ```ts
 * import type { DownloadListLocationModel } from "./DownloadList.model.js"
 * const location: DownloadListLocationModel = { id: "a", groupId: "g", expandedRowIndex: 1 };
 * location.groupId // => "g"
 * ```
 *
 * @category models
 * @since 0.0.0
 */
export interface DownloadListLocationModel {
  readonly expandedRowIndex: number;
  readonly groupId: string | null;
  readonly id: string;
}

/**
 * Visible rows plus the pre-expand index. Id lists keep first-seen order.
 *
 * **Example** (An empty model)
 *
 * ```ts
 * import { buildDownloadListModelOrdered } from "./DownloadList.model.js"
 * buildDownloadListModelOrdered({
 *   records: [],
 *   filtered: [],
 *   contexts: [],
 *   isExpanded: () => false,
 *   resolveSavedGroup: () => null,
 *   resolvePlatform: () => ({ domain: null, label: null }),
 * }).rows.length // => 0
 * ```
 *
 * @category models
 * @since 0.0.0
 */
export interface DownloadListModelOrdered<T> {
  readonly contextIds: ReadonlyArray<string>;
  readonly locations: ReadonlyArray<DownloadListLocationModel>;
  readonly matchingIds: ReadonlyArray<string>;
  readonly rowIndexById: ReadonlyArray<readonly [string, number]>;
  readonly rows: ReadonlyArray<DownloadListRowModel<T>>;
}

interface PlaylistGroup<T> {
  id: string;
  isPlaylist: boolean;
  platformDomain: string | null;
  platformLabel: string | null;
  /** Members by source post, for groups that nest multi-item posts. */
  posts: MutableHashMap.MutableHashMap<string, Array<T>>;
  records: Array<T>;
  title: string;
  totalCount: number;
}

interface SavedGroup {
  readonly id: string;
  readonly title: string;
}

interface PlatformFacts {
  readonly domain: string | null;
  readonly label: string | null;
}

const appendTasks = <T extends DownloadTreeRecord>(
  record: T,
  depth: number,
  childrenOf: (id: string) => ReadonlyArray<T>,
  rows: Array<DownloadListRowModel<T>>,
  locations: Array<DownloadListLocationModel> | null,
  seenLocations: MutableHashSet.MutableHashSet<string> | null,
  groupId: string | null
): void => {
  if (locations !== null && seenLocations !== null && !MutableHashSet.has(seenLocations, record.id)) {
    MutableHashSet.add(seenLocations, record.id);
    locations.push({ id: record.id, expandedRowIndex: rows.length, groupId });
  }
  rows.push({
    depth,
    key: `task:${record.id}`,
    kind: "task",
    record,
  });
  for (const child of childrenOf(record.id)) {
    appendTasks(child, depth + 1, childrenOf, rows, locations, seenLocations, groupId);
  }
};

/**
 * Build visible rows plus a pre-expand id index.
 * Collapsed playlist members stay in `locations` so transfer can expand that one group.
 *
 * **Example** (A single row stays a task)
 *
 * ```ts
 * import { buildDownloadListModelOrdered } from "./DownloadList.model.js"
 * const record = { id: "a", url: "https://example.test/a", title: "A", createdAt: 1, entryType: "history" };
 * const model = buildDownloadListModelOrdered({
 *   records: [record],
 *   filtered: [record],
 *   contexts: [],
 *   isExpanded: () => true,
 *   resolveSavedGroup: () => null,
 *   resolvePlatform: () => ({ domain: null, label: null }),
 * });
 * model.rows[0]?.kind // => "task"
 * ```
 *
 * @category utilities
 * @since 0.0.0
 */
export const buildDownloadListModelOrdered = <T extends DownloadTreeRecord>(input: {
  readonly records: ReadonlyArray<T>;
  readonly filtered: ReadonlyArray<T>;
  readonly contexts: ReadonlyArray<T>;
  readonly isExpanded: (groupId: string) => boolean;
  readonly resolveSavedGroup: (record: T) => SavedGroup | null;
  readonly resolvePlatform: (url: string) => PlatformFacts;
}): DownloadListModelOrdered<T> => {
  const tree = buildDownloadTaskTreeOrdered(input.records, input.filtered, input.contexts);
  const groups = MutableHashMap.empty<string, PlaylistGroup<T>>();
  const order: Array<
    { readonly type: "group"; readonly id: string } | { readonly type: "single"; readonly record: T }
  > = [];
  for (const record of tree.roots) {
    const savedGroup = input.resolveSavedGroup(record);
    const groupId = savedGroup?.id ?? record.batchId ?? record.playlistId;
    if (typeof groupId === "string" && groupId !== "") {
      const existing = MutableHashMap.get(groups, groupId);
      let group = optionValue(existing);
      if (group === undefined) {
        const platform = input.resolvePlatform(record.url);
        group = {
          id: groupId,
          isPlaylist: !(present(savedGroup) || present(record.batchId)),
          posts: MutableHashMap.empty<string, Array<T>>(),
          platformDomain: platform.domain,
          platformLabel: present(platform.domain) ? platform.label : null,
          records: [],
          title: textOr(
            firstPresent(
              firstPresent(firstPresent(savedGroup?.title, record.batchTitle), record.playlistTitle),
              record.title
            ),
            record.title
          ),
          totalCount:
            present(savedGroup) || present(record.batchId) ? 0 : numberOr(firstPresent(record.playlistSize, 0), 0),
        };
        MutableHashMap.set(groups, groupId, group);
        order.push({ id: groupId, type: "group" });
      }
      group.records.push(record);
      if (!present(group.title) && (present(record.batchTitle) || present(record.playlistTitle))) {
        group.title = textOr(
          firstPresent(firstPresent(record.batchTitle, record.playlistTitle), record.title),
          record.title
        );
      }
      if (!present(group.totalCount) && present(record.playlistSize)) {
        group.totalCount = numberOr(record.playlistSize, 0);
      }
    } else order.push({ record, type: "single" });
  }
  for (const item of order) {
    if (item.type !== "group") continue;
    const group = optionValue(MutableHashMap.get(groups, item.id));
    if (group === undefined) continue;
    group.records.sort((left, right) => {
      const leftIndex = left.batchOrder ?? left.playlistIndex ?? Number.MAX_SAFE_INTEGER;
      const rightIndex = right.batchOrder ?? right.playlistIndex ?? Number.MAX_SAFE_INTEGER;
      if (leftIndex !== rightIndex) return leftIndex - rightIndex;
      return right.createdAt - left.createdAt;
    });
    if (!present(group.totalCount)) group.totalCount = group.records.length;
    // Playlist entries are separate videos; only profile and batch groups nest posts.
    if (group.isPlaylist) continue;
    for (const record of group.records) {
      const postKey = postKeyOf(record.url);
      if (postKey === null) continue;
      const members = optionValue(MutableHashMap.get(group.posts, postKey));
      if (members === undefined) MutableHashMap.set(group.posts, postKey, [record]);
      else members.push(record);
    }
  }
  const locations: Array<DownloadListLocationModel> = [];
  const seenLocations = MutableHashSet.empty<string>();
  const expandedRows: Array<DownloadListRowModel<T>> = [];
  const rows: Array<DownloadListRowModel<T>> = [];
  const walk = (collectLocations: boolean, into: Array<DownloadListRowModel<T>>): void => {
    for (const item of order) {
      if (item.type === "single") {
        appendTasks(
          item.record,
          0,
          tree.childrenOf,
          into,
          collectLocations ? locations : null,
          collectLocations ? seenLocations : null,
          null
        );
        continue;
      }
      const group = optionValue(MutableHashMap.get(groups, item.id));
      if (group === undefined) continue;
      into.push({
        groupId: group.id,
        key: `group:${group.id}`,
        kind: "playlist",
        isPlaylist: group.isPlaylist,
        platformDomain: group.platformDomain,
        platformLabel: group.platformLabel,
        records: group.records,
        title: group.title,
        totalCount: group.totalCount,
      });
      if (!(collectLocations || input.isExpanded(group.id))) continue;
      const emittedPosts = MutableHashSet.empty<string>();
      for (const record of group.records) {
        const postKey = postKeyOf(record.url);
        const members = postKey === null ? undefined : optionValue(MutableHashMap.get(group.posts, postKey));
        if (postKey === null || members === undefined || members.length < 2) {
          appendTasks(
            record,
            0,
            tree.childrenOf,
            into,
            collectLocations ? locations : null,
            collectLocations ? seenLocations : null,
            group.id
          );
          continue;
        }
        // A multi-item post renders once, where its first member sorts.
        if (MutableHashSet.has(emittedPosts, postKey)) continue;
        MutableHashSet.add(emittedPosts, postKey);
        const postGroupId = postGroupIdOf({ parentGroupId: group.id, postKey });
        into.push({
          groupId: postGroupId,
          key: `post:${postGroupId}`,
          kind: "post",
          parentGroupId: group.id,
          postKey,
          records: members,
          url: record.url,
        });
        if (!(collectLocations || input.isExpanded(postGroupId))) continue;
        for (const member of members) {
          appendTasks(
            member,
            1,
            tree.childrenOf,
            into,
            collectLocations ? locations : null,
            collectLocations ? seenLocations : null,
            postGroupId
          );
        }
      }
    }
  };
  walk(true, expandedRows);
  walk(false, rows);
  const rowIndexById: Array<readonly [string, number]> = [];
  const seenRowIds = MutableHashSet.empty<string>();
  for (let index = 0; index < rows.length; index += 1) {
    const row = rows[index];
    if (row?.kind === "task" && !MutableHashSet.has(seenRowIds, row.record.id)) {
      MutableHashSet.add(seenRowIds, row.record.id);
      rowIndexById.push([row.record.id, index]);
    }
  }
  return {
    contextIds: tree.contextIds,
    locations,
    matchingIds: tree.matchingIds,
    rowIndexById,
    rows,
  };
};

/**
 * Position inside the list element. TanStack `start` already includes scrollMargin.
 *
 * **Example** (Subtract the prefix)
 *
 * ```ts
 * import { downloadListRowOffset } from "./DownloadList.model.js"
 * downloadListRowOffset(30, 10) // => 20
 * ```
 *
 * @category utilities
 * @since 0.0.0
 */
export const downloadListRowOffset: {
  (scrollMargin: number): (start: number) => number;
  (start: number, scrollMargin: number): number;
} = dual(2, (start: number, scrollMargin: number): number => start - scrollMargin);

/**
 * A measured virtual row. A zero size is still present.
 *
 * **Example** (A measured row)
 *
 * ```ts
 * import type { DownloadListMeasurementModel } from "./DownloadList.model.js"
 * const measurement: DownloadListMeasurementModel = { start: 0, size: 48 };
 * measurement.size // => 48
 * ```
 *
 * @category models
 * @since 0.0.0
 */
export interface DownloadListMeasurementModel {
  readonly size: number;
  readonly start: number;
}

/**
 * Client rects for every selectable history row, including rows that are not mounted.
 *
 * **Example** (Skip a row without a measurement)
 *
 * ```ts
 * import { downloadListGeometryRows } from "./DownloadList.model.js"
 * downloadListGeometryRows({
 *   listRect: { left: 0, right: 10, top: 0 },
 *   matchingIds: { has: () => true },
 *   measurements: [undefined],
 *   rows: [{ kind: "task", record: { id: "a", entryType: "history" } }],
 *   scrollMargin: 0,
 * }).length // => 0
 * ```
 *
 * @category utilities
 * @since 0.0.0
 */
export const downloadListGeometryRows = (input: {
  readonly listRect: { readonly left: number; readonly right: number; readonly top: number };
  readonly matchingIds: { readonly has: (id: string) => boolean };
  readonly measurements: ReadonlyArray<DownloadListMeasurementModel | undefined>;
  readonly rows: ReadonlyArray<{
    readonly kind: string;
    readonly record?: { readonly id: string; readonly entryType?: string };
  }>;
  readonly scrollMargin: number;
}): Array<{ id: string; rect: { bottom: number; left: number; right: number; top: number } }> => {
  const rects: Array<{ id: string; rect: { bottom: number; left: number; right: number; top: number } }> = [];
  for (let index = 0; index < input.rows.length; index += 1) {
    const row = input.rows[index];
    const measurement = input.measurements[index];
    if (row?.kind !== "task" || measurement === undefined || row.record === undefined) continue;
    if (row.record.entryType !== "history" || !input.matchingIds.has(row.record.id)) continue;
    const top = input.listRect.top + downloadListRowOffset(measurement.start, input.scrollMargin);
    rects.push({
      id: row.record.id,
      rect: {
        bottom: top + measurement.size,
        left: input.listRect.left,
        right: input.listRect.right,
        top,
      },
    });
  }
  return rects;
};

/**
 * Distance from the scroll viewport's content start to the virtual list.
 *
 * **Example** (Include content above the list)
 *
 * ```ts
 * import { readDownloadListScrollMargin } from "./DownloadList.model.js"
 * readDownloadListScrollMargin(
 *   { getBoundingClientRect: () => ({ top: 40 }) },
 *   { getBoundingClientRect: () => ({ top: 10 }), scrollTop: 5 },
 * ) // => 35
 * ```
 *
 * @category utilities
 * @since 0.0.0
 */
export const readDownloadListScrollMargin: {
  (viewport: {
    readonly getBoundingClientRect: () => { readonly top: number };
    readonly scrollTop: number;
  }): (list: { readonly getBoundingClientRect: () => { readonly top: number } }) => number;
  (
    list: { readonly getBoundingClientRect: () => { readonly top: number } },
    viewport: { readonly getBoundingClientRect: () => { readonly top: number }; readonly scrollTop: number }
  ): number;
} = dual(
  2,
  (
    list: { readonly getBoundingClientRect: () => { readonly top: number } },
    viewport: { readonly getBoundingClientRect: () => { readonly top: number }; readonly scrollTop: number }
  ): number => list.getBoundingClientRect().top - viewport.getBoundingClientRect().top + viewport.scrollTop
);

/**
 * The row the history list should return to after a detail page.
 * One cell, so it survives the list unmounting during navigation.
 *
 * **Example** (Read clears the pending id)
 *
 * ```ts
 * import { rememberDownloadListFocus, takeDownloadListFocus } from "./DownloadList.model.js"
 * rememberDownloadListFocus("row");
 * takeDownloadListFocus() // => "row"
 * takeDownloadListFocus() // => null
 * ```
 *
 * @category utilities
 * @since 0.0.0
 */
let pendingFocusId: string | null = null;

/** Remember the row a detail page was opened from.
 *
 * **Example** (Store the row id)
 *
 * ```ts
 * import { rememberDownloadListFocus } from "./DownloadList.model.js"
 * rememberDownloadListFocus("row")
 * ```
 *
 * @category utilities
 * @since 0.0.0
 */
export const rememberDownloadListFocus = (downloadId: string): void => {
  pendingFocusId = downloadId;
};

/** Read and clear the pending row, so a later visit starts at the top again.
 *
 * **Example** (A fresh read is empty)
 *
 * ```ts
 * import { takeDownloadListFocus } from "./DownloadList.model.js"
 * takeDownloadListFocus() // => null
 * ```
 *
 * @category utilities
 * @since 0.0.0
 */
export const takeDownloadListFocus = (): string | null => {
  const downloadId = pendingFocusId;
  pendingFocusId = null;
  return downloadId;
};

/**
 * Resolve the URL passed to yt-dlp. A trimmed webpage URL wins; otherwise the trimmed fallback.
 *
 * **Example** (Keep the original input when metadata has no webpage URL)
 *
 * ```ts
 * import { resolveDownloadTargetUrl } from "./DownloadList.model.js"
 * resolveDownloadTargetUrl({ fallbackUrl: " https://example.test/a ", webpageUrl: "  " }) // => "https://example.test/a"
 * ```
 *
 * @category utilities
 * @since 0.0.0
 */
export const resolveDownloadTargetUrl = (input: {
  readonly fallbackUrl?: string;
  readonly webpageUrl?: string;
}): string => {
  const webpageUrl = input.webpageUrl;
  const preferredUrl = webpageUrl === undefined ? "" : Str.trim(webpageUrl);
  if (present(preferredUrl)) return preferredUrl;
  const fallbackUrl = input.fallbackUrl;
  return fallbackUrl === undefined ? "" : Str.trim(fallbackUrl);
};
