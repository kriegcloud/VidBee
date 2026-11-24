import * as Arr from "effect/Array";
import { dual } from "effect/Function";
import * as Order from "effect/Order";
import type { ShareImageLayout } from "../../../shared/types/share-card.js";

/**
 * One painted vertical band used to compute safe share-image breaks.
 *
 * @category models
 * @since 0.0.0
 */
export interface LayoutBand {
  readonly bottom: number;
  readonly top: number;
}

type MeasuredRect = {
  readonly top: number;
  readonly bottom: number;
  readonly width: number;
  readonly height: number;
};

/**
 * Find empty horizontal gaps after merging overlapping painted content bands.
 *
 * **Example** (Merge overlaps before searching gaps)
 *
 * ```ts
 * import { gapCenters } from "./ShareImageLayout.model.js";
 * gapCenters([{ top: 0, bottom: 12 }, { top: 10, bottom: 20 }], 24);
 * // => [6, 22]
 * ```
 *
 * @category utilities
 * @since 0.0.0
 */
export const gapCenters: {
  (bands: readonly LayoutBand[], height: number): number[];
  (height: number): (bands: readonly LayoutBand[]) => number[];
} = dual(2, (bands: readonly LayoutBand[], height: number): number[] => {
  const sorted = Arr.sort(
    bands,
    Order.mapInput(Order.Number, (band: LayoutBand) => band.top)
  );
  const gaps: number[] = [];
  let bottom = 0;
  for (const band of sorted) {
    if (band.top - bottom >= 2) {
      gaps.push((bottom + band.top) / 2);
    }
    bottom = Math.max(bottom, band.bottom);
  }
  if (height - bottom >= 2) {
    gaps.push((bottom + height) / 2);
  }
  return gaps;
});

/**
 * Assemble the wire layout payload from pre-measured bands.
 *
 * **Example** (Include content padding)
 *
 * ```ts
 * import { buildShareImageLayout } from "./ShareImageLayout.model.js";
 * buildShareImageLayout({
 *   width: 540,
 *   height: 800,
 *   footerTop: 720,
 *   lines: [{ top: 40, bottom: 80 }],
 *   blocks: [],
 * }).padding; // => 36
 * ```
 *
 * @category utilities
 * @since 0.0.0
 */
export const buildShareImageLayout = (input: {
  readonly width: number;
  readonly height: number;
  readonly footerTop: number | undefined;
  readonly lines: readonly LayoutBand[];
  readonly blocks: readonly LayoutBand[];
}): ShareImageLayout => ({
  width: input.width,
  height: input.height,
  padding: (36 / 540) * input.width,
  footerTop: input.footerTop,
  safeBreaks: gapCenters(input.lines, input.height),
  preferredBreaks: gapCenters([...input.lines, ...input.blocks], input.height),
});

/**
 * Clamp a measured band to the poster box.
 *
 * **Example** (Never return negative tops)
 *
 * ```ts
 * import { bandForRect } from "./ShareImageLayout.model.js";
 * bandForRect({ top: -4, bottom: 12, width: 1, height: 16 }, 20, 24);
 * // => { top: 0, bottom: 13 }
 * ```
 *
 * @category utilities
 * @since 0.0.0
 */
export const bandForRect: {
  (rect: MeasuredRect, boxTop: number, boxHeight: number): LayoutBand;
  (boxTop: number, boxHeight: number): (rect: MeasuredRect) => LayoutBand;
} = dual(
  3,
  (rect: MeasuredRect, boxTop: number, boxHeight: number): LayoutBand => ({
    top: Math.max(0, rect.top - boxTop - 1),
    bottom: Math.min(boxHeight, rect.bottom - boxTop + 1),
  })
);

/**
 * Table row band that allows a cut along the shared border.
 *
 * **Example** (Inset one pixel on each edge)
 *
 * ```ts
 * import { tableRowBand } from "./ShareImageLayout.model.js";
 * tableRowBand({ top: 100, bottom: 130, width: 1, height: 30 }, 0);
 * // => { top: 101, bottom: 129 }
 * ```
 *
 * @category utilities
 * @since 0.0.0
 */
export const tableRowBand: {
  (rect: MeasuredRect, boxTop: number): LayoutBand;
  (boxTop: number): (rect: MeasuredRect) => LayoutBand;
} = dual(
  2,
  (rect: MeasuredRect, boxTop: number): LayoutBand => ({
    top: rect.top - boxTop + 1,
    bottom: rect.bottom - boxTop - 1,
  })
);

/**
 * Block band that respects adjacent padded box edges.
 *
 * **Example** (Inset list items)
 *
 * ```ts
 * import { blockBand } from "./ShareImageLayout.model.js";
 * blockBand({ top: 50, bottom: 90, width: 100, height: 40 }, 0);
 * // => { top: 51, bottom: 89 }
 * ```
 *
 * @category utilities
 * @since 0.0.0
 */
export const blockBand: {
  (rect: MeasuredRect, boxTop: number): LayoutBand;
  (boxTop: number): (rect: MeasuredRect) => LayoutBand;
} = dual(
  2,
  (rect: MeasuredRect, boxTop: number): LayoutBand => ({
    top: rect.top - boxTop + 1,
    bottom: rect.bottom - boxTop - 1,
  })
);
