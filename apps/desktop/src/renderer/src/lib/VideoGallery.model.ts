import { $DesktopId } from "@vidbee/identity/packages";
import { LiteralKit } from "@vidbee/schema/LiteralKit";
import * as A from "effect/Array";
import { dual, pipe } from "effect/Function";
import * as MutableHashMap from "effect/MutableHashMap";
import * as N from "effect/Number";
import * as O from "effect/Option";
import * as Order from "effect/Order";
import * as S from "effect/Schema";
import * as Str from "effect/String";
import type { LocalVideo, LocalVideoFacts } from "../../../shared/LocalVideos.model.js";

const $I = $DesktopId.create("renderer/src/lib/VideoGallery.model");

/**
 * A listed video with its facts. `facts` is null until the file was measured.
 *
 * **Example** (Tell a measured video)
 *
 * ```ts
 * import type { GalleryVideo } from "./VideoGallery.model.js"
 * export const measured = (video: GalleryVideo) => video.facts !== null
 * ```
 *
 * @category models
 * @since 0.0.0
 */
export interface GalleryVideo extends LocalVideo {
  readonly facts: LocalVideoFacts | null;
}

/**
 * The orders in which a gallery can show its videos.
 *
 * **Example** (List the orders)
 *
 * ```ts
 * import { GallerySort } from "./VideoGallery.model.js"
 * GallerySort.literals.length // => 5
 * ```
 *
 * @category schemas
 * @since 0.0.0
 */
export const GallerySort = LiteralKit(["newest", "oldest", "name", "longest", "largest"]).pipe(
  $I.annoteSchema("GallerySort", { description: "The order of the videos in a gallery." })
);
/**
 * Decoded order. See {@link GallerySort} for the codec.
 *
 * @category models
 * @since 0.0.0
 */
export type GallerySort = typeof GallerySort.Type;

/** The narrowest tile that the size slider offers, in pixels. */
const minTileWidth = 100;
/** The widest tile that the size slider offers, in pixels. */
const maxTileWidth = 400;

/**
 * What a gallery remembers between windows. `tileWidth` is the wanted width in pixels. Tiles grow from it until they
 * fill the row.
 *
 * **Example** (Reject a tile that is too small to see)
 *
 * ```ts
 * import * as S from "effect/Schema"
 * import { GallerySettings } from "./VideoGallery.model.js"
 * S.is(GallerySettings)({ sort: "name", tileWidth: 5 }) // => false
 * ```
 *
 * @category schemas
 * @since 0.0.0
 */
export const GallerySettings = S.Struct({
  sort: GallerySort,
  tileWidth: S.Finite.check(S.isBetween({ minimum: minTileWidth, maximum: maxTileWidth })),
}).pipe($I.annoteSchema("GallerySettings", { description: "The order and the tile width that a gallery remembers." }));
/**
 * Decoded settings. See {@link GallerySettings} for the codec.
 *
 * @category models
 * @since 0.0.0
 */
export type GallerySettings = typeof GallerySettings.Type;

/**
 * The smallest and the largest tile width that {@link GallerySettings} accepts.
 *
 * **Example** (Limit a slider)
 *
 * ```ts
 * import { tileWidthRange } from "./VideoGallery.model.js"
 * tileWidthRange.min < tileWidthRange.max // => true
 * ```
 *
 * @category constants
 * @since 0.0.0
 */
export const tileWidthRange = { max: maxTileWidth, min: minTileWidth } as const;

const defaultSettings: GallerySettings = { sort: "newest", tileWidth: 200 };
const decodeSettings = S.decodeUnknownOption(S.fromJsonString(GallerySettings));
const encodeSettings = S.encodeOption(S.fromJsonString(GallerySettings));

/**
 * Read the stored settings. Text that is missing or unreadable gives the defaults.
 *
 * **Example** (Nothing was stored yet)
 *
 * ```ts
 * import { parseGallerySettings } from "./VideoGallery.model.js"
 * parseGallerySettings(null).sort // => "newest"
 * ```
 *
 * @category codecs
 * @since 0.0.0
 */
