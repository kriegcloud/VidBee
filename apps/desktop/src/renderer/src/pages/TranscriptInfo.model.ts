import * as A from "effect/Array";
import * as Str from "effect/String";
import type { DownloadCookieSource } from "@vidbee/task-queue/Task.model";

/**
 * Details shown in the transcript information pane.
 *
 * **Example** (An empty transcript)
 *
 * ```ts
 * import type { TranscriptInfoFields } from "./TranscriptInfo.model.js"
 * export const info: TranscriptInfoFields = { segmentCount: 0, speakerCount: 0 }
 * ```
 *
 * @category models
 * @since 0.0.0
 */
export interface TranscriptInfoFields {
  asrTier?: string | null | undefined;
  audioCodec?: string | null;
  channel?: string | null;
  codec?: string | null;
  completedAt?: number | null;
  configuredCookieSources?: DownloadCookieSource[];
  cookieSources?: DownloadCookieSource[] | null;
  createdAt?: number | null;
  description?: string | null;
  downloadedAt?: number | null;
  downloadPath?: string | null;
  durationMs?: number;
  fileName?: string | null;
  fileSize?: number | null;
  format?: string | null;
  formatNote?: string | null;
  fps?: string | null;
  language?: string | null;
  platformDomain?: string | null;
  platformLabel?: string | null;
  playlist?: string | null;
  protocol?: string | null;
  quality?: string | null;
  segmentCount: number;
  sourceKind?: "asr" | "captions" | null;
  speakerCount: number;
  startedAt?: number | null;
  subscription?: string | null;
  tags?: string | null;
  url?: string | null;
  videoCodec?: string | null;
  views?: string | null;
  width?: string | null;
}

/**
 * Take the last path segment from a local file path.
 *
 * **Example** (Read the local media filename)
 *
 * ```ts
 * import { fileNameFromPath } from "./TranscriptInfo.model.js"
 * fileNameFromPath("/captures/clip.mkv") // => "clip.mkv"
 * ```
 *
 * @category utilities
 * @since 0.0.0
 */
export const fileNameFromPath = (path: string | null | undefined): string | null => {
  if (path == null || path === "") return null;
  const name = Str.trim(A.lastNonEmpty(Str.split(/[/\\]/)(path)));
  return name === "" ? null : name;
};
