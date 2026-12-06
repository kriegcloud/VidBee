import { $DesktopId } from "@vidbee/identity/packages";
import * as Context from "effect/Context";
import type * as Effect from "effect/Effect";
import type { PathResult, SharePayload, Validation } from "../../shared/Downloads.model.js";
import type { LegacyOwnerRejection } from "./LegacyOwnerRejection.model.js";
import type { MainFailure } from "./MainFailure.errors.js";

const $I = $DesktopId.create("main/lib/Files.service");

/**
 * Text export request. Omitted thread and source fields stay omitted.
 *
 * @category type-level
 * @since 0.0.0
 */
export interface SaveTextOptions {
  readonly content: string;
  readonly defaultFileName: string;
  readonly source?: { readonly url: string; readonly label?: string | undefined } | undefined;
  readonly thinkingLabel?: string | undefined;
  readonly threadId?: string | undefined;
}
/**
 * Markdown PDF export request.
 *
 * @category type-level
 * @since 0.0.0
 */
export interface SaveMarkdownOptions {
  readonly defaultFileName: string;
  readonly markdown: string;
  readonly source?: { readonly url: string; readonly label?: string | undefined } | undefined;
  readonly thinkingLabel?: string | undefined;
  readonly threadId?: string | undefined;
  readonly title?: string | undefined;
}
/**
 * Native file, dialog, shell and notification operations. `allowMissing` defaults to false at the implementation boundary.
 *
 * **Example** (Read the files contract)
 *
 * ```ts
 * import { Files } from "./Files.service.js"
 * void Files
 * ```
 *
 * @category services
 * @since 0.0.0
 */
export class Files extends Context.Service<
  Files,
  {
    readonly readClipboardFilePaths: Effect.Effect<ReadonlyArray<string>, MainFailure | LegacyOwnerRejection>;
    readonly selectDirectory: Effect.Effect<string | null, MainFailure | LegacyOwnerRejection>;
    readonly selectFile: Effect.Effect<string | null, MainFailure | LegacyOwnerRejection>;
    readonly selectMediaFiles: Effect.Effect<ReadonlyArray<string>, MainFailure | LegacyOwnerRejection>;
    readonly saveTextFile: (
      options: SaveTextOptions
    ) => Effect.Effect<PathResult | null, MainFailure | LegacyOwnerRejection>;
    readonly saveMarkdownPdf: (
      options: SaveMarkdownOptions
    ) => Effect.Effect<PathResult | null, MainFailure | LegacyOwnerRejection>;
    readonly saveBinaryFile: (options: {
      readonly data: Uint8Array;
      readonly defaultFileName: string;
    }) => Effect.Effect<PathResult | null, MainFailure | LegacyOwnerRejection>;
    readonly saveImageCopy: (options: {
      readonly data: Uint8Array;
      readonly sourcePath: string;
      readonly extension: "jpg" | "png";
    }) => Effect.Effect<PathResult | null, MainFailure | LegacyOwnerRejection>;
    readonly saveSplitShareImage: (options: {
      readonly payload: SharePayload;
      readonly defaultFileName: string;
      readonly imageCount?: number | undefined;
    }) => Effect.Effect<{ readonly path: string; readonly count: number } | null, MainFailure | LegacyOwnerRejection>;
    readonly shareFile: (options: {
      readonly data: Uint8Array;
      readonly fileName: string;
    }) => Effect.Effect<boolean, MainFailure | LegacyOwnerRejection>;
    readonly validateCookiesFile: (filePath: string) => Effect.Effect<Validation, MainFailure | LegacyOwnerRejection>;
    readonly getDefaultDownloadPath: Effect.Effect<string, MainFailure | LegacyOwnerRejection>;
    readonly openFileLocation: (filePath: string) => Effect.Effect<boolean, MainFailure | LegacyOwnerRejection>;
    readonly openFile: (filePath: string) => Effect.Effect<boolean, MainFailure | LegacyOwnerRejection>;
    readonly copyFileToClipboard: (filePath: string) => Effect.Effect<boolean, MainFailure | LegacyOwnerRejection>;
    readonly openExternal: (url: string) => Effect.Effect<boolean, MainFailure | LegacyOwnerRejection>;
    readonly openMacFilesAndFoldersSettings: Effect.Effect<boolean, MainFailure | LegacyOwnerRejection>;
    readonly showDownloadCompletedNotification: (input: {
      readonly title: string;
      readonly body: string;
      readonly filePaths: ReadonlyArray<string>;
      readonly downloadPath: string;
    }) => Effect.Effect<boolean, MainFailure | LegacyOwnerRejection>;
    readonly fileExists: (filePath: string) => Effect.Effect<boolean, MainFailure | LegacyOwnerRejection>;
    readonly deleteFile: (
      filePath: string,
      allowMissing?: boolean
    ) => Effect.Effect<boolean, MainFailure | LegacyOwnerRejection>;
  }
>()($I`Files`) {}
