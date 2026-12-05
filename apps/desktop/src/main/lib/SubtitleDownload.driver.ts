import { Buffer } from "node:buffer";
import * as Effect from "effect/Effect";
import { originalFailure } from "./OriginalFailure.errors.js";

const carry = (original: unknown) =>
  originalFailure({ operation: "SubtitleDownload", original, legacyMessage: "Subtitle download failed" });

/** Adapt a native asynchronous subtitle dependency while retaining original rejection identity.
 * **Example** (Adapt a subtitle path lookup)
 * ```ts
 * import { subtitlePromise } from "./SubtitleDownload.driver.js"
 * const path = subtitlePromise(() => Promise.resolve("/tmp/captions.srt"))
 * ```
 * @category drivers
 * @since 0.0.0
 */
export const subtitlePromise = <A>(run: () => Promise<A>) => Effect.tryPromise({ try: run, catch: carry });

/** Adapt a synchronous dependency without introducing a new await.
 * **Example** (Adapt a subtitle preference lookup)
 * ```ts
 * import { subtitleSync } from "./SubtitleDownload.driver.js"
 * const languages = subtitleSync(() => ["en"])
 * ```
 * @category drivers
 * @since 0.0.0
 */
export const subtitleSync = <A>(run: () => A) => Effect.try({ try: run, catch: carry });

interface FileIo {
  readonly open: (
    path: string,
    flag: "wx"
  ) => Promise<{
    readonly writeFile: (
      content: string,
      options: { readonly encoding: "utf8"; readonly signal: AbortSignal }
    ) => Promise<void>;
    readonly close: () => Promise<void>;
  }>;
  readonly rm: (path: string, options: { readonly force: true }) => Promise<void>;
}

/** Wire the exclusive filesystem primitives used for publication and rollback.
 * **Example** (Inject an existing file backend)
 * ```ts
 * import { makeSubtitleFileDriver } from "./SubtitleDownload.driver.js"
 * export const create = makeSubtitleFileDriver
 * ```
 * @category drivers
 * @since 0.0.0
 */
export const makeSubtitleFileDriver = (files: FileIo) => ({
  openExclusive: (path: string) =>
    subtitlePromise(() => files.open(path, "wx")).pipe(
      Effect.map((handle) => ({
        write: (content: string, signal: AbortSignal) =>
          subtitlePromise(() => handle.writeFile(content, { encoding: "utf8", signal })),
        close: subtitlePromise(() => handle.close()),
      }))
    ),
  remove: (path: string) => subtitlePromise(() => files.rm(path, { force: true })),
  bytes: (content: string) => Buffer.byteLength(content),
});
