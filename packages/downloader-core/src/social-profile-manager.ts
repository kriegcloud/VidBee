import { sha256 } from "@vidbee/task-queue/util/sha256";
import * as A from "effect/Array";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Fiber from "effect/Fiber";
import { pipe } from "effect/Function";
import * as HashMap from "effect/HashMap";
import * as HashSet from "effect/HashSet";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Order from "effect/Order";
import * as Path from "effect/Path";
import * as S from "effect/Schema";
import * as Scope from "effect/Scope";
import * as Semaphore from "effect/Semaphore";
import * as Str from "effect/String";
import { BoundaryDecodeError, InvalidDownload, ProfileIdentityMismatch } from "./Downloader.errors.js";
import { DownloadFiles } from "./DownloadFiles.service.js";
import { DownloadHost } from "./DownloadHost.service.js";
import { DownloadTiming } from "./DownloadTiming.service.js";
import { resolveMappedProfileSource } from "./mapped-profile-source.js";
import { SocialInventoryCodec } from "./SocialInventoryCodec.service.js";
import { SocialTraversal } from "./SocialTraversal.service.js";
import type { HostFailure } from "./Downloader.errors.js";
import type { MappingJob, MappingJobState } from "./MappingJob.model.js";
import type { MappedProfileView } from "./mapped-profile-source.js";
import type { MappedProfilePlatform, SocialMappedItem, SocialMappedProfile } from "./ProfilePersistence.model.js";
import type { DownloadRuntimeSettings } from "./types.js";

export interface SocialProfileManagerOptions {
  readonly storageDir: string;
}
export interface SocialMapOptions {
  readonly incremental?: boolean | undefined;
  readonly signal?: AbortSignal | undefined;
}
type ManagerError = HostFailure | InvalidDownload | ProfileIdentityMismatch | BoundaryDecodeError;
export interface SocialProfileManagerOperations {
  /** Before the app quits: saves the posts of every running map, and from then on each post at once. */
  readonly flush: Effect.Effect<void>;
  readonly get: (url: string) => Effect.Effect<SocialMappedProfile, ManagerError>;
  /** Queued and running jobs across every profile, oldest first. */
  readonly jobs: Effect.Effect<MappingJob[]>;
  readonly list: Effect.Effect<SocialMappedProfile[], ManagerError>;
  readonly map: (
    url: string,
    category: string,
    settings?: DownloadRuntimeSettings,
    options?: SocialMapOptions
  ) => Effect.Effect<SocialMappedProfile, ManagerError>;
  readonly mapAndWait: (
    url: string,
    category: string,
    settings?: DownloadRuntimeSettings,
    options?: SocialMapOptions
  ) => Effect.Effect<SocialMappedProfile, ManagerError>;
  /** Stops the profile's queued and running jobs, or only the job for `category`. */
  readonly stop: (url: string, category?: string) => Effect.Effect<SocialMappedProfile, ManagerError>;
}
export class SocialProfileManager extends Context.Service<SocialProfileManager, SocialProfileManagerOperations>()(
  "@vidbee/downloader-core/social-profile-manager/SocialProfileManager"
) {}

const profileSource = (url: string) => {
  const source = resolveMappedProfileSource(url);
  return source === null
    ? Effect.fail(
        InvalidDownload.make({
          operation: "profileSource",
          legacyMessage: "Enter a Facebook, X, TikTok, Redgifs, VSCO, Threads, Pinterest, or Snapchat profile URL.",
        })
      )
    : Effect.succeed(source);
};
const listings = (source: { categories: readonly Listing[]; views?: readonly MappedProfileView[] }) => [
  ...source.categories,
  ...(source.views ?? []),
];
type Listing = Omit<MappedProfileView, "newestFirst">;
/** Reddit repeats media through crossposts and links; every repeat names the same page. */
const mediaPage = (item: SocialMappedItem): string => item.externalUrl ?? item.url;
const preAggregated = HashSet.make("facebook", "vsco", "threads", "pinterest", "snapchat", "linkedin", "youtube", "vk");
const codec = S.fromJsonString(S.Unknown);
/** A map file is rewritten whole, so a running map saves its new posts at most this often. */
const SAVE_INTERVAL_MS = 1000;

