import * as NodePath from "@effect/platform-node/NodePath";
import { sanitizeFilenameTemplate } from "@vidbee/downloader-core/yt-dlp-args";
import {
  DEFAULT_SUBSCRIPTION_FILENAME_TEMPLATE,
  SUBSCRIPTION_DUPLICATE_FEED_ERROR,
} from "@vidbee/subscriptions-core/types";
import * as A from "effect/Array";
import * as Context from "effect/Context";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import { pipe } from "effect/Function";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import * as P from "effect/Predicate";
import * as Queue from "effect/Queue";
import * as Result from "effect/Result";
import * as S from "effect/Schema";
import * as Stream from "effect/Stream";
import * as Str from "effect/String";
import {
  DesktopSubscription,
  DesktopSubscriptionItem,
  isDesktopLegacyMutation,
} from "../../shared/subscriptions/Subscription.model.js";
import { ApplicationOperations } from "../runtime/ApplicationOperations.service.js";
import { DesktopSubscriptionHost, DesktopSubscriptions } from "./DesktopSubscriptions.service.js";
import { originalFailure } from "./OriginalFailure.errors.js";
import { SubscriptionSettings, SubscriptionTaskAccess } from "./SubscriptionHosts.service.js";
import type { SubscriptionMutationResult } from "@vidbee/subscriptions-core/Feed.model";
import type {
  DesktopSubscriptionCreateInput,
  ResolvedFeed,
  SubscriptionCreateInput,
} from "@vidbee/subscriptions-core/Subscription.model";
import type { Subscriptions } from "@vidbee/subscriptions-core/Subscriptions.service";
import type { LegacyTiming } from "@vidbee/task-queue/LegacyTiming.service";
import type { QueueError } from "@vidbee/task-queue/TaskQueue.service";
import type { TaskPage } from "@vidbee/task-queue/TaskStore.service";
import type {
  CreateSubscription,
  DesktopLegacyMutation,
  DesktopSubscriptionList,
  UpdateSubscription,
} from "../../shared/subscriptions/Subscription.model.js";
import type {
  CreateSubscriptionOptions,
  SubscriptionUpdatePayload,
} from "../../shared/subscriptions/SubscriptionLegacy.model.js";
import type { DesktopSubscriptionFailure } from "./DesktopSubscriptions.errors.js";
import type { SubscriptionTaskSettings } from "./SubscriptionEnqueue.model.js";

/**
 * Structural owner handle. Strict code does not import the legacy factory.
 *
 * **Example** (Read the native owner)
 *
 * ```ts
 * import type { DesktopSubscriptionOwnerHandle } from "./DesktopSubscriptions.layer.js"
 * export const nativeOf = (handle: DesktopSubscriptionOwnerHandle) => handle.native
 * ```
 *
 * @category models
 * @since 0.0.0
 */
export interface DesktopSubscriptionOwnerHandle {
  readonly dispose: Effect.Effect<void>;
  readonly native: Subscriptions["Service"];
}

/** Supplies the retained positional await points and queue attachment.
 *
 * **Example** (Select the typed execution policy)
 *
 * ```ts
 * import * as Effect from "effect/Effect"
 * import { PositionalSubscriptions } from "./DesktopSubscriptions.layer.js"
 * export const policy = Effect.provideService(Effect.void, PositionalSubscriptions, undefined)
 * ```
 *
 * @category services
 * @since 0.0.0
 */
export const PositionalSubscriptions = Context.Reference<
  | {
      readonly timing: LegacyTiming["Service"];
      readonly cancel: (id: string) => Effect.Effect<void>;
      readonly mapQueueError: (error: QueueError) => unknown;
    }
  | undefined
>("vidbee/main/lib/DesktopSubscriptions.layer/PositionalSubscriptions", {
  defaultValue: () => undefined,
});

const after = <A, E, R>(
  effect: Effect.Effect<A, E, R>,
  timing: LegacyTiming["Service"] | undefined,
  observe: string,
  adopt: string
) =>
  timing === undefined
    ? effect
    : effect.pipe(Effect.onExit(() => timing.turn(observe).pipe(Effect.andThen(timing.turn(adopt)))));

interface ProjectionItem {
  readonly addedToQueue: boolean;
  readonly id: string;
  readonly publishedAt: number;
  readonly taskId?: unknown;
  readonly thumbnail?: unknown;
  readonly title: string;
  readonly url: string;
}

/** Fields the legacy projector copies, including values the typed DTO rejects.
 *
 * **Example** (Name the projection source)
 *
 * ```ts
 * import type { DesktopProjectionSource } from "./DesktopSubscriptions.layer.js"
 * export const sourceId = (source: DesktopProjectionSource) => source.id
 * ```
 *
 * @category models
 * @since 0.0.0
 */
