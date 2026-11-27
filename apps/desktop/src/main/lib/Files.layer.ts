import * as A from "effect/Array";
import * as Cause from "effect/Cause";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import * as Result from "effect/Result";
import * as S from "effect/Schema";
import * as Str from "effect/String";
import { PathResult, Validation } from "../../shared/Downloads.model.js";
import { Files } from "./Files.service.js";
import {
  ascii,
  clipboardCopyFailure,
  clipboardPlist,
  directoryDialogProperties,
  escapePlist,
  fileDialogProperties,
  fileErrorCode,
  fileSaveFilters,
  macFilesSettingsUrls,
  mediaDialogProperties,
  replaceAll,
  sanitizePath,
  utf8,
  utf16le,
  validateCookieSample,
  windowsClipboardCommand,
} from "./FilesPolicy.model.js";
import { mediaFileDialogFilters } from "./LocalMediaDialog.model.js";
import { MainFailure } from "./MainFailure.errors.js";
import { carry, tryHost, tryHostRecover } from "./MediaFiles.driver.js";
import type { SharePayload } from "../../shared/Downloads.model.js";
import type { SaveMarkdownOptions, SaveTextOptions } from "./Files.service.js";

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
  readonly extensions: Array<string>;
  readonly name: string;
}

/**
 * One opened cookie file. Allocation and raw read ownership stay in its native adapter.
 *
 * @category models
 * @since 0.0.0
 */
export interface CookieSampleFile {
  readonly close: () => Promise<void>;
  readonly readSample: () => Promise<Uint8Array>;
}

/**
 * Hosts for dialogs, shell, clipboard and filesystem. Share capture stays injected.
 *
 * @category models
 * @since 0.0.0
 */
export interface FilesHosts<Images extends ReadonlyArray<Uint8Array> = ReadonlyArray<Uint8Array>> {
  readonly attributeMarkdown: (content: string, thinkingLabel: string | undefined) => string;
  readonly captureShare: (payload: SharePayload, imageCount: number | undefined) => Promise<Images>;
  readonly clipboardRead: (format: string) => string;
  readonly embedMarkdown: (content: string, threadId: string | undefined) => Promise<string>;
  readonly execFile: (command: string, args: ReadonlyArray<string>) => Promise<void>;
  readonly fileUrlToPath: (url: string) => string;
  readonly focused: () => boolean;
  readonly homedir: () => string;
  readonly isWebUrl: (url: string) => boolean;
  readonly logError: (message: string, error?: unknown) => void;
  readonly logWarn: (message: string) => void;
  readonly notify: (
    title: string,
    body: string
  ) => {
    readonly supported: boolean;
    readonly onClick: (handle: Effect.Effect<void, MainFailure>) => void;
    readonly show: () => void;
  };
  readonly openCookieFile?: (filePath: string) => Promise<CookieSampleFile>;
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
    images: Images,
    defaultFileName: string
  ) => Promise<{ readonly path: string; readonly count: number }>;
  readonly share: (fileName: string, data: Uint8Array) => Promise<boolean>;
  readonly shareWithData?: (fileName: string, readData: () => Uint8Array) => Promise<boolean>;
  readonly showOpen: (options: {
    readonly filters?: ReadonlyArray<DialogFilter>;
    readonly properties: ReadonlyArray<string>;
    readonly parented: boolean;
  }) => Promise<{ readonly canceled: boolean; readonly filePaths: ReadonlyArray<string> }>;
  readonly showSave: (options: {
    readonly defaultPath: string;
    readonly filters: ReadonlyArray<DialogFilter>;
    readonly parented: boolean;
  }) => Promise<{ readonly canceled: boolean; readonly filePath?: string }>;
  readonly sourceMarkdown: (content: string, source: SaveTextOptions["source"]) => string;
  readonly stat: (filePath: string) => Promise<FileStat>;
  readonly toFileUrl: (filePath: string) => string;
  readonly trace: (event: string) => void;
  readonly unlink: (filePath: string) => Promise<void>;
  readonly writeBytes: (filePath: string, bytes: Uint8Array) => Promise<void>;
  readonly writeClipboard: (format: string, bytes: Uint8Array) => void;
  readonly writePdf: (filePath: string, options: SaveMarkdownOptions) => Promise<void>;
  readonly writeText: (filePath: string, content: string) => Promise<void>;
  readonly xdgDownload: () => string;
}

