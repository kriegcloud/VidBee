import { LiteralKit } from "@vidbee/schema/LiteralKit";
import { dual } from "effect/Function";
import * as HashMap from "effect/HashMap";
/**
 * Shared `sourceMediaKind` contract (facade wires `apps/desktop/src/shared/source-media-kind.ts`).
 *
 * **Example** (Accept video)
 *
 * ```ts
 * import { SourceMediaKind } from "./TranscriptPlaybackSource.model.js"
 * import * as S from "effect/Schema"
 * import * as Result from "effect/Result"
 * Result.isSuccess(S.decodeResult(SourceMediaKind)("video")) // => true
 * ```
 *
 * @category models
 * @since 0.0.0
 */
export const SourceMediaKind = LiteralKit(["audio", "video"]);

/**
 * Encoded media kind used by playback source resolution.
 *
 * @category models
 * @since 0.0.0
 */
export type SourceMediaKind = typeof SourceMediaKind.Encoded;

/**
 * Callback that classifies download metadata into a media kind.
 *
 * @category models
 * @since 0.0.0
 */
export type ClassifySourceMediaKind = (input: {
  readonly filePath?: string | null;
  readonly savedFileName?: string | null;
  readonly type?: string | null;
  readonly url?: string | null;
}) => SourceMediaKind;

/**
 * Input required to ensure or replace a transcript playback session.
 *
 * @category models
 * @since 0.0.0
 */
export interface EnsurePlaybackSessionInput {
  readonly downloadId: string;
  readonly filePath: string | null;
  readonly isAudio: boolean;
  readonly subtitle: string | null;
  readonly thumbnail: string | null;
  readonly title: string;
}

/**
 * Minimal download record fields needed for playback source resolution.
 *
 * @category models
 * @since 0.0.0
 */
export interface PlaybackDownloadRecord {
  readonly channel?: string | null;
  readonly downloadPath?: string | null;
  readonly filePath?: string | null;
  readonly id: string;
  readonly savedFileName?: string | null;
  readonly taskKind?: string;
  readonly title?: string | null;
  readonly type?: string;
  readonly uploader?: string | null;
}

/**
 * Snapshot fields consumed when building playback input.
 *
 * @category models
 * @since 0.0.0
 */
export interface PlaybackTranscriptSnapshot {
  readonly sourceFilePath?: string | null;
  readonly title?: string | null;
}

const isNonEmptyString = (value: string | null | undefined): value is string =>
  value !== null && value !== undefined && value.length > 0;

/**
 * Return the download record matching one playlist or library id.
 *
 * **Example** (Find by id)
 *
 * ```ts
 * import { findDownloadRecordFromMap } from "./TranscriptPlaybackSource.model.js"
 * import * as HashMap from "effect/HashMap"
 * const map = HashMap.make(["a", { id: "a" }])
 * findDownloadRecordFromMap(map, "a")?.id // => "a"
 * ```
 *
 * @category utilities
 * @since 0.0.0
 */
export const findDownloadRecordFromMap: {
  (downloadId: string): (records: HashMap.HashMap<string, PlaybackDownloadRecord>) => PlaybackDownloadRecord | null;
  (records: HashMap.HashMap<string, PlaybackDownloadRecord>, downloadId: string): PlaybackDownloadRecord | null;
} = dual(
  2,
  (records: HashMap.HashMap<string, PlaybackDownloadRecord>, downloadId: string): PlaybackDownloadRecord | null => {
    for (const record of HashMap.values(records)) {
      if (record.id === downloadId) {
        return record;
      }
    }
    return null;
  }
);

/**
 * Legacy-shaped lookup over insertion-ordered values.
 *
 * **Example** (Find by id)
 *
 * ```ts
 * import { findDownloadRecord } from "./TranscriptPlaybackSource.model.js"
 * // findDownloadRecord(records, "a") where records maps download ids
 * findDownloadRecord(records, "a")?.id // => "a"
 * ```
 *
 * @category utilities
 * @since 0.0.0
 */
