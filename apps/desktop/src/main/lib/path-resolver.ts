import {
  resolveAutoVideoDownloadPath as resolveSharedVideoDownloadPath,
  sanitizeFolderName as sanitizeSharedFolderName,
} from "@vidbee/downloader-core/output-path";
import { dual } from "effect/Function";
import * as P from "effect/Predicate";
import * as Str from "effect/String";
import type { AppSettings } from "../../shared/types";

type DownloadOptions = typeof import("../../shared/types/Desktop.model.js").DownloadOptions.Encoded;

/**
 * Strip unsafe path characters from a folder label before it is joined under the download root.
 *
 * **Example** (Sanitize a channel folder)
 *
 * ```ts
 * import { sanitizeFolderName } from "./path-resolver.js";
 * sanitizeFolderName("My Channel");
 * ```
 *
 * @category utilities
 * @since 0.0.0
 */
export const sanitizeFolderName = sanitizeSharedFolderName;

/**
 * Build the automatic per-uploader download folder under the configured root.
 *
 * **Example** (Resolve with uploader metadata)
 *
 * ```ts
 * import { resolveAutoVideoDownloadPath } from "./path-resolver.js";
 * resolveAutoVideoDownloadPath("/dl", { uploader: "chan" }, false);
 * ```
 *
 * @category utilities
 * @since 0.0.0
 */
export const resolveAutoVideoDownloadPath = resolveSharedVideoDownloadPath;

const customPathSelected = (options: Pick<DownloadOptions, "customDownloadPath">): boolean => {
  const legacyProbe = options.customDownloadPath == null ? undefined : Str.trim(options.customDownloadPath);
  const customDownloadPath = options.customDownloadPath;
  return customDownloadPath !== undefined && P.isTruthy(legacyProbe);
};

const applyBody = (
  options: DownloadOptions,
  settings: Pick<AppSettings, "downloadPath" | "downloadWithoutChannelSubfolders">
): DownloadOptions => {
  if (customPathSelected(options)) {
    return options;
  }
  return {
    ...options,
    customDownloadPath: resolveAutoVideoDownloadPath(
      settings.downloadPath,
      {
        ...(options.title === undefined ? {} : { title: options.title }),
        ...(options.uploader === undefined ? {} : { uploader: options.uploader }),
      },
      settings.downloadWithoutChannelSubfolders
    ),
  };
};

/**
 * Attach the automatic channel folder when the caller did not pick a custom
 * directory. Playlist, subscription, and user-selected folders keep the path
 * they already set.
 *
 * **Example** (Keep a custom path)
 *
 * ```ts
 * import { applyAutoVideoDownloadPath } from "./path-resolver.js";
 * const kept = applyAutoVideoDownloadPath(
 *   { url: "u", type: "video", format: "best", customDownloadPath: "/tmp" },
 *   { downloadPath: "/dl", downloadWithoutChannelSubfolders: false }
 * );
 * kept.customDownloadPath === "/tmp";
 * ```
 *
 * @category utilities
 * @since 0.0.0
 */
export const applyAutoVideoDownloadPath: {
  (
    options: DownloadOptions,
    settings: Pick<AppSettings, "downloadPath" | "downloadWithoutChannelSubfolders">
  ): DownloadOptions;
  (
    settings: Pick<AppSettings, "downloadPath" | "downloadWithoutChannelSubfolders">
  ): (options: DownloadOptions) => DownloadOptions;
} = dual(2, applyBody);
