import { dual } from "effect/Function";

type RemarkPlugin = unknown;

/**
 * Merge default Streamdown remark plugins with the desktop file-link rewriter.
 *
 * **Example** (Append the desktop plugin)
 *
 * ```ts
 * import { mergeDesktopRemarkPlugins } from "./ResponsePresentation.model.js"
 * const merged = mergeDesktopRemarkPlugins([1], [2], 3)
 * merged.length // => 3
 * ```
 *
 * @category utilities
 * @since 0.0.0
 */
export const mergeDesktopRemarkPlugins: {
  (
    defaults: readonly RemarkPlugin[],
    extra: readonly RemarkPlugin[] | undefined,
    desktopLinkPlugin: RemarkPlugin
  ): RemarkPlugin[];
  (
    extra: readonly RemarkPlugin[] | undefined,
    desktopLinkPlugin: RemarkPlugin
  ): (defaults: readonly RemarkPlugin[]) => RemarkPlugin[];
} = dual(
  3,
  (
    defaults: readonly RemarkPlugin[],
    extra: readonly RemarkPlugin[] | undefined,
    desktopLinkPlugin: RemarkPlugin
  ): RemarkPlugin[] => {
    const seed = extra === undefined ? defaults : extra;
    const next: RemarkPlugin[] = [];
    for (const plugin of seed) {
      next.push(plugin);
    }
    next.push(desktopLinkPlugin);
    return [...next];
  }
);
