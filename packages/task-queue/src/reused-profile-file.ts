import type { TaskOutput } from "./types.js";

/**
 * Recognizes a single original reused by profile capture without writing a new manifest.
 * The caller still checks that the original exists and has a positive size.
 *
 * @category predicates
 * @since 0.0.0
 */
export const isReusedProfileFile = (output: TaskOutput): boolean =>
  output.collectionSummary === undefined &&
  output.outputDirectory === undefined &&
  output.fileCount === 1 &&
  output.skippedCount === 1 &&
  (output.failedCount ?? 0) === 0 &&
  (output.downloadedCount ?? 0) === 0 &&
  output.memberPaths?.length === 1 &&
  output.memberPaths[0] === output.filePath;
