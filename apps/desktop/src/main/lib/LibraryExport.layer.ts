import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { LibraryExport } from "./LibraryExport.service.js";
import type { MainFailure } from "./DesktopTranscript.errors.js";

type Operation<A> = Effect.Effect<A, MainFailure>;

/** Sequences directory creation before name normalization and UUID generation.
 * **Example** (Build the directory allocator)
 * ```ts
 * import { libraryExportLayer } from "./LibraryExport.layer.js"
 * export const buildAllocator = libraryExportLayer
 * ```
 * @category layers
 * @since 0.0.0
 */
export const libraryExportLayer = (host: {
  readonly mkdir: (directory: string) => Operation<void>;
  readonly filename: (directory: string, title: string, extension: string) => Operation<string>;
}) =>
  Layer.succeed(LibraryExport, {
    allocate: Effect.fnUntraced(function* (title, extension, directory) {
      yield* host.mkdir(directory);
      return yield* host.filename(directory, title, extension);
    }),
  });
