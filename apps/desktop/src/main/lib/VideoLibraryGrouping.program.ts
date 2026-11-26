import * as A from "effect/Array";
import * as Effect from "effect/Effect";
import * as S from "effect/Schema";
import * as Str from "effect/String";
import { carry } from "./MediaFiles.driver.js";
import { LibraryCompanionName, LibraryMove } from "./VideoLibraryGrouping.model.js";
import type { Path } from "effect/Path";
import type { MainFailure } from "./MainFailure.errors.js";

/**
 * Synchronous filesystem primitives; relocation remains an awaited native Effect.
 * No primitive owns a grouping algorithm or a queue.
 *
 * @category type-level
 * @since 0.0.0
 */
export interface VideoGroupingHost {
  readonly exists: (path: string) => boolean;
  readonly isDirectory: (path: string) => boolean;
  readonly isFile: (path: string) => boolean;
  readonly link: (from: string, to: string) => void;
  readonly mkdir: (directory: string) => void;
  readonly names: (directory: string) => ReadonlyArray<string>;
  readonly paths: Path;
  readonly refused: (message: string) => MainFailure;
  /** Compatibility continuation for each awaited relocation callback. */
  readonly relocated?: <A>(action: Effect.Effect<A, MainFailure>) => Effect.Effect<A, MainFailure>;
  readonly rmdir: (directory: string) => void;
  readonly unlink: (path: string) => void;
}

/**
 * Groups exact-stem companions with all links preceding reference changes and
 * all reference changes preceding unlink. Failed mutations restore original
 * names, reverse the successful reference prefix, and remove grouped links.
 * A failed compensation supersedes the original failure, as in the base.
 *
 * **Example** (Bind library filesystem observations)
 *
 * ```ts
 * import { groupLibraryVideo } from "./VideoLibraryGrouping.program.js"
 * import type { VideoGroupingHost } from "./VideoLibraryGrouping.program.js"
 * export const bind = (host: VideoGroupingHost) =>
 *   (source: string) => groupLibraryVideo(host, source, () => Effect.void)
 * import * as Effect from "effect/Effect"
 * ```
 *
 * @category programs
 * @since 0.0.0
 */
export const groupLibraryVideo = Effect.fn("VideoLibrary.groupVideo")(function* (
  host: VideoGroupingHost,
  source: string,
  relocate: (from: string, to: string) => Effect.Effect<void, MainFailure>
) {
  const observe = <A>(operation: string, read: () => A) =>
    Effect.try({ try: read, catch: (original) => carry(operation, original) });
  const paths = host.paths;
  const relocation = (from: string, to: string) => {
    const action = relocate(from, to);
    return host.relocated === undefined ? action : host.relocated(action);
  };
  if (!(yield* observe("library.source", () => host.isFile(source)))) {
    return yield* host.refused("Video must be a regular file");
  }
  const parent = paths.dirname(source);
  const stem = paths.basename(source, paths.extname(source));
  if (paths.basename(parent) === stem) return source;
  const directory = paths.join(parent, stem);
  const created = !(yield* observe("library.exists", () => host.exists(directory)));
  if (!(created || (yield* observe("library.directory", () => host.isDirectory(directory))))) {
    return yield* host.refused("Video folder must be a regular directory");
  }
  const allNames = yield* observe("library.names", () => host.names(parent));
  const names = A.filter(
    allNames,
    (name) => name === paths.basename(source) || (Str.startsWith(`${stem}.`)(name) && S.is(LibraryCompanionName)(name))
  );
  const files = A.map(names, (name) =>
    LibraryMove.make({ from: paths.join(parent, name), to: paths.join(directory, name) })
  );
  for (const file of files) {
    if (
      !(yield* observe("library.file", () => host.isFile(file.from))) ||
      (yield* observe("library.destination", () => host.exists(file.to)))
    ) {
      return yield* host.refused("Video grouping refused a non-regular file or destination collision");
    }
  }
  const linked: Array<LibraryMove> = [];
  const relocated: Array<LibraryMove> = [];
  const mutate = Effect.fnUntraced(function* () {
    for (const file of files) {
      yield* observe("library.link", () => host.link(file.from, file.to));
      linked.push(file);
    }
    for (const file of files) {
      yield* relocation(file.from, file.to);
      relocated.push(file);
    }
    for (const file of files) {
      yield* observe("library.unlink", () => host.unlink(file.from));
    }
  });
  const compensate = Effect.fnUntraced(function* () {
    for (const file of linked) {
      if (!(yield* observe("library.restore.exists", () => host.exists(file.from)))) {
        yield* observe("library.restore.link", () => host.link(file.to, file.from));
      }
    }
    for (const file of A.reverse(relocated)) {
      yield* relocation(file.to, file.from);
    }
    for (const file of linked) {
      yield* observe("library.restore.unlink", () => host.unlink(file.to));
    }
    if (created) yield* observe("library.restore.rmdir", () => host.rmdir(directory));
  });
  yield* Effect.uninterruptibleMask((restore) =>
    observe("library.mkdir", () => host.mkdir(directory)).pipe(
      Effect.andThen(
        restore(mutate()).pipe(
          Effect.matchCauseEffect({
            onFailure: (cause) => compensate().pipe(Effect.andThen(Effect.failCause(cause))),
            onSuccess: () => Effect.void,
          })
        )
      )
    )
  );
  return paths.join(directory, paths.basename(source));
});
