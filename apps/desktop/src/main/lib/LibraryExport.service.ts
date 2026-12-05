import { $DesktopId } from "@vidbee/identity/packages";
import * as Context from "effect/Context";
import type * as Effect from "effect/Effect";
import type { MainFailure } from "./DesktopTranscript.errors.js";

const $I = $DesktopId.create("main/lib/LibraryExport.service");
type Operation<A> = Effect.Effect<A, MainFailure>;

/** Allocates a unique name after its destination directory has been created.
 * **Example** (Choose a subtitle path)
 * ```ts
 * import { LibraryExport } from "./LibraryExport.service.js"
 * export const path = LibraryExport.use(owner => owner.allocate("captions", "srt", "/tmp"))
 * ```
 * @category services
 * @since 0.0.0
 */
export class LibraryExport extends Context.Service<
  LibraryExport,
  {
    readonly allocate: (title: string, extension: string, directory: string) => Operation<string>;
  }
>()($I`LibraryExport`) {}
