import { buildSingleVideoFormatSelector, isMuxedVideoFormat } from "@vidbee/downloader-core/format-selector";
import * as Arr from "effect/Array";
import * as Cause from "effect/Cause";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Str from "effect/String";
import { resolveDownloadTargetUrl } from "../../lib/DownloadList.model.js";
import type { FormatSelectorInput } from "@vidbee/downloader-core/format-selector";

const present = (value: unknown): boolean => {
  if (value === null || value === undefined || value === false || value === "" || value === 0) return false;
  if (typeof value === "number" && (Number.isNaN(value) || Object.is(value, -0))) return false;
  return true;
};

type DialogFormat = FormatSelectorInput & { readonly format_id: string };

const formatById = (formats: ReadonlyArray<DialogFormat>, formatId: string): FormatSelectorInput | undefined =>
  Option.getOrUndefined(Arr.findFirst(formats, (format) => format.format_id === formatId));

type VideoInfoShape = {
  readonly formats?: ReadonlyArray<DialogFormat> | null;
  readonly webpage_url?: string | null;
  readonly title?: string | null;
  readonly thumbnail?: string | null;
  readonly description?: string | null;
  readonly extractor_key?: string | null;
  readonly uploader?: string | null;
  readonly view_count?: number | null;
  readonly duration?: number | null;
};

type VideoInfoMetadata = {
  readonly title?: string | null;
  readonly thumbnail?: string | null;
  readonly description?: string | null;
  readonly channel?: string | null;
  readonly uploader?: string | null;
  readonly viewCount?: number | null;
  readonly duration?: number | null;
};

type SingleVideoStateShape = {
  readonly activeTab: "video" | "audio";
  readonly selectedVideoFormat: string;
  readonly selectedAudioFormat: string;
  readonly title: string;
  readonly startTime: string;
  readonly endTime: string;
  readonly customDownloadPath: string;
};

type SingleVideoDownloadScope = {
  readonly videoInfo: VideoInfoShape | null;
  readonly videoInfoSourceUrl: string;
  readonly url: string;
  readonly singleVideoState: SingleVideoStateShape;
  readonly buildVideoInfoDownloadMetadata: (videoInfo: VideoInfoShape | null | undefined) => VideoInfoMetadata;
  readonly addDownload: (item: Record<string, unknown>) => void;
  readonly t: (key: string) => string;
  readonly transferToList: (id: string) => void;
  readonly setOpen: (open: boolean) => void;
  readonly toast: {
    readonly error: (key: string) => void;
    readonly info: (key: string) => void;
  };
  readonly logger: { readonly error: (message: string, error: unknown) => void };
  readonly startDownload: (id: string, options: Record<string, unknown>) => Effect.Effect<boolean, never>;
  readonly now: () => number;
  readonly randomSuffix: () => string;
};

/**
 * Single-video dialog enqueue path the characterization oracle slices from `DownloadDialog.tsx`.
 *
 * **Example** (Missing metadata is a no-op)
 *
 * ```ts
 * import { runSingleVideoDialogDownload } from "./DownloadDialog.strict.js"
 * void runSingleVideoDialogDownload
 * ```
 *
 * @category utilities
 * @since 0.0.0
 */
