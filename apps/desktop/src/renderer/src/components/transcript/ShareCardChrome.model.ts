import { SHARE_CARD_WASH } from "../../lib/ShareCardFill.model.js";
import type { CSSProperties } from "react";

/**
 * Base theme for share posters and capture windows.
 *
 * **Example** (Read the default color scheme)
 *
 * ```ts
 * import { SHARE_CARD_THEME } from "./ShareCardChrome.model.js";
 * SHARE_CARD_THEME.colorScheme; // => "dark"
 * ```
 *
 * @category constants
 * @since 0.0.0
 */
export const SHARE_CARD_THEME = {
  colorScheme: "dark",
  backgroundColor: SHARE_CARD_WASH,
  color: "#ffffff",
  "--background": SHARE_CARD_WASH,
  "--foreground": "#ffffff",
  "--card": SHARE_CARD_WASH,
  "--card-foreground": "#ffffff",
  "--surface-1": "color-mix(in oklab, var(--background) 75%, black)",
  "--muted": "#44403c",
  "--muted-foreground": "rgba(255,255,255,0.55)",
  "--border": "rgba(255,255,255,0.2)",
  "--primary": "#ffffff",
  "--sidebar": SHARE_CARD_WASH,
} as CSSProperties;

/**
 * Build inline theme tokens, overriding the wash when the cover was sampled.
 *
 * **Example** (Replace the wash)
 *
 * ```ts
 * import { shareCardTheme } from "./ShareCardChrome.model.js";
 * shareCardTheme("rgb(10, 10, 10)").backgroundColor; // => "rgb(10, 10, 10)"
 * ```
 *
 * @category utilities
 * @since 0.0.0
 */
export const shareCardTheme: (fillColor: string) => CSSProperties & Record<`--${string}`, string> = (
  fillColor: string
): CSSProperties & Record<`--${string}`, string> => ({
  ...SHARE_CARD_THEME,
  backgroundColor: fillColor,
  "--background": fillColor,
  "--card": fillColor,
  "--sidebar": fillColor,
});

/**
 * Whether the chrome should render the media header block.
 *
 * **Example** (Require some source metadata)
 *
 * ```ts
 * import { shareCardShowsHeader } from "./ShareCardChrome.model.js";
 * shareCardShowsHeader({ cover: "", title: "Title", byline: "" }); // => true
 * ```
 *
 * @category utilities
 * @since 0.0.0
 */
export const shareCardShowsHeader = (input: {
  readonly cover: string;
  readonly title: string;
  readonly byline: string;
}): boolean => Boolean(input.cover || input.title || input.byline);

/**
 * Clamp a progress ratio between zero and one when present.
 *
 * **Example** (Clamp overflow)
 *
 * ```ts
 * import { shareCardProgressRatio } from "./ShareCardChrome.model.js";
 * shareCardProgressRatio(1.6); // => 1
 * ```
 *
 * @category utilities
 * @since 0.0.0
 */
export const shareCardProgressRatio = (progressRatio: number | undefined): number | null =>
  progressRatio === undefined ? null : Math.min(1, Math.max(0, progressRatio));