export const parseGallerySettings = (text: string | null): GallerySettings =>
  O.getOrElse(decodeSettings(text), () => defaultSettings);

/**
 * Write the settings as the text that {@link parseGallerySettings} reads.
 *
 * **Example** (Store and read again)
 *
 * ```ts
 * import { parseGallerySettings, printGallerySettings } from "./VideoGallery.model.js"
 * parseGallerySettings(printGallerySettings({ sort: "name", tileWidth: 150 })).sort // => "name"
 * ```
 *
 * @category codecs
 * @since 0.0.0
 */
export const printGallerySettings = (settings: GallerySettings): string =>
  O.getOrElse(encodeSettings(settings), () => "{}");

const nameCollator = new Intl.Collator(undefined, { numeric: true, sensitivity: "base" });
const naturalText = Order.make<string>((left, right) => {
  const order = nameCollator.compare(left, right);
  return order < 0 ? -1 : order > 0 ? 1 : 0;
});
const byName = Order.mapInput(naturalText, (video: GalleryVideo) => video.name);
const byPath = Order.mapInput(Order.String, (video: GalleryVideo) => video.path);
const byTime = Order.mapInput(Order.Number, (video: GalleryVideo) => video.mtimeMs);
const bySize = Order.mapInput(Order.Number, (video: GalleryVideo) => video.size);
/** An unknown length counts as shorter than any other, so it comes last when the longest are first. */
const byLength = Order.mapInput(Order.Number, (video: GalleryVideo) =>
  video.facts?._tag === "Known" ? (video.facts.durationMs ?? -1) : -1
);

const orders: Readonly<Record<GallerySort, Order.Order<GalleryVideo>>> = {
  largest: Order.flip(bySize),
  longest: Order.flip(byLength),
  name: byName,
  newest: Order.flip(byTime),
  oldest: byTime,
};

/**
 * Put the videos in an order. Videos that are equal in it are ordered by name and then by path.
 *
 * **Example** (An empty gallery)
 *
 * ```ts
 * import { sortVideos } from "./VideoGallery.model.js"
 * sortVideos([], "name") // => []
 * ```
 *
 * @category utilities
 * @since 0.0.0
 */
export const sortVideos: {
  (sort: GallerySort): (videos: ReadonlyArray<GalleryVideo>) => ReadonlyArray<GalleryVideo>;
  (videos: ReadonlyArray<GalleryVideo>, sort: GallerySort): ReadonlyArray<GalleryVideo>;
} = dual(
  2,
  (videos: ReadonlyArray<GalleryVideo>, sort: GallerySort): ReadonlyArray<GalleryVideo> =>
    A.sortBy(orders[sort], byName, byPath)(videos)
);

/** Text without case and accents, so "cafe" finds "Café". */
const plainText = (text: string): string =>
  pipe(text, Str.normalize("NFD"), Str.replace(/\p{M}/gu, ""), Str.toLowerCase);

/**
 * Keep the videos whose name contains the text. Case, accents and spaces around the text do not count.
 *
 * **Example** (An empty filter keeps everything)
 *
 * ```ts
 * import { filterVideos } from "./VideoGallery.model.js"
 * filterVideos([], " ") // => []
 * ```
 *
 * @category utilities
 * @since 0.0.0
 */
export const filterVideos: {
  (query: string): (videos: ReadonlyArray<GalleryVideo>) => ReadonlyArray<GalleryVideo>;
  (videos: ReadonlyArray<GalleryVideo>, query: string): ReadonlyArray<GalleryVideo>;
} = dual(2, (videos: ReadonlyArray<GalleryVideo>, query: string): ReadonlyArray<GalleryVideo> => {
  const wanted = plainText(Str.trim(query));
  return wanted === "" ? videos : A.filter(videos, (video) => Str.includes(wanted)(plainText(video.name)));
});

