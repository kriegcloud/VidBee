import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Layer from "effect/Layer";
import { originalFailure } from "./OriginalFailure.errors.js";
import { RemoteCaptions } from "./RemoteCaptions.service.js";
import type { MainFailure } from "./DesktopTranscript.errors.js";
import type { CaptionExtractOptions, ExtractedCaptions } from "./RemoteCaptions.service.js";

type Operation<A> = Effect.Effect<A, MainFailure>;
interface Host<Command, Info, Tracks> {
  readonly classify: (error: unknown) => Operation<ExtractedCaptions>;
  readonly createDirectory: Operation<string>;
  readonly failedExit: (stderr: string) => Operation<ExtractedCaptions>;
  readonly prepare: (url: string, options: CaptionExtractOptions, directory: string) => Operation<Command>;
  readonly readInfo: (directory: string) => Operation<Info>;
  readonly readTracks: (directory: string) => Operation<Tracks>;
  readonly removeDirectory: (path: string) => Operation<void>;
  readonly run: (
    command: Command,
    options: CaptionExtractOptions
  ) => Operation<{ code: number | null; stderr: string }>;
  readonly select: (command: Command, info: Info, tracks: Tracks) => Operation<ExtractedCaptions>;
}
const abort = (signal: AbortSignal | undefined) =>
  Effect.try({
    try: () => signal?.throwIfAborted(),
    catch: (original) =>
      originalFailure({ operation: "RemoteCaptions.abort", original, legacyMessage: "Caption extraction aborted" }),
  });

/** Existing requests keep their admission slot while recursive removal runs, even when extraction fails.
 * **Example** (Supply extraction primitives)
 * ```ts
 * import { remoteCaptionsLayer } from "./RemoteCaptions.layer.js"
 * export const create = remoteCaptionsLayer
 * ```
 * @category layers
 * @since 0.0.0
 */
export const remoteCaptionsLayer = <Command, Info, Tracks>(host: Host<Command, Info, Tracks>) =>
  Layer.effect(RemoteCaptions)(
    Effect.sync(() => {
      let running = 0;
      return {
        extract: Effect.fnUntraced(function* (url, options) {
          yield* abort(options.signal);
          if (running >= 2) {
            const original = new Error("Too many caption downloads are running. Wait for one to finish.");
            return yield* originalFailure({
              operation: "RemoteCaptions.admit",
              original,
              legacyMessage: original.message,
            });
          }
          running++;
          let directory: string | undefined;
          const extract = Effect.gen(function* () {
            directory = yield* host.createDirectory;
            const command = yield* host.prepare(url, options, directory);
            const result = yield* host.run(command, options);
            yield* abort(options.signal);
            if (result.code !== 0) return yield* host.failedExit(result.stderr);
            const info = yield* host.readInfo(directory);
            const tracks = yield* host.readTracks(directory);
            return yield* host.select(command, info, tracks);
          }).pipe(Effect.catch((error) => Effect.andThen(abort(options.signal), () => host.classify(error.original))));
          return yield* Effect.gen(function* () {
            const result = yield* Effect.exit(extract);
            if (directory !== undefined) yield* host.removeDirectory(directory);
            return yield* Exit.isSuccess(result) ? Effect.succeed(result.value) : Effect.failCause(result.cause);
          }).pipe(
            Effect.ensuring(
              Effect.sync(() => {
                running--;
              })
            ),
            Effect.uninterruptible
          );
        }),
      };
    })
  );
