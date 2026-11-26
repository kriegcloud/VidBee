import { LiteralKit } from "@vidbee/schema/LiteralKit";
import { dual } from "effect/Function";
import * as HashMap from "effect/HashMap";
import * as S from "effect/Schema";

const EnsurePlaybackSessionInputSchema = S.Struct({
  downloadId: S.String,
  filePath: S.NullOr(S.String),
  isAudio: S.Boolean,
  subtitle: S.NullOr(S.String),
  thumbnail: S.NullOr(S.String),
  title: S.String,
});
const PlaybackDownloadRecordSchema = S.Struct({
  channel: S.String.pipe(S.NullOr, S.optionalKey),
  downloadPath: S.String.pipe(S.NullOr, S.optionalKey),
  filePath: S.String.pipe(S.NullOr, S.optionalKey),
  id: S.String,
  savedFileName: S.String.pipe(S.NullOr, S.optionalKey),
  taskKind: S.optionalKey(S.String),
  title: S.String.pipe(S.NullOr, S.optionalKey),
  type: S.optionalKey(S.String),
  uploader: S.String.pipe(S.NullOr, S.optionalKey),
});
const PlaybackTranscriptSnapshotSchema = S.Struct({
  sourceFilePath: S.String.pipe(S.NullOr, S.optionalKey),
  title: S.String.pipe(S.NullOr, S.optionalKey),
});

const ClassifySourceInput = S.Struct({
  filePath: S.String.pipe(S.NullOr, S.optionalKey),
  savedFileName: S.String.pipe(S.NullOr, S.optionalKey),
  type: S.String.pipe(S.NullOr, S.optionalKey),
  url: S.String.pipe(S.NullOr, S.optionalKey),
});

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
export type ClassifySourceMediaKind = (input: typeof ClassifySourceInput.Type) => SourceMediaKind;

/**
 * Input required to ensure or replace a transcript playback session.
 *
 * @category models
 * @since 0.0.0
 */
export type EnsurePlaybackSessionInput = typeof EnsurePlaybackSessionInputSchema.Type;

/**
 * Minimal download record fields needed for playback source resolution.
 *
 * @category models
 * @since 0.0.0
 */
export type PlaybackDownloadRecord = typeof PlaybackDownloadRecordSchema.Type;

/**
 * Snapshot fields consumed when building playback input.
 *
 * @category models
 * @since 0.0.0
 */
export type PlaybackTranscriptSnapshot = typeof PlaybackTranscriptSnapshotSchema.Type;

const SourceBuildData = S.Struct({
  cachedThumbnail: S.String.pipe(S.NullOr, S.optionalKey),
  download: S.NullOr(PlaybackDownloadRecordSchema),
  downloadId: S.String,
  fallbackTitle: S.String,
  snapshot: S.NullOr(PlaybackTranscriptSnapshotSchema),
});
type SourceBuildDataType = typeof SourceBuildData.Type;
interface SourceBuildInput extends SourceBuildDataType {
  readonly classifyMediaKind: ClassifySourceMediaKind;
}
const SourceRestoreData = S.Struct({
  downloadIds: S.Array(S.String),
  fallbackTitle: S.String,
  records: S.ReadonlyMap(S.String, PlaybackDownloadRecordSchema),
  snapshots: S.Record(S.String, PlaybackTranscriptSnapshotSchema.pipe(S.NullOr, S.UndefinedOr)),
});
type SourceRestoreDataType = typeof SourceRestoreData.Type;
interface SourceRestoreInput extends SourceRestoreDataType {
  readonly classifyMediaKind: ClassifySourceMediaKind;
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
export const buildTranscriptPlaybackInput = (input: SourceBuildInput): EnsurePlaybackSessionInput => {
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
export const resolveRestoredPlaybackInput = (input: SourceRestoreInput): EnsurePlaybackSessionInput | null => {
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
