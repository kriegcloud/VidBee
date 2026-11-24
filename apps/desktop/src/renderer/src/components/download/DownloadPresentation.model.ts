import * as Arr from "effect/Array";
import * as Str from "effect/String";

/** JavaScript truthiness as a boolean, so zero and empty strings stay absent. */
const present = (value: unknown): boolean => {
  if (value === null || value === undefined || value === false || value === "" || value === 0) return false;
  if (typeof value === "number" && (Number.isNaN(value) || Object.is(value, -0))) return false;
  return true;
};

const firstText = <A, B>(left: A, right: B): A | B => (present(left) ? left : right);

const keptText = (values: ReadonlyArray<string | null | undefined>): ReadonlyArray<string> =>
  Arr.filter(values, (value): value is string => value !== null && value !== undefined && value !== "");

/**
 * Format facts a row label reads. Zero height is absent, matching the legacy truthiness check.
 *
 * **Example** (A 1080p60 format)
 *
 * ```ts
 * import type { FormatFacts } from "./DownloadPresentation.model.js"
 * const format: FormatFacts = { height: 1080, fps: 60, ext: "mp4" };
 * format.ext // => "mp4"
 * ```
 *
 * @category models
 * @since 0.0.0
 */
export interface FormatFacts {
  readonly acodec?: string | null;
  readonly ext?: string | null;
  readonly format_note?: string | null;
  readonly fps?: number | null;
  readonly height?: number | null;
  readonly quality?: number | string | null;
  readonly vcodec?: string | null;
}

/**
 * Row facts the item labels and the contents stack share.
 *
 * **Example** (A completed history row)
 *
 * ```ts
 * import type { DownloadItemFacts } from "./DownloadPresentation.model.js"
 * const item: DownloadItemFacts = { entryType: "history", fileExists: true, status: "completed" };
 * item.status // => "completed"
 * ```
 *
 * @category models
 * @since 0.0.0
 */
export interface DownloadItemFacts {
  readonly entryType?: string;
  readonly fileExists?: boolean;
  readonly savedFileName?: string | null;
  readonly selectedFormat?: FormatFacts | null;
  readonly status?: string;
  readonly subtitleLanguages?: ReadonlyArray<string | null | undefined> | null;
  readonly subtitleStatus?: string | null;
  readonly taskKind?: string | null;
  readonly type?: string;
}

/**
 * Transcript fields the contents stack reads. Other transcript fields are ignored.
 *
 * **Example** (A completed transcript)
 *
 * ```ts
 * import type { ContentTranscriptFacts } from "./DownloadPresentation.model.js"
 * const transcript: ContentTranscriptFacts = { listState: "completed", sourceKind: "asr" };
 * transcript.listState // => "completed"
 * ```
 *
 * @category models
 * @since 0.0.0
 */
export interface ContentTranscriptFacts {
  readonly error?: string | null;
  readonly listState?: string | null;
  readonly record?: { readonly language?: string | null } | null;
  readonly sourceFilePath?: string | null;
  readonly sourceKind?: string | null;
  readonly stage?: string | null;
}

/**
 * One part of the contents stack. The state names match the existing stack component.
 *
 * **Example** (A ready media part)
 *
 * ```ts
 * import type { DownloadContentPartModel } from "./DownloadPresentation.model.js"
 * const part: DownloadContentPartModel = { kind: "video", state: "ready", label: "Video", detail: "1080p" };
 * part.kind // => "video"
 * ```
 *
 * @category models
 * @since 0.0.0
 */
export interface DownloadContentPartModel {
  readonly detail: string;
  readonly kind: "audio" | "video" | "subtitles";
  readonly label: string;
  readonly state: "ready" | "busy" | "danger" | "warning";
}

/**
 * What one download row holds.
 *
 * **Example** (An empty stack)
 *
 * ```ts
 * import type { DownloadContentsModel } from "./DownloadPresentation.model.js"
 * const contents: DownloadContentsModel = { media: null, notes: [], parts: [] };
 * contents.media // => null
 * ```
 *
 * @category models
 * @since 0.0.0
 */
export interface DownloadContentsModel {
  readonly media: "audio" | "video" | null;
  readonly notes: ReadonlyArray<string>;
  readonly parts: ReadonlyArray<DownloadContentPartModel>;
}

/**
 * The translator the contents model calls for note text.
 *
 * @category models
 * @since 0.0.0
 */
export type TranslateFn = (key: string, options?: Record<string, unknown>) => string;