export interface DesktopProjectionSource {
  readonly autoDownload: unknown;
  readonly categories: DesktopLegacyMutation["categories"];
  readonly checkIntervalMs?: unknown;
  readonly coverUrl?: unknown;
  readonly createdAt: unknown;
  readonly downloadContainer?: unknown;
  readonly downloadDirectory?: unknown;
  readonly downloadQuality?: unknown;
  readonly downloadType?: unknown;
  readonly enabled: unknown;
  readonly feedUrl: unknown;
  readonly id: string;
  readonly items: ReadonlyArray<ProjectionItem>;
  readonly keywords: ReadonlyArray<unknown>;
  readonly lastCheckedAt?: unknown;
  readonly lastError?: unknown;
  readonly lastSuccessAt?: unknown;
  readonly latestVideoPublishedAt?: unknown;
  readonly latestVideoTitle?: unknown;
  readonly namingTemplate?: unknown;
  readonly nextCheckAt?: unknown;
  readonly onlyDownloadLatest: unknown;
  readonly platform: unknown;
  readonly profileOwner?: unknown;
  readonly sourceKind: unknown;
  readonly sourceUrl: unknown;
  readonly status: unknown;
  readonly tags: ReadonlyArray<unknown>;
  readonly title: unknown;
  readonly updatedAt: DesktopLegacyMutation["updatedAt"];
}

const present = <A>(value: A | undefined): value is A => value !== undefined;

const ACTIVE = ["queued", "running", "processing", "paused", "retry-scheduled"] as const;
const isActive = (status: string): boolean => A.some(ACTIVE, (candidate) => candidate === status);

const legacyMessageOf = (error: unknown): string =>
  S.is(S.Struct({ legacyMessage: S.String }))(error)
    ? error.legacyMessage
    : error instanceof Error
      ? error.message
      : String(error);

const fail = (operation: string, error: unknown) => {
  const legacyMessage = legacyMessageOf(error);
  const original =
    legacyMessage === SUBSCRIPTION_DUPLICATE_FEED_ERROR ? new Error(SUBSCRIPTION_DUPLICATE_FEED_ERROR) : error;
  return originalFailure({ original, operation, legacyMessage });
};

const projectItem = (item: ProjectionItem) =>
  DesktopSubscriptionItem.make({
    id: item.id,
    url: item.url,
    title: item.title,
    publishedAt: item.publishedAt,
    addedToQueue: item.addedToQueue,
    ...(typeof item.thumbnail === "string" ? { thumbnail: item.thumbnail } : {}),
    ...(typeof item.taskId === "string" ? { downloadId: item.taskId } : {}),
  });

const projectLegacyItem = (item: ProjectionItem): DesktopLegacyMutation["items"][number] => ({
  id: item.id,
  url: item.url,
  title: item.title,
  publishedAt: item.publishedAt,
  addedToQueue: item.addedToQueue,
  ...(item.thumbnail !== undefined ? { thumbnail: item.thumbnail } : {}),
  ...(item.taskId !== undefined ? { downloadId: item.taskId } : {}),
});

/** Copy one subscription into the legacy field order and keep caller values.
 *
 * **Example** (Keep a null download directory)
 *
 * ```ts
 * import { projectDesktopSubscription } from "./DesktopSubscriptions.layer.js"
 * const projected = projectDesktopSubscription({
 *   autoDownload: 0,
 *   categories: [],
 *   createdAt: 0,
 *   downloadDirectory: null,
 *   enabled: true,
 *   feedUrl: "https://example.invalid/rss",
 *   id: "sub",
 *   items: [],
 *   keywords: [],
 *   onlyDownloadLatest: true,
 *   platform: "custom",
 *   sourceKind: "feed",
 *   sourceUrl: "https://example.invalid",
 *   status: "idle",
 *   tags: [],
 *   title: "Example",
 *   updatedAt: 0,
 * })
 * projected.downloadDirectory // => null
 * ```
 *
 * @category utilities
 * @since 0.0.0
 */
