import * as Cause from "effect/Cause";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Fiber from "effect/Fiber";
import { dual } from "effect/Function";
import * as HashSet from "effect/HashSet";
import * as Layer from "effect/Layer";
import * as MutableHashMap from "effect/MutableHashMap";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Scheduler from "effect/Scheduler";
import * as S from "effect/Schema";
import * as Scope from "effect/Scope";
import * as Str from "effect/String";
import { makeLimiter } from "./Concurrency.layer.js";
import { LocalPoster } from "./LocalPoster.service.js";
import { MainFailure } from "./MainFailure.errors.js";
import { makePosterTask, posterTurn, tryHost } from "./MediaFiles.driver.js";
import type { LocalPosterRequest } from "../../shared/Downloads.model.js";
import type { PosterTask } from "./MediaFiles.driver.js";

/** Matches `APP_PROTOCOL_SCHEME` without importing the legacy constants module. */
const APP_PROTOCOL_SCHEME = "vidbee://";
const imageExtensions = HashSet.fromIterable([".jpg", ".jpeg", ".png", ".webp", ".gif", ".avif", ".bmp"]);
const videoExtensions = HashSet.fromIterable([".mp4", ".mkv", ".webm", ".mov", ".m4v", ".avi", ".ts", ".flv"]);
const posterWidth = 320;
const videoSeekSeconds = 1;
const posterTimeoutMs = 20_000;
const maxConcurrentRenders = 2;

/**
 * Disk, ffmpeg and log used to render one poster. A failed render stays null.
 *
 * @category models
 * @since 0.0.0
 */
export interface PosterDisk {
  readonly exec: (
    binary: string,
    args: ReadonlyArray<string>,
    options: { readonly timeout: number; readonly windowsHide: boolean }
  ) => Promise<number>;
  readonly existsSync: (filePath: string) => boolean;
  readonly ffmpeg: () => Promise<string>;
  readonly key: (filePath: string, info: { readonly mtimeMs: number; readonly size: number }) => string;
  readonly logDebug: (message: string, error: unknown) => void;
  readonly mkdirSync: (directory: string) => void;
  readonly pid: number;
  readonly readdir: (directory: string) => Promise<ReadonlyArray<string>>;
  readonly rename: (from: string, to: string) => Promise<void>;
  readonly rm: (filePath: string, options: { readonly force: true }) => Promise<void>;
  readonly stat: (filePath: string) => Promise<{
    readonly isFile: () => boolean;
    readonly mtimeMs: number;
    readonly size: number;
  }>;
  readonly userDataPath: () => string;
}

const extensionOf = (paths: Path.Path, filePath: string): string => Str.toLowerCase(paths.extname(filePath));

const isPosterSource = (paths: Path.Path, filePath: string): boolean =>
  HashSet.has(imageExtensions, extensionOf(paths, filePath)) ||
  HashSet.has(videoExtensions, extensionOf(paths, filePath));

const isVideoSource = (paths: Path.Path, filePath: string): boolean =>
  HashSet.has(videoExtensions, extensionOf(paths, filePath));

/**
 * ffmpeg arguments for one poster frame. A positive seek is placed before the input.
 *
 * **Example** (A one-second seek stays in the argument list)
 *
 * ```ts
 * import { buildPosterArgs } from "./LocalPoster.layer.js"
 * buildPosterArgs("/clip.mp4", "/poster.jpg", 1).includes("-ss") === true
 * ```
 *
 * @category utilities
 * @since 0.0.0
 */
export const buildPosterArgs: {
  (target: string, seekSeconds?: number): (source: string) => ReadonlyArray<string>;
  (source: string, target: string, seekSeconds?: number): ReadonlyArray<string>;
} = dual(
  (args) => args.length >= 2 && typeof args[1] === "string",
  (source: string, target: string, seekSeconds = 0): ReadonlyArray<string> => [
    "-hide_banner",
    "-loglevel",
    "error",
    "-y",
    ...(seekSeconds > 0 ? ["-ss", String(seekSeconds)] : []),
    "-i",
    source,
    "-frames:v",
    "1",
    "-vf",
    `scale='min(${posterWidth},iw)':-2`,
    "-f",
    "image2",
    target,
  ]
);

const posterSeekPlan = (paths: Path.Path, filePath: string): ReadonlyArray<number> =>
  isVideoSource(paths, filePath) ? [videoSeekSeconds, 0] : [0];

const appUrl = (paths: Path.Path, userData: string, filePath: string): string => {
  const relativePath = Str.replace(/\\/g, "/")(paths.relative(userData, filePath));
  return `${APP_PROTOCOL_SCHEME}${relativePath}`;
};

