import { LiteralKit } from "@vidbee/schema/LiteralKit";
import * as Arr from "effect/Array";
import * as Effect from "effect/Effect";
import { dual } from "effect/Function";
import { canRetryDownload } from "./DownloadPresentation.model";

/**
 * Bulk selection retry targets exposed in context menus.
 *
 * **Example** (Download retry kind)
 *
 * ```ts
 * import { SelectionBulkRetryKindSchema } from "./DownloadSelectionContextMenuPresentation.model.js"
 * SelectionBulkRetryKindSchema.Type // => "download" | "transcript"
 * ```
 *
 * @category models
 * @since 0.0.0
 */
export const SelectionBulkRetryKindSchema = LiteralKit(["download", "transcript"]);
/**
 * Bulk retry kind inferred from {@link SelectionBulkRetryKindSchema}.
 *
 * @category models
 * @since 0.0.0
 */
export type SelectionBulkRetryKind = typeof SelectionBulkRetryKindSchema.Type;

type DownloadPlatformShape = { readonly key: string };

/**
 * Platform resolver supplied by the renderer facade.
 *
 * @category models
 * @since 0.0.0
 */
export type DownloadPlatformResolver = (url: string) => DownloadPlatformShape;

/**
 * Predicate supplied by the legacy facade (uses platform resolution).
 *
 * **Example** (Remote https URL)
 *
 * @category models
 * @since 0.0.0
 */
export type SelectionRemoteUrl = (url: string | null | undefined) => url is string;

type DownloadRecordShape = {
  readonly id: string;
  readonly url?: string | null;
  readonly status?: string;
};

const remoteUrlPresent = (value: string | null | undefined): value is string => Boolean(value);

const isRemoteDownloadUrlBody = (
  url: string | null | undefined,
  resolvePlatform: DownloadPlatformResolver,
  localPlatformKey: string
): url is string => remoteUrlPresent(url) && resolvePlatform(url).key !== localPlatformKey;

/**
 * Remote URL predicate derived from platform resolution.
 *
 * **Example** (Https URL)
 *
 * ```ts
 * import { isRemoteDownloadUrl } from "./DownloadSelectionContextMenuPresentation.model.js"
 * const resolve = (url: string) => ({ key: url === "https://fixture" ? "remote" : "local" })
 * isRemoteDownloadUrl("https://fixture", resolve, "local") // => true
 * ```
 *
 * @category utilities
 * @since 0.0.0
 */
export const isRemoteDownloadUrl: {
  (url: string | null | undefined, resolvePlatform: DownloadPlatformResolver, localPlatformKey: string): url is string;
  (
    resolvePlatform: DownloadPlatformResolver,
    localPlatformKey: string
  ): (url: string | null | undefined) => url is string;
} = dual(3, isRemoteDownloadUrlBody);

/**
 * Build the selection-menu remote URL guard from one resolver call site.
 *
 * **Example** (Local file URL)
 *
 * ```ts
 * import { selectionRemoteUrlPredicate } from "./DownloadSelectionContextMenuPresentation.model.js"
 * const resolve = (url: string) => ({ key: url === "https://fixture" ? "remote" : "local" })
 * const isRemote = selectionRemoteUrlPredicate(resolve, "local")
 * isRemote("file:///a") // => false
 * ```
 *
 * @category utilities
 * @since 0.0.0
 */
export const selectionRemoteUrlPredicate: {
  (resolvePlatform: DownloadPlatformResolver, localPlatformKey: string): SelectionRemoteUrl;
  (localPlatformKey: string): (resolvePlatform: DownloadPlatformResolver) => SelectionRemoteUrl;
} = dual(
  2,
  (resolvePlatform: DownloadPlatformResolver, localPlatformKey: string): SelectionRemoteUrl =>
    (url) =>
      isRemoteDownloadUrl(url, resolvePlatform, localPlatformKey)
);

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
} = dual(2, <T extends DownloadRecordShape>(records: readonly T[], isRemoteUrl: SelectionRemoteUrl): readonly T[] =>
  Arr.filter(records, (record) => isRemoteUrl(record.url) && canRetryDownload(record.status ?? ""))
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
  ): readonly T[] => Arr.filter(records, (record) => transcriptStates[record.id]?.listState === "failed")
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

type RetryableRecord = DownloadRecordShape & {
  readonly status?: string;
  readonly progress?: { readonly percent: number };
  readonly error?: unknown;
};

/**
 * Retry eligible context-menu targets serially.
 *
 * **Example** (No targets is a no-op)
 *
 * ```ts
 * import { runSelectionBulkRetry } from "./DownloadSelectionContextMenuPresentation.model.js"
 * void runSelectionBulkRetry
 * ```
 *
 * @category effects
 * @since 0.0.0
 */
export const runSelectionBulkRetry = Effect.fn("runSelectionBulkRetry")(function* (input: {
  readonly kind: SelectionBulkRetryKind;
  readonly targets: readonly RetryableRecord[];
  readonly retryDownload: (id: string) => Effect.Effect<boolean, never>;
  readonly retryTranscript: (id: string) => Effect.Effect<void, never>;
  readonly addDownload: (record: RetryableRecord) => void;
  readonly t: (key: string) => string;
  readonly toast: {
    readonly info: (key: string) => void;
    readonly error: (key: string) => void;
  };
  readonly logError: (error: unknown, context: { readonly downloadId: string; readonly kind: string }) => void;
}) {
  let failed = false;
  let alreadyQueued = false;
  for (const record of input.targets) {
    if (input.kind === "transcript") {
      yield* input.retryTranscript(record.id).pipe(
        Effect.catchCause((cause) =>
          Effect.sync(() => {
            failed = true;
            input.logError(cause, { downloadId: record.id, kind: input.kind });
          })
        )
      );
      continue;
    }
    const retried = yield* input.retryDownload(record.id).pipe(
      Effect.catchCause((cause) =>
        Effect.sync(() => {
          failed = true;
          input.logError(cause, { downloadId: record.id, kind: input.kind });
        }).pipe(Effect.as(false))
      )
    );
    if (!retried) {
      alreadyQueued = true;
      continue;
    }
    yield* Effect.sync(() => {
      input.addDownload({
        ...record,
        status: "pending",
        progress: { percent: 0 },
        error: undefined,
      });
    });
  }
  if (alreadyQueued) {
    yield* Effect.sync(() => input.toast.info(input.t("notifications.downloadAlreadyQueued")));
  }
  if (failed) {
    yield* Effect.sync(() =>
      input.toast.error(input.t(input.kind === "download" ? "notifications.downloadFailed" : "transcript.retryFailed"))
    );
  }
});
