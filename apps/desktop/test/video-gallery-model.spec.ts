import { describe, expect, it } from "@effect/vitest";
import * as A from "effect/Array";
import * as O from "effect/Option";
import {
  filterVideos,
  layoutVideos,
  leavesBars,
  parseGallerySettings,
  printGallerySettings,
  resolutionLabel,
  sortVideos,
  tileAfterMove,
  tilesBetween,
} from "../src/renderer/src/lib/VideoGallery.model.js";
import type { GalleryLayout, GallerySort, GalleryVideo } from "../src/renderer/src/lib/VideoGallery.model.js";
import type { LocalVideoFacts } from "../src/shared/LocalVideos.model.js";

const known = (width: number, height: number, durationMs: number | null = 1000) =>
  ({
    _tag: "Known",
    audioCodec: null,
    durationMs,
    height,
    path: "",
    videoCodec: "h264",
    width,
  }) satisfies LocalVideoFacts;
const upright = known(1080, 1920);
const wide = known(1920, 1080);
const square = known(1000, 1000);
const unreadable = { _tag: "Unreadable", path: "" } satisfies LocalVideoFacts;

const video = (name: string, overrides: Partial<GalleryVideo> = {}): GalleryVideo => ({
  facts: square,
  folder: "/clips",
  library: null,
  mtimeMs: 0,
  name,
  path: `/clips/${name}`,
  size: 1,
  ...overrides,
});
const names = (videos: ReadonlyArray<GalleryVideo>): ReadonlyArray<string> => A.map(videos, (item) => item.name);

const layout = (
  videos: ReadonlyArray<GalleryVideo>,
  options: {
    readonly previous?: GalleryLayout | null;
    readonly rightToLeft?: boolean;
    readonly sort?: GallerySort;
    readonly tileWidth?: number;
    readonly width?: number;
  } = {}
): GalleryLayout =>
  layoutVideos({
    previous: null,
    rightToLeft: false,
    sort: "newest",
    tileWidth: 100,
    videos,
    width: 308,
    ...options,
  });
const columnOf = (places: GalleryLayout, path: string): number | undefined =>
  A.findFirst(places.tiles, (tile) => tile.path === path).pipe(O.getOrUndefined)?.column;

/** Varied but fixed shapes, so a failure repeats. */
const manyVideos = (count: number): ReadonlyArray<GalleryVideo> =>
  A.makeBy(count, (index) =>
    video(`${index}.mp4`, { facts: [upright, wide, square, known(1080, 1440), unreadable][(index * 7) % 5] ?? square })
  );

describe("the order of the videos", () => {
  it("sorts by time, size and length", () => {
    const videos = [
      video("b", { facts: known(1, 1, 5000), mtimeMs: 1, size: 30 }),
      video("a", { facts: known(1, 1, 9000), mtimeMs: 3, size: 10 }),
      video("c", { facts: known(1, 1, 7000), mtimeMs: 2, size: 20 }),
    ];
    expect(names(sortVideos(videos, "newest"))).toEqual(["a", "c", "b"]);
    expect(names(sortVideos(videos, "oldest"))).toEqual(["b", "c", "a"]);
    expect(names(sortVideos(videos, "largest"))).toEqual(["b", "c", "a"]);
    expect(names(sortVideos(videos, "longest"))).toEqual(["a", "c", "b"]);
  });

  it("reads numbers in names as numbers and ignores case", () => {
    const videos = [video("clip 10"), video("Clip 9"), video("clip 2"), video("alpha")];
    expect(names(sortVideos(videos, "name"))).toEqual(["alpha", "clip 2", "Clip 9", "clip 10"]);
  });

  it("puts videos of unknown length last", () => {
    const videos = [
      video("not measured", { facts: null }),
      video("no length", { facts: known(1, 1, null) }),
      video("broken", { facts: unreadable }),
      video("empty", { facts: known(1, 1, 0) }),
      video("long", { facts: known(1, 1, 8000) }),
    ];
    expect(names(sortVideos(videos, "longest"))).toEqual(["long", "empty", "broken", "no length", "not measured"]);
  });

  it("orders equal videos by name, then by path, in every order", () => {
    const videos = [
      video("b", { path: "/x/b" }),
      video("a", { path: "/z/a" }),
      video("a", { path: "/y/a" }),
      video("c", { path: "/w/c" }),
    ];
    for (const sort of ["newest", "oldest", "name", "longest", "largest"] as const) {
      expect(A.map(sortVideos(videos, sort), (item) => item.path)).toEqual(["/y/a", "/z/a", "/x/b", "/w/c"]);
    }
  });
});