export const projectDesktopSubscription = (source: DesktopProjectionSource): DesktopLegacyMutation => {
  const projected: DesktopLegacyMutation = {
    id: source.id,
    title: source.title,
    sourceUrl: source.sourceUrl,
    feedUrl: source.feedUrl,
    platform: source.platform,
    keywords: A.map(source.keywords, (entry) => entry),
    tags: A.map(source.tags, (entry) => entry),
    onlyDownloadLatest: source.onlyDownloadLatest,
    autoDownload: source.autoDownload,
    enabled: source.enabled,
    status: source.status,
    createdAt: source.createdAt,
    updatedAt: source.updatedAt,
    sourceKind: source.sourceKind,
    categories: source.categories,
    items: A.map(source.items, projectLegacyItem),
  };
  if (source.profileOwner !== undefined) projected.profileOwner = source.profileOwner;
  if (source.checkIntervalMs !== undefined) projected.checkIntervalMs = source.checkIntervalMs;
  if (source.nextCheckAt !== undefined) projected.nextCheckAt = source.nextCheckAt;
  if (source.coverUrl !== undefined) projected.coverUrl = source.coverUrl;
  if (source.latestVideoTitle !== undefined) projected.latestVideoTitle = source.latestVideoTitle;
  if (source.latestVideoPublishedAt !== undefined) projected.latestVideoPublishedAt = source.latestVideoPublishedAt;
  if (source.lastCheckedAt !== undefined) projected.lastCheckedAt = source.lastCheckedAt;
  if (source.lastSuccessAt !== undefined) projected.lastSuccessAt = source.lastSuccessAt;
  if (source.lastError !== undefined) projected.lastError = source.lastError;
  if (source.downloadDirectory !== undefined) projected.downloadDirectory = source.downloadDirectory;
  if (source.namingTemplate !== undefined) projected.namingTemplate = source.namingTemplate;
  if (source.downloadType !== undefined) projected.downloadType = source.downloadType;
  if (source.downloadQuality !== undefined) projected.downloadQuality = source.downloadQuality;
  if (source.downloadContainer !== undefined) projected.downloadContainer = source.downloadContainer;
  return projected;
};

/** Validate a projection on its type side and return the same reference.
 *
 * **Example** (Reject a missing projection)
 *
 * ```ts
 * import * as Effect from "effect/Effect"
 * import { retainDesktopProjection } from "./DesktopSubscriptions.layer.js"
 * export const rejected = retainDesktopProjection("create", undefined)
 * ```
 *
 * @category utilities
 * @since 0.0.0
 */
export const retainDesktopProjection = Effect.fn("DesktopSubscriptions.retain")(function* <A>(
  operation: string,
  value: A
) {
  const accepted = isDesktopLegacyMutation(value);
  if (accepted === false) {
    return yield* originalFailure({
      original: value,
      operation,
      legacyMessage: "Subscription result is not a desktop projection",
    });
  }
  return value;
});

const text = (value: unknown): string | undefined => (typeof value === "string" ? value : undefined);
const finite = (value: unknown): number | undefined => (typeof value === "number" ? value : undefined);
const flag = (value: unknown): boolean | undefined => (typeof value === "boolean" ? value : undefined);
const texts = (value: unknown): Array<string> | undefined => {
  if (A.isArray(value) === false) return undefined;
  const typed: Array<string> = [];
  for (const entry of value) {
    if (typeof entry !== "string") return undefined;
    typed.push(entry);
  }
  return typed;
};

const toTyped = (source: DesktopProjectionSource): DesktopSubscription | undefined => {
  const title = text(source.title);
  const sourceUrl = text(source.sourceUrl);
  const feedUrl = text(source.feedUrl);
  const platform = text(source.platform);
  const keywords = texts(source.keywords);
  const tags = texts(source.tags);
  const onlyDownloadLatest = flag(source.onlyDownloadLatest);
  const autoDownload = flag(source.autoDownload);
  const enabled = flag(source.enabled);
  const status = text(source.status);
  const createdAt = finite(source.createdAt);
  const updatedAt = finite(source.updatedAt);
  const sourceKind = source.sourceKind === "feed" || source.sourceKind === "profile" ? source.sourceKind : undefined;
  const categories = texts(source.categories);
  if (
    title === undefined ||
    sourceUrl === undefined ||
    feedUrl === undefined ||
    platform === undefined ||
    keywords === undefined ||
    tags === undefined ||
    onlyDownloadLatest === undefined ||
    autoDownload === undefined ||
    enabled === undefined ||
    status === undefined ||
    createdAt === undefined ||
    updatedAt === undefined ||
    sourceKind === undefined ||
    categories === undefined
  ) {
    return undefined;
  }
  return DesktopSubscription.make({
    id: source.id,
    title,
    sourceUrl,
    feedUrl,
    platform,
    keywords,
    tags,
    onlyDownloadLatest,
    autoDownload,
    enabled,
    status,
    createdAt,
    updatedAt,
    sourceKind,
    categories,
    items: A.map(source.items, projectItem),
    ...(text(source.profileOwner) === undefined ? {} : { profileOwner: text(source.profileOwner) }),
    ...(finite(source.checkIntervalMs) === undefined ? {} : { checkIntervalMs: finite(source.checkIntervalMs) }),
    ...(finite(source.nextCheckAt) === undefined ? {} : { nextCheckAt: finite(source.nextCheckAt) }),
    ...(text(source.coverUrl) === undefined ? {} : { coverUrl: text(source.coverUrl) }),
    ...(text(source.latestVideoTitle) === undefined ? {} : { latestVideoTitle: text(source.latestVideoTitle) }),
    ...(finite(source.latestVideoPublishedAt) === undefined
      ? {}
      : { latestVideoPublishedAt: finite(source.latestVideoPublishedAt) }),
    ...(finite(source.lastCheckedAt) === undefined ? {} : { lastCheckedAt: finite(source.lastCheckedAt) }),
    ...(finite(source.lastSuccessAt) === undefined ? {} : { lastSuccessAt: finite(source.lastSuccessAt) }),
    ...(text(source.lastError) === undefined ? {} : { lastError: text(source.lastError) }),
    ...(text(source.downloadDirectory) === undefined ? {} : { downloadDirectory: text(source.downloadDirectory) }),
    ...(text(source.namingTemplate) === undefined ? {} : { namingTemplate: text(source.namingTemplate) }),
    ...(text(source.downloadType) === undefined ? {} : { downloadType: text(source.downloadType) }),
    ...(text(source.downloadQuality) === undefined ? {} : { downloadQuality: text(source.downloadQuality) }),
    ...(text(source.downloadContainer) === undefined ? {} : { downloadContainer: text(source.downloadContainer) }),
  });
};

