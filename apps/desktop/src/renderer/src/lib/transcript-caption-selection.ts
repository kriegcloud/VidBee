import * as A from "effect/Array";
import { dual } from "effect/Function";
import * as HashSet from "effect/HashSet";
import * as O from "effect/Option";
import * as Result from "effect/Result";
import * as Str from "effect/String";
import type { TranscriptSegmentView } from "../store/TranscriptLibrary.model.js";

/**
 *
 * **Example** (Hold before entering selection)
 *
 * ```ts
 * import { CAPTION_SELECT_HOLD_MS } from "./transcript-caption-selection.js"
 * CAPTION_SELECT_HOLD_MS // => 200
 * ```
 *
 * @category utilities
 * @since 0.0.0
 */
export const CAPTION_SELECT_HOLD_MS = 200;
/**
 *
 * **Example** (Start a marquee after pointer movement)
 *
 * ```ts
 * import { CAPTION_SELECT_MOVE_PX } from "./transcript-caption-selection.js"
 * CAPTION_SELECT_MOVE_PX // => 4
 * ```
 *
 * @category utilities
 * @since 0.0.0
 */
export const CAPTION_SELECT_MOVE_PX = 4;

/**
 *
 * **Example** (Select one line)
 *
 * ```ts
 * import type { CaptionSelection } from "./transcript-caption-selection.js"
 * export const selection: CaptionSelection = { ids: ["a"] }
 * ```
 *
 * @category models
 * @since 0.0.0
 */
export interface CaptionSelection {
  ids: string[];
}

/**
 *
 * **Example** (Capture a caption row box)
 *
 * ```ts
 * import type { CaptionRect } from "./transcript-caption-selection.js"
 * export const box: CaptionRect = { bottom: 5, left: 0, right: 10, top: 0 }
 * ```
 *
 * @category models
 * @since 0.0.0
 */
export interface CaptionRect {
  bottom: number;
  left: number;
  right: number;
  top: number;
}

/**
 *
 * **Example** (Capture pointer corners)
 *
 * ```ts
 * import type { CaptionMarquee } from "./transcript-caption-selection.js"
 * export const marquee: CaptionMarquee = { x1: 0, y1: 0, x2: 10, y2: 5 }
 * ```
 *
 * @category models
 * @since 0.0.0
 */
export interface CaptionMarquee {
  x1: number;
  x2: number;
  y1: number;
  y2: number;
}

/**
 *
 * **Example** (Quote one caption)
 *
 * ```ts
 * import type { CaptionQuoteBlock } from "./transcript-caption-selection.js"
 * export const block: CaptionQuoteBlock = {startMs: 0, endMs: 1000, speaker: "A", speakerId: "a", text: "Hello"}
 * ```
 *
 * @category models
 * @since 0.0.0
 */
export interface CaptionQuoteBlock {
  endMs: number;
  speaker: string;
  speakerId: string | null;
  startMs: number;
  text: string;
}

/**
 *
 * **Example** (Share a quote without context)
 *
 * ```ts
 * import type { CaptionShareQuote } from "./transcript-caption-selection.js"
 * export const share: CaptionShareQuote = {startMs: 0, endMs: 1000, before: "", quote: "Hello", after: ""}
 * ```
 *
 * @category models
 * @since 0.0.0
 */
export interface CaptionShareQuote {
  after: string;
  before: string;
  endMs: number;
  quote: string;
  startMs: number;
}

/**
 * Axis-aligned box from two pointer corners.
 *
 * @param x1 First corner x.
 * @param y1 First corner y.
 * @param x2 Second corner x.
 * @param y2 Second corner y.
 *
 * **Example** (Normalize reversed pointer corners)
 *
 * ```ts
 * import { captionMarqueeRect } from "./transcript-caption-selection.js"
 * captionMarqueeRect(5, 4, 0, 0) // => { bottom: 4, left: 0, right: 5, top: 0 }
 * ```
 *
 * @category utilities
 * @since 0.0.0
 */
