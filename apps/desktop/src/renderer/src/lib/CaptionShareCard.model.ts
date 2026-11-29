import * as Arr from "effect/Array";
import { dual } from "effect/Function";
import * as Str from "effect/String";

/**
 * Quote lines trimmed for caption share posters.
 *
 * **Example** (Drop blank lines)
 *
 * ```ts
 * import { captionQuoteLines } from "./CaptionShareCard.model.js";
 * captionQuoteLines("line one\n\n line two ");
 * // => ["line one", "line two"]
 * ```
 *
 * @category utilities
 * @since 0.0.0
 */
export const captionQuoteLines = (quote: string): readonly string[] =>
  Arr.filter(
    Arr.map(Str.split("\n")(quote), (line) => Str.trim(line)),
    (line) => line.length > 0
  );

/**
 * Progress ratio for a caption quote start time.
 *
 * **Example** (Clamp to zero when duration is unknown)
 *
 * ```ts
 * import { captionProgressRatio } from "./CaptionShareCard.model.js";
 * captionProgressRatio(1200, 0); // => undefined
 * ```
 *
 * @category utilities
 * @since 0.0.0
 */
export const captionProgressRatio: {
  (startMs: number, durationMs: number): number | undefined;
  (durationMs: number): (startMs: number) => number | undefined;
} = dual(2, (startMs: number, durationMs: number): number | undefined =>
  durationMs > 0 ? startMs / durationMs : undefined
);