const toList = (rows: ReadonlyArray<DesktopProjectionSource>): DesktopSubscriptionList | undefined => {
  const typed: Array<DesktopSubscription> = [];
  for (const row of rows) {
    const subscription = toTyped(row);
    if (subscription === undefined) return undefined;
    typed.push(subscription);
  }
  return typed;
};

const directoryOr = (directory: string | undefined, fallback: string): string =>
  directory !== undefined && directory.length > 0 ? directory : fallback;

const namingOr = (template: string | undefined): string =>
  sanitizeFilenameTemplate(
    template !== undefined && template.length > 0 ? template : DEFAULT_SUBSCRIPTION_FILENAME_TEMPLATE
  );

const compatibilityDefault = (value: string | undefined, fallback: string): string =>
  value !== undefined && P.isTruthy(value) ? value : fallback;

function createInput(
  resolved: ResolvedFeed,
  options: CreateSubscriptionOptions,
  settings: SubscriptionTaskSettings,
  defaultDirectory: string,
  compatibility: true
): SubscriptionCreateInput;
function createInput(
  resolved: ResolvedFeed,
  options: CreateSubscription,
  settings: SubscriptionTaskSettings,
  defaultDirectory: string,
  compatibility: false
): DesktopSubscriptionCreateInput;
function createInput(
  resolved: ResolvedFeed,
  options: CreateSubscriptionOptions | CreateSubscription,
  settings: SubscriptionTaskSettings,
  defaultDirectory: string,
  compatibility: boolean
): DesktopSubscriptionCreateInput {
  return {
    sourceUrl: resolved.sourceUrl,
    feedUrl: resolved.feedUrl,
    platform: resolved.platform,
    sourceKind: resolved.sourceKind,
    ...(compatibility || resolved.profileOwner !== undefined ? { profileOwner: resolved.profileOwner } : {}),
    ...(compatibility || options.categories !== undefined ? { categories: options.categories } : {}),
    ...(compatibility || options.checkIntervalMs !== undefined ? { checkIntervalMs: options.checkIntervalMs } : {}),
    ...(compatibility || options.keywords !== undefined ? { keywords: options.keywords } : {}),
    ...(compatibility || options.tags !== undefined ? { tags: options.tags } : {}),
    onlyDownloadLatest: options.onlyDownloadLatest ?? settings.subscriptionOnlyLatestDefault ?? true,
    autoDownload: options.autoDownload ?? true,
    ...(compatibility || options.downloadType !== undefined ? { downloadType: options.downloadType } : {}),
    ...(compatibility || options.downloadQuality !== undefined ? { downloadQuality: options.downloadQuality } : {}),
    ...(compatibility || options.downloadContainer !== undefined
      ? { downloadContainer: options.downloadContainer }
      : {}),
    downloadDirectory: compatibility
      ? compatibilityDefault(options.downloadDirectory, defaultDirectory)
      : directoryOr(options.downloadDirectory, defaultDirectory),
    namingTemplate: compatibility
      ? sanitizeFilenameTemplate(compatibilityDefault(options.namingTemplate, DEFAULT_SUBSCRIPTION_FILENAME_TEMPLATE))
      : namingOr(options.namingTemplate),
    enabled: options.enabled ?? true,
  };
}