export const captionMarqueeRect: {
  (y1: number, x2: number, y2: number): (x1: number) => CaptionRect;
  (x1: number, y1: number, x2: number, y2: number): CaptionRect;
} = dual(
  4,
  (x1: number, y1: number, x2: number, y2: number): CaptionRect => ({
    bottom: Math.max(y1, y2),
    left: Math.min(x1, x2),
    right: Math.max(x1, x2),
    top: Math.min(y1, y2),
  })
);

/**
 * Overlay style for a Finder-style selection rectangle.
 *
 * @param marquee Pointer corners in overlay coordinates.
 *
 * **Example** (Size a point marquee)
 *
 * ```ts
 * import { captionMarqueeStyle } from "./transcript-caption-selection.js"
 * captionMarqueeStyle({ x1: 2, y1: 2, x2: 2, y2: 2 }).width // => 1
 * ```
 *
 * @category utilities
 * @since 0.0.0
 */
export const captionMarqueeStyle = (marquee: CaptionMarquee): CaptionRect & { height: number; width: number } => {
  const box = captionMarqueeRect(marquee.x1, marquee.y1, marquee.x2, marquee.y2);
  return {
    ...box,
    height: Math.max(1, box.bottom - box.top),
    width: Math.max(1, box.right - box.left),
  };
};

/**
 * True when two axis-aligned boxes overlap.
 *
 * @param left First box.
 * @param right Second box.
 *
 * **Example** (Compare overlapping boxes)
 *
 * ```ts
 * import { captionRectsOverlap } from "./transcript-caption-selection.js"
 * const box = { bottom: 1, left: 0, right: 2, top: 0 }
 * captionRectsOverlap(box, box) // => true
 * ```
 *
 * @category utilities
 * @since 0.0.0
 */
export const captionRectsOverlap: {
  (right: CaptionRect): (left: CaptionRect) => boolean;
  (left: CaptionRect, right: CaptionRect): boolean;
} = dual(
  2,
  (left: CaptionRect, right: CaptionRect): boolean =>
    left.left < right.right && left.right > right.left && left.top < right.bottom && left.bottom > right.top
);

/**
 * Segment ids whose rows intersect the marquee, in any order.
 *
 * @param rows Visible caption rows with client rects.
 * @param marquee Marquee in the same coordinate space as the rows.
 *
 * **Example** (No visible rows)
 *
 * ```ts
 * import { captionSegmentIdsInMarquee } from "./transcript-caption-selection.js"
 * captionSegmentIdsInMarquee([], { bottom: 1, left: 0, right: 2, top: 0 }) // => []
 * ```
 *
 * @category utilities
 * @since 0.0.0
 */
export const captionSegmentIdsInMarquee: {
  (marquee: CaptionRect): (rows: Array<{ id: string; rect: CaptionRect }>) => string[];
  (rows: Array<{ id: string; rect: CaptionRect }>, marquee: CaptionRect): string[];
} = dual(2, (rows: Array<{ id: string; rect: CaptionRect }>, marquee: CaptionRect): string[] =>
  A.filterMap(rows, (row) => (captionRectsOverlap(row.rect, marquee) ? Result.succeed(row.id) : Result.failVoid))
);

/**
 * Selected lines in document order, or null when nothing is selected.
 *
 * @param ids Hit segment ids, in any order.
 * @param segmentIds Segment ids in display order.
 *
 * **Example** (Sort hits by document order)
 *
 * ```ts
 * import { captionSelectionFromSegmentIds } from "./transcript-caption-selection.js"
 * captionSelectionFromSegmentIds(["two", "one"], ["one", "two"]) // => { ids: ["one", "two"] }
 * ```
 *
 * @category utilities
 * @since 0.0.0
 */
export const captionSelectionFromSegmentIds: {
  (segmentIds: string[]): (ids: string[]) => CaptionSelection | null;
  (ids: string[], segmentIds: string[]): CaptionSelection | null;
} = dual(2, (ids: string[], segmentIds: string[]): CaptionSelection | null => {
  const selected = HashSet.fromIterable(ids);
  const ordered = A.filter(segmentIds, (id) => HashSet.has(selected, id));
  return ordered.length > 0 ? { ids: ordered } : null;
});