export const runSingleVideoDialogDownload = Effect.fn("DownloadDialog.strict.singleVideo")(function* (
  scope: SingleVideoDownloadScope
) {
  const { videoInfo } = scope;
  if (videoInfo === null) return;
  const trimmedUrl = Str.trim(scope.url);
  if (scope.videoInfoSourceUrl !== trimmedUrl) {
    scope.toast.error(scope.t("errors.fetchInfoFailed"));
    return;
  }

  const webpageUrl =
    videoInfo.webpage_url !== undefined && videoInfo.webpage_url !== null ? videoInfo.webpage_url : undefined;
  const downloadTargetUrl = resolveDownloadTargetUrl(
    webpageUrl !== undefined ? { fallbackUrl: scope.url, webpageUrl } : { fallbackUrl: scope.url }
  );
  if (!present(downloadTargetUrl)) {
    scope.toast.error(scope.t("errors.invalidUrl"));
    return;
  }

  const type = scope.singleVideoState.activeTab;
  const selectedFormat =
    type === "video" ? scope.singleVideoState.selectedVideoFormat : scope.singleVideoState.selectedAudioFormat;
  if (!present(selectedFormat)) return;

  const id = `download_${scope.now()}_${scope.randomSuffix()}`;
  const formats = videoInfo.formats ?? [];
  const selectedVideoFormat = type === "video" ? formatById(formats, selectedFormat) : undefined;
  const selectedAudioFormat = type === "audio" ? formatById(formats, selectedFormat) : undefined;
  const selectedDownloadFormat = selectedVideoFormat ?? selectedAudioFormat;
  const metadata = scope.buildVideoInfoDownloadMetadata(videoInfo);
  const downloadItem = {
    id,
    url: downloadTargetUrl,
    title: scope.singleVideoState.title || metadata.title || scope.t("download.fetchingVideoInfo"),
    thumbnail: metadata.thumbnail,
    type,
    status: "pending" as const,
    progress: { percent: 0 },
    duration: metadata.duration,
    description: metadata.description,
    channel: metadata.channel,
    uploader: metadata.uploader,
    viewCount: metadata.viewCount,
    selectedFormat: selectedDownloadFormat,
    createdAt: scope.now(),
  };
  const resolvedFormat =
    type === "video" ? buildSingleVideoFormatSelector(selectedFormat, selectedVideoFormat) : selectedFormat;

  const options = {
    url: downloadTargetUrl,
    type,
    singleVideo: true,
    format: present(resolvedFormat) ? resolvedFormat : undefined,
    audioFormat: type === "video" && isMuxedVideoFormat(selectedVideoFormat) ? "" : undefined,
    startTime: present(Str.trim(scope.singleVideoState.startTime))
      ? Str.trim(scope.singleVideoState.startTime)
      : undefined,
    endTime: present(Str.trim(scope.singleVideoState.endTime)) ? Str.trim(scope.singleVideoState.endTime) : undefined,
    customDownloadPath: present(Str.trim(scope.singleVideoState.customDownloadPath))
      ? Str.trim(scope.singleVideoState.customDownloadPath)
      : undefined,
    ...metadata,
    title: scope.singleVideoState.title || metadata.title,
    selectedFormat: selectedDownloadFormat,
  };

  const started = yield* scope.startDownload(id, options).pipe(
    Effect.catchCause((cause) =>
      Effect.sync(() => {
        scope.logger.error("Failed to start download:", Cause.squash(cause));
        scope.toast.error(scope.t("notifications.downloadFailed"));
      }).pipe(Effect.as("error" as const))
    )
  );
  if (started === "error") return;
  if (!started) {
    scope.toast.info(scope.t("notifications.downloadAlreadyQueued"));
    return;
  }
  scope.addDownload(downloadItem);
  scope.transferToList(id);
  scope.setOpen(false);
});

type OptimisticOneClickScope = {
  readonly trimmedUrl: string;
  readonly requestedType: string;
  readonly format: string;
  readonly containerFormat: string;
  readonly options?: {
    readonly clearInput?: boolean;
    readonly collection?: boolean;
    readonly customDownloadPath?: string;
  };
  readonly source: string;
  readonly addDownload: (item: Record<string, unknown>) => void;
  readonly removeDownload: (id: string) => void;
  readonly toast: {
    readonly error: (key: string) => void;
    readonly info: (key: string) => void;
    readonly success: (key: string) => void;
  };
  readonly t: (key: string) => string;
  readonly transferToList: (id: string, source: string) => void;
  readonly setUrl: (value: string) => void;
  readonly logger: { readonly error: (message: string, error: unknown) => void };
  readonly startDownload: (id: string, options: Record<string, unknown>) => Effect.Effect<boolean, never>;
  readonly now: () => number;
  readonly randomSuffix: () => string;
};

/**
 * Optimistic one-click row path the characterization oracle slices from `DownloadDialog.tsx`.
 *
 * **Example** (False acknowledgement rolls back)
 *
 * ```ts
 * import { runOptimisticOneClickDownload } from "./DownloadDialog.strict.js"
 * void runOptimisticOneClickDownload
 * ```
 *
 * @category utilities
 * @since 0.0.0
 */
export const runOptimisticOneClickDownload = Effect.fn("DownloadDialog.strict.oneClick")(function* (
  scope: OptimisticOneClickScope
) {
  const id = `download_${scope.now()}_${scope.randomSuffix()}`;
  const downloadItem = {
    id,
    url: scope.trimmedUrl,
    title: scope.t("download.fetchingVideoInfo"),
    type: scope.requestedType,
    status: "pending" as const,
    progress: { percent: 0 },
    createdAt: scope.now(),
  };
  scope.addDownload(downloadItem);

  const started = yield* scope
    .startDownload(id, {
      url: scope.trimmedUrl,
      type: scope.requestedType,
      format: scope.format,
      containerFormat: scope.containerFormat,
      customDownloadPath: scope.options?.customDownloadPath,
    })
    .pipe(
      Effect.catchCause((cause) => {
        scope.removeDownload(id);
        if (scope.options?.collection === true) {
          return Effect.die("collection-reject");
        }
        return Effect.sync(() => {
          scope.logger.error("Failed to start one-click download:", Cause.squash(cause));
          scope.toast.error(scope.t("notifications.downloadFailed"));
        }).pipe(Effect.as("failed" as const));
      })
    );

  if (started === "failed") {
    return false as const;
  }
  if (started === false) {
    scope.removeDownload(id);
    scope.toast.info(scope.t("notifications.downloadAlreadyQueued"));
    return false as const;
  }

  scope.toast.success(scope.t("download.oneClickDownloadStarted"));
  scope.transferToList(id, scope.source);
  if (scope.options?.clearInput === true) {
    scope.setUrl("");
  }
  return true as const;
});