export const findDownloadRecord: {
  (downloadId: string): (records: ReadonlyMap<string, PlaybackDownloadRecord>) => PlaybackDownloadRecord | null;
  (records: ReadonlyMap<string, PlaybackDownloadRecord>, downloadId: string): PlaybackDownloadRecord | null;
} = dual(
  2,
  (records: ReadonlyMap<string, PlaybackDownloadRecord>, downloadId: string): PlaybackDownloadRecord | null => {
    for (const record of records.values()) {
      if (record.id === downloadId) {
        return record;
      }
    }
    return null;
  }
);

const resolvePlaybackFilePath = (
  download: PlaybackDownloadRecord | null,
  snapshot: PlaybackTranscriptSnapshot | null
): string | null => {
  if (download?.taskKind === "subtitles") {
    return null;
  }
  if (isNonEmptyString(snapshot?.sourceFilePath)) {
    return snapshot.sourceFilePath;
  }
  if (isNonEmptyString(download?.filePath)) {
    return download.filePath;
  }
  if (isNonEmptyString(download?.savedFileName) && isNonEmptyString(download?.downloadPath)) {
    return `${download.downloadPath}/${download.savedFileName}`;
  }
  return null;
};

/**
 * Build the shared player input used by transcript pages and playlist rows.
 *
 * **Example** (Subtitles omit filePath)
 *
 * ```ts
 * import { buildTranscriptPlaybackInput } from "./TranscriptPlaybackSource.model.js"
 * buildTranscriptPlaybackInput({ download: { id: "a", taskKind: "subtitles" }, downloadId: "a", fallbackTitle: "t", snapshot: null }).filePath // => null
 * ```
 *
 * @category utilities
 * @since 0.0.0
 */
export const buildTranscriptPlaybackInput = (input: {
  readonly cachedThumbnail?: string | null;
  readonly classifyMediaKind: ClassifySourceMediaKind;
  readonly download: PlaybackDownloadRecord | null;
  readonly downloadId: string;
  readonly fallbackTitle: string;
  readonly snapshot: PlaybackTranscriptSnapshot | null;
}): EnsurePlaybackSessionInput => {
  const { cachedThumbnail, download, downloadId, fallbackTitle, snapshot } = input;
  const filePath = resolvePlaybackFilePath(download, snapshot);
  const isAudio =
    input.classifyMediaKind({
      filePath,
      ...(download?.type !== undefined ? { type: download.type } : {}),
      ...(download?.savedFileName !== undefined ? { savedFileName: download.savedFileName } : {}),
    }) === "audio";
  return {
    downloadId,
    filePath,
    isAudio,
    subtitle: download?.channel ?? download?.uploader ?? null,
    thumbnail: cachedThumbnail ?? null,
    title: download?.title ?? snapshot?.title ?? fallbackTitle,
  };
};

/**
 * Rebuild player input for the first persisted playlist item that still has media.
 *
 * **Example** (Skip empty paths)
 *
 * ```ts
 * import { resolveRestoredPlaybackInput } from "./TranscriptPlaybackSource.model.js"
 * resolveRestoredPlaybackInput({ downloadIds: [], records: emptyRecords, snapshots: {}, fallbackTitle: "t", classifyMediaKind: () => "video" }) // => null
 * ```
 *
 * @category utilities
 * @since 0.0.0
 */
export const resolveRestoredPlaybackInput = (input: {
  readonly classifyMediaKind: ClassifySourceMediaKind;
  readonly downloadIds: readonly string[];
  readonly fallbackTitle: string;
  readonly records: ReadonlyMap<string, PlaybackDownloadRecord>;
  readonly snapshots: Readonly<Record<string, PlaybackTranscriptSnapshot | null | undefined>>;
}): EnsurePlaybackSessionInput | null => {
  for (const downloadId of input.downloadIds) {
    const playbackInput = buildTranscriptPlaybackInput({
      classifyMediaKind: input.classifyMediaKind,
      download: findDownloadRecord(input.records, downloadId),
      downloadId,
      fallbackTitle: input.fallbackTitle,
      snapshot: input.snapshots[downloadId] ?? null,
    });
    if (playbackInput.filePath !== null && playbackInput.filePath.length > 0) {
      return playbackInput;
    }
  }
  return null;
};