/**
 * Keep the current selection and add newly hit lines.
 *
 * @param current Existing selection.
 * @param addedIds Newly hit segment ids.
 * @param segmentIds Segment ids in display order.
 *
 * **Example** (Add the first selection)
 *
 * ```ts
 * import { mergeCaptionSelection } from "./transcript-caption-selection.js"
 * mergeCaptionSelection(null, ["one"], ["one"]) // => { ids: ["one"] }
 * ```
 *
 * @category utilities
 * @since 0.0.0
 */
export const mergeCaptionSelection: {
  (addedIds: string[], segmentIds: string[]): (current: CaptionSelection | null) => CaptionSelection | null;
  (current: CaptionSelection | null, addedIds: string[], segmentIds: string[]): CaptionSelection | null;
} = dual(3, (current: CaptionSelection | null, addedIds: string[], segmentIds: string[]): CaptionSelection | null =>
  captionSelectionFromSegmentIds([...(current?.ids ?? []), ...addedIds], segmentIds)
);

/**
 * True when this caption line is in the selection.
 *
 * @param selection Current selected lines.
 * @param segmentId Line to test.
 *
 * **Example** (Check an unselected line)
 *
 * ```ts
 * import { isCaptionSegmentSelected } from "./transcript-caption-selection.js"
 * isCaptionSegmentSelected(null, "one") // => false
 * ```
 *
 * @category utilities
 * @since 0.0.0
 */
export const isCaptionSegmentSelected: {
  (segmentId: string): (selection: CaptionSelection | null) => boolean;
  (selection: CaptionSelection | null, segmentId: string): boolean;
} = dual(
  2,
  (selection: CaptionSelection | null, segmentId: string): boolean =>
    selection != null && A.contains(selection.ids, segmentId)
);

/**
 * Add or drop one caption line in the selection.
 *
 * @param current Existing selection.
 * @param segmentId Line to toggle.
 * @param segmentIds Segment ids in display order.
 *
 * **Example** (Remove the last selected line)
 *
 * ```ts
 * import { toggleCaptionSelection } from "./transcript-caption-selection.js"
 * toggleCaptionSelection({ ids: ["one"] }, "one", ["one"]) // => null
 * ```
 *
 * @category utilities
 * @since 0.0.0
 */
export const toggleCaptionSelection: {
  (segmentId: string, segmentIds: string[]): (current: CaptionSelection | null) => CaptionSelection | null;
  (current: CaptionSelection | null, segmentId: string, segmentIds: string[]): CaptionSelection | null;
} = dual(3, (current: CaptionSelection | null, segmentId: string, segmentIds: string[]): CaptionSelection | null => {
  if (isCaptionSegmentSelected(current, segmentId)) {
    return captionSelectionFromSegmentIds(
      A.filter(current?.ids ?? [], (id) => id !== segmentId),
      segmentIds
    );
  }
  return mergeCaptionSelection(current, [segmentId], segmentIds);
});

/**
 * Build quote blocks for the share card and copy text.
 *
 * Consecutive lines from the same speaker stay in one block.
 *
 * @param segments Caption lines in display order.
 * @param selection Selected lines.
 * @param resolveSpeaker Speaker label for a speaker id.
 *
 * **Example** (Build a quote with no visible captions)
 *
 * ```ts
 * import { buildCaptionQuoteBlocks } from "./transcript-caption-selection.js"
 * buildCaptionQuoteBlocks([], { ids: ["one"] }, () => "Speaker") // => []
 * ```
 *
 * @category utilities
 * @since 0.0.0
 */
