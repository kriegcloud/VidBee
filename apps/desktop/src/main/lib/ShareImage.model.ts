import { $DesktopId } from "@vidbee/identity/packages";
import * as Arr from "effect/Array";
import { dual } from "effect/Function";
import * as Option from "effect/Option";
import * as S from "effect/Schema";
import * as Str from "effect/String";

const $I = $DesktopId.create("main/lib/ShareImage.model");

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
 * **Example** (Accept a layout without a footer)
 *
 * ```ts
 * import { ShareImageLayoutInput } from "./ShareImage.model.js"
 * import * as S from "effect/Schema"
 * S.is(ShareImageLayoutInput)({ height: 80, padding: 0, preferredBreaks: [], safeBreaks: [], width: 100 }) // => true
 * ```
 *
 * @category schemas
 * @since 0.0.0
 */
export const ShareImageLayoutInput = S.Struct({
  footerTop: S.Finite.pipe(S.optional),
  height: S.Finite,
  padding: S.Finite,
  preferredBreaks: S.Array(S.Finite),
  safeBreaks: S.Array(S.Finite),
  width: S.Finite,
}).pipe(
  $I.annoteSchema("ShareImageLayoutInput", { description: "Measured share-card layout used to choose page breaks." })
);
/**
 * Decoded share-card layout.
 *
 * @category type-level
 * @since 0.0.0
 */
export type ShareImageLayoutInput = typeof ShareImageLayoutInput.Type;

/**
 * One page rectangle in captured pixels, including the padding and footer reserved around the body.
 *
 * **Example** (Read a page origin)
 *
 * ```ts
 * import { ShareImageSlice } from "./ShareImage.model.js"
 * import * as S from "effect/Schema"
 * S.is(ShareImageSlice)({ footerHeight: 0, height: 80, paddingBottom: 0, paddingTop: 0, width: 100, x: 0, y: 0 }) // => true
 * ```
 *
 * @category schemas
 * @since 0.0.0
 */
export const ShareImageSlice = S.Struct({
  footerHeight: S.Finite,
  height: S.Finite,
  paddingBottom: S.Finite,
  paddingTop: S.Finite,
  width: S.Finite,
  x: S.Finite,
  y: S.Finite,
}).pipe($I.annoteSchema("ShareImageSlice", { description: "One share-card page rectangle in captured pixels." }));
/**
 * Decoded share-card page rectangle.
 *
 * @category type-level
 * @since 0.0.0
 */
export type ShareImageSlice = typeof ShareImageSlice.Type;

/**
 * Decoded bitmap the page splitter crops. The driver supplies Electron or a fixture.
 *
 * @category models
 * @since 0.0.0
 */
export interface ShareBitmap {
  readonly empty: boolean;
  readonly height: number;
  readonly toBitmap: () => Uint8Array;
  readonly toPng: () => Uint8Array;
  readonly width: number;
}
/**
 * PNG and bitmap codec used by the page splitter. Tests share one fake with the frozen host.
 *
 * @category models
 * @since 0.0.0
 */