const fromMutation = (row: SubscriptionMutationResult): DesktopProjectionSource | undefined => {
  if (typeof row.id !== "string" || row.autoDownload === undefined || row.enabled === undefined) return undefined;
  if (row.onlyDownloadLatest === undefined || row.createdAt === undefined || row.updatedAt === undefined)
    return undefined;
  if (row.title === undefined || row.sourceUrl === undefined || row.feedUrl === undefined) return undefined;
  if (row.platform === undefined || row.status === undefined || row.sourceKind === undefined) return undefined;
  if (A.isArray(row.keywords) === false || A.isArray(row.tags) === false) return undefined;
  return {
    id: row.id,
    title: row.title,
    sourceUrl: row.sourceUrl,
    feedUrl: row.feedUrl,
    platform: row.platform,
    keywords: row.keywords,
    tags: row.tags,
    onlyDownloadLatest: row.onlyDownloadLatest,
    autoDownload: row.autoDownload,
    enabled: row.enabled,
    status: row.status,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
    sourceKind: row.sourceKind,
    categories: row.categories,
    items: row.items,
    ...(row.profileOwner !== undefined ? { profileOwner: row.profileOwner } : {}),
    ...(row.checkIntervalMs !== undefined ? { checkIntervalMs: row.checkIntervalMs } : {}),
    ...(row.nextCheckAt !== undefined ? { nextCheckAt: row.nextCheckAt } : {}),
    ...(row.coverUrl !== undefined ? { coverUrl: row.coverUrl } : {}),
    ...(row.latestVideoTitle !== undefined ? { latestVideoTitle: row.latestVideoTitle } : {}),
    ...(row.latestVideoPublishedAt !== undefined ? { latestVideoPublishedAt: row.latestVideoPublishedAt } : {}),
    ...(row.lastCheckedAt !== undefined ? { lastCheckedAt: row.lastCheckedAt } : {}),
    ...(row.lastSuccessAt !== undefined ? { lastSuccessAt: row.lastSuccessAt } : {}),
    ...(row.lastError !== undefined ? { lastError: row.lastError } : {}),
    ...(row.downloadDirectory !== undefined ? { downloadDirectory: row.downloadDirectory } : {}),
    ...(row.namingTemplate !== undefined ? { namingTemplate: row.namingTemplate } : {}),
    ...(row.downloadType !== undefined ? { downloadType: row.downloadType } : {}),
    ...(row.downloadQuality !== undefined ? { downloadQuality: row.downloadQuality } : {}),
    ...(row.downloadContainer !== undefined ? { downloadContainer: row.downloadContainer } : {}),
  };
};

/** Dispose through the supplied owner handle.
 *
 * **Example** (Dispose a borrowed owner)
 *
 * ```ts
 * import { disposeDesktopSubscriptions } from "./DesktopSubscriptions.layer.js"
 * export const dispose = disposeDesktopSubscriptions
 * ```
 *
 * @category utilities
 * @since 0.0.0
 */
export const disposeDesktopSubscriptions = (handle: DesktopSubscriptionOwnerHandle) => handle.dispose;

/** Application operations and host lifecycle closed over one owner handle.
 *
 * **Example** (Build the desktop subscription layer)
 *
 * ```ts
 * import type { DesktopSubscriptionOwnerHandle } from "./DesktopSubscriptions.layer.js"
 * import { desktopSubscriptionsLayer } from "./DesktopSubscriptions.layer.js"
 * export const layerFor = (handle: DesktopSubscriptionOwnerHandle) => desktopSubscriptionsLayer(handle)
 * ```
 *
 * @category layers
 * @since 0.0.0
 */
