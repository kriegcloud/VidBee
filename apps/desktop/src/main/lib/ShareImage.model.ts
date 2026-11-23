import * as Arr from "effect/Array";
import { dual } from "effect/Function";
import * as Option from "effect/Option";

/**
 * Target a maximum page height of two widths, including padding and the footer.
 *
 * **Example** (Read the page aspect bound)
 *
 * ```ts
 * import { SHARE_IMAGE_MAX_ASPECT_RATIO } from "./ShareImage.model.js"
 * SHARE_IMAGE_MAX_ASPECT_RATIO // => 2
 * ```
 *
 * @category constants
 * @since 0.0.0
 */
export const SHARE_IMAGE_MAX_ASPECT_RATIO = 2;

/**
 * Measured card layout used to choose page breaks. Field names match the renderer layout message.
 *
 * @category models
 * @since 0.0.0
 */
export interface ShareImageLayoutInput {
  readonly footerTop?: number;
  readonly height: number;
  readonly padding: number;
  readonly preferredBreaks: ReadonlyArray<number>;
  readonly safeBreaks: ReadonlyArray<number>;
  readonly width: number;
}

/**
 * One page rectangle in captured pixels, including the padding and footer reserved around the body.
 *
 * @category models
 * @since 0.0.0
 */
export interface ShareImageSlice {
  readonly footerHeight: number;
  readonly height: number;
  readonly paddingBottom: number;
  readonly paddingTop: number;
  readonly width: number;
  readonly x: number;
  readonly y: number;
}

const uniqueSorted = (values: ReadonlyArray<number>, height: number): ReadonlyArray<number> => {
  const gaps: number[] = [];
  for (const value of values) {
    if (value > 0 && value < height && !gaps.includes(value)) gaps.push(value);
  }
  return gaps.sort((left, right) => left - right);
};

const countedBoundaries = (height: number, safe: ReadonlyArray<number>, imageCount: number): ReadonlyArray<number> => {
  if (!Number.isSafeInteger(imageCount) || imageCount < 1) {
    throw new Error("Share image count must be a positive integer");
  }
  const gaps = uniqueSorted(safe, height);
  const count = Math.min(imageCount, gaps.length + 1);
  const boundaries = [0];
  let start = 0;
  for (let page = 1; page < count; page += 1) {
    const offset = boundaries.at(-1) ?? 0;
    const target = offset + (height - offset) / (count - page + 1);
    const last = gaps.length - (count - page);
    let selected = start;
    for (let index = start + 1; index <= last; index += 1) {
      const candidate = gaps[index];
      const current = gaps[selected];
      if (
        candidate !== undefined &&
        current !== undefined &&
        Math.abs(candidate - target) < Math.abs(current - target)
      ) {
        selected = index;
      }
    }
    const chosen = gaps[selected];
    if (chosen === undefined) break;
    boundaries.push(chosen);
    start = selected + 1;
  }
  return [...boundaries, height];
};

const nearest = (values: ReadonlyArray<number>, min: number, max: number, target: number): number | undefined => {
  const eligible = Arr.filter(values, (value) => value >= min && value <= max);
  return [...eligible].sort((left, right) => Math.abs(left - target) - Math.abs(right - target))[0];
};

/**
 * Choose balanced page boundaries in measured gaps, never through painted content.
 *
 * **Example** (Keep a short card on one page)
 *
 * ```ts
 * import { shareImageSlices } from "./ShareImage.model.js"
 * shareImageSlices(100, 80, { width: 100, height: 80, padding: 0, safeBreaks: [], preferredBreaks: [] }).length // => 1
 * ```
 *
 * @category utilities
 * @since 0.0.0
 */
const shareImageSlicesData = (
  width: number,
  height: number,
  layout: ShareImageLayoutInput,
  imageCount?: number
): ReadonlyArray<ShareImageSlice> => {
  if (!(width > 0 && height > 0 && layout.width > 0 && layout.height > 0)) {
    throw new Error("Share image dimensions must be positive");
  }
  const scale = width / layout.width;
  const padding = Math.ceil(layout.padding * scale);
  const contentHeight =
    layout.footerTop === undefined ? height : Math.min(height, Math.max(1, Math.round(layout.footerTop * scale)));
  const footerHeight = height - contentHeight;
  const maxPageContent = Math.floor(width * SHARE_IMAGE_MAX_ASPECT_RATIO) - footerHeight;
  const maxContent = Math.max(1, maxPageContent - 2 * padding);
  const within = (values: ReadonlyArray<number>): ReadonlyArray<number> =>
    Arr.filter(
      Arr.map(values, (value) => Math.round(value * scale)),
      (value) => value > 0 && value < contentHeight
    );
  const safe = within(layout.safeBreaks);
  const preferred = within(layout.preferredBreaks);
  const boundaries = imageCount === undefined ? [0] : [...countedBoundaries(contentHeight, safe, imageCount)];
  let offset = boundaries.at(-1) ?? 0;
  while (contentHeight - offset > maxPageContent - (offset > 0 ? padding : 0)) {
    const remaining = contentHeight - offset;
    const target = offset + remaining / Math.ceil(remaining / maxContent);
    const lower = offset + maxContent * 0.45;
    const upper = Math.min(offset + maxContent, contentHeight - padding);
    const end =
      nearest(
        preferred,
        Math.max(lower, target - maxContent * 0.2),
        Math.min(upper, target + maxContent * 0.2),
        target
      ) ??
      nearest(preferred, lower, upper, target) ??
      nearest(safe, lower, upper, target) ??
      nearest(safe, offset + 1, upper, target) ??
      Option.getOrUndefined(Arr.findFirst(safe, (value) => value > upper)) ??
      contentHeight;
    boundaries.push(end);
    offset = end;
  }
  if (boundaries.at(-1) !== contentHeight) boundaries.push(contentHeight);
  return Arr.map(boundaries.slice(0, -1), (y, index) => ({
    footerHeight,
    height: (boundaries[index + 1] ?? contentHeight) - y,
    paddingBottom: index === boundaries.length - 2 ? 0 : padding,
    paddingTop: index === 0 ? 0 : padding,
    width,
    x: 0,
    y,
  }));
};

/**
 * Page rectangles for one captured card. The fourth argument is omitted when the caller does not request a count.
 *
 * **Example** (Keep a short card on one page)
 *
 * ```ts
 * import { shareImageSlices } from "./ShareImage.model.js"
 * shareImageSlices(100, 80, { width: 100, height: 80, padding: 0, safeBreaks: [], preferredBreaks: [] }).length // => 1
 * ```
 *
 * @category utilities
 * @since 0.0.0
 */
export const shareImageSlices: {
  (width: number, height: number, layout: ShareImageLayoutInput, imageCount?: number): ReadonlyArray<ShareImageSlice>;
  (
    height: number,
    layout: ShareImageLayoutInput,
    imageCount?: number
  ): (width: number) => ReadonlyArray<ShareImageSlice>;
} = dual(4, shareImageSlicesData);