export interface ShareImageCodec {
  readonly fromBitmap: (bitmap: Uint8Array, width: number, height: number) => ShareBitmap;
  readonly fromPng: (png: Uint8Array) => ShareBitmap;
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
 * shareImageSlices(100, 80, { width: 100, height: 80, padding: 0, safeBreaks: [], preferredBreaks: [] })
 * // => [{ footerHeight: 0, height: 80, paddingBottom: 0, paddingTop: 0, width: 100, x: 0, y: 0 }]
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
 * Page rectangles for one captured card. Omitting the count uses the aspect-ratio splitter, the same call the frozen host makes.
 *
 * **Example** (Keep a short card on one page)
 *
 * ```ts
 * import { shareImageSlices } from "./ShareImage.model.js"
 * shareImageSlices(100, 80, { width: 100, height: 80, padding: 0, safeBreaks: [], preferredBreaks: [] })
 * // => [{ footerHeight: 0, height: 80, paddingBottom: 0, paddingTop: 0, width: 100, x: 0, y: 0 }]
 * ```
 *
 * @category utilities
 * @since 0.0.0
 */
export const shareImageSlices: {
  (
    height: number,
    layout: ShareImageLayoutInput,
    imageCount?: number
  ): (width: number) => ReadonlyArray<ShareImageSlice>;
  (width: number, height: number, layout: ShareImageLayoutInput, imageCount?: number): ReadonlyArray<ShareImageSlice>;
} = dual(
  (args) => typeof args[1] === "number",
  (width: number, height: number, layout: ShareImageLayoutInput, imageCount?: number): ReadonlyArray<ShareImageSlice> =>
    shareImageSlicesData(width, height, layout, imageCount)
);

const byteAt = (bitmap: Uint8Array, index: number): number => bitmap[index] ?? 0;

/** Fill an empty continuation margin from the background at both sides of its seam. */
const marginRow = (bitmap: Uint8Array, width: number, y: number): Uint8Array => {
  const row = new Uint8Array(width * 4);
  const left = y * width * 4;
  const right = left + (width - 1) * 4;
  for (let x = 0; x < width; x += 1) {
    const ratio = width > 1 ? x / (width - 1) : 0;
    for (let channel = 0; channel < 4; channel += 1) {
      row[x * 4 + channel] = Math.round(
        byteAt(bitmap, left + channel) * (1 - ratio) + byteAt(bitmap, right + channel) * ratio
      );
    }
  }
  return row;
};

/**
 * Preserve body pixels at safe page breaks and append the branded footer to every page.
 *
 * **Example** (Reject an empty card)
 *
 * ```ts
 * import { splitShareImage } from "./ShareImage.model.js"
 * splitShareImage.name // => "splitShareImage"
 * ```
 *
 * @category utilities
 * @since 0.0.0
 */
export const splitShareImage: {
  (
    layout: ShareImageLayoutInput,
    codec: ShareImageCodec,
    imageCount?: number
  ): (png: Uint8Array) => ReadonlyArray<Uint8Array>;
  (
    png: Uint8Array,
    layout: ShareImageLayoutInput,
    codec: ShareImageCodec,
    imageCount?: number
  ): ReadonlyArray<Uint8Array>;
} = dual(
  (args) => args.length >= 3 && typeof args[2] === "object" && args[2] !== null,
  (
    png: Uint8Array,
    layout: ShareImageLayoutInput,
    codec: ShareImageCodec,
    imageCount?: number
  ): ReadonlyArray<Uint8Array> => {
    const image = codec.fromPng(png);
    if (image.empty) throw new Error("Share image is empty");
    const slices = shareImageSlices(image.width, image.height, layout, imageCount);
    if (slices.length === 1) return [png];
    const bitmap = image.toBitmap();
    const stride = image.width * 4;
    return Arr.map(slices, (slice) => {
      const pageHeight = slice.height + slice.paddingTop + slice.paddingBottom + slice.footerHeight;
      const page = new Uint8Array(stride * pageHeight);
      const top = marginRow(bitmap, image.width, slice.y);
      const bottom = marginRow(bitmap, image.width, slice.y + slice.height - 1);
      for (let y = 0; y < slice.paddingTop; y += 1) page.set(top, y * stride);
      page.set(bitmap.subarray(slice.y * stride, (slice.y + slice.height) * stride), slice.paddingTop * stride);
      const footerOffset = pageHeight - slice.footerHeight;
      const marginTop = slice.paddingTop + slice.height;
      const footerStart = (image.height - slice.footerHeight) * stride;
      const footerRow = slice.footerHeight > 0 ? bitmap.subarray(footerStart, footerStart + stride) : bottom;
      for (let y = marginTop; y < footerOffset; y += 1) {
        const ratio = (y - marginTop + 1) / (slice.paddingBottom + 1);
        for (let channel = 0; channel < stride; channel += 1) {
          page[y * stride + channel] = Math.round(
            byteAt(bottom, channel) * (1 - ratio) + byteAt(footerRow, channel) * ratio
          );
        }
      }
      page.set(bitmap.subarray(footerStart), footerOffset * stride);
      return codec.fromBitmap(page, image.width, pageHeight).toPng();
    });
  }
);

interface ShareImageFiles {
  readonly mkdtempSync: (prefix: string) => string;
  readonly rmSync: (target: string, options: { readonly force: boolean; readonly recursive: boolean }) => void;
  readonly writeFileSync: (target: string, data: Uint8Array) => void;
}
interface BuiltinHost {
  readonly getBuiltinModule: (id: string) => object | undefined;
}
const isShareImageFiles = (value: object): value is ShareImageFiles =>
  "mkdtempSync" in value &&
  typeof value.mkdtempSync === "function" &&
  "rmSync" in value &&
  typeof value.rmSync === "function" &&
  "writeFileSync" in value &&
  typeof value.writeFileSync === "function";
const isBuiltinHost = (value: unknown): value is BuiltinHost =>
  typeof value === "object" &&
  value !== null &&
  "getBuiltinModule" in value &&
  typeof value.getBuiltinModule === "function";
const shareImageFiles = (): ShareImageFiles => {
  const host = "process" in globalThis ? globalThis.process : undefined;
  if (!isBuiltinHost(host)) throw new Error("Share image pages need a filesystem");
  const loaded = host.getBuiltinModule("node:fs");
  if (loaded !== undefined && isShareImageFiles(loaded)) return loaded;
  throw new Error("Share image pages need a filesystem");
};
const joinSharePath = (directory: string, name: string): string => {
  if (Str.endsWith("/")(directory) || Str.endsWith("\\")(directory)) return `${directory}${name}`;
  const separator = Str.includes("\\")(directory) && !Str.includes("/")(directory) ? "\\" : "/";
  return `${directory}${separator}${name}`;
};
const shareImageStem = (fileName: string): string => {
  const source = fileName.length > 0 ? fileName : "VidBeep.png";
  const slash = Option.getOrElse(Str.lastIndexOf("/")(source), () => -1);
  const backslash = Option.getOrElse(Str.lastIndexOf("\\")(source), () => -1);
  const cut = Math.max(slash, backslash);
  const leaf = cut < 0 ? source : Str.slice(cut + 1)(source);
  const withoutExtension = Str.endsWith(".png")(leaf) ? Str.slice(0, leaf.length - 4)(leaf) : leaf;
  const cleaned = Str.replace(/[<>:"/\\|?*]+/g, "_")(withoutExtension);
  const stem = Str.slice(0, 80)(cleaned);
  return stem.length > 0 ? stem : "VidBeep";
};
/**
 * Save numbered pages in a unique folder and remove partial output when a write fails.
 *
 * **Example** (Reject an empty page list)
 *
 * ```ts
 * import { saveSplitShareImageFiles } from "./ShareImage.model.js"
 * saveSplitShareImageFiles.name // => "saveSplitShareImageFiles"
 * ```
 *
 * @category utilities
 * @since 0.0.0
 */
export const saveSplitShareImageFiles: {
  (options: {
    readonly defaultFileName: string;
    readonly images: ReadonlyArray<Uint8Array>;
  }): (directory: string) => { readonly count: number; readonly path: string };
  (
    directory: string,
    options: { readonly defaultFileName: string; readonly images: ReadonlyArray<Uint8Array> }
  ): { readonly count: number; readonly path: string };
} = dual(
  2,
  (
    directory: string,
    options: { readonly defaultFileName: string; readonly images: ReadonlyArray<Uint8Array> }
  ): { readonly count: number; readonly path: string } => {
    if (options.images.length === 0) throw new Error("Share image pages are empty");
    const name = shareImageStem(options.defaultFileName);
    const files = shareImageFiles();
    const output = files.mkdtempSync(joinSharePath(directory, `${name}-`));
    try {
      for (let index = 0; index < options.images.length; index += 1) {
        const png = options.images[index];
        if (png === undefined) continue;
        const number = Str.padStart(String(options.images.length).length, "0")(String(index + 1));
        files.writeFileSync(joinSharePath(output, `${name}-${number}.png`), png);
      }
      return { count: options.images.length, path: output };
    } catch (error) {
      files.rmSync(output, { force: true, recursive: true });
      throw error;
    }
  }
);
