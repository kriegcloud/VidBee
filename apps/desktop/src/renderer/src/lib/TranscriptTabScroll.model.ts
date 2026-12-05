import * as A from "effect/Array";
import { dual } from "effect/Function";
import * as O from "effect/Option";
/** Find the tab chip whose `data-tab-id` matches `activeId`.
 *
 * @param list Tab list element.
 * @param activeId Selected tab id.
 *
 * **Example** (Transcript tab scroll)
 * ```ts
 * import { findTranscriptTab } from "./TranscriptTabScroll.model.js"
 * export const value = findTranscriptTab
 * ```
 * @category utilities
 * @since 0.0.0
 */
export const findTranscriptTab: {
  (activeId: string): (list: HTMLElement) => HTMLElement | null;
  (list: HTMLElement, activeId: string): HTMLElement | null;
} = dual(2, (list: HTMLElement, activeId: string): HTMLElement | null =>
  O.getOrNull(
    A.findFirst(
      Array.from(list.querySelectorAll<HTMLElement>("[data-tab-id]")),
      (tab) => tab.getAttribute("data-tab-id") === activeId
    )
  )
);

/** Horizontal delta that brings `child` fully inside `viewport`, or 0 when visible.
 *
 * @param viewport Scroll container.
 * @param child Tab chip to reveal.
 * @param padding Extra inset kept on each side.
 *
 * **Example** (Transcript tab scroll)
 * ```ts
 * import { transcriptTabScrollDeltaX } from "./TranscriptTabScroll.model.js"
 * export const value = transcriptTabScrollDeltaX
 * ```
 * @category utilities
 * @since 0.0.0
 */
export const transcriptTabScrollDeltaX: {
  (
    child: Pick<HTMLElement, "getBoundingClientRect">,
    padding: number | undefined
  ): (viewport: Pick<HTMLElement, "getBoundingClientRect" | "scrollLeft">) => number;
  (
    viewport: Pick<HTMLElement, "getBoundingClientRect" | "scrollLeft">,
    child: Pick<HTMLElement, "getBoundingClientRect">,
    padding: number | undefined
  ): number;
} = dual(
  3,
  (
    viewport: Pick<HTMLElement, "getBoundingClientRect" | "scrollLeft">,
    child: Pick<HTMLElement, "getBoundingClientRect">,
    padding = 8
  ): number => {
    const view = viewport.getBoundingClientRect();
    if (view.width <= 0) {
      return 0;
    }
    const node = child.getBoundingClientRect();
    const leftBound = view.left + padding;
    const rightBound = view.right - padding;
    if (rightBound <= leftBound) {
      return 0;
    }
    if (node.left < leftBound) {
      return node.left - leftBound;
    }
    if (node.right > rightBound) {
      return node.right - rightBound;
    }
    return 0;
  }
);

/** Scroll a tab chip into the horizontal viewport. No-ops when it is already visible.
 *
 * @param viewport Tab strip scroll container.
 * @param child Active tab chip.
 * @param behavior Instant on restore; smooth when the user changes tabs.
 *
 * **Example** (Transcript tab scroll)
 * ```ts
 * import { scrollTranscriptTabIntoView } from "./TranscriptTabScroll.model.js"
 * export const value = scrollTranscriptTabIntoView
 * ```
 * @category utilities
 * @since 0.0.0
 */
export const scrollTranscriptTabIntoView: {
  (child: HTMLElement, behavior: ScrollBehavior | undefined): (viewport: HTMLElement) => void;
  (viewport: HTMLElement, child: HTMLElement, behavior: ScrollBehavior | undefined): void;
} = dual(3, (viewport: HTMLElement, child: HTMLElement, behavior: ScrollBehavior = "auto"): void => {
  const delta = transcriptTabScrollDeltaX(viewport, child, undefined);
  if (delta === 0) {
    return;
  }
  const left = viewport.scrollLeft + delta;
  if (typeof viewport.scrollTo === "function") {
    viewport.scrollTo({ behavior, left });
    return;
  }
  viewport.scrollLeft = left;
});
