import * as A from "effect/Array";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Result from "effect/Result";
import * as S from "effect/Schema";
import * as Str from "effect/String";
import { PathResult, Validation } from "../../shared/Downloads.model.js";
import { Files } from "./Files.service.js";
import { mediaFileDialogFilters } from "./LocalMediaDialog.model.js";
import { carry, tryHost } from "./MediaFiles.driver.js";
import type { ExportVideoSource, SharePayload } from "../../shared/Downloads.model.js";
import type { SaveMarkdownOptions, SaveTextOptions } from "./Files.service.js";
import type { MainFailure } from "./MainFailure.errors.js";

/**
 * File stats used by existence, open and delete.
 *
 * @category models
 * @since 0.0.0
 */
export interface FileStat {
  readonly isDirectory: () => boolean;
  readonly isFile: () => boolean;
}

/**
 * One native dialog filter.
 *
 * @category models
 * @since 0.0.0
 */
export interface DialogFilter {
  readonly extensions: ReadonlyArray<string>;
  readonly name: string;
}

/**
 * Hosts for dialogs, shell, clipboard and filesystem. Share capture stays injected.
 *
 * @category models
 * @since 0.0.0
 */
export interface FilesHosts {
  readonly attributeMarkdown: (content: string, thinkingLabel: string | undefined) => string;
  readonly captureShare: (payload: SharePayload, imageCount: number | undefined) => Promise<ReadonlyArray<Uint8Array>>;
  readonly clipboardRead: (format: string) => string;
  readonly copyFile: (filePath: string) => Promise<void>;
  readonly embedMarkdown: (content: string, threadId: string | undefined) => Promise<string>;
  readonly fileUrlToPath: (url: string) => string;
  readonly focused: () => boolean;
  readonly homedir: () => string;
  readonly isWebUrl: (url: string) => boolean;
  readonly notify: (
    title: string,
    body: string
  ) => {
    readonly supported: boolean;
    readonly onClick: (handle: () => void) => void;
    readonly show: () => void;
  };
  readonly openExternal: (url: string) => Promise<void>;
  readonly openPath: (filePath: string) => Promise<string>;
  readonly platform: string;
  readonly portableDir: string | null;
  readonly readdir: (filePath: string) => Promise<ReadonlyArray<string>>;
  readonly readSample: (filePath: string) => Promise<Uint8Array>;
  readonly reveal: (filePath: string) => void;
  readonly rmdir: (filePath: string) => Promise<void>;
  readonly saveShareParts: (
    directory: string,
    images: ReadonlyArray<Uint8Array>,
    defaultFileName: string
  ) => Promise<{ readonly path: string; readonly count: number }>;
  readonly share: (fileName: string, data: Uint8Array) => Promise<boolean>;
  readonly showOpen: (options: {
    readonly filters?: ReadonlyArray<DialogFilter>;
    readonly properties: ReadonlyArray<string>;
    readonly focused: boolean;
  }) => Promise<{ readonly canceled: boolean; readonly filePaths: ReadonlyArray<string> }>;
  readonly showSave: (options: {
    readonly defaultPath: string;
    readonly filters: ReadonlyArray<DialogFilter>;
    readonly focused: boolean;
  }) => Promise<{ readonly canceled: boolean; readonly filePath?: string }>;
  readonly sourceMarkdown: (content: string, source: ExportVideoSource | undefined) => string;
  readonly stat: (filePath: string) => Promise<FileStat>;
  readonly trace: (event: string) => void;
  readonly unlink: (filePath: string) => Promise<void>;
  readonly writeBytes: (filePath: string, bytes: Uint8Array) => Promise<void>;
  readonly writePdf: (filePath: string, options: SaveMarkdownOptions) => Promise<void>;
  readonly writeText: (filePath: string, content: string) => Promise<void>;
  readonly xdgDownload: () => string;
}

const posixParts = (filePath: string): { readonly absolute: boolean; readonly parts: Array<string> } => {
  const absolute = Str.startsWith("/")(filePath);
  const parts: Array<string> = [];
  for (const part of Str.split("/")(filePath)) {
    if (Str.isEmpty(part) || part === ".") continue;
    if (part === "..") {
      const previous = parts[parts.length - 1];
      if (previous !== undefined && previous !== "..") parts.pop();
      else if (!absolute) parts.push("..");
      continue;
    }
    parts.push(part);
  }
  return { absolute, parts };
};