/**
 * Width and height in pixels as people write them.
 *
 * **Example** (An upright video)
 *
 * ```ts
 * import { resolutionLabel } from "./VideoGallery.model.js"
 * resolutionLabel({ width: 1080, height: 1920 }) // => "1080×1920"
 * ```
 *
 * @category utilities
 * @since 0.0.0
 */
export const resolutionLabel = (size: { readonly height: number; readonly width: number }): string =>
  `${size.width}×${size.height}`;

/**
 * Where the tile of one video is, in pixels from the top left corner of the gallery.
 *
 * **Example** (Find the lower edge)
 *
 * ```ts
 * import type { GalleryTile } from "./VideoGallery.model.js"
 * export const bottom = (tile: GalleryTile) => tile.top + tile.height
 * ```
 *
 * @category models
 * @since 0.0.0
 */
export interface GalleryTile {
  readonly column: number;
  readonly height: number;
  readonly left: number;
  readonly path: string;
  readonly top: number;
  readonly width: number;
}

/**
 * The places of all tiles. `tiles` is in the order of the videos. `columns` holds, for each column from left to right,
 * the indexes of its tiles from top to bottom.
 *
 * **Example** (Count the tiles)
 *
 * ```ts
 * import type { GalleryLayout } from "./VideoGallery.model.js"
 * export const count = (layout: GalleryLayout) => layout.tiles.length
 * ```
 *
 * @category models
 * @since 0.0.0
 */
export interface GalleryLayout {
  readonly columns: ReadonlyArray<ReadonlyArray<number>>;
  readonly height: number;
  readonly tiles: ReadonlyArray<GalleryTile>;
}

/** Space between two tiles in pixels. */
const gap = 4;
const maxColumns = 12;
const widestRatio = 16 / 9;
const tallestRatio = 9 / 16;
/** Many sizes, such as 854x480 and 1920x1072, are 16:9 only after rounding. Their bars would be too thin to see. */
const roundedRatio = 1.01;

/**
 * A tile limits extreme shapes, so such a video does not fill it.
 *
 * **Example** (An upright phone video)
 *
 * ```ts
 * import { leavesBars } from "./VideoGallery.model.js"
 * leavesBars({ width: 1080, height: 2400 }) // => true
 * ```
 *
 * @category utilities
 * @since 0.0.0
 */
export const leavesBars = (size: { readonly height: number; readonly width: number }): boolean =>
  !N.between(size.width / size.height, {
    maximum: widestRatio * roundedRatio,
    minimum: tallestRatio / roundedRatio,
  });

/** Extreme shapes are limited, so one strip can not fill the window. A file without a picture gets a wide tile. */
const ratioOf = (video: GalleryVideo): number =>
  video.facts?._tag === "Known"
    ? N.clamp(video.facts.width / video.facts.height, { maximum: widestRatio, minimum: tallestRatio })
    : widestRatio;

/** Column of each tile that is laid out already, or nothing when the videos are no longer in the same order. */
const keptColumns = (
  videos: ReadonlyArray<GalleryVideo>,
  previous: GalleryLayout
): MutableHashMap.MutableHashMap<string, number> | null => {
  const places = MutableHashMap.empty<string, number>();
  A.forEach(previous.tiles, (tile, index) => {
    MutableHashMap.set(places, tile.path, index);
  });
  const kept = MutableHashMap.empty<string, number>();
  let last = -1;
  for (const video of videos) {
    const place = O.getOrUndefined(MutableHashMap.get(places, video.path));
    if (place === undefined) continue;
    if (place < last) return null;
    last = place;
    const tile = previous.tiles[place];
    if (tile !== undefined) MutableHashMap.set(kept, video.path, tile.column);
  }
  return kept;
};