/**
 * Local poster cache. A recognized missing file does not fall back to its directory.
 *
 * **Example** (The layer is a layer)
 *
 * ```ts
 * import { layer } from "./LocalPoster.layer.js"
 * import * as Layer from "effect/Layer"
 * const disk = {
 *   key: () => "fixture-key",
 *   userDataPath: () => "/fixture",
 *   existsSync: () => true,
 *   mkdirSync: () => undefined,
 *   stat: () => Promise.reject(new Error("missing")),
 *   readdir: () => Promise.resolve([]),
 *   rename: () => Promise.resolve(),
 *   rm: () => Promise.resolve(),
 *   ffmpeg: () => Promise.resolve("ffmpeg"),
 *   exec: () => Promise.resolve(0),
 *   pid: 1,
 *   logDebug: () => undefined,
 * }
 * Layer.isLayer(layer(disk)) === true
 * ```
 *
 * @category layers
 * @since 0.0.0
 */
const make = Effect.fn("LocalPoster.compose")(function* (disk: PosterDisk) {
  const paths = yield* Path.Path;
  const supervisor = yield* Scope.make();
  const workers = MutableHashMap.empty<number, Fiber.Fiber<string | null, MainFailure>>();
  let closing = false;
  yield* Effect.addFinalizer(() =>
    Effect.sync(() => {
      closing = true;
    }).pipe(
      // Keep the supervisor open while admitted discovery can still fork production.
      Effect.andThen(Effect.suspend(() => workers.pipe(MutableHashMap.values, Fiber.awaitAll))),
      Effect.andThen(Scope.close(supervisor, Exit.void))
    )
  );
  let cacheDir: string | undefined;
  const pending = MutableHashMap.empty<string, PosterTask>();
  const step = <A>(operation: string, run: () => Promise<A>) => tryHost(operation, run);
  const ensureCacheDir = (): string => {
    if (cacheDir !== undefined) return cacheDir;
    const directory = paths.join(disk.userDataPath(), "thumbnails");
    if (!disk.existsSync(directory)) disk.mkdirSync(directory);
    cacheDir = directory;
    return directory;
  };
  const firstMedia = Effect.fn("LocalPoster.firstMedia")(function* (
    directory: string
  ): Effect.fn.Return<string | null, MainFailure> {
    const entries = yield* step("poster", () => disk.readdir(directory)).pipe(Effect.orElseSucceed(() => null));
    if (entries === null) return null;
    const names: Array<string> = [];
    for (const entry of entries) {
      if (!isPosterSource(paths, entry)) continue;
      const info = yield* step("poster", () => disk.stat(paths.join(directory, entry))).pipe(
        Effect.orElseSucceed(() => null)
      );
      yield* posterTurn;
      if (info?.isFile() === true && info.size > 0) names.push(entry);
    }
    names.sort((left, right) => Str.localeCompare(right)(left));
    const first = names[0];
    return first === undefined ? null : paths.join(directory, first);
  });
  const resolveSource = Effect.fn("LocalPoster.resolve")(function* (
    request: LocalPosterRequest
  ): Effect.fn.Return<{ readonly key: string; readonly path: string } | null, MainFailure> {
    let candidate: string | null = null;
    if (request.filePath !== undefined && request.filePath !== null && isPosterSource(paths, request.filePath)) {
      candidate = request.filePath;
    } else if (request.directory !== undefined && request.directory !== null && Str.isNonEmpty(request.directory)) {
      candidate = yield* firstMedia(request.directory);
      yield* posterTurn;
    }
    if (candidate === null) return null;
    const info = yield* step("poster", () => disk.stat(candidate)).pipe(Effect.orElseSucceed(() => null));
    if (info === null || !(info.isFile() && info.size > 0)) return null;
    // Base hashes synchronously at this stat continuation. An asynchronous
    // digest can reorder cache misses before they reach the FIFO render gate.
    const key = disk.key(candidate, info);
    return { key, path: candidate };
  });
  const renderBody = Effect.fn("LocalPoster.renderBody")(function* (
    sourcePath: string,
    target: string,
    temporary: string
  ): Effect.fn.Return<string | null, MainFailure> {
    const ffmpeg = yield* step("poster", () => disk.ffmpeg());
    for (const seek of posterSeekPlan(paths, sourcePath)) {
      const code = yield* step("poster", () =>
        disk.exec(ffmpeg, buildPosterArgs(sourcePath, temporary, seek), {
          timeout: posterTimeoutMs,
          windowsHide: true,
        })
      ).pipe(Effect.orElseSucceed(() => -1));
      if (code !== 0) continue;
      const written = yield* step("poster", () => disk.stat(temporary)).pipe(Effect.orElseSucceed(() => null));
      yield* posterTurn;
      if (written?.isFile() === true && written.size > 0) {
        yield* step("poster", () => disk.rename(temporary, target));
        return appUrl(paths, disk.userDataPath(), target);
      }
    }
    yield* step("poster", () => disk.rm(temporary, { force: true }));
    const posterMiss = null;
    return posterMiss;
  });
  const render = Effect.fn("LocalPoster.render")(function* (
    sourcePath: string,
    target: string
  ): Effect.fn.Return<string | null, MainFailure> {
    const temporary = `${target}.${disk.pid}.tmp`;
    const exit = yield* Effect.exit(renderBody(sourcePath, target, temporary));
    if (Exit.isSuccess(exit)) return exit.value;
    const failure = Cause.squash(exit.cause);
    disk.logDebug("Failed to render local poster:", S.is(MainFailure)(failure) ? failure.original : failure);
    yield* step("poster", () => disk.rm(temporary, { force: true })).pipe(Effect.ignore);
    yield* posterTurn;
    return null;
  });
  const limiter = yield* makeLimiter(maxConcurrentRenders);
  // The named fn wrapper can spend the restored caller's tiny scheduler budget
  // after the protected body returns, delaying public completion behind hosts.
  // Keep this boundary untraced and protect discovery as well as admission:
  // producer-only protection changes independently completed source ordering.
  const requestWork = Effect.fnUntraced(
    function* (request: LocalPosterRequest): Effect.fn.Return<string | null, MainFailure> {
      const source = yield* resolveSource(request);
      // getPosterUrl awaits the async resolvePosterSource return.
      yield* posterTurn;
      if (source === null) return null;
      const waiting = MutableHashMap.get(pending, source.key);
      if (Option.isSome(waiting)) return yield* waiting.value.adopt;
      const task = makePosterTask(() => MutableHashMap.remove(pending, source.key));
      MutableHashMap.set(pending, source.key, task);
      const produce = Effect.fnUntraced(function* (): Effect.fn.Return<string | null, MainFailure> {
        const target = paths.join(ensureCacheDir(), `poster-${source.key}.jpg`);
        const existing = yield* step("poster", () => disk.stat(target)).pipe(Effect.orElseSucceed(() => null));
        // The old stat().catch(...) creates a continuation before its await.
        yield* posterTurn;
        let value: string | null = null;
        if (existing?.isFile() === true && existing.size > 0) {
          value = appUrl(paths, disk.userDataPath(), target);
        } else {
          value = yield* limiter.run(
            // await acquire(), then await the complete render before releasing.
            posterTurn.pipe(Effect.andThen(render(source.path, target)), Effect.ensuring(posterTurn))
          );
          // produce adopts the limiter Promise; its finally callback owns dedup cleanup.
          yield* posterTurn;
        }
        return value;
      });
      yield* produce().pipe(
        Effect.onExit((exit) =>
          Effect.sync(() => {
            task.complete(exit);
          })
        ),
        Effect.forkIn(supervisor, { startImmediately: true, uninterruptible: true })
      );
      return yield* task.adopt;
    },
    Effect.provideService(Scheduler.PreventSchedulerYield, true)
  );
  const pathFor = Effect.fnUntraced(
    function* (request: LocalPosterRequest): Effect.fn.Return<string | null, MainFailure> {
      if (closing) return null;
      const worker = yield* requestWork(request).pipe(
        Effect.forkIn(supervisor, { startImmediately: true, uninterruptible: true })
      );
      MutableHashMap.set(workers, worker.id, worker);
      worker.addObserver(() => MutableHashMap.remove(workers, worker.id));
      return yield* Fiber.join(worker);
    },
    Effect.provideService(Scheduler.PreventSchedulerYield, true)
  );
  return LocalPoster.of({ pathFor });
});

/**
 * Local poster layer. A recognized missing file stays missing and a cached poster short-circuits.
 *
 * **Example** (The layer is a layer)
 *
 * ```ts
 * import { layer, type PosterDisk } from "./LocalPoster.layer.js"
 * import * as Layer from "effect/Layer"
 * declare const disk: PosterDisk
 * Layer.isLayer(layer(disk)) === true
 * ```
 *
 * @category layers
 * @since 0.0.0
 */
export const layer = (disk: PosterDisk) => Layer.effect(LocalPoster, make(disk)).pipe(Layer.provide(Path.layer));
