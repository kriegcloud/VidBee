import * as Arr from "effect/Array";
import * as Order from "effect/Order";
import * as Str from "effect/String";
import { bandForRect, blockBand, buildShareImageLayout, gapCenters, tableRowBand } from "./ShareImageLayout.model.js";
import type { ShareImageLayout } from "../../../shared/types/share-card.js";
import type { LayoutBand } from "./ShareImageLayout.model.js";

export { gapCenters };

/** Measure safe page breaks from actual text lines and indivisible visual elements. */
export const measureShareImageLayout = (root: HTMLElement): ShareImageLayout => {
  const box = root.getBoundingClientRect();
  const footer = root.querySelector("footer");
  const footerTop =
    footer !== null
      ? (footer.previousElementSibling?.getBoundingClientRect().bottom ?? footer.getBoundingClientRect().top) - box.top
      : undefined;
  const lines: LayoutBand[] = [];
  const blocks: LayoutBand[] = [];
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  for (let node = walker.nextNode(); node !== null; node = walker.nextNode()) {
    const text = node.textContent;
    if (text === null || Str.trim(text).length === 0) continue;
    const parent = node.parentElement;
    if (parent !== null && parent.closest('[aria-hidden="true"]') !== null) continue;
    const range = document.createRange();
    range.selectNodeContents(node);
    for (const rect of range.getClientRects()) {
      if (rect.width > 0 && rect.height > 0) lines.push(bandForRect(rect, box.top, box.height));
    }
  }
  for (const element of root.querySelectorAll("header, footer, img, svg, canvas, video, tr, hr")) {
    if (element.closest('[aria-hidden="true"]') !== null) continue;
    const rect = element.getBoundingClientRect();
    if (rect.width > 0 && rect.height > 0) {
      lines.push(element.tagName === "TR" ? tableRowBand(rect, box.top) : bandForRect(rect, box.top, box.height));
    }
  }
  for (const heading of root.querySelectorAll("h1, h2, h3, h4, h5, h6")) {
    const rect = heading.getBoundingClientRect();
    const sorted = Arr.sort(
      Arr.filter(lines, (line) => line.top >= rect.bottom - box.top),
      Order.mapInput(Order.Number, (line: LayoutBand) => line.top)
    );
    const nextLine = sorted[0];
    if (nextLine !== undefined) {
      lines.push({ top: bandForRect(rect, box.top, box.height).top, bottom: nextLine.bottom });
    }
  }
  for (const element of root.querySelectorAll("p, li, pre, pre code > span, blockquote, table, figure")) {
    const rect = element.getBoundingClientRect();
    if (rect.height > 0 && rect.height < box.width * 2) blocks.push(blockBand(rect, box.top));
  }
  return buildShareImageLayout({
    width: box.width,
    height: box.height,
    footerTop,
    lines,
    blocks,
  });
};