const posixNormalize = (filePath: string): string => {
  if (Str.isEmpty(filePath)) return ".";
  const { absolute, parts } = posixParts(filePath);
  const body = A.join(parts, "/");
  if (absolute) return Str.isEmpty(body) ? "/" : `/${body}`;
  return Str.isEmpty(body) ? "." : body;
};

const posixJoin = (left: string, right: string): string => {
  if (Str.startsWith("/")(right)) return posixNormalize(right);
  if (Str.isEmpty(left)) return posixNormalize(right);
  return posixNormalize(`${Str.replace(/\/+$/, "")(left)}/${right}`);
};

const posixBasename = (filePath: string): string => {
  const stripped = Str.replace(/\/+$/, "")(filePath);
  const body = Str.isEmpty(stripped) ? (Str.isEmpty(filePath) ? "" : "/") : stripped;
  return Option.match(Str.lastIndexOf("/")(body), {
    onNone: () => body,
    onSome: (index) => Str.slice(index + 1)(body),
  });
};

const posixExtname = (filePath: string): string => {
  const name = posixBasename(filePath);
  return Option.match(Str.lastIndexOf(".")(name), {
    onNone: () => "",
    onSome: (dot) => (dot <= 0 ? "" : Str.slice(dot)(name)),
  });
};

const posixDirname = (filePath: string): string => {
  const stripped = Str.replace(/\/+$/, "")(filePath);
  if (Str.isEmpty(stripped)) return Str.isEmpty(filePath) ? "." : "/";
  return Option.match(Str.lastIndexOf("/")(stripped), {
    onNone: () => ".",
    onSome: (index) => (index === 0 ? "/" : Str.slice(0, index)(stripped)),
  });
};

/**
 * Quote and trim a dialog or clipboard path the way the legacy facade does.
 *
 * **Example** (Drop wrapping quotes)
 *
 * ```ts
 * import { sanitizePath } from "./Files.layer.js"
 * sanitizePath("  'clip.mp4'  ") === "clip.mp4"
 * ```
 *
 * @category utilities
 * @since 0.0.0
 */
