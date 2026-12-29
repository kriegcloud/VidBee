import type { TaskOutput } from "./types.js";

// ProfileExecutor deliberately leaves another source's manifest untouched on exact file reuse.
// Only that single-member result can use the normal file check instead of collection checks.
export const isReusedProfileFile = (output: TaskOutput): boolean =>
  output.collectionSummary === undefined &&
  output.outputDirectory === undefined &&
  output.fileCount === 1 &&
  output.skippedCount === 1 &&
  (output.failedCount ?? 0) === 0 &&
  (output.downloadedCount ?? 0) === 0 &&
  output.memberPaths?.length === 1 &&
  output.memberPaths[0] === output.filePath;