// The synchronous generator retains for-of's cached next and IteratorClose rules.
// It yields paths, never Effects; the native program owns every host operation.
function* notificationTargets(filePaths: ReadonlyArray<string>) {
  for (const filePath of filePaths) yield filePath;
}

const attempt = <A>(operation: string, run: () => A): Effect.Effect<A, MainFailure> =>
  Effect.try({ try: run, catch: (original) => carry(operation, original) });

const posixJoin = (paths: Path.Path, left: string, right: string): string => paths.join(left, right);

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
export { sanitizePath } from "./FilesPolicy.model.js";

// Keep the original zero-length test; a later property read may return another owner.
const hasSelection = <A>(values: ReadonlyArray<A>): values is A.NonEmptyReadonlyArray<A> => values.length !== 0;

const thrownOf = (failure: unknown): unknown => (S.is(MainFailure)(failure) ? failure.original : failure);

const hostCode = (failure: MainFailure): string | undefined => {
  const code = fileErrorCode(failure.original);
  return typeof code === "string" ? code : undefined;
};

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

const openSelection = (
  hosts: Pick<FilesHosts, "showOpen">,
  properties: ReadonlyArray<string>,
  parented: boolean,
  filters?: ReadonlyArray<DialogFilter>
) =>
  tryHost("dialog", () =>
    hosts.showOpen({
      ...(filters === undefined ? {} : { filters }),
      properties,
      parented,
    })
  );

const downloadDirectory = (
  hosts: Pick<FilesHosts, "trace" | "portableDir" | "homedir" | "platform" | "xdgDownload">,
  paths: Path.Path
): string => {
  const portable = hosts.portableDir;
  if (portable !== null) return portable;
  const fallback = posixJoin(paths, hosts.homedir(), "Downloads");
  if (hosts.platform === "linux" || hosts.platform === "freebsd") {
    hosts.trace("xdg");
    try {
      const xdg = Str.trim(hosts.xdgDownload());
      if (Str.isNonEmpty(xdg)) return xdg;
    } catch {
      return fallback;
    }
  }
  return fallback;
};

const saveDialog = (
  hosts: Pick<FilesHosts, "trace" | "showSave" | "focused" | "portableDir" | "homedir" | "platform" | "xdgDownload">,
  defaultFileName: string,
  filters: ReadonlyArray<DialogFilter>,
  paths: Path.Path
) => {
  hosts.trace("download-dir");
  return tryHost("dialog", () =>
    hosts.showSave({
      defaultPath: posixJoin(paths, downloadDirectory(hosts, paths), defaultFileName),
      filters,
      parented: hosts.focused(),
    })
  );
};

const chosenSave = (
  result: {
    readonly canceled: boolean;
    readonly filePath?: string;
  },
  paths: Path.Path
): Effect.Effect<string | null, MainFailure> => {
  if (result.canceled) return Effect.succeed(null);
  const hasPath = Boolean(result.filePath);
  if (!hasPath) return Effect.succeed(null);
  const selectedPath = result.filePath;
  if (selectedPath === undefined) return Effect.fail(carry("dialog", new Error("Missing selected save path")));
  return Effect.succeed(paths.normalize(sanitizePath(selectedPath)));
};

const namedOr = (fileName: string, fallback: string): string => {
  const hasName = Boolean(fileName);
  return hasName ? fileName : fallback;
};

const withSuffix = (fileName: string, suffix: string): string =>
  Str.endsWith(suffix)(Str.toLowerCase(fileName)) ? fileName : `${fileName}${suffix}`;