export const buildCaptionQuoteBlocks: {
  (
    selection: CaptionSelection,
    resolveSpeaker: (speakerId: string | null) => string
  ): (segments: TranscriptSegmentView[]) => CaptionQuoteBlock[];
  (
    segments: TranscriptSegmentView[],
    selection: CaptionSelection,
    resolveSpeaker: (speakerId: string | null) => string
  ): CaptionQuoteBlock[];
} = dual(
  3,
  (
    segments: TranscriptSegmentView[],
    selection: CaptionSelection,
    resolveSpeaker: (speakerId: string | null) => string
  ): CaptionQuoteBlock[] => {
    const blocks = A.empty<CaptionQuoteBlock>();
    for (const segment of segments) {
      if (!isCaptionSegmentSelected(selection, segment.id)) {
        continue;
      }
      const text = Str.trim(segment.text);
      if (text === "") {
        continue;
      }
      const previous = O.getOrUndefined(A.last(blocks));
      if (previous !== undefined && previous.speakerId === segment.speakerId) {
        previous.endMs = segment.endMs;
        previous.text = `${previous.text}\n${text}`;
        continue;
      }
      blocks[blocks.length] = {
        endMs: segment.endMs,
        speaker: resolveSpeaker(segment.speakerId),
        speakerId: segment.speakerId,
        startMs: segment.startMs,
        text,
      };
    }
    return blocks;
  }
);

/**
 * Quote plus neighboring lines for the cinematic share card.
 *
 * @param segments Caption lines in display order.
 * @param selection Selected lines.
 *
 * **Example** (Share an empty selection)
 *
 * ```ts
 * import { buildCaptionShareQuote } from "./transcript-caption-selection.js"
 * buildCaptionShareQuote([], { ids: [] }) // => null
 * ```
 *
 * @category utilities
 * @since 0.0.0
 */
export const buildCaptionShareQuote: {
  (selection: CaptionSelection): (segments: TranscriptSegmentView[]) => CaptionShareQuote | null;
  (segments: TranscriptSegmentView[], selection: CaptionSelection): CaptionShareQuote | null;
} = dual(2, (segments: TranscriptSegmentView[], selection: CaptionSelection): CaptionShareQuote | null => {
  const selected = A.filter(segments, (segment) => isCaptionSegmentSelected(selection, segment.id));
  if (selected.length === 0) {
    return null;
  }
  const firstIndex = O.getOrElse(
    A.findFirstIndex(segments, (segment) => segment.id === selected[0]?.id),
    () => -1
  );
  const lastSelected = O.getOrUndefined(A.last(selected));
  const lastIndex =
    lastSelected === undefined
      ? -1
      : O.getOrElse(
          A.findLastIndex(segments, (segment) => segment.id === lastSelected.id),
          () => -1
        );
  const lines = A.map(selected, (segment) => Str.trim(segment.text));
  const quote = A.join(
    A.filter(lines, (line) => line !== ""),
    "\n"
  );
  if (quote === "") {
    return null;
  }
  return {
    after: lastIndex >= 0 ? Str.trim(segments[lastIndex + 1]?.text ?? "") : "",
    before: firstIndex > 0 ? Str.trim(segments[firstIndex - 1]?.text ?? "") : "",
    endMs: lastSelected?.endMs ?? selected[0]?.endMs ?? 0,
    quote,
    startMs: selected[0]?.startMs ?? 0,
  };
});

/**
 * Plain-text form of selected caption quotes.
 *
 * @param blocks Quote blocks from the current selection.
 *
 * **Example** (Format an empty quote)
 *
 * ```ts
 * import { formatCaptionQuoteText } from "./transcript-caption-selection.js"
 * formatCaptionQuoteText([], (seconds) => String(seconds)) // => ""
 * ```
 *
 * @category utilities
 * @since 0.0.0
 */
export const formatCaptionQuoteText: {
  (formatClock: (seconds: number) => string): (blocks: CaptionQuoteBlock[]) => string;
  (blocks: CaptionQuoteBlock[], formatClock: (seconds: number) => string): string;
} = dual(2, (blocks: CaptionQuoteBlock[], formatClock: (seconds: number) => string): string =>
  A.join(
    A.map(blocks, (block) => `${block.speaker}  ${formatClock(block.startMs / 1000)}\n${block.text}`),
    "\n\n"
  )
);