/** Of columns that are equally short it is the one where a line of text begins, so the videos follow the text. */
const shortestOf = (heights: ReadonlyArray<number>, rightToLeft: boolean): number => {
  const least = Math.min(...heights);
  return rightToLeft ? heights.lastIndexOf(least) : heights.indexOf(least);
};

/**
 * Lay the videos out in columns of equal width. Each video goes to the shortest column, so reading from the top to the
 * bottom follows the order of the videos.
 *
 * The first video is at the left, or at the right with `rightToLeft`.
 *
 * With the `previous` layout, tiles stay in their column when videos were added or removed. They are dealt anew when
 * the number of columns or the order changed.
 *
 * A video that was not measured yet has no tile, and the videos after it wait for it unless they had a tile before. So
 * no tile moves while a folder is measured. When the longest come first, all wait, because every length can change the
 * order.
 *
 * **Example** (An empty gallery)
 *
 * ```ts
 * import { layoutVideos } from "./VideoGallery.model.js"
 * layoutVideos({ previous: null, rightToLeft: false, sort: "newest", tileWidth: 200, videos: [], width: 900 }).height // => 0
 * ```
 *
 * @category utilities
 * @since 0.0.0
 */
export const layoutVideos = (options: {
  readonly previous: GalleryLayout | null;
  readonly rightToLeft: boolean;
  readonly sort: GallerySort;
  readonly tileWidth: number;
  readonly videos: ReadonlyArray<GalleryVideo>;
  readonly width: number;
}): GalleryLayout => {
  const { previous, rightToLeft, sort, videos, width } = options;
  const count = N.clamp(Math.floor((width + gap) / (options.tileWidth + gap)), { maximum: maxColumns, minimum: 1 });
  const kept = previous === null || previous.columns.length !== count ? null : keptColumns(videos, previous);
  // Whole pixels, because a fraction would show as a hairline between a picture and the edge of its tile.
  const leftOf = (column: number): number => Math.round((column * (width + gap)) / count);
  const heights = A.makeBy(count, () => 0);
  const columns = A.makeBy(count, (): Array<number> => []);
  const tiles: Array<GalleryTile> = [];
  let waiting = sort === "longest" && A.some(videos, (video) => video.facts === null);
  for (const video of videos) {
    const old = kept === null ? undefined : O.getOrUndefined(MutableHashMap.get(kept, video.path));
    if (video.facts === null) waiting = true;
    if (video.facts === null || (waiting && old === undefined)) continue;
    const column = old ?? shortestOf(heights, rightToLeft);
    const top = heights[column] ?? 0;
    const left = leftOf(column);
    const tileWidth = Math.max(leftOf(column + 1) - gap - left, 1);
    const height = Math.round(tileWidth / ratioOf(video));
    heights[column] = top + height + gap;
    columns[column]?.push(tiles.length);
    tiles.push({ column, height, left, path: video.path, top, width: tileWidth });
  }
  return { columns, height: Math.max(0, Math.max(...heights) - gap), tiles };
};

/**
 * Indexes of the tiles that touch a part of the gallery, in the order of the videos.
 *
 * **Example** (Nothing in an empty gallery)
 *
 * ```ts
 * import { tilesBetween } from "./VideoGallery.model.js"
 * tilesBetween({ columns: [[]], height: 0, tiles: [] }, { bottom: 100, top: 0 }) // => []
 * ```
 *
 * @category utilities
 * @since 0.0.0
 */
export const tilesBetween: {
  (part: { readonly bottom: number; readonly top: number }): (layout: GalleryLayout) => ReadonlyArray<number>;
  (layout: GalleryLayout, part: { readonly bottom: number; readonly top: number }): ReadonlyArray<number>;
} = dual(2, (layout: GalleryLayout, part: { readonly bottom: number; readonly top: number }): ReadonlyArray<number> => {
  const found: Array<number> = [];
  for (const column of layout.columns) {
    // Tiles of one column never overlap, so the first one inside is found by halving.
    let low = 0;
    let high = column.length;
    while (low < high) {
      const middle = Math.floor((low + high) / 2);
      const tile = layout.tiles[column[middle] ?? 0];
      if (tile !== undefined && tile.top + tile.height <= part.top) low = middle + 1;
      else high = middle;
    }
    for (const index of column.slice(low)) {
      if ((layout.tiles[index]?.top ?? 0) >= part.bottom) break;
      found.push(index);
    }
  }
  return A.sort(found, Order.Number);
});