/**
 * Decide whether a history row should open the saved file on double click.
 *
 * **Example** (A completed history file opens)
 *
 * ```ts
 * import { shouldOpenHistoryItemOnDoubleClick } from "./DownloadPresentation.model.js"
 * shouldOpenHistoryItemOnDoubleClick({ entryType: "history", fileExists: true, status: "completed" }) // => true
 * ```
 *
 * @category utilities
 * @since 0.0.0
 */
export const shouldOpenHistoryItemOnDoubleClick = ({
  entryType,
  fileExists,
  status,
}: {
  readonly entryType: "active" | "history";
  readonly fileExists: boolean;
  readonly status?: string;
}): boolean => entryType === "history" && fileExists && status === "completed";

/**
 * Retry is offered for failed and cancelled rows.
 *
 * **Example** (A cancelled row can retry)
 *
 * ```ts
 * import { canRetryDownload } from "./DownloadPresentation.model.js"
 * canRetryDownload("cancelled") // => true
 * ```
 *
 * @category utilities
 * @since 0.0.0
 */
export const canRetryDownload = (status?: string): boolean => status === "error" || status === "cancelled";

/**
 * Open the transcript page for a finished download that still has a file.
 *
 * **Example** (A missing file cannot open the transcript)
 *
 * ```ts
 * import { canViewTranscriptFromMenu } from "./DownloadPresentation.model.js"
 * canViewTranscriptFromMenu({ fileExists: false }) // => false
 * ```
 *
 * @category utilities
 * @since 0.0.0
 */
export const canViewTranscriptFromMenu = ({ fileExists }: { readonly fileExists: boolean }): boolean => fileExists;

const sanitizeCodec = (codec?: string | null): string | undefined => {
  if (codec === undefined || codec === null || codec === "" || codec === "none") return undefined;
  return codec;
};

/**
 * Container label for a saved download, from the selected format or file name.
 *
 * **Example** (Use the format extension)
 *
 * ```ts
 * import { getFormatLabel } from "./DownloadPresentation.model.js"
 * getFormatLabel({ selectedFormat: { ext: "mp4" } }) // => "MP4"
 * ```
 *
 * @category utilities
 * @since 0.0.0
 */
export const getFormatLabel = (download: DownloadItemFacts): string | undefined => {
  const formatExt = download.selectedFormat?.ext;
  if (formatExt !== undefined && formatExt !== null && formatExt !== "") return Str.toUpperCase(formatExt);
  const savedName = download.savedFileName;
  if (savedName === undefined || savedName === null || !Str.includes(".")(savedName)) return undefined;
  const pieces = Str.split(savedName, ".");
  const ext = Str.toLowerCase(pieces[pieces.length - 1] ?? "");
  return ext !== "" ? Str.toUpperCase(ext) : undefined;
};

/**
 * Short quality label for a download row or Info tab (e.g. 1080p, 1080p60).
 *
 * **Example** (Append 60 only at 60 fps)
 *
 * ```ts
 * import { getQualityLabel } from "./DownloadPresentation.model.js"
 * getQualityLabel({ selectedFormat: { height: 1080, fps: 60 } }) // => "1080p60"
 * ```
 *
 * @category utilities
 * @since 0.0.0
 */
export const getQualityLabel = (download: DownloadItemFacts): string | undefined => {
  const format = download.selectedFormat;
  if (format === undefined || format === null) return undefined;
  if (present(format.height)) return `${format.height}p${format.fps === 60 ? "60" : ""}`;
  if (typeof format.format_note === "string" && format.format_note !== "") return format.format_note;
  if (typeof format.quality === "number") return format.quality.toString();
  return undefined;
};

/**
 * Primary codec shown for a download's selected format.
 *
 * **Example** (Audio rows use the audio codec)
 *
 * ```ts
 * import { getCodecLabel } from "./DownloadPresentation.model.js"
 * getCodecLabel({ type: "audio", selectedFormat: { acodec: "aac", vcodec: "none" } }) // => "aac"
 * ```
 *
 * @category utilities
 * @since 0.0.0
 */
export const getCodecLabel = (download: DownloadItemFacts): string | undefined => {
  const format = download.selectedFormat;
  if (format === undefined || format === null) return undefined;
  if (download.type === "audio") return sanitizeCodec(format.acodec);
  return sanitizeCodec(format.vcodec) ?? sanitizeCodec(format.acodec);
};

const joinDetail = (...marks: Array<string | null | undefined>): string => Arr.join(keptText(marks), " · ");