export const makeDesktopSubscriptions = Effect.fnUntraced(function* (handle: DesktopSubscriptionOwnerHandle) {
  const native = handle.native;
  const path = yield* Path.Path;
  const settingsPort = yield* SubscriptionSettings;
  const tasks = yield* SubscriptionTaskAccess;
  const operations = yield* ApplicationOperations;
  const ownerScope = yield* Effect.scope;
  // Positional IPC historically starts refresh under the existing owner with no separate admission.
  const detachCompatibility = (work: Effect.Effect<void, DesktopSubscriptionFailure>) =>
    Effect.forkIn(work.pipe(Effect.ignoreCause), ownerScope, { startImmediately: true }).pipe(Effect.asVoid);
  const removed = yield* Queue.unbounded<string>();
  yield* Effect.forkScoped(
    Effect.gen(function* () {
      while (true) {
        const taskId = yield* Queue.take(removed);
        yield* native.noteTaskRemoved(taskId);
      }
    })
  );
  let started = false;
  let unsubscribe: (() => void) | undefined;
  const detach = (work: Effect.Effect<void, DesktopSubscriptionFailure>) =>
    operations
      .accept<void, DesktopSubscriptionFailure>({
        originAccount: "subscriptions",
        reserveBytes: 0,
        run: (operation) =>
          work.pipe(
            Effect.exit,
            Effect.flatMap((exit) => operation.complete(exit)),
            Effect.ignoreCause
          ),
      })
      .pipe(
        Effect.mapError((error) =>
          originalFailure({ original: error, operation: "refresh", legacyMessage: error.message })
        ),
        Effect.asVoid
      );
  const listTyped = Effect.fn("DesktopSubscriptions.list")(function* () {
    const page = yield* native.list.pipe(Effect.mapError((error) => fail("list", error)));
    const typed = toList(page.items);
    if (typed === undefined) {
      return yield* originalFailure({
        original: page.items,
        operation: "list",
        legacyMessage: "Subscription list is not a desktop subscription",
      });
    }
    return typed;
  });
  const createFrom = Effect.fn("DesktopSubscriptions.create")(function* (
    ...[options, compatibility]:
      | [options: CreateSubscriptionOptions, compatibility: true]
      | [options: CreateSubscription, compatibility: false]
  ) {
    const snapshot = settingsPort.snapshot.pipe(Effect.mapError((error) => fail("create", error)));
    const resolve = Effect.suspend(() => native.resolve({ rawUrl: options.url })).pipe(
      Effect.mapError((error) => fail("create", error))
    );
    const { resolved, settings } = yield* compatibility
      ? Effect.zipWith(resolve, snapshot, (resolved, settings) => ({ resolved, settings }))
      : Effect.zipWith(snapshot, resolve, (settings, resolved) => ({ resolved, settings }));
    const positional = yield* PositionalSubscriptions;
    const defaultDirectory = path.join(settings.downloadPath, "Subscriptions");
    const write = (() => {
      if (compatibility) {
        const input = createInput(resolved, options, settings, defaultDirectory, true);
        return Effect.suspend(() => native.add(input));
      }
      const input = createInput(resolved, options, settings, defaultDirectory, false);
      return Effect.suspend(() => native.addDesktop(input));
    })();
    const add = write.pipe(Effect.mapError((error) => fail("create", error)));
    const refresh = (id: string) =>
      native.refresh({ id }).pipe(
        Effect.asVoid,
        Effect.mapError((error) => fail("refresh", error))
      );
    let created: Effect.Success<typeof add>;
    if (compatibility) {
      created = yield* after(add, positional?.timing, "desktop:create:await-add", "desktop:create:adopt-add");
      yield* detachCompatibility(refresh(created.id));
    } else {
      // Reserve the detached refresh before writing and start it only after Add commits.
      const refreshId = Deferred.makeUnsafe<string | undefined>();
      const work = Deferred.await(refreshId).pipe(
        Effect.flatMap((id) => (id === undefined ? Effect.void : refresh(id)))
      );
      created = yield* detach(work).pipe(
        Effect.andThen(add),
        Effect.onExit((exit) => Deferred.succeed(refreshId, Exit.isSuccess(exit) ? exit.value.id : undefined))
      );
    }
    return yield* retainDesktopProjection("create", projectDesktopSubscription(created));
  });
  const typedUpdate = (id: string, updates: UpdateSubscription) => {
    const namingTemplate =
      typeof updates.namingTemplate === "string" ? sanitizeFilenameTemplate(updates.namingTemplate) : undefined;
    return {
      id,
      ...(present(updates.autoDownload) ? { autoDownload: updates.autoDownload } : {}),
      ...(present(updates.categories) ? { categories: updates.categories } : {}),
      ...(updates.checkIntervalMs !== undefined ? { checkIntervalMs: updates.checkIntervalMs } : {}),
      ...(present(updates.downloadContainer) ? { downloadContainer: updates.downloadContainer } : {}),
      ...(present(updates.downloadDirectory) ? { downloadDirectory: updates.downloadDirectory } : {}),
      ...(present(updates.downloadQuality) ? { downloadQuality: updates.downloadQuality } : {}),
      ...(present(updates.downloadType) ? { downloadType: updates.downloadType } : {}),
      ...(present(updates.enabled) ? { enabled: updates.enabled } : {}),
      ...(present(updates.feedUrl) ? { feedUrl: updates.feedUrl } : {}),
      ...(present(updates.keywords) ? { keywords: updates.keywords } : {}),
      ...(namingTemplate === undefined ? {} : { namingTemplate }),
      ...(present(updates.onlyDownloadLatest) ? { onlyDownloadLatest: updates.onlyDownloadLatest } : {}),
      ...(present(updates.platform) ? { platform: updates.platform } : {}),
      ...(present(updates.sourceUrl) ? { sourceUrl: updates.sourceUrl } : {}),
      ...(present(updates.tags) ? { tags: updates.tags } : {}),
      ...(present(updates.title) ? { title: updates.title } : {}),
    };
  };
  const updateFrom = Effect.fn("DesktopSubscriptions.update")(function* (
    input: Parameters<typeof native.updateDesktop>[0]
  ) {
    const positional = yield* PositionalSubscriptions;
    const updated = yield* after(
      native.updateDesktop(input),
      positional?.timing,
      "desktop:update:await-update",
      "desktop:update:adopt-update"
    ).pipe(Effect.result);
    if (Result.isFailure(updated)) {
      if (pipe(legacyMessageOf(updated.failure), Str.startsWith("Subscription not found"))) return undefined;
      return yield* fail("update", updated.failure);
    }
    const source = fromMutation(updated.success);
    if (source === undefined) {
      return yield* originalFailure({
        original: updated.success,
        operation: "update",
        legacyMessage: "Subscription result is not a desktop projection",
      });
    }
    return yield* retainDesktopProjection("update", projectDesktopSubscription(source));
  });
  const subscriptions = DesktopSubscriptions.of({
    list: listTyped(),
    resolve: Effect.fn("DesktopSubscriptions.resolve")((url: string) =>
      native.resolve({ rawUrl: url }).pipe(Effect.mapError((error) => fail("resolve", error)))
    ),
    create: Effect.fn("DesktopSubscriptions.create")((input: CreateSubscription) => createFrom(input, false)),
    createCompatibility: Effect.fn("DesktopSubscriptions.createCompatibility")(function* (
      input: CreateSubscriptionOptions
    ) {
      const projected = yield* createFrom(input, true);
      return yield* retainDesktopProjection("create", projected);
    }),
    update: Effect.fn("DesktopSubscriptions.update")((id: string, updates: UpdateSubscription) =>
      updateFrom(typedUpdate(id, updates))
    ),
    updateCompatibility: Effect.fn("DesktopSubscriptions.updateCompatibility")(function* (
      id: string,
      updates: SubscriptionUpdatePayload
    ) {
      const normalized = { ...updates };
      if (typeof normalized.namingTemplate === "string") {
        normalized.namingTemplate = sanitizeFilenameTemplate(normalized.namingTemplate);
      }
      const projected = yield* updateFrom({ id, ...normalized });
      if (projected === undefined) return undefined;
      return yield* retainDesktopProjection("update", projected);
    }),
    remove: Effect.fn("DesktopSubscriptions.remove")(function* (id: string) {
      const positional = yield* PositionalSubscriptions;
      const timing = positional?.timing;
      const looked = yield* after(
        native.get({ id }),
        timing,
        "desktop:remove:linked-items",
        "desktop:remove:adopt-linked-items"
      ).pipe(Effect.result);
      const linked = Result.isFailure(looked)
        ? []
        : A.flatMap(looked.success.items, (item) =>
            typeof item.taskId === "string" && item.taskId.length > 0 ? [item.taskId] : []
          );
      if (timing !== undefined) yield* timing.turn("desktop:remove:await-linked-items");
      yield* after(native.remove({ id }), timing, "desktop:remove:await-remove", "desktop:remove:adopt-remove").pipe(
        Effect.onExit((exit) =>
          Exit.isFailure(exit) && timing !== undefined
            ? timing.turn("desktop:remove:adopt-helper-failure")
            : Effect.void
        ),
        Effect.mapError((error) => fail("remove", error))
      );

      const cancel = positional?.cancel ?? ((id: string) => tasks.cancel(id).pipe(Effect.ignore));
      for (const taskId of linked) {
        const task = yield* tasks.get(taskId);
        if (task !== undefined && isActive(task.status)) yield* cancel(taskId);
      }
      const drainGroup = (cursor: string | null): Effect.Effect<void, DesktopSubscriptionFailure> =>
        Effect.flatMap(tasks.list({ groupKey: id, limit: 200, cursor }), (page: TaskPage) =>
          Effect.gen(function* () {
            for (const task of page.tasks) {
              if (isActive(task.status)) yield* cancel(task.id);
            }
            if (page.nextCursor !== null && page.nextCursor.length > 0) yield* drainGroup(page.nextCursor);
          })
        );
      yield* drainGroup(null);
      if (timing !== undefined) yield* timing.turn("desktop:remove:await-cancellation");
      return true;
    }),
    refresh: Effect.fn("DesktopSubscriptions.refresh")(function* (id?: string) {
      const positional = yield* PositionalSubscriptions;
      const detachRefresh = positional === undefined ? detach : detachCompatibility;
      if (id === undefined || (positional === undefined && id.length === 0)) {
        yield* detachRefresh(
          native.refreshAll({ force: true }).pipe(Effect.mapError((error) => fail("refresh", error)))
        );
        return;
      }
      const subscription = yield* after(
        native.get({ id }),
        positional?.timing,
        "desktop:refresh:await-get",
        "desktop:refresh:adopt-get"
      ).pipe(Effect.mapError((error) => fail("refresh", error)));
      const work = native.refresh({ id }).pipe(
        Effect.asVoid,
        Effect.mapError((error) => fail("refresh", error))
      );
      if (subscription.sourceKind === "profile") {
        yield* detachRefresh(work);
        return;
      }
      yield* after(work, positional?.timing, "desktop:refresh:await-refresh", "desktop:refresh:adopt-refresh");
    }),
    queueItem: Effect.fn("DesktopSubscriptions.queueItem")(function* (id: string, itemId: string) {
      const result = yield* native
        .itemsQueue({ subscriptionId: id, itemId })
        .pipe(Effect.mapError((error) => fail("queueItem", error)));
      return result.queued;
    }),
    changes: Stream.unwrap(
      Effect.gen(function* () {
        const events = yield* Queue.unbounded<DesktopSubscriptionList>();
        const unsubscribe = yield* native.on({
          emit: Effect.fn("DesktopSubscriptions.noteChanges")(function* () {
            const listed = yield* listTyped().pipe(Effect.result);
            if (Result.isFailure(listed)) {
              yield* Effect.logWarning("subscriptions: changes list omitted");
              return;
            }
            Queue.offerUnsafe(events, listed.success);
          }),
        });
        yield* Effect.addFinalizer(() => Effect.asVoid(unsubscribe));
        return Stream.fromQueue(events);
      })
    ),
  });
  const startHost = Effect.fn("DesktopSubscriptionHost.start")(function* () {
    if (started === true) return;
    yield* native.start.pipe(Effect.mapError((error) => fail("start", error)));
    unsubscribe = yield* tasks.on("task-removed", (event) => {
      Queue.offerUnsafe(removed, event.taskId);
    });
    started = true;
  });
  const stopHost = Effect.fn("DesktopSubscriptionHost.stop")(function* () {
    if (started === false) return;
    const release = unsubscribe;
    unsubscribe = undefined;
    if (release !== undefined) release();
    yield* native.stop.pipe(Effect.mapError((error) => fail("stop", error)));
    started = false;
  });
  const host = DesktopSubscriptionHost.of({ start: startHost(), stop: stopHost() });
  return { host, subscriptions };
});