describe("the filter", () => {
  const videos = [video("Café Berlin.mp4"), video("cafe paris.mp4"), video("Straße.mp4")];

  it("ignores case, accents and spaces around the text", () => {
    expect(names(filterVideos(videos, "  CAFE "))).toEqual(["Café Berlin.mp4", "cafe paris.mp4"]);
    expect(names(filterVideos(videos, "café"))).toEqual(["Café Berlin.mp4", "cafe paris.mp4"]);
    expect(names(filterVideos(videos, "berlin.mp"))).toEqual(["Café Berlin.mp4"]);
  });

  it("finds accents that were stored as separate characters", () => {
    expect(names(filterVideos([video("Cafe\u0301")], "caf\u00e9"))).toEqual(["Cafe\u0301"]);
  });

  it("keeps everything without text and nothing without a match", () => {
    expect(filterVideos(videos, "   ")).toBe(videos);
    expect(filterVideos(videos, "zebra")).toEqual([]);
  });
});

describe("labels", () => {
  it("writes the resolution", () => {
    expect(resolutionLabel(upright)).toBe("1080×1920");
  });
});

describe("the settings", () => {
  it("come back as they were stored", () => {
    const settings = { sort: "longest", tileWidth: 240 } as const;
    expect(parseGallerySettings(printGallerySettings(settings))).toEqual(settings);
  });

  it("fall back to the newest first when the stored text is no use", () => {
    for (const text of [null, "", "{", "7", '{"sort":"random","tileWidth":200}', '{"sort":"name","tileWidth":9000}']) {
      expect(parseGallerySettings(text)).toEqual({ sort: "newest", tileWidth: 200 });
    }
  });
});

