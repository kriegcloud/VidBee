import * as Arr from "effect/Array";
import * as Effect from "effect/Effect";
import { dual } from "effect/Function";
import { canRetryDownload } from "./DownloadPresentation.model";

type DownloadRecordShape = {
  readonly id: string;
  readonly url?: string | null;
  readonly status?: string;
};

/**
 * Predicate supplied by the legacy facade (uses platform resolution).
 *
 * **Example** (Remote https URL)
 *
 * @category models
 * @since 0.0.0
 */
export type SelectionRemoteUrl = (url: string | null | undefined) => url is string;

/**
 * Remote source URLs from a multi-select, stable and deduplicated.
 *
 * **Example** (Dedupe two rows)
 *
 * ```ts
 * import { selectionContextRemoteLinks } from "./DownloadSelectionContextMenuPresentation.model.js"
 * const isRemote = (url: string | null | undefined): url is string => typeof url === "string"
 * selectionContextRemoteLinks(
 *   [{ id: "1", url: "https://a" }, { id: "2", url: "https://a" }],
 *   isRemote,
 * ) // => ["https://a"]
 * ```
 *
 * @category utilities
 * @since 0.0.0
 */
export const selectionContextRemoteLinks: {
  (records: readonly DownloadRecordShape[], isRemoteUrl: SelectionRemoteUrl): readonly string[];
  (isRemoteUrl: SelectionRemoteUrl): (records: readonly DownloadRecordShape[]) => readonly string[];
} = dual(2, (records: readonly DownloadRecordShape[], isRemoteUrl: SelectionRemoteUrl): readonly string[] => {
  const links: string[] = [];
  for (const record of records) {
    if (!isRemoteUrl(record.url)) continue;
    if (!Arr.contains(links, record.url)) {
      links.push(record.url);
    }
  }
  return links;
});

/**
 * Rows eligible for a download retry in bulk selection menus.
 *
 * **Example** (Cancelled row with URL)
 *
 * ```ts
 * import { selectionContextRetryableDownloads } from "./DownloadSelectionContextMenuPresentation.model.js"
 * const isRemote = (url: string | null | undefined): url is string => typeof url === "string"
 * selectionContextRetryableDownloads([{ id: "1", url: "https://x", status: "cancelled" }], isRemote).length // => 1
 * ```
 *
 * @category utilities
 * @since 0.0.0
 */
export const selectionContextRetryableDownloads: {
  <T extends DownloadRecordShape>(records: readonly T[], isRemoteUrl: SelectionRemoteUrl): readonly T[];
  <T extends DownloadRecordShape>(isRemoteUrl: SelectionRemoteUrl): (records: readonly T[]) => readonly T[];
} = dual(
  2,
  <T extends DownloadRecordShape>(records: readonly T[], isRemoteUrl: SelectionRemoteUrl): readonly T[] =>
    Arr.filter(records, (record) => isRemoteUrl(record.url) && canRetryDownload(record.status ?? "")) as readonly T[]
);

/**
 * Rows with failed transcript list state.
 *
 * **Example** (Failed transcript list)
 *
 * ```ts
 * import { selectionContextRetryableTranscripts } from "./DownloadSelectionContextMenuPresentation.model.js"
 * selectionContextRetryableTranscripts([{ id: "t1" }], { t1: { listState: "failed" } }).length // => 1
 * ```
 *
 * @category utilities
 * @since 0.0.0
 */
export const selectionContextRetryableTranscripts: {
  <T extends DownloadRecordShape>(
    records: readonly T[],
    transcriptStates: Readonly<Record<string, { readonly listState?: string } | undefined>>
  ): readonly T[];
  <T extends DownloadRecordShape>(
    transcriptStates: Readonly<Record<string, { readonly listState?: string } | undefined>>
  ): (records: readonly T[]) => readonly T[];
} = dual(
  2,
  <T extends DownloadRecordShape>(
    records: readonly T[],
    transcriptStates: Readonly<Record<string, { readonly listState?: string } | undefined>>
  ): readonly T[] =>
    Arr.filter(records, (record) => transcriptStates[record.id]?.listState === "failed") as readonly T[]
);

/**
 * Copy selected URLs to the clipboard, matching the context menu handler.
 *
 * **Example** (Name the effect)
 *
 * ```ts
 * import { runSelectionCopyLinks } from "./DownloadSelectionContextMenuPresentation.model.js"
 * void runSelectionCopyLinks
 * ```
 *
 * @category effects
 * @since 0.0.0
 */
export const runSelectionCopyLinks = Effect.fn("runSelectionCopyLinks")(function* (input: {
  readonly links: readonly string[];
  readonly clipboard: { readonly writeText: (text: string) => Effect.Effect<void, never> } | undefined;
  readonly t: (key: string) => string;
  readonly toast: { readonly error: (key: string) => void; readonly success: (key: string) => void };
  readonly logError: (error: unknown) => void;
}) {
  if (!(input.links.length > 0 && input.clipboard !== undefined)) {
    input.toast.error(input.t("notifications.copyFailed"));
    return;
  }
  yield* input.clipboard.writeText(Arr.join(input.links, "\n")).pipe(
    Effect.tap(() =>
      Effect.sync(() => {
        input.toast.success(input.t("notifications.urlCopied"));
      })
    ),
    Effect.catchCause((cause) =>
      Effect.sync(() => {
        input.logError(cause);
        input.toast.error(input.t("notifications.copyFailed"));
      })
    )
  );
});
