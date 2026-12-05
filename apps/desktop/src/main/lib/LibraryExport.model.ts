import * as A from "effect/Array";
import { pipe } from "effect/Function";
import * as Str from "effect/String";

/** Preserve the desktop export filename rules, measured in UTF-16 code units.
 *
 * **Example** (Clean a filename)
 * ```ts
 * import { exportStem } from "./LibraryExport.model.js"
 * export const stem = exportStem("captions:final.")
 * ```
 * @category models
 * @since 0.0.0
 */
export const exportStem = (basename: string): string => {
  const cleaned = pipe(
    basename,
    Str.replace(/[<>:"/\\|?*]/g, "_"),
    Str.split(""),
    A.map((character) => (Str.isNonEmpty(character) && character < " " ? "_" : character)),
    A.join(""),
    Str.replace(/[. ]+$/g, ""),
    Str.slice(0, 80)
  );
  return Str.isEmpty(cleaned) ? "VidBeep" : cleaned;
};