const extensionName = (fileName: string, paths: Path.Path): string => {
  const extension = Str.replace(".", "")(paths.extname(fileName));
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
const make = Effect.fnUntraced(function* <Images extends ReadonlyArray<Uint8Array>>(hosts: FilesHosts<Images>) {
  const paths = yield* Path.Path;
  const nullableStat = (target: string) =>
    tryHostRecover(
      "stat",
      () => hosts.stat(target),
      () => null
    );
  const selectDirectory = Effect.fnUntraced(function* (): Effect.fn.Return<string | null, MainFailure> {
    hosts.trace("dialog");
    const result = yield* openSelection(hosts, directoryDialogProperties(), false);
    if (result.canceled || !hasSelection(result.filePaths)) return null;
    return result.filePaths[0];
  });
  const selectFile = Effect.fnUntraced(function* (): Effect.fn.Return<string | null, MainFailure> {
    hosts.trace("dialog");
    const result = yield* openSelection(hosts, fileDialogProperties(), false);
    if (result.canceled || !hasSelection(result.filePaths)) return null;
    return result.filePaths[0];
  });
  const selectMediaFiles = Effect.fnUntraced(function* (): Effect.fn.Return<ReadonlyArray<string>, MainFailure> {
    hosts.trace("dialog");
    const result = yield* openSelection(hosts, mediaDialogProperties(), hosts.focused(), mediaFileDialogFilters());
    if (result.canceled || result.filePaths.length === 0) return [];
    return result.filePaths;
  });
  const saveTextFile = Effect.fnUntraced(function* (
    options: SaveTextOptions
  ): Effect.fn.Return<PathResult | null, MainFailure> {
    const fileName = paths.basename(namedOr(options.defaultFileName, "transcript.txt"));
    const extension = extensionName(fileName, paths);
    const saved = yield* saveDialog(
      hosts,
      fileName,
      [{ extensions: [extension], name: extension === "md" ? "Markdown" : "Text" }],
      paths
    );
    const normalized = yield* chosenSave(saved, paths);
    if (normalized === null) return null;
    let content = yield* tryHost("export", () => hosts.embedMarkdown(options.content, options.threadId));
    const hasThread = Boolean(options.threadId);
    if (hasThread) {
      content = hosts.attributeMarkdown(content, options.thinkingLabel);
    }
    if (extension === "md") content = hosts.sourceMarkdown(content, options.source);
    hosts.trace("write");
    yield* tryHost("write", () => hosts.writeText(normalized, content));
    return yield* decodePath(normalized);
  });
  const saveMarkdownPdf = Effect.fnUntraced(function* (
    options: SaveMarkdownOptions
  ): Effect.fn.Return<PathResult | null, MainFailure> {
    const fileName = withSuffix(paths.basename(namedOr(options.defaultFileName, "VidBeep.pdf")), ".pdf");
    const saved = yield* saveDialog(hosts, fileName, fileSaveFilters("pdf"), paths);
    const normalized = yield* chosenSave(saved, paths);
    if (normalized === null) return null;
    hosts.trace("pdf");
    yield* tryHost("pdf", () => hosts.writePdf(normalized, options));
    return yield* decodePath(normalized);
  });
  const saveBinaryFile = Effect.fnUntraced(function* (options: {
    readonly data: Uint8Array;
    readonly defaultFileName: string;
  }): Effect.fn.Return<PathResult | null, MainFailure> {
    const fileName = withSuffix(paths.basename(namedOr(options.defaultFileName, "VidBeep.png")), ".png");
    const saved = yield* saveDialog(hosts, fileName, fileSaveFilters("png"), paths);
    const normalized = yield* chosenSave(saved, paths);
    if (normalized === null) return null;
    hosts.trace("write");
    yield* tryHost("write", () => hosts.writeBytes(normalized, options.data));
    return yield* decodePath(normalized);
  });
  const saveSplitShareImage = Effect.fnUntraced(function* (options: {
    readonly payload: SharePayload;
    readonly defaultFileName: string;
    readonly imageCount?: number | undefined;
  }): Effect.fn.Return<{ readonly path: string; readonly count: number } | null, MainFailure> {
    hosts.trace("dialog");
    const selected = yield* openSelection(hosts, directoryDialogProperties(), false);
    if (selected.canceled || selected.filePaths.length === 0) return null;
    const directory = selected.filePaths[0];
    const hasDirectory = Boolean(directory);
    if (directory === undefined || !hasDirectory) return null;
    const images = yield* tryHost("capture", () => hosts.captureShare(options.payload, options.imageCount));
    return yield* tryHost("share", () => hosts.saveShareParts(directory, images, options.defaultFileName));
  });
  const shareFile = Effect.fnUntraced(function* (options: {
    readonly data: Uint8Array;
    readonly fileName: string;
  }): Effect.fn.Return<boolean, MainFailure> {
    if (hosts.platform !== "darwin") return false;
    const base = paths.basename(namedOr(options.fileName, "VidBeep.png"));
    const fileName = Str.replace(/[<>:"/\\|?*]+/g, "_")(base);
    const shareWithData = hosts.shareWithData;
    if (shareWithData !== undefined) return yield* tryHost("share", () => shareWithData(fileName, () => options.data));
    const shared = yield* Effect.exit(tryHost("share", () => hosts.share(fileName, options.data)));
    return Exit.isSuccess(shared) ? shared.value : false;
  });
  const validateCookiesFile = Effect.fnUntraced(function* (
    filePath: string
  ): Effect.fn.Return<Validation, MainFailure> {
    const hasPath = Boolean(filePath);
    if (!hasPath) return yield* decodeValidation(false, "not-found");
    const normalized = paths.normalize(sanitizePath(filePath));
    const recover = (failure: unknown): Effect.Effect<Validation, MainFailure> => {
      const code = S.is(MainFailure)(failure) ? hostCode(failure) : fileErrorCode(failure);
      if (code !== "ENOENT") hosts.logError("Failed to validate cookies file:", thrownOf(failure));
      return decodeValidation(false, code === "ENOENT" ? "not-found" : "binary");
    };
    const inspect = (bytes: Uint8Array): Effect.Effect<Validation, MainFailure> => {
      const validation = validateCookieSample(bytes.subarray(0, 1024));
      return decodeValidation(validation.valid, validation.reason);
    };
    const openCookieFile = hosts.openCookieFile;
    if (openCookieFile === undefined) {
      const read = yield* Effect.exit(tryHost("cookies", () => hosts.readSample(normalized)));
      if (Exit.isFailure(read)) return yield* read.cause.pipe(Cause.squash, recover);
      return yield* inspect(read.value);
    }
    const resource = Effect.fnUntraced(function* () {
      let handle: CookieSampleFile | undefined;
      const body = Effect.fnUntraced(function* () {
        const opened = yield* tryHost("cookies", () => openCookieFile(normalized));
        handle = opened;
        const sample = yield* tryHost("cookies", () => opened.readSample());
        return yield* inspect(sample);
      });
      const observed = yield* Effect.exit(body().pipe(Effect.catchCause((cause) => cause.pipe(Cause.squash, recover))));
      const opened = handle;
      if (opened !== undefined)
        yield* tryHostRecover(
          "cookies",
          () => opened.close(),
          () => undefined
        );
      return yield* observed;
    });
    return yield* Effect.uninterruptible(resource());
  });
  const openPath = Effect.fnUntraced(function* (target: string, message: string) {
    const opened = yield* tryHost("open", () => hosts.openPath(target));
    const hasOpenError = Boolean(opened);
    if (hasOpenError) {
      hosts.logError(message, opened);
      return false;
    }
    return true;
  });
  const openLocation = Effect.fnUntraced(function* (filePath: string) {
    const hasPath = Boolean(filePath);
    if (!hasPath) return false;
    const normalized = paths.normalize(sanitizePath(filePath));
    const stats = yield* nullableStat(normalized);
    if (yield* attempt("stat", () => Boolean(stats?.isFile()))) {
      hosts.trace("reveal");
      yield* Effect.try({ try: () => hosts.reveal(normalized), catch: (error) => carry("reveal", error) });
      return true;
    }
    if (yield* attempt("stat", () => Boolean(stats?.isDirectory())))
      return yield* openPath(normalized, "Failed to open directory:");
    const parent = paths.dirname(normalized);
    const parentStats = yield* nullableStat(parent);
    if (yield* attempt("stat", () => Boolean(parentStats?.isDirectory())))
      return yield* openPath(parent, "Failed to open parent directory:");
    hosts.logError("File or directory does not exist:", normalized);
    return false;
  });
  const openFileLocation = (filePath: string) =>
    openLocation(filePath).pipe(
      Effect.catch((error) => {
        hosts.logError("Failed to open file location:", error.original);
        return Effect.succeed(false);
      })
    );
  const openFileBody = Effect.fnUntraced(function* (filePath: string) {
    const hasPath = Boolean(filePath);
    if (!hasPath) return false;
    const normalized = paths.normalize(sanitizePath(filePath));
    const stats = yield* nullableStat(normalized);
    if (!(yield* attempt("stat", () => Boolean(stats && (stats.isFile() || stats.isDirectory()))))) {
      hosts.logError("File does not exist:", normalized);
      return false;
    }
    return yield* openPath(normalized, "Failed to open file:");
  });
  const openFile = (filePath: string) =>
    openFileBody(filePath).pipe(
      Effect.catch((error) => {
        hosts.logError("Failed to open file:", error.original);
        return Effect.succeed(false);
      })
    );
  const writeClipboard = (format: string, bytes: Uint8Array) =>
    Effect.try({
      try: () => {
        hosts.writeClipboard(format, bytes);
      },
      catch: (original) => carry("clipboard", original),
    });
  const copyWindows = Effect.fnUntraced(function* (resolved: string): Effect.fn.Return<void, MainFailure> {
    const escaped = replaceAll(resolved, "'", "''");
    const copied = yield* Effect.exit(
      tryHost("clipboard", () => hosts.execFile("powershell.exe", windowsClipboardCommand(escaped)))
    );
    if (Exit.isSuccess(copied)) return;
    hosts.logError(clipboardCopyFailure("win32"), thrownOf(copied.cause.pipe(Cause.squash)));
    const encoded = utf16le(`${replaceAll(resolved, "/", "\\")}\u0000\u0000`);
    const dropFilesStructSize = 20;
    const buffer = new Uint8Array(dropFilesStructSize + encoded.length);
    const view = new DataView(buffer.buffer);
    view.setUint32(0, dropFilesStructSize, true);
    view.setInt32(4, 0, true);
    view.setInt32(8, 0, true);
    view.setUint32(12, 0, true);
    view.setUint32(16, 1, true);
    buffer.set(encoded, dropFilesStructSize);
    const base = paths.basename(resolved);
    yield* writeClipboard("CF_HDROP", buffer);
    yield* writeClipboard("Preferred DropEffect", Uint8Array.from([1, 0, 0, 0]));
    yield* writeClipboard("FileNameW", utf16le(`${base}\u0000`));
    yield* writeClipboard("FileName", ascii(`${base}\u0000`));
  });
  const copyDarwin = Effect.fnUntraced(function* (resolved: string): Effect.fn.Return<void, MainFailure> {
    const escaped = replaceAll(replaceAll(resolved, "\\", "\\\\"), '"', '\\"');
    const copied = yield* Effect.exit(
      tryHost("clipboard", () => hosts.execFile("osascript", ["-e", `set the clipboard to (POSIX file "${escaped}")`]))
    );
    if (Exit.isSuccess(copied)) return;
    hosts.logError(clipboardCopyFailure("darwin"), thrownOf(copied.cause.pipe(Cause.squash)));
    const plist = utf8(clipboardPlist(escapePlist(resolved)));
    yield* writeClipboard("NSFilenamesPboardType", plist);
    yield* writeClipboard("public.file-url", utf8(`${hosts.toFileUrl(resolved)}\n`));
  });
  const copyLinux = Effect.fnUntraced(function* (resolved: string): Effect.fn.Return<void, MainFailure> {
    const fileUrl = hosts.toFileUrl(resolved);
    yield* writeClipboard("x-special/gnome-copied-files", utf8(`copy\n${fileUrl}`));
    yield* writeClipboard("text/uri-list", utf8(`${fileUrl}\n`));
  });
  const copyClipboardBody = Effect.fnUntraced(function* (filePath: string): Effect.fn.Return<boolean, MainFailure> {
    const hasPath = Boolean(filePath);
    if (!hasPath) return false;
    const normalized = paths.normalize(sanitizePath(filePath));
    const observed = yield* Effect.exit(tryHost("stat", () => hosts.stat(normalized)));
    if (Exit.isFailure(observed)) {
      hosts.logError("Failed to copy file to clipboard:", thrownOf(observed.cause.pipe(Cause.squash)));
      return false;
    }
    if (!(yield* attempt("stat", () => Boolean(observed.value.isFile())))) return false;
    hosts.trace("clipboard-write");
    const resolved = paths.resolve(normalized);
    const copied = yield* Effect.exit(
      hosts.platform === "win32"
        ? copyWindows(resolved)
        : hosts.platform === "darwin"
          ? copyDarwin(resolved)
          : copyLinux(resolved)
    );
    if (Exit.isFailure(copied)) {
      hosts.logError("Failed to copy file to clipboard:", thrownOf(copied.cause.pipe(Cause.squash)));
      return false;
    }
    return true;
  });
  const copyFileToClipboard = (filePath: string) =>
    copyClipboardBody(filePath).pipe(
      Effect.catch((error) => {
        hosts.logError("Failed to copy file to clipboard:", error.original);
        return Effect.succeed(false);
      })
    );
  const openExternal = Effect.fnUntraced(function* (url: string): Effect.fn.Return<boolean, MainFailure> {
    if (!hosts.isWebUrl(url)) {
      hosts.logWarn("Refused to open a non-web URL externally");
      return false;
    }
    const opened = yield* Effect.exit(tryHost("open", () => hosts.openExternal(url)));
    if (Exit.isFailure(opened)) {
      hosts.logError("Failed to open external URL:", thrownOf(opened.cause.pipe(Cause.squash)));
      return false;
    }
    return true;
  });
  const openMacFilesAndFoldersSettings = Effect.fnUntraced(function* (): Effect.fn.Return<boolean, MainFailure> {
    if (hosts.platform !== "darwin") return false;
    const urls = macFilesSettingsUrls();
    for (const url of urls) {
      const opened = yield* Effect.exit(tryHost("open", () => hosts.openExternal(url)));
      if (Exit.isSuccess(opened)) return true;
    }
    hosts.logError("Failed to open Files & Folders settings");
    return false;
  });
  const existsBody = Effect.fnUntraced(function* (filePath: string): Effect.fn.Return<boolean, MainFailure> {
    const hasPath = Boolean(filePath);
    if (!hasPath) return false;
    const normalized = paths.normalize(sanitizePath(filePath));
    const stats = yield* nullableStat(normalized);
    return yield* attempt("stat", () => stats?.isFile() ?? false);
  });
  const fileExists = (filePath: string) =>
    existsBody(filePath).pipe(
      Effect.catch((error) => {
        hosts.logError("Failed to check file existence:", error.original);
        return Effect.succeed(false);
      })
    );
  const deleteBody = Effect.fnUntraced(function* (
    filePath: string,
    allowMissing: boolean
  ): Effect.fn.Return<boolean, MainFailure> {
    const hasPath = Boolean(filePath);
    if (!hasPath) return false;
    const normalized = paths.normalize(sanitizePath(filePath));
    const stats = yield* tryHostRecover(
      "stat",
      () => hosts.stat(normalized),
      (error) => {
        if (fileErrorCode(error) === "ENOENT") return null;
        throw error;
      }
    );
    const hasStats = Boolean(stats);
    if (stats === null || !hasStats) return allowMissing;
    if (yield* attempt("stat", () => Boolean(stats.isFile()))) {
      yield* tryHostRecover(
        "unlink",
        () => hosts.unlink(normalized),
        (error) => {
          if (fileErrorCode(error) !== "ENOENT") throw error;
        }
      );
      return true;
    }
    if (yield* attempt("stat", () => Boolean(stats.isDirectory()))) {
      const entries = yield* tryHost("readdir", () => hosts.readdir(normalized));
      if (entries.length === 0) {
        yield* tryHostRecover(
          "rmdir",
          () => hosts.rmdir(normalized),
          (error) => {
            if (fileErrorCode(error) !== "ENOENT") throw error;
          }
        );
        return true;
      }
    }
    return false;
  });
  const deleteFile = Effect.fnUntraced(function* (
    filePath: string,
    allowMissing = false
  ): Effect.fn.Return<boolean, MainFailure> {
    const exit = yield* Effect.exit(deleteBody(filePath, allowMissing));
    if (Exit.isFailure(exit)) {
      hosts.logError("Failed to delete file:", thrownOf(exit.cause.pipe(Cause.squash)));
      return false;
    }
    return exit.value;
  });
  return Files.of({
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
    getDefaultDownloadPath: Effect.sync(() => downloadDirectory(hosts, paths)),
    openFileLocation,
    openFile,
    copyFileToClipboard,
    openExternal,
    openMacFilesAndFoldersSettings: openMacFilesAndFoldersSettings(),
    showDownloadCompletedNotification: Effect.fnUntraced(function* (input: {
      readonly title: string;
      readonly body: string;
      readonly filePaths: ReadonlyArray<string>;
      readonly downloadPath: string;
    }): Effect.fn.Return<boolean, MainFailure> {
      const notification = yield* Effect.try({
        try: () => hosts.notify(input.title, input.body),
        catch: (error) => carry("notification", error),
      });
      if (!notification.supported) return false;
      const openTarget = Effect.fnUntraced(function* (): Effect.fn.Return<void, MainFailure> {
        hosts.trace("notification-click");
        const openFileTarget = Effect.fnUntraced(function* (filePath: string) {
          const normalized = paths.normalize(sanitizePath(filePath));
          const stats = yield* nullableStat(normalized);
          if (!(yield* attempt("stat", () => Boolean(stats?.isFile())))) return false;
          const opened = yield* tryHost("open", () => hosts.openPath(normalized));
          const hasFileOpenError = Boolean(opened);
          if (!hasFileOpenError) return true;
          hosts.logError("Failed to open notification file target:", opened);
          return false;
        });
        const targets = notificationTargets(input.filePaths);
        while (true) {
          const next = yield* attempt("notification", () => targets.next());
          if (next.done === true) break;
          const visited = yield* Effect.exit(openFileTarget(next.value));
          if (Exit.isFailure(visited)) {
            yield* attempt("notification", () => targets.throw(thrownOf(visited.cause.pipe(Cause.squash))));
            return;
          }
          if (visited.value) {
            yield* attempt("notification", () => targets.return());
            return;
          }
        }
        const hasDownloadPath = Boolean(input.downloadPath);
        if (!hasDownloadPath) return;
        const directory = paths.normalize(sanitizePath(input.downloadPath));
        const opened = yield* tryHost("open", () => hosts.openPath(directory));
        const hasDirectoryOpenError = Boolean(opened);
        if (hasDirectoryOpenError) hosts.logError("Failed to open notification download path:", opened);
      });
      yield* Effect.try({
        try: () => notification.onClick(openTarget()),
        catch: (error) => carry("notification", error),
      });
      yield* Effect.try({ try: () => notification.show(), catch: (error) => carry("notification", error) });
      hosts.trace("show");
      return true;
    }),
    fileExists,
    deleteFile,
  });
});

/**
 * Native file service layer. Path operations use the POSIX service.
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
export const layer = <Images extends ReadonlyArray<Uint8Array>>(hosts: FilesHosts<Images>) =>
  Layer.effect(Files, make(hosts)).pipe(Layer.provide(Path.layer));
