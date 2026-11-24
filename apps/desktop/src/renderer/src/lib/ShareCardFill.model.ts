import * as Str from "effect/String";

/**
 * Fallback wash when the cover cannot be sampled.
 *
 * **Example** (Read the default wash)
 *
 * ```ts
 * import { SHARE_CARD_WASH } from "./ShareCardFill.model.js";
 * SHARE_CARD_WASH // => "#d09468"
 * ```
 *
 * @category constants
 * @since 0.0.0
 */
export const SHARE_CARD_WASH = "#d09468";

/**
 * Canvas sample edge length for cover-fill averaging.
 *
 * **Example** (Read the sample size)
 *
 * ```ts
 * import { SHARE_FILL_SAMPLE_SIZE } from "./ShareCardFill.model.js";
 * SHARE_FILL_SAMPLE_SIZE; // => 16
 * ```
 *
 * @category constants
 * @since 0.0.0
 */
export const SHARE_FILL_SAMPLE_SIZE = 16;

/**
 * Minimum alpha for a pixel sample to count toward the fill average.
 *
 * **Example** (Read the alpha floor)
 *
 * ```ts
 * import { SHARE_FILL_MIN_ALPHA } from "./ShareCardFill.model.js";
 * SHARE_FILL_MIN_ALPHA; // => 16
 * ```
 *
 * @category constants
 * @since 0.0.0
 */
export const SHARE_FILL_MIN_ALPHA = 16;

/**
 * Target luminance scale for readability on share posters.
 *
 * **Example** (Read the luminance target)
 *
 * ```ts
 * import { SHARE_FILL_TARGET_LUMINANCE } from "./ShareCardFill.model.js";
 * SHARE_FILL_TARGET_LUMINANCE; // => 0.38
 * ```
 *
 * @category constants
 * @since 0.0.0
 */
export const SHARE_FILL_TARGET_LUMINANCE = 0.38;

/**
 * Darken an average cover color just enough that white text stays readable.
 *
 * **Example** (Darken a bright average)
 *
 * ```ts
 * import { mixCoverFillColor } from "./ShareCardFill.model.js";
 * mixCoverFillColor({ red: 255, green: 255, blue: 255 }); // => "rgb(97, 97, 97)"
 * ```
 *
 * @category utilities
 * @since 0.0.0
 */
export const mixCoverFillColor = ({
  red,
  green,
  blue,
}: {
  readonly red: number;
  readonly green: number;
  readonly blue: number;
}): string => {
  const luminance = (0.2126 * red + 0.7152 * green + 0.0722 * blue) / 255;
  const scale = luminance > SHARE_FILL_TARGET_LUMINANCE ? SHARE_FILL_TARGET_LUMINANCE / luminance : 1;
  const nextRed = Math.round(Math.min(255, Math.max(0, red * scale)));
  const nextGreen = Math.round(Math.min(255, Math.max(0, green * scale)));
  const nextBlue = Math.round(Math.min(255, Math.max(0, blue * scale)));
  return `rgb(${nextRed}, ${nextGreen}, ${nextBlue})`;
};

/**
 * Average RGBA bytes from a canvas pixel buffer into a fill color.
 *
 * **Example** (Ignore transparent samples)
 *
 * ```ts
 * import { averageRgbaFill } from "./ShareCardFill.model.js";
 * const data = new Uint8ClampedArray([200, 120, 80, 255, 0, 0, 0, 0]);
 * averageRgbaFill(data); // => "rgb(200, 120, 80)"
 * ```
 *
 * @category utilities
 * @since 0.0.0
 */
export const averageRgbaFill = (data: Uint8ClampedArray): string | null => {
  let red = 0;
  let green = 0;
  let blue = 0;
  let count = 0;
  for (let index = 0; index < data.length; index += 4) {
    const alpha = data[index + 3];
    if (alpha === undefined || alpha < SHARE_FILL_MIN_ALPHA) continue;
    red += data[index] ?? 0;
    green += data[index + 1] ?? 0;
    blue += data[index + 2] ?? 0;
    count += 1;
  }
  if (count === 0) return null;
  return mixCoverFillColor({ red: red / count, green: green / count, blue: blue / count });
};

/**
 * Whether the cover URL is absent after trimming.
 *
 * **Example** (Treat blanks as empty)
 *
 * ```ts
 * import { coverSrcEmpty } from "./ShareCardFill.model.js";
 * coverSrcEmpty("  "); // => true
 * ```
 *
 * @category utilities
 * @since 0.0.0
 */
export const coverSrcEmpty = (src?: string | null): boolean =>
  Str.isEmpty(src === undefined || src === null ? "" : Str.trim(src));

/**
 * Initial hook state before sampling has finished.
 *
 * **Example** (Start ready when no cover)
 *
 * ```ts
 * import { initialCoverFillState } from "./ShareCardFill.model.js";
 * initialCoverFillState(null).ready; // => true
 * ```
 *
 * @category utilities
 * @since 0.0.0
 */
export const initialCoverFillState = (src?: string | null): { readonly color: string; readonly ready: boolean } => ({
  color: SHARE_CARD_WASH,
  ready: coverSrcEmpty(src),
});