const part = (t: TranslateFn, state: DownloadContentPartModel["state"], detail: string): DownloadContentPartModel => ({
  detail,
  kind: "subtitles",
  label: t("transcript.listLabel.subtitles"),
  state,
});

const resolveSubtitlesPart = (
  download: DownloadItemFacts,
  transcript: ContentTranscriptFacts | null | undefined,
  medialess: boolean,
  t: TranslateFn,
  progressLabelKey: (status: "running", stage: string | null | undefined) => string
): DownloadContentPartModel | null => {
  const listState = transcript?.listState ?? "none";
  if (listState === "queued") return part(t, "busy", t("transcript.listHint.queued"));
  if (listState === "retry-scheduled") return part(t, "busy", t("transcript.listHint.retrySoon"));
  if (listState === "running") return part(t, "busy", t(progressLabelKey("running", transcript?.stage)));
  if (listState === "completed" && transcript?.sourceKind !== "captions") {
    return part(t, "ready", joinDetail(t("transcript.listLabel.transcribed"), transcript?.record?.language));
  }
  if (download.subtitleStatus === "downloaded" || listState === "completed") {
    const languages =
      download.subtitleLanguages === null || download.subtitleLanguages === undefined
        ? undefined
        : Arr.join(keptText(download.subtitleLanguages), ", ");
    const source =
      medialess && download.taskKind !== "subtitles"
        ? t("transcript.listLabel.fromExtension")
        : t("transcript.listLabel.downloaded");
    return part(t, "ready", joinDetail(source, firstText(languages, transcript?.record?.language)));
  }
  if (listState === "failed") {
    const errorText = transcript?.error;
    const trimmed = errorText === null || errorText === undefined ? undefined : Str.trim(errorText);
    const hint = t("transcript.errorHint");
    const detail = firstText(trimmed, hint);
    return part(t, "danger", typeof detail === "string" ? detail : hint);
  }
  if (download.subtitleStatus === "failed") return part(t, "danger", t("transcript.listHint.subtitlesFailed"));
  if (download.subtitleStatus === "skipped-auth") return part(t, "warning", t("transcript.listHint.subtitlesAuth"));
  return null;
};

/**
 * Resolve what one download row holds: its media file, its subtitles, and notes
 * that explain subtitles which are absent.
 *
 * **Example** (A subtitle task is medialess)
 *
 * ```ts
 * import { resolveDownloadContentsModel } from "./DownloadPresentation.model.js"
 * const contents = resolveDownloadContentsModel({
 *   download: { taskKind: "subtitles", status: "completed" },
 *   t: (key) => key,
 *   sourceMediaKind: () => "video",
 *   progressLabelKey: () => "running",
 * });
 * contents.media // => null
 * ```
 *
 * @category utilities
 * @since 0.0.0
 */
export const resolveDownloadContentsModel = (input: {
  readonly download: DownloadItemFacts;
  readonly t: TranslateFn;
  readonly transcript?: ContentTranscriptFacts | null;
  readonly sourceMediaKind: (facts: {
    readonly type: string | undefined;
    readonly filePath: string | null | undefined;
    readonly savedFileName: string | null | undefined;
  }) => "audio" | "video" | null;
  readonly progressLabelKey: (status: "running", stage: string | null | undefined) => string;
}): DownloadContentsModel => {
  const { download, t, transcript } = input;
  const listState = transcript?.listState ?? "none";
  const medialess =
    download.taskKind === "subtitles" ||
    (download.status === "completed" &&
      download.savedFileName === "" &&
      !present(transcript?.sourceFilePath) &&
      listState === "completed");
  const parts: Array<DownloadContentPartModel> = [];
  const media = medialess
    ? null
    : input.sourceMediaKind({
        type: download.type,
        filePath: transcript?.sourceFilePath,
        savedFileName: download.savedFileName,
      });
  if (media !== null) {
    parts.push({
      detail: joinDetail(getQualityLabel(download), getFormatLabel(download)),
      kind: media,
      label: t(media === "audio" ? "download.audio" : "download.video"),
      state: "ready",
    });
  }
  const subtitles = resolveSubtitlesPart(download, transcript, medialess, t, input.progressLabelKey);
  const notes: Array<string> = [];
  if (subtitles !== null) parts.push(subtitles);
  else {
    if (listState === "no-speech") notes.push(t("transcript.noSpeechDetail"));
    if (listState === "cancelled") notes.push(t("transcript.listHint.cancelled"));
    if (download.subtitleStatus === "unavailable") notes.push(t("transcript.listHint.subtitlesUnavailable"));
  }
  return { media, notes, parts };
};