describe("the layout", () => {
  it("fits as many columns as the wanted width allows, from 1 to 12", () => {
    const columns = (width: number, tileWidth: number): number => layout([], { tileWidth, width }).columns.length;
    expect(columns(307, 100)).toBe(2);
    expect(columns(308, 100)).toBe(3);
    expect(columns(50, 100)).toBe(1);
    expect(columns(5000, 100)).toBe(12);
  });

  it("uses the shape of the video within 9:16 and 16:9", () => {
    const heights = A.map(
      [upright, wide, square, known(100, 1000), known(1000, 100), unreadable],
      (facts) => layout([video("a", { facts })], { width: 160 }).tiles[0]?.height
    );
    expect(heights).toEqual([284, 90, 160, 284, 90, 90]);
  });

  it("knows the videos that leave bars in such a tile", () => {
    const wider = { height: 1080, width: 1960 };
    const taller = { height: 1960, width: 1080 };
    expect(A.map([wide, upright, square, wider, taller], leavesBars)).toEqual([false, false, false, true, true]);
  });

  it("does not count the rounding of a size as a bar", () => {
    const rounded = [
      { height: 480, width: 854 },
      { height: 768, width: 1366 },
      { height: 1072, width: 1920 },
      { height: 854, width: 480 },
    ];
    expect(A.map(rounded, leavesBars)).toEqual([false, false, false, false]);
  });

  it("puts each video in the shortest column, the first one on a tie", () => {
    const places = layout([
      video("a", { facts: upright }),
      video("b", { facts: wide }),
      video("c"),
      video("d"),
      video("e"),
    ]);
    expect(A.map(places.tiles, (tile) => tile.column)).toEqual([0, 1, 2, 1, 2]);
    expect(places.columns).toEqual([[0], [1, 3], [2, 4]]);
    expect(places.tiles[3]).toEqual({ column: 1, height: 100, left: 104, path: "/clips/d", top: 60, width: 100 });
    expect(places.height).toBe(204);
  });

  it("is the mirror image when the text runs from right to left", () => {
    const videos = manyVideos(50);
    const places = layout(videos, { rightToLeft: true });
    expect(places.tiles[0]?.left).toBe(208);
    expect(A.map(places.tiles, (tile) => ({ ...tile, column: 2 - tile.column, left: 208 - tile.left }))).toEqual(
      layout(videos).tiles
    );
  });

  it("keeps the normal tile width when there are fewer videos than columns", () => {
    const places = layout([video("a"), video("b")], { width: 1036 });
    expect(places.columns.length).toBe(10);
    expect(A.map(places.tiles, (tile) => [tile.left, tile.width])).toEqual([
      [0, 100],
      [104, 100],
    ]);
  });

  it("fills the width with whole pixels and equal gaps", () => {
    for (const width of [500, 631, 777, 1003]) {
      const places = layout(manyVideos(40), { width });
      const firsts = A.map(places.columns, (column) => places.tiles[column[0] ?? 0]);
      for (const tile of places.tiles) {
        expect(A.every([tile.left, tile.top, tile.width, tile.height], Number.isInteger)).toBe(true);
      }
      A.forEach(firsts, (tile, column) => {
        const next = firsts[column + 1];
        const right = (tile?.left ?? 0) + (tile?.width ?? 0);
        expect(right).toBe(next === undefined ? width : next.left - 4);
      });
    }
  });

  it("never lets two tiles overlap and reads from the top to the bottom", () => {
    const places = layout(manyVideos(500), { width: 900 });
    for (const column of places.columns) {
      A.forEach(column.slice(1), (index, row) => {
        const above = places.tiles[column[row] ?? 0];
        expect(places.tiles[index]?.top).toBe((above?.top ?? 0) + (above?.height ?? 0) + 4);
      });
    }
    const tops = A.map(places.tiles, (tile) => tile.top);
    expect(tops).toEqual([...tops].sort((left, right) => left - right));
  });

  it("has no tiles and no height without videos", () => {
    expect(layout([])).toEqual({ columns: [[], [], []], height: 0, tiles: [] });
  });
});

describe("tiles that stay in their column", () => {
  const videos = manyVideos(60);
  const before = layout(videos);

  it("when videos are removed", () => {
    const left = A.filter(videos, (_, index) => index % 4 !== 1);
    const after = layout(left, { previous: before });
    expect(after.tiles.length).toBe(45);
    for (const tile of after.tiles) expect(tile.column).toBe(columnOf(before, tile.path));
  });

  it("when videos are added at the end", () => {
    const after = layout([...videos, video("new")], { previous: before });
    expect(after.tiles.slice(0, 60)).toEqual(before.tiles);
    const heights = A.map(before.columns, (column) => {
      const last = before.tiles[column.at(-1) ?? 0];
      return (last?.top ?? 0) + (last?.height ?? 0);
    });
    expect(columnOf(after, "/clips/new")).toBe(heights.indexOf(Math.min(...heights)));
  });

  it("when a newer video comes before them", () => {
    const after = layout([video("new"), ...videos], { previous: before });
    for (const tile of before.tiles) expect(columnOf(after, tile.path)).toBe(tile.column);
  });

  it("when the window grows without room for one more column", () => {
    const after = layout(videos, { previous: before, width: 340 });
    expect(A.map(after.tiles, (tile) => tile.column)).toEqual(A.map(before.tiles, (tile) => tile.column));
  });

  it("but are dealt anew when the order or the number of columns changes", () => {
    const reversed = A.reverse(videos);
    expect(layout(reversed, { previous: before })).toEqual(layout(reversed));
    expect(layout(videos, { previous: before, width: 500 })).toEqual(layout(videos, { width: 500 }));
  });
});