const assembleDesktopSubscriptions = (handle: DesktopSubscriptionOwnerHandle, pathLayer: Layer.Layer<Path.Path>) =>
  Layer.effectContext(
    Effect.gen(function* () {
      const made = yield* makeDesktopSubscriptions(handle);
      return Context.make(DesktopSubscriptions, made.subscriptions).pipe(
        Context.add(DesktopSubscriptionHost, made.host)
      );
    })
  ).pipe(Layer.provide(pathLayer));

/** Build the desktop subscription layer with one path implementation.
 *
 * **Example** (Use the win32 path service)
 *
 * ```ts
 * import * as NodePath from "@effect/platform-node/NodePath"
 * import { desktopSubscriptionsLayerUsing } from "./DesktopSubscriptions.layer.js"
 * export const win32Layer = desktopSubscriptionsLayerUsing(NodePath.layerWin32)
 * ```
 *
 * @category layers
 * @since 0.0.0
 */
export const desktopSubscriptionsLayerUsing =
  (pathLayer: Layer.Layer<Path.Path>) => (handle: DesktopSubscriptionOwnerHandle) =>
    assembleDesktopSubscriptions(handle, pathLayer);

/** Desktop subscription services for one supplied owner handle.
 *
 * **Example** (Build the layer from a handle)
 *
 * ```ts
 * import type { DesktopSubscriptionOwnerHandle } from "./DesktopSubscriptions.layer.js"
 * import { desktopSubscriptionsLayer } from "./DesktopSubscriptions.layer.js"
 * export const layerFor = (handle: DesktopSubscriptionOwnerHandle) => desktopSubscriptionsLayer(handle)
 * ```
 *
 * @category layers
 * @since 0.0.0
 */
export const desktopSubscriptionsLayer = (handle: DesktopSubscriptionOwnerHandle) =>
  desktopSubscriptionsLayerUsing(NodePath.layer)(handle);
