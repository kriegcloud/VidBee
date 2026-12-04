import * as Cause from "effect/Cause";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import { resolveBundledResourcesPath } from "./BundledResources.service.js";
import { BinaryRuntime } from "./DesktopBinaries.service.js";
import { KernelFailure } from "./Kernel.errors.js";
import { unwrapOriginal } from "./OriginalFailure.errors.js";
import type { FfmpegBinary } from "./DesktopBinaries.service.js";
/** Owns shipped ffmpeg discovery and shared initialization, without accepting system overrides.
 * **Example** (Describe ffmpeg ownership)
 * ```ts
 * import { makeFfmpegManager } from "./Ffmpeg.service.js"
 * import * as Effect from "effect/Effect"
 * Effect.isEffect(makeFfmpegManager()) // => true
 * ```
 * @category constructors
 * @since 0.0.0
 */
export const makeFfmpegManager = Effect.fnUntraced(function* () {
  const host = yield* BinaryRuntime;
  const scope = yield* Effect.scope;
  let file: string | null = null;
  let pending: Deferred.Deferred<string, KernelFailure> | undefined;
  const find = Effect.gen(function* () {
    const platform = host.osPlatform();
    const root = host.resources.join(resolveBundledResourcesPath(["ffmpeg"], host.resources), "ffmpeg");
    const ffmpeg = host.resources.join(root, platform === "win32" ? "ffmpeg.exe" : "ffmpeg");
    const ffprobe = host.resources.join(root, platform === "win32" ? "ffprobe.exe" : "ffprobe");
    if (!(host.exists(ffmpeg) && host.exists(ffprobe)))
      return yield* KernelFailure.make({
        legacyMessage: `Bundled ffmpeg/ffprobe not found in ${root}. Ensure they are packaged under resources/ffmpeg/.`,
      });
    if (platform !== "win32")
      yield* Effect.sync(() => {
        for (const path of [ffmpeg, ffprobe]) {
          try {
            host.access(path);
          } catch {
            host.chmod(path);
          }
        }
      }).pipe(
        Effect.catchCause((cause) =>
          Effect.sync(() =>
            host.warn(
              "Failed to set executable permission on bundled ffmpeg:",
              cause.pipe(Cause.squash, unwrapOriginal)
            )
          )
        )
      );
    host.info("Using bundled ffmpeg:", ffmpeg);
    return ffmpeg;
  }).pipe(Effect.onExit(() => host.turn));
  const initialize = Effect.gen(function* () {
    file = yield* find;
    pending = undefined;
    host.info("ffmpeg initialized at:", file);
  });
  const ensure = Effect.suspend(() => {
    if (file !== null) return Effect.succeed(file);
    return Effect.gen(function* () {
      if (pending !== undefined) return yield* Deferred.await(pending);
      const done = yield* Deferred.make<string, KernelFailure>();
      let finished = false;
      yield* Effect.forkIn(
        find.pipe(
          Effect.tap((value) =>
            Effect.sync(() => {
              file = value;
              host.info("ffmpeg initialized at:", value);
            })
          ),
          Effect.onExit((exit) =>
            host.turn.pipe(
              Effect.andThen(
                Effect.sync(() => {
                  finished = true;
                  if (pending === done) pending = undefined;
                })
              ),
              Effect.andThen(Deferred.done(done, exit))
            )
          )
        ),
        scope,
        { startImmediately: true }
      );
      if (!finished) pending = done;
      return yield* Deferred.await(done);
    });
  });
  return {
    initialize,
    getCachedPath: Effect.sync(() => file),
    ensureInitialized: ensure,
    isReady: ensure.pipe(
      Effect.as(true),
      Effect.catchCause(() => Effect.succeed(false))
    ),
    getPath: Effect.suspend(() =>
      file === null
        ? Effect.fail(KernelFailure.make({ legacyMessage: "ffmpeg not initialized. Call initialize() first." }))
        : Effect.succeed(file)
    ),
  } satisfies FfmpegBinary;
});