describe("a folder that is still measured", () => {
  const measured = manyVideos(9);
  const until = (count: number): ReadonlyArray<GalleryVideo> =>
    A.map(measured, (item, index) => (index < count ? item : { ...item, facts: null }));

  it("shows the videos up to the first one that is not measured, and they never move", () => {
    const gap = A.map(measured, (item, index) => (index === 3 ? { ...item, facts: null } : item));
    expect(layout(gap).tiles.length).toBe(3);
    const complete = layout(measured);
    let previous: GalleryLayout | null = null;
    for (const count of [2, 5, 9]) {
      previous = layout(until(count), { previous });
      expect(previous.tiles).toEqual(complete.tiles.slice(0, count));
    }
  });

  it("waits for all of them when the longest come first", () => {
    expect(layout(until(8), { sort: "longest" }).tiles).toEqual([]);
    expect(layout(until(9), { sort: "longest" }).tiles.length).toBe(9);
  });

  it("keeps showing what was shown when a new file appears", () => {
    const before = layout(measured);
    const withNew = [video("new", { facts: null }), ...measured];
    expect(layout(withNew, { previous: before }).tiles).toEqual(before.tiles);
    const longest = layout(measured, { sort: "longest" });
    expect(layout(withNew, { previous: longest, sort: "longest" }).tiles.length).toBe(9);
  });
});

describe("the tiles in view", () => {
  it("are the same as those of a full search, also after removals", () => {
    const videos = manyVideos(300);
    const dealt = layout(videos, { width: 700 });
    const thinned = layout(
      A.filter(videos, (_, index) => index % 3 !== 0),
      { previous: dealt, width: 700 }
    );
    for (const places of [dealt, thinned]) {
      for (let top = -400; top < places.height + 400; top += 137) {
        const part = { bottom: top + 500, top };
        const expected = A.flatMap(places.tiles, (tile, index) =>
          tile.top < part.bottom && tile.top + tile.height > part.top ? [index] : []
        );
        expect(tilesBetween(places, part)).toEqual(expected);
      }
    }
  });
});

describe("the keyboard", () => {
  // Three columns of 100 pixels: a is high, b and c are low.
  const places = layout([
    video("a", { facts: upright }),
    video("b", { facts: wide }),
    video("c", { facts: wide }),
    video("d", { facts: wide }),
    video("e", { facts: wide }),
    video("f", { facts: wide }),
  ]);
  const go = (from: number, move: Parameters<typeof tileAfterMove>[0]["move"], page = 60): number =>
    tileAfterMove({ from, layout: places, move, page });

  it("moves up and down within the column and stops at its ends", () => {
    expect(places.columns).toEqual([[0], [1, 3, 5], [2, 4]]);
    expect(go(1, "ArrowDown")).toBe(3);
    expect(go(3, "ArrowUp")).toBe(1);
    expect(go(1, "ArrowUp")).toBe(1);
    expect(go(5, "ArrowDown")).toBe(5);
  });

  it("moves to the tile beside it whose middle is nearest", () => {
    // The middle of a is at 89, the middles of its neighbours are at 28, 88 and 148.
    expect(go(0, "ArrowRight")).toBe(3);
    expect(go(3, "ArrowRight")).toBe(4);
    expect(go(5, "ArrowRight")).toBe(4);
    expect(go(5, "ArrowLeft")).toBe(0);
    expect(go(0, "ArrowLeft")).toBe(0);
    expect(go(4, "ArrowRight")).toBe(4);
  });

  it("moves by a page and to both ends", () => {
    expect(go(1, "PageDown", 120)).toBe(5);
    expect(go(5, "PageUp", 120)).toBe(1);
    expect(go(1, "PageDown", 5)).toBe(3);
    expect(go(1, "PageUp", 5)).toBe(1);
    expect(go(3, "Home")).toBe(0);
    expect(go(1, "End")).toBe(5);
  });

  it("stays when the column beside it is empty", () => {
    const one = layout([video("a")]);
    expect(tileAfterMove({ from: 0, layout: one, move: "ArrowRight", page: 100 })).toBe(0);
  });
});