/**
 * The ways in which the keyboard moves through a gallery.
 *
 * **Example** (Tell a key that moves)
 *
 * ```ts
 * import * as S from "effect/Schema"
 * import { GalleryMove } from "./VideoGallery.model.js"
 * S.is(GalleryMove)("ArrowDown") // => true
 * ```
 *
 * @category schemas
 * @since 0.0.0
 */
export const GalleryMove = LiteralKit([
  "ArrowDown",
  "ArrowLeft",
  "ArrowRight",
  "ArrowUp",
  "End",
  "Home",
  "PageDown",
  "PageUp",
]).pipe($I.annoteSchema("GalleryMove", { description: "A key that moves the focus in a gallery." }));
/**
 * Decoded move. See {@link GalleryMove} for the codec.
 *
 * @category models
 * @since 0.0.0
 */
export type GalleryMove = typeof GalleryMove.Type;

const middleOf = (tile: GalleryTile): number => tile.top + tile.height / 2;

/** The tile of a column whose middle is nearest to a height, or nothing in an empty column. */
const nearestIn = (layout: GalleryLayout, column: number, height: number): number | undefined => {
  let nearest: number | undefined;
  let distance = Number.POSITIVE_INFINITY;
  for (const index of layout.columns[column] ?? []) {
    const tile = layout.tiles[index];
    if (tile === undefined) continue;
    const away = Math.abs(middleOf(tile) - height);
    if (away >= distance) break;
    distance = away;
    nearest = index;
  }
  return nearest;
};

/**
 * Index of the tile that a key leads to. Up and down stay in the column, left and right go to the tile beside it, and a
 * page is `page` pixels high. At an edge it is the tile itself.
 *
 * **Example** (Stay on the only tile)
 *
 * ```ts
 * import { tileAfterMove } from "./VideoGallery.model.js"
 * const tiles = [{ column: 0, height: 9, left: 0, path: "/a.mp4", top: 0, width: 16 }]
 * tileAfterMove({ from: 0, layout: { columns: [[0]], height: 9, tiles }, move: "ArrowUp", page: 500 }) // => 0
 * ```
 *
 * @category utilities
 * @since 0.0.0
 */
export const tileAfterMove = (options: {
  readonly from: number;
  readonly layout: GalleryLayout;
  readonly move: GalleryMove;
  readonly page: number;
}): number => {
  const { from, layout, move, page } = options;
  const tile = layout.tiles[from];
  if (tile === undefined) return from;
  const column = layout.columns[tile.column] ?? [];
  const row = column.indexOf(from);
  /** A tile that is higher than the page would hold the focus, so a page is at least one tile. */
  const pageTo = (height: number, next: number | undefined): number | undefined => {
    const nearest = nearestIn(layout, tile.column, height);
    return nearest === from ? next : nearest;
  };
  const target = GalleryMove.match(move, {
    ArrowDown: () => column[row + 1],
    ArrowLeft: () => nearestIn(layout, tile.column - 1, middleOf(tile)),
    ArrowRight: () => nearestIn(layout, tile.column + 1, middleOf(tile)),
    ArrowUp: () => column[row - 1],
    End: () => layout.tiles.length - 1,
    Home: () => 0,
    PageDown: () => pageTo(middleOf(tile) + page, column[row + 1]),
    PageUp: () => pageTo(middleOf(tile) - page, column[row - 1]),
  });
  return target ?? from;
};
