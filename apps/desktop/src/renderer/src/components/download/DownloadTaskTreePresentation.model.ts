import { dual } from "effect/Function";

/**
 * Indentation offset in pixels per tree depth level.
 *
 * **Example** (Depth step size)
 *
 * ```ts
 * import { downloadTaskTreeDepthIndentPx } from "./DownloadTaskTreePresentation.model.js"
 * downloadTaskTreeDepthIndentPx // => 24
 * ```
 *
 * @category models
 * @since 0.0.0
 */
export const downloadTaskTreeDepthIndentPx = 24 as const;

const downloadTaskTreeShowsRecordBody = (
  matchingIds: ReadonlySet<string>,
  contextIds: ReadonlySet<string> | undefined,
  downloadId: string
): boolean => matchingIds.has(downloadId) || (contextIds?.has(downloadId) ?? false);

/**
 * Whether a task-tree row should render the full download item.
 *
 * **Example** (Match visible id)
 *
 * ```ts
 * import { downloadTaskTreeShowsRecord } from "./DownloadTaskTreePresentation.model.js"
 * void downloadTaskTreeShowsRecord
 * ```
 *
 * @category utilities
 * @since 0.0.0
 */
export const downloadTaskTreeShowsRecord: {
  (matchingIds: ReadonlySet<string>, contextIds: ReadonlySet<string> | undefined, downloadId: string): boolean;
  (contextIds: ReadonlySet<string> | undefined, downloadId: string): (matchingIds: ReadonlySet<string>) => boolean;
} = dual(3, downloadTaskTreeShowsRecordBody);

/**
 * Row wrapper class and style for a given tree depth.
 *
 * **Example** (Nested depth)
 *
 * ```ts
 * import { downloadTaskTreeDepthPresentation } from "./DownloadTaskTreePresentation.model.js"
 * downloadTaskTreeDepthPresentation(1).style?.marginInlineStart // => 24
 * ```
 *
 * @category utilities
 * @since 0.0.0
 */
export const downloadTaskTreeDepthPresentation = (
  depth: number
): { readonly className?: string; readonly style?: { readonly marginInlineStart: number } } => {
  if (!(depth > 0)) return {};
  return {
    className: "border-border/60 border-s",
    style: { marginInlineStart: depth * downloadTaskTreeDepthIndentPx },
  };
};

/**
 * Whether row selection callbacks apply to this download id.
 *
 * **Example** (Selectable id)
 *
 * ```ts
 * import { downloadTaskTreeSelectionEnabled } from "./DownloadTaskTreePresentation.model.js"
 * void downloadTaskTreeSelectionEnabled
 * ```
 *
 * @category utilities
 * @since 0.0.0
 */
export const downloadTaskTreeSelectionEnabled: {
  (matchingIds: ReadonlySet<string>, downloadId: string): boolean;
  (downloadId: string): (matchingIds: ReadonlySet<string>) => boolean;
} = dual(2, (matchingIds: ReadonlySet<string>, downloadId: string): boolean => matchingIds.has(downloadId));
