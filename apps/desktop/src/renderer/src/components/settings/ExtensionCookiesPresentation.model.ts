import * as Arr from "effect/Array";
import { dual } from "effect/Function";
import type { ExtensionCookieConnection, ExtensionCookieSource } from "../../../../shared/extension-cookies.js";

/**
 * Reorder extension cookie sources immutably.
 *
 * **Example** (Move second item up)
 *
 * ```ts
 * import { moveExtensionCookieSource } from "./ExtensionCookiesPresentation.model.js"
 * moveExtensionCookieSource(["a", "b", "c"], 1, 0) // => ["b", "a", "c"]
 * ```
 *
 * @category utilities
 * @since 0.0.0
 */
export const moveExtensionCookieSource: {
  (sources: readonly string[], index: number, destination: number): readonly string[] | null;
  (index: number, destination: number): (sources: readonly string[]) => readonly string[] | null;
} = dual(3, (sources: readonly string[], index: number, destination: number): readonly string[] | null => {
  const copy = [...sources];
  const [source] = copy.splice(index, 1);
  if (source === undefined) return null;
  copy.splice(destination, 0, source);
  return copy;
});

const sameLegacy = (left?: boolean, right?: boolean): boolean => Boolean(left) === Boolean(right);

/**
 * Whether another source shares browser/variant/legacy with this one.
 *
 * **Example** (Duplicate Chromium profile)
 *
 * ```ts
 * import { isDuplicateExtensionCookieSource } from "./ExtensionCookiesPresentation.model.js"
 * isDuplicateExtensionCookieSource(
 *   { id: "a", browser: "chromium", variant: "store", legacy: false, connected: false, sites: [] },
 *   [{ id: "b", browser: "chromium", variant: "store", legacy: false, connected: false, sites: [] }]
 * ) // => true
 * ```
 *
 * @category utilities
 * @since 0.0.0
 */
export const isDuplicateExtensionCookieSource: {
  (source: ExtensionCookieSource, sources: readonly ExtensionCookieSource[]): boolean;
  (sources: readonly ExtensionCookieSource[]): (source: ExtensionCookieSource) => boolean;
} = dual(2, (source: ExtensionCookieSource, sources: readonly ExtensionCookieSource[]): boolean => {
  for (const item of sources) {
    if (
      item.id !== source.id &&
      item.browser === source.browser &&
      item.variant === source.variant &&
      sameLegacy(item.legacy, source.legacy)
    ) {
      return true;
    }
  }
  return false;
});

/**
 * Ordered ids after a profile move, when the main process accepts the new order.
 *
 * **Example** (Survive empty splice)
 *
 * ```ts
 * import { nextExtensionSourceOrder } from "./ExtensionCookiesPresentation.model.js"
 * void nextExtensionSourceOrder
 * ```
 *
 * @category utilities
 * @since 0.0.0
 */
export const nextExtensionSourceOrder: {
  (snapshot: ExtensionCookieConnection, index: number, destination: number): readonly string[] | null;
  (index: number, destination: number): (snapshot: ExtensionCookieConnection) => readonly string[] | null;
} = dual(3, (snapshot: ExtensionCookieConnection, index: number, destination: number): readonly string[] | null => {
  const sources = [...(snapshot.sources ?? [])];
  const [source] = sources.splice(index, 1);
  const hasSource = Boolean(source);
  if (source === undefined || !hasSource) return null;
  sources.splice(destination, 0, source);
  return Arr.map(sources, (item) => item.id);
});