export const sanitizePath = (target: string): string => Str.replace(/^['"]|['"]$/g, "")(Str.trim(target));

const hostCode = (failure: MainFailure): string | undefined => {
  const original = failure.original;
  if (typeof original === "object" && original !== null && "code" in original) {
    const code = original.code;
    return typeof code === "string" ? code : undefined;
  }
  return undefined;
};

const missingAsNull = <A>(operation: Effect.Effect<A, MainFailure>): Effect.Effect<A | null, MainFailure> =>
  operation.pipe(
    Effect.catchIf(
      (failure) => hostCode(failure) === "ENOENT",
      () => Effect.succeed(null)
    )
  );

const decodePath = (filePath: string): Effect.Effect<PathResult, MainFailure> => {
  const decoded = S.decodeResult(PathResult)({ path: filePath });
  return Result.isSuccess(decoded) ? Effect.succeed(decoded.success) : Effect.fail(carry("path", decoded.failure));
};

const decodeValidation = (valid: boolean, reason?: string): Effect.Effect<Validation, MainFailure> => {
  const decoded = S.decodeResult(Validation)(
    reason === undefined ? { valid } : { valid, reason: { _tag: "RpcValue", value: reason } }
  );
  return Result.isSuccess(decoded) ? Effect.succeed(decoded.success) : Effect.fail(carry("cookies", decoded.failure));
};

const openSelection = (hosts: FilesHosts, properties: ReadonlyArray<string>, filters?: ReadonlyArray<DialogFilter>) =>
  tryHost("dialog", () =>
    hosts.showOpen({
      ...(filters === undefined ? {} : { filters }),
      properties,
      focused: hosts.focused(),
    })
  );

const saveDirectory = (hosts: FilesHosts): string => (hosts.portableDir !== null ? hosts.portableDir : hosts.homedir());

const saveDialog = (hosts: FilesHosts, defaultFileName: string, filters: ReadonlyArray<DialogFilter>) => {
  hosts.trace("download-dir");
  return tryHost("dialog", () =>
    hosts.showSave({
      defaultPath: posixJoin(saveDirectory(hosts), defaultFileName),
      filters,
      focused: hosts.focused(),
    })
  );
};

const chosenSave = (result: {
  readonly canceled: boolean;
  readonly filePath?: string;
}): Effect.Effect<string | null, MainFailure> =>
  Effect.succeed(
    result.canceled || result.filePath === undefined || Str.isEmpty(result.filePath)
      ? null
      : posixNormalize(sanitizePath(result.filePath))
  );

const namedOr = (fileName: string, fallback: string): string => (Str.isEmpty(fileName) ? fallback : fileName);

const withSuffix = (fileName: string, suffix: string): string =>
  Str.endsWith(suffix)(Str.toLowerCase(fileName)) ? fileName : `${fileName}${suffix}`;

const extensionName = (fileName: string): string => {
  const extension = Str.replace(".", "")(posixExtname(fileName));
  return Str.isEmpty(extension) ? "txt" : extension;
};

/**
 * Native file service. A thrown write stays the same object inside `MainFailure`.
 *
 * **Example** (Sanitize a quoted path)
 *
 * ```ts
 * import { sanitizePath } from "./Files.layer.js"
 * sanitizePath('"clip.mp4"') === "clip.mp4"
 * ```
 *
 * @category layers
 * @since 0.0.0
 */
export const layer = (hosts: FilesHosts) => {
  const selectDirectory = Effect.fn("Files.selectDirectory")(function* (): Effect.fn.Return<
    string | null,
    MainFailure
  > {
    hosts.trace("dialog");
    const result = yield* openSelection(hosts, ["openDirectory", "createDirectory"]);
    if (result.canceled || result.filePaths.length === 0) return null;
    return result.filePaths[0] ?? null;
  });
  const selectFile = Effect.fn("Files.selectFile")(function* (): Effect.fn.Return<string | null, MainFailure> {
    hosts.trace("dialog");
    const result = yield* openSelection(hosts, ["openFile"]);
    if (result.canceled || result.filePaths.length === 0) return null;
    return result.filePaths[0] ?? null;
  });
  const selectMediaFiles = Effect.fn("Files.selectMediaFiles")(function* (): Effect.fn.Return<
    ReadonlyArray<string>,
    MainFailure
  > {
    hosts.trace("dialog");
    const result = yield* openSelection(hosts, ["openFile", "multiSelections"], mediaFileDialogFilters());
    if (result.canceled || result.filePaths.length === 0) return [];
    return result.filePaths;
  });
  const saveTextFile = Effect.fn("Files.saveTextFile")(function* (
    options: SaveTextOptions
  ): Effect.fn.Return<PathResult | null, MainFailure> {
    const fileName = posixBasename(namedOr(options.defaultFileName, "transcript.txt"));
    const extension = extensionName(fileName);
    const saved = yield* saveDialog(hosts, fileName, [
      { extensions: [extension], name: extension === "md" ? "Markdown" : "Text" },
    ]);
    const normalized = yield* chosenSave(saved);
    if (normalized === null) return null;
    let content = yield* tryHost("export", () => hosts.embedMarkdown(options.content, options.threadId));
    if (options.threadId !== undefined && Str.isNonEmpty(options.threadId)) {
      content = hosts.attributeMarkdown(content, options.thinkingLabel);
    }
    if (extension === "md") content = hosts.sourceMarkdown(content, options.source);
    hosts.trace("write");
    yield* tryHost("write", () => hosts.writeText(normalized, content));
    return yield* decodePath(normalized);
  });
  const saveMarkdownPdf = Effect.fn("Files.saveMarkdownPdf")(function* (
    options: SaveMarkdownOptions
  ): Effect.fn.Return<PathResult | null, MainFailure> {
    const fileName = withSuffix(posixBasename(namedOr(options.defaultFileName, "VidBeep.pdf")), ".pdf");
    const saved = yield* saveDialog(hosts, fileName, [{ extensions: ["pdf"], name: "PDF" }]);
    const normalized = yield* chosenSave(saved);
    if (normalized === null) return null;
    hosts.trace("pdf");
    yield* tryHost("pdf", () => hosts.writePdf(normalized, options));
    return yield* decodePath(normalized);
  });
  const saveBinaryFile = Effect.fn("Files.saveBinaryFile")(function* (options: {
    readonly data: Uint8Array;
    readonly defaultFileName: string;
  }): Effect.fn.Return<PathResult | null, MainFailure> {
    const fileName = withSuffix(posixBasename(namedOr(options.defaultFileName, "VidBeep.png")), ".png");
    const saved = yield* saveDialog(hosts, fileName, [{ extensions: ["png"], name: "PNG" }]);
    const normalized = yield* chosenSave(saved);
    if (normalized === null) return null;
    hosts.trace("write");
    yield* tryHost("write", () => hosts.writeBytes(normalized, options.data));
    return yield* decodePath(normalized);
  });
  const saveSplitShareImage = Effect.fn("Files.saveSplitShareImage")(function* (options: {
    readonly payload: SharePayload;
    readonly defaultFileName: string;
    readonly imageCount?: number;
  }): Effect.fn.Return<{ readonly path: string; readonly count: number } | null, MainFailure> {
    hosts.trace("dialog");
    const selected = yield* openSelection(hosts, ["openDirectory", "createDirectory"]);
    if (selected.canceled || selected.filePaths.length === 0) return null;
    const directory = selected.filePaths[0];
    if (directory === undefined || Str.isEmpty(directory)) return null;
    const images = yield* tryHost("capture", () => hosts.captureShare(options.payload, options.imageCount));
    return yield* tryHost("share", () => hosts.saveShareParts(directory, images, options.defaultFileName));
  });
  const shareFile = Effect.fn("Files.shareFile")(function* (options: {
    readonly data: Uint8Array;
    readonly fileName: string;
  }): Effect.fn.Return<boolean, MainFailure> {
    if (hosts.platform !== "darwin") return false;
    return yield* tryHost("share", () => hosts.share(options.fileName, options.data));
  });
  const validateCookiesFile = Effect.fn("Files.validateCookiesFile")(function* (
    filePath: string
  ): Effect.fn.Return<Validation, MainFailure> {
    if (Str.isEmpty(filePath)) return yield* decodeValidation(false, "not-found");
    const normalized = posixNormalize(sanitizePath(filePath));
    const sample = yield* missingAsNull(tryHost("cookies", () => hosts.readSample(normalized)));
    if (sample === null) return yield* decodeValidation(false, "not-found");
    const text = new TextDecoder().decode(sample);
    if (sample.length >= 16 && Str.startsWith("SQLite format 3")(text)) {
      return yield* decodeValidation(false, "sqlite");
    }
    if (sample.includes(0)) return yield* decodeValidation(false, "binary");
    const looksNetscape =
      Str.includes("# Netscape HTTP Cookie File")(text) ||
      Str.includes("# HTTP Cookie File")(text) ||
      /^[#\s]/.test(text) ||
      /\t(TRUE|FALSE)\t/i.test(text);
    if (!looksNetscape) return yield* decodeValidation(false, "not-netscape");
    return yield* decodeValidation(true);
  });
  const openFileLocation = Effect.fn("Files.openFileLocation")(function* (
    filePath: string
  ): Effect.fn.Return<boolean, MainFailure> {
    if (Str.isEmpty(filePath)) return false;
    const normalized = posixNormalize(sanitizePath(filePath));
    const stats = yield* tryHost("stat", () => hosts.stat(normalized)).pipe(Effect.orElseSucceed(() => null));
    if (stats !== null && stats.isFile()) {
      hosts.trace("reveal");
      hosts.reveal(normalized);
      return true;
    }
    const target = stats !== null && stats.isDirectory() ? normalized : posixDirname(normalized);
    const opened = yield* tryHost("open", () => hosts.openPath(target));
    return opened.length === 0;
  });
  const openFile = Effect.fn("Files.openFile")(function* (filePath: string): Effect.fn.Return<boolean, MainFailure> {
    if (Str.isEmpty(filePath)) return false;
    const normalized = posixNormalize(sanitizePath(filePath));
    const stats = yield* tryHost("stat", () => hosts.stat(normalized)).pipe(Effect.orElseSucceed(() => null));
    if (stats === null || !(stats.isFile() || stats.isDirectory())) return false;
    const opened = yield* tryHost("open", () => hosts.openPath(normalized));
    return opened.length === 0;
  });
  const copyFileToClipboard = Effect.fn("Files.copyFileToClipboard")(function* (
    filePath: string
  ): Effect.fn.Return<boolean, MainFailure> {
    if (Str.isEmpty(filePath)) return false;
    const normalized = posixNormalize(sanitizePath(filePath));
    const stats = yield* tryHost("stat", () => hosts.stat(normalized));
    if (!stats.isFile()) return false;
    hosts.trace("clipboard-write");
    yield* tryHost("clipboard", () => hosts.copyFile(normalized));
    return true;
  });
  const openExternal = Effect.fn("Files.openExternal")(function* (url: string): Effect.fn.Return<boolean, MainFailure> {
    if (!hosts.isWebUrl(url)) return false;
    yield* tryHost("open", () => hosts.openExternal(url));
    return true;
  });
  const openMacFilesAndFoldersSettings = Effect.fn("Files.openMacFilesAndFoldersSettings")(
    function* (): Effect.fn.Return<boolean, MainFailure> {
      if (hosts.platform !== "darwin") return false;
      const urls = [
        "x-apple.systempreferences:com.apple.preference.security?Privacy_FilesAndFolders",
        "x-apple.systempreferences:com.apple.settings.PrivacySecurity.extension?Privacy_FilesAndFolders",
      ];
      for (const url of urls) {
        const opened = yield* Effect.exit(tryHost("open", () => hosts.openExternal(url)));
        if (Exit.isSuccess(opened)) return true;
      }
      return false;
    }
  );
  const fileExists = Effect.fn("Files.fileExists")(function* (
    filePath: string
  ): Effect.fn.Return<boolean, MainFailure> {
    if (Str.isEmpty(filePath)) return false;
    const normalized = posixNormalize(sanitizePath(filePath));
    const stats = yield* tryHost("stat", () => hosts.stat(normalized)).pipe(Effect.orElseSucceed(() => null));
    return stats !== null && stats.isFile();
  });
  const deleteFile = Effect.fn("Files.deleteFile")(function* (
    filePath: string,
    allowMissing = false
  ): Effect.fn.Return<boolean, MainFailure> {
    if (Str.isEmpty(filePath)) return false;
    const normalized = posixNormalize(sanitizePath(filePath));
    const stats = yield* missingAsNull(tryHost("stat", () => hosts.stat(normalized)));
    if (stats === null) return allowMissing;
    if (stats.isFile()) {
      yield* tryHost("unlink", () => hosts.unlink(normalized)).pipe(
        Effect.catchIf(
          (failure) => hostCode(failure) === "ENOENT",
          () => Effect.void
        )
      );
      return true;
    }
    if (stats.isDirectory()) {
      const entries = yield* tryHost("readdir", () => hosts.readdir(normalized));
      if (entries.length === 0) {
        yield* tryHost("rmdir", () => hosts.rmdir(normalized));
        return true;
      }
    }
    return false;
  });
  return Layer.sync(Files, () =>
    Files.of({
      readClipboardFilePaths: Effect.sync(() => {
        hosts.trace("clipboard");
        if (hosts.platform !== "darwin") return [];
        try {
          const raw = hosts.clipboardRead("public.file-url");
          if (Str.isEmpty(Str.trim(raw))) return [];
          return A.filterMap(Str.split(/\r?\n/)(raw), (line) => {
            const trimmed = Str.trim(line);
            if (Str.isEmpty(trimmed)) return Result.failVoid;
            if (!Str.startsWith("file:")(Str.toLowerCase(trimmed))) return Result.succeed(trimmed);
            try {
              return Result.succeed(hosts.fileUrlToPath(trimmed));
            } catch {
              return Result.succeed(trimmed);
            }
          });
        } catch {
          return [];
        }
      }),
      selectDirectory: selectDirectory(),
      selectFile: selectFile(),
      selectMediaFiles: selectMediaFiles(),
      saveTextFile,
      saveMarkdownPdf,
      saveBinaryFile,
      saveSplitShareImage,
      shareFile,
      validateCookiesFile,
      getDefaultDownloadPath: Effect.sync(() => {
        if (hosts.portableDir !== null && Str.isNonEmpty(hosts.portableDir)) return hosts.portableDir;
        if (hosts.platform === "linux" || hosts.platform === "freebsd") {
          hosts.trace("xdg");
          const xdg = Str.trim(hosts.xdgDownload());
          if (Str.isNonEmpty(xdg)) return xdg;
        }
        return posixJoin(hosts.homedir(), "Downloads");
      }),
      openFileLocation,
      openFile,
      copyFileToClipboard,
      openExternal,
      openMacFilesAndFoldersSettings: openMacFilesAndFoldersSettings(),
      showDownloadCompletedNotification: Effect.fn("Files.showDownloadCompletedNotification")(function* (input: {
        readonly title: string;
        readonly body: string;
        readonly filePaths: ReadonlyArray<string>;
        readonly downloadPath: string;
      }): Effect.fn.Return<boolean, MainFailure> {
        const notification = hosts.notify(input.title, input.body);
        if (!notification.supported) return false;
        notification.onClick(() => {
          hosts.trace("notification-click");
        });
        notification.show();
        hosts.trace("show");
        return true;
      }),
      fileExists,
      deleteFile,
    })
  );
};
