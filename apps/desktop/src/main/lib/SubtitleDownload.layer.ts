import * as A from "effect/Array";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Layer from "effect/Layer";
import * as O from "effect/Option";
import * as Str from "effect/String";
import { originalFailure } from "./OriginalFailure.errors.js";
import { SubtitleDownload } from "./SubtitleDownload.service.js";
import type { MainFailure } from "./DesktopTranscript.errors.js";
import type { RemoteCaptions } from "./RemoteCaptions.service.js";
import type { SubtitleOptions } from "./SubtitleDownload.model.js";

type Operation<A> = Effect.Effect<A, MainFailure>;
interface File {
  readonly close: Operation<void>;
  readonly write: (content: string, signal: AbortSignal) => Operation<void>;
}

/** Preserve the original abort reason on the in-process subtitle surface.
 * **Example** (Check the caller's current cancellation state)
 * ```ts
 * import { checkSubtitleAbort } from "./SubtitleDownload.layer.js"
 * export const check = checkSubtitleAbort
 * ```
 * @category utilities
 * @since 0.0.0
 */
export const checkSubtitleAbort = (signal: AbortSignal): Operation<void> =>
  Effect.try({
    try: () => signal.throwIfAborted(),
    catch: (original) => originalFailure({ operation: "SubtitleDownload.abort", original, legacyMessage: "Aborted" }),
  });

/** Sequence extraction, serialization and exclusive publication for one subtitle file.
 * **Example** (Supply native file primitives)
 * ```ts
 * import { subtitleDownloadLayer } from "./SubtitleDownload.layer.js"
 * export const layer = subtitleDownloadLayer
 * ```
 * @category layers
 * @since 0.0.0
 */
export const subtitleDownloadLayer = (host: {
  readonly extract: RemoteCaptions["Service"]["extract"];
  readonly defaultLanguages: Operation<ReadonlyArray<string>>;
  readonly allocate: (title: string, format: string, directory: string | undefined) => Operation<string>;
  readonly openExclusive: (path: string) => Operation<File>;
  readonly remove: (path: string) => Operation<void>;
  readonly bytes: (content: string) => number;
  readonly serialize: (
    format: SubtitleOptions["format"],
    cues: Array<{
      readonly startMs: number;
      readonly endMs: number;
      readonly text: string;
    }>
  ) => Operation<string>;
}) =>
  Layer.succeed(SubtitleDownload, {
    download: Effect.fnUntraced(function* (url, options, signal) {
      yield* checkSubtitleAbort(signal);
      const { language, format } = options;
      const languages = Str.isNonEmpty(language ?? "")
        ? [language ?? ""]
        : (options.languages ?? (yield* host.defaultLanguages));
      const snapshot = yield* host.extract(url, {
        language,
        languages,
        signal,
        ...(options.onProcess === undefined ? {} : { onProcess: options.onProcess }),
      });
      yield* checkSubtitleAbort(signal);
      if (snapshot.status !== "completed") {
        const original = Object.assign(new Error(`${snapshot.errorCode}: ${snapshot.error}`), {
          code: snapshot.errorCode,
        });
        return yield* originalFailure({
          operation: "SubtitleDownload.extract",
          original,
          legacyMessage: original.message,
        });
      }
      const cues = A.map(snapshot.segments, (segment) => ({
        startMs: Math.round(segment.start * 1000),
        endMs: Math.round(segment.end * 1000),
        text: segment.text,
      }));
      const content = yield* host.serialize(format, cues);
      const title = A.findFirst([options.title ?? "", snapshot.title], Str.isNonEmpty).pipe(
        O.getOrElse(() => "subtitles")
      );
      const path = yield* host.allocate(title, format, options.customDownloadPath);
      yield* checkSubtitleAbort(signal);
      yield* Effect.gen(function* () {
        const handle = yield* host.openExclusive(path);
        const publication = yield* Effect.exit(
          Effect.gen(function* () {
            const written = yield* Effect.exit(handle.write(content, signal));
            yield* handle.close;
            if (Exit.isFailure(written)) return yield* Effect.failCause(written.cause);
            yield* checkSubtitleAbort(signal);
          })
        );
        if (Exit.isFailure(publication)) {
          yield* host.remove(path);
          return yield* Effect.failCause(publication.cause);
        }
      }).pipe(Effect.uninterruptible);
      return {
        path,
        bytes: host.bytes(content),
        format,
        title,
        language: A.findFirst(snapshot.tracks, (track) => track.id === snapshot.selectedTrackId).pipe(
          O.map((track) => track.language),
          O.getOrUndefined
        ),
        tracks: snapshot.tracks,
        segmentCount: cues.length,
        snapshot,
      };
    }),
  });