/** Each layer owns its active scans and their continuation scope. */
export const socialProfileManagerLayer = (options: SocialProfileManagerOptions) =>
  Layer.effect(
    SocialProfileManager,
    Effect.gen(function* () {
      const files = yield* DownloadFiles;
      const inventoryCodec = yield* SocialInventoryCodec;
      const path = yield* Path.Path;
      const traversal = yield* SocialTraversal;
      const scope = yield* Scope.Scope;
      const timing = yield* DownloadTiming;
      const host = yield* DownloadHost;
      let active = HashMap.empty<
        string,
        { readonly controller: AbortController; readonly done: Fiber.Fiber<void, HostFailure | BoundaryDecodeError> }
      >();
      interface LiveMap {
        /** Saves the posts that are only in memory. */
        readonly saveRest: Effect.Effect<void>;
        /** A copy with every post found so far; the file can be a moment behind. */
        readonly snapshot: () => SocialMappedProfile;
      }
      let live = HashMap.empty<string, LiveMap>();
      let saveInterval = SAVE_INTERVAL_MS;
      const filename = (platform: string, owner: string) =>
        path.join(options.storageDir, `${sha256(`${platform}:${Str.toLowerCase(owner)}`)}.json`);
      const save = Effect.fn("SocialProfileManager.save")(function* (profile: SocialMappedProfile) {
        yield* files.makeDirectory(options.storageDir, true, 0o700);
        profile.updatedAt = yield* Clock.currentTimeMillis;
        const target = filename(profile.platform, profile.owner);
        const text = yield* S.encodeEffect(codec)(profile).pipe(
          Effect.mapError((cause) =>
            BoundaryDecodeError.make({ operation: "social.save", legacyMessage: cause.message, cause })
          )
        );
        yield* files.write(`${target}.tmp`, text, 0o600);
        yield* files.rename(`${target}.tmp`, target);
      });
      const read = Effect.fn("SocialProfileManager.read")(function* (target: string) {
        const text = yield* files.read(target);
        return yield* inventoryCodec.decode(text);
      });
      const get = Effect.fn("SocialProfileManager.get")(function* (url: string) {
        const source = yield* profileSource(url);
        const target = filename(source.platform, source.owner);
        const running = HashMap.get(live, target);
        if (Option.isNone(running) && !(yield* files.exists(target))) {
          const profile: SocialMappedProfile = {
            profileUrl: source.profileUrl,
            platform: source.platform,
            owner: source.owner,
            categories: {},
            updatedAt: yield* Clock.currentTimeMillis,
          };
          for (const category of source.categories)
            profile.categories[category.key] = { state: "unscanned", items: [] };
          yield* save(profile);
          return profile;
        }
        const profile = Option.isSome(running) ? running.value.snapshot() : yield* read(target);
        if (profile.platform !== source.platform || Str.toLowerCase(profile.owner) !== Str.toLowerCase(source.owner))
          return yield* ProfileIdentityMismatch.make({
            operation: "social.get",
            legacyMessage: "Saved social profile identity does not match.",
          });
        for (const category of source.categories) {
          const saved = profile.categories[category.key] ?? { state: "unscanned", items: [] };
          profile.categories[category.key] = saved;
          if (saved.state === "mapping" && !HashMap.has(active, target)) saved.state = "partial";
        }
        for (const { key } of source.views ?? []) {
          const saved = profile.categories[key];
          if (saved?.state === "mapping" && !HashMap.has(active, target)) saved.state = "partial";
        }
        return profile;
      });
      const list = Effect.fn("SocialProfileManager.list")(function* () {
        if (!(yield* files.exists(options.storageDir))) return [];
        const results: SocialMappedProfile[] = [];
        for (const name of yield* files.readDirectory(options.storageDir)) {
          if (!/^[a-f0-9]{64}\.json$/.test(name)) continue;
          const target = path.join(options.storageDir, name);
          const running = HashMap.get(live, target);
          const profile = yield* (Option.isSome(running) ? Effect.sync(running.value.snapshot) : read(target)).pipe(
            Effect.flatMap((saved) => get(saved.profileUrl)),
            Effect.option
          );
          if (Option.isSome(profile)) results.push(profile.value);
        }
        return results.sort((left, right) => Str.localeCompare(right.owner)(left.owner));
      });
      interface QueuedJob {
        readonly category: string;
        readonly categoryUrl: string;
        readonly controller: AbortController;
        readonly enqueuedAt: number;
        /** Completes when the job ends; fails when it could not start, so waiters see why. */
        readonly finished: Deferred.Deferred<void, ManagerError>;
        /** Set once the traversal fiber owns settling the job. */
        forked: boolean;
        readonly id: string;
        readonly mapOptions: SocialMapOptions;
        /** Whether a run of saved posts proves that the rest of the listing is saved too. */
        readonly newestFirst: boolean;
        readonly owner: string;
        readonly platform: MappedProfilePlatform;
        /** Counts the jobs of every profile, so two jobs of the same millisecond keep their order. */
        readonly position: number;
        readonly profileUrl: string;
        readonly settings: DownloadRuntimeSettings | undefined;
        state: MappingJobState;
        readonly target: string;
        readonly url: string;
      }
      /** Jobs per saved profile, in queue order; only the head runs, because they share one file. */
      let queues = HashMap.empty<string, ReadonlyArray<QueuedJob>>();
      let enqueued = 0;
      const queueOf = (target: string): ReadonlyArray<QueuedJob> =>
        Option.getOrElse(HashMap.get(queues, target), (): ReadonlyArray<QueuedJob> => []);
      const dequeue = (job: QueuedJob): void => {
        const rest = A.filter(queueOf(job.target), (entry) => entry !== job);
        queues = rest.length === 0 ? HashMap.remove(queues, job.target) : HashMap.set(queues, job.target, rest);
      };
      const settle = (job: QueuedJob, outcome: Exit.Exit<void, ManagerError> = Exit.void): Effect.Effect<void> =>
        Effect.gen(function* () {
          dequeue(job);
          yield* Deferred.done(job.finished, outcome);
          const next = A.findFirst(queueOf(job.target), (entry) => entry.state === "queued");
          if (Option.isSome(next))
            yield* Effect.forkIn(launch(next.value).pipe(Effect.ignore), scope, { startImmediately: true });
        });
      const launchBody = Effect.fn("SocialProfileManager.launch")(function* (job: QueuedJob) {
        if (job.controller.signal.aborted) {
          yield* settle(job);
          return yield* get(job.url);
        }
        job.state = "running";
        const profile = yield* get(job.url);
        // Enqueue accepted the category; a view has no saved entry before its first map.
        const mapped = profile.categories[job.category] ?? { state: "unscanned", items: [] };
        profile.categories[job.category] = mapped;
        const { controller, target } = job;
        const canStopEarly = job.newestFirst && job.mapOptions.incremental === true && mapped.state === "complete";
        mapped.state = "mapping";
        mapped.error = undefined;
        if (mapped.coverage !== undefined) mapped.coverage = undefined;
        yield* save(profile);
        let items = HashMap.fromIterable(A.map(mapped.items, (item) => [item.id, item] as const));
        const order = A.map(mapped.items, (item) => item.id);
        const before = items;
        let seen = HashMap.empty<string, SocialMappedItem>();
        let last: string | undefined;
        let pages =
          job.platform === "reddit"
            ? HashMap.fromIterable(A.map(mapped.items, (item) => [mediaPage(item), item.id] as const))
            : HashMap.empty<string, string>();
        let savedAt: number | undefined;
        let unsaved = false;
        let saveWaits = false;
        const oneSave = yield* Semaphore.make(1);
        const refresh = (): void => {
          mapped.items = A.map(order, (id) => HashMap.getUnsafe(items, id));
        };
        const saveAll = Effect.fn("SocialProfileManager.saveAll")(
          function* () {
            refresh();
            unsaved = false;
            yield* save(profile);
            savedAt = profile.updatedAt;
          },
          (saving) => oneSave.withPermit(saving).pipe(Effect.uninterruptible)
        );
        const saveRest = Effect.suspend(() => (unsaved ? saveAll().pipe(Effect.ignore) : Effect.void));
        const untilNextSave = (now: number): number =>
          savedAt === undefined || now < savedAt ? 0 : savedAt + saveInterval - now;
        /** Saves the posts that came too soon after the last save, also when no further post follows. */
        const saveLater = Effect.fn("SocialProfileManager.saveLater")(function* () {
          while (unsaved) {
            const now = yield* Clock.currentTimeMillis;
            const wait = untilNextSave(now);
            if (wait <= 0) {
              yield* saveAll().pipe(
                Effect.catch(() =>
                  Effect.sync(() => {
                    unsaved = true;
                  })
                )
              );
              break;
            }
            yield* Effect.sleep(wait);
          }
          saveWaits = false;
        });
        /** A traversal that broke off inside a gallery has not counted all of its media. */
        const keepLastCounts = (): void => {
          if (last === undefined || HashSet.has(preAggregated, job.platform)) return;
          const saved = Option.getOrUndefined(HashMap.get(before, last));
          const current = Option.getOrUndefined(HashMap.get(items, last));
          if (saved === undefined || current === undefined) return;
          items = HashMap.set(items, last, {
            ...current,
            images: Math.max(saved.images, current.images),
            videos: Math.max(saved.videos, current.videos),
          });
        };
        const onItem = Effect.fn("SocialProfileManager.onItem")(function* (entry: SocialMappedItem) {
          if (job.platform === "reddit") {
            const page = mediaPage(entry);
            if (Option.getOrElse(HashMap.get(pages, page), () => entry.id) !== entry.id) return;
            pages = HashMap.set(pages, page, entry.id);
          }
          last = entry.id;
          const current = HashMap.get(seen, entry.id);
          const next =
            Option.isSome(current) && !HashSet.has(preAggregated, job.platform)
              ? {
                  ...entry,
                  ...current.value,
                  url: entry.images !== 0 ? entry.url : current.value.url,
                  images: current.value.images + entry.images,
                  videos: current.value.videos + entry.videos,
                }
              : entry;
          seen = HashMap.set(seen, entry.id, next);
          if (!HashMap.has(items, entry.id)) order.push(entry.id);
          items = HashMap.set(items, entry.id, next);
          const now = yield* Clock.currentTimeMillis;
          profile.updatedAt = now;
          unsaved = true;
          if (untilNextSave(now) <= 0) yield* saveAll();
          else if (!saveWaits) {
            saveWaits = true;
            yield* Effect.forkIn(saveLater(), scope, { startImmediately: true });
          }
        });
        const knownIds = canStopEarly && mapped.items.length > 0 ? A.map(mapped.items, (item) => item.id) : undefined;
        let completed = false;
        const work = traversal
          .map(
            {
              platform: job.platform,
              url: job.categoryUrl,
              category: job.category,
              owner: job.owner,
              profileUrl: job.profileUrl,
              settings: job.settings,
              signal: controller.signal,
              knownIds,
              ...(job.platform === "pimpbunny"
                ? {
                    resumeUrl: mapped.resumeUrl,
                    checkpoint: (url: string) => {
                      mapped.resumeUrl = url;
                    },
                  }
                : {}),
            },
            onItem
          )
          .pipe(
            Effect.flatMap(
              Effect.fn("SocialProfileManager.complete")(function* (result) {
                if (result.complete) delete mapped.resumeUrl;
                const authRequired = Boolean(result.authRequired);
                mapped.state = result.complete
                  ? "complete"
                  : authRequired ||
                      (result.error !== undefined &&
                        result.error !== null &&
                        Str.includes("AuthRequired")(result.error))
                    ? "auth-required"
                    : "partial";
                mapped.error = result.error;
                if (result.coverage !== undefined) mapped.coverage = result.coverage;
                if (!result.complete) keepLastCounts();
                yield* saveAll();
              })
            ),
            Effect.catch(
              Effect.fn("SocialProfileManager.failed")(function* (failure) {
                // A missing, explicitly selected sign-in can stop a TikTok map before extraction.
                mapped.state = controller.signal.aborted
                  ? "partial"
                  : job.platform === "tiktok" && Str.startsWith("AuthRequired:")(failure.legacyMessage)
                    ? "auth-required"
                    : "error";
                mapped.error = failure.legacyMessage;
                keepLastCounts();
                yield* saveAll();
              })
            ),
            Effect.ensuring(
              saveRest.pipe(
                Effect.andThen(
                  Effect.suspend(() => {
                    completed = true;
                    active = HashMap.remove(active, target);
                    live = HashMap.remove(live, target);
                    return settle(job);
                  })
                )
              )
            )
          );
        const snapshot = structuredClone(profile);
        live = HashMap.set(live, target, {
          saveRest,
          snapshot: () => {
            refresh();
            return structuredClone(profile);
          },
        });
        job.forked = true;
        const done = yield* Effect.forkIn(work, scope, { startImmediately: true });
        if (!completed) active = HashMap.set(active, target, { controller, done });
        return snapshot;
      });
      /**
       * Any failure or defect before the traversal forks must still release the queue, and reaches
       * the job's waiters through `finished`.
       */
      const launch = (job: QueuedJob) =>
        launchBody(job).pipe(
          Effect.onError((cause) => (job.forked ? Effect.void : settle(job, Exit.failCause(cause))))
        );
      /** Drops a job that has not started; it starts no other job, because the head still runs. */
      const dropQueued = (job: QueuedJob): Effect.Effect<void> =>
        Effect.suspend(() => {
          job.controller.abort();
          if (job.state !== "queued") return Effect.void;
          dequeue(job);
          return Deferred.succeed(job.finished, undefined).pipe(Effect.asVoid);
        });
      const stop = Effect.fn("SocialProfileManager.stop")(function* (url: string, category?: string) {
        const source = yield* profileSource(url);
        const target = filename(source.platform, source.owner);
        // Drop waiting jobs first, so stopping the running one does not start the next.
        for (const job of queueOf(target)) {
          if (job.state !== "queued" || (category !== undefined && job.category !== category)) continue;
          yield* dropQueued(job);
        }
        const runningJob = A.findFirst(queueOf(target), (job) => job.state === "running");
        const running = HashMap.get(active, target);
        if (
          Option.isSome(running) &&
          (category === undefined || (Option.isSome(runningJob) && runningJob.value.category === category))
        ) {
          running.value.controller.abort();
          yield* Fiber.join(running.value.done);
        }
        return yield* get(url);
      });
      /** Queues the category behind the profile's earlier jobs; a repeat request joins the existing job. */
      const enqueue = Effect.fn("SocialProfileManager.enqueue")(function* (
        url: string,
        category: string,
        settings: DownloadRuntimeSettings | undefined,
        mapOptions: SocialMapOptions
      ) {
        const source = yield* profileSource(url);
        const selected = Option.getOrUndefined(A.findFirst(listings(source), (entry) => entry.key === category));
        if (selected === undefined)
          return yield* InvalidDownload.make({
            operation: "social.map",
            legacyMessage: "Unsupported profile category.",
          });
        const target = filename(source.platform, source.owner);
        // A cancelled job is on its way out, so a new request queues afresh instead of joining it.
        const existing = A.findFirst(
          queueOf(target),
          (job) => job.category === category && !job.controller.signal.aborted
        );
        if (Option.isSome(existing)) return { job: existing.value, snapshot: yield* get(url) };
        const job: QueuedJob = {
          id: host.uuid(),
          target,
          url,
          platform: source.platform,
          owner: source.owner,
          profileUrl: source.profileUrl,
          category,
          categoryUrl: selected.url,
          settings,
          mapOptions,
          newestFirst: A.every(source.views ?? [], (view) => view.key !== category || view.newestFirst),
          enqueuedAt: yield* Clock.currentTimeMillis,
          controller: host.makeAbortController(),
          finished: yield* Deferred.make<void, ManagerError>(),
          position: ++enqueued,
          state: "queued",
          forked: false,
        };
        const ahead = queueOf(target).length > 0;
        queues = HashMap.set(queues, target, [...queueOf(target), job]);
        return { job, snapshot: ahead ? yield* get(url) : yield* launch(job) };
      });
      const map = Effect.fn("SocialProfileManager.map")(function* (
        url: string,
        category: string,
        settings?: DownloadRuntimeSettings,
        mapOptions: SocialMapOptions = {}
      ) {
        return (yield* enqueue(url, category, settings, mapOptions)).snapshot;
      });
      const mapAndWait = Effect.fn("SocialProfileManager.mapAndWait")(function* (
        url: string,
        category: string,
        settings?: DownloadRuntimeSettings,
        mapOptions: SocialMapOptions = {}
      ) {
        yield* timing.turn("social.mapAndWait.previous");
        const { job } = yield* enqueue(url, category, settings, mapOptions);
        const { signal } = mapOptions;
        // Aborting a queued job removes it at once; aborting the running one stops its traversal.
        // As before, only an abort event counts; a signal that is already aborted is not observed.
        const aborted = Effect.callback<void>((resume) => {
          const abort = () => resume(Effect.void);
          signal?.addEventListener("abort", abort, { once: true });
          return Effect.sync(() => signal?.removeEventListener("abort", abort));
        });
        yield* Effect.raceFirst(
          Deferred.await(job.finished),
          aborted.pipe(Effect.andThen(dropQueued(job)), Effect.andThen(Deferred.await(job.finished)))
        );
        yield* timing.turn("social.mapAndWait.done");
        return yield* get(url);
      });
      const toJob = (job: QueuedJob): MappingJob => ({
        id: job.id,
        mapper: "social",
        platform: job.platform,
        owner: job.owner,
        profileUrl: job.profileUrl,
        category: job.category,
        state: job.state,
        enqueuedAt: job.enqueuedAt,
      });
      const oldestFirst = Order.combine(
        Order.mapInput(Order.Number, (job: QueuedJob) => job.enqueuedAt),
        Order.mapInput(Order.Number, (job: QueuedJob) => job.position)
      );
      const jobs = Effect.sync(() =>
        pipe(
          HashMap.values(queues),
          A.fromIterable,
          A.flatMap((queue) => A.filter(queue, (job) => !job.controller.signal.aborted)),
          A.sort(oldestFirst),
          A.map(toJob)
        )
      );
      const flush = Effect.suspend(() => {
        saveInterval = 0;
        return Effect.forEach(HashMap.values(live), (entry) => entry.saveRest, { concurrency: 1, discard: true });
      });
      return SocialProfileManager.of({ flush, get, list: list(), stop, map, mapAndWait, jobs });
    })
  );

export { SocialProfileManager as SocialProfiles };
