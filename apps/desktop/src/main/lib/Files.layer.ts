import * as A from "effect/Array";
import * as Cause from "effect/Cause";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Result from "effect/Result";
import * as S from "effect/Schema";
import * as Str from "effect/String";
import { PathResult, Validation } from "../../shared/Downloads.model.js";
import { Files } from "./Files.service.js";
import { mediaFileDialogFilters } from "./LocalMediaDialog.model.js";
import { MainFailure } from "./MainFailure.errors.js";
import { carry, tryHost } from "./MediaFiles.driver.js";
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
export const sanitizePath = (target: string): string => Str.replace(/^['"]|['"]$/g, "")(Str.trim(target));

const replaceAll = (value: string, from: string, to: string): string => {
  const parts = Str.split(from)(value);
  return A.join(parts, to);
};

const utf8 = (value: string): Uint8Array => new TextEncoder().encode(value);

const utf16le = (value: string): Uint8Array => {
  const bytes = new Uint8Array(value.length * 2);
  for (let index = 0; index < value.length; index += 1) {
    const code = Str.charCodeAt(index)(value).pipe(Option.getOrElse(() => 0));
    bytes[index * 2] = code & 0xff;
    bytes[index * 2 + 1] = code >> 8;
  }
  return bytes;
};

const ascii = (value: string): Uint8Array => {
  const bytes = new Uint8Array(value.length);
  for (let index = 0; index < value.length; index += 1) {
    bytes[index] = Str.charCodeAt(index)(value).pipe(Option.getOrElse(() => 0)) & 0x7f;
  }
  return bytes;
};

const escapePlist = (value: string): string =>
  replaceAll(
    replaceAll(replaceAll(replaceAll(replaceAll(value, "&", "&amp;"), "<", "&lt;"), ">", "&gt;"), '"', "&quot;"),
    "'",
    "&apos;"
  );

const thrownOf = (failure: unknown): unknown => (S.is(MainFailure)(failure) ? failure.original : failure);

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

const openSelection = (
  hosts: FilesHosts,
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

const downloadDirectory = (hosts: FilesHosts, paths: Path.Path): string => {
  if (hosts.portableDir !== null && Str.isNonEmpty(hosts.portableDir)) return hosts.portableDir;
  if (hosts.platform === "linux" || hosts.platform === "freebsd") {
    hosts.trace("xdg");
    try {
      const xdg = Str.trim(hosts.xdgDownload());
      if (Str.isNonEmpty(xdg)) return xdg;
    } catch {
      return posixJoin(paths, hosts.homedir(), "Downloads");
    }
  }
  return posixJoin(paths, hosts.homedir(), "Downloads");
};

const saveDialog = (
  hosts: FilesHosts,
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
): Effect.Effect<string | null, MainFailure> =>
  Effect.succeed(
    result.canceled || result.filePath === undefined || Str.isEmpty(result.filePath)
      ? null
      : paths.normalize(sanitizePath(result.filePath))
  );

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
const make = Effect.fnUntraced(function* (hosts: FilesHosts) {
  const paths = yield* Path.Path;
  const selectDirectory = Effect.fnUntraced(function* (): Effect.fn.Return<string | null, MainFailure> {
    hosts.trace("dialog");
    const result = yield* openSelection(hosts, ["openDirectory", "createDirectory"], false);
    if (result.canceled || result.filePaths.length === 0) return null;
    return result.filePaths[0] ?? null;
  });
  const selectFile = Effect.fnUntraced(function* (): Effect.fn.Return<string | null, MainFailure> {
    hosts.trace("dialog");
    const result = yield* openSelection(hosts, ["openFile"], false);
    if (result.canceled || result.filePaths.length === 0) return null;
    return result.filePaths[0] ?? null;
  });
  const selectMediaFiles = Effect.fnUntraced(function* (): Effect.fn.Return<ReadonlyArray<string>, MainFailure> {
    hosts.trace("dialog");
    const result = yield* openSelection(
      hosts,
      ["openFile", "multiSelections"],
      hosts.focused(),
      mediaFileDialogFilters()
    );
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
    const saved = yield* saveDialog(hosts, fileName, [{ extensions: ["pdf"], name: "PDF" }], paths);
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
    const saved = yield* saveDialog(hosts, fileName, [{ extensions: ["png"], name: "PNG" }], paths);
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
    const selected = yield* openSelection(hosts, ["openDirectory", "createDirectory"], false);
    if (selected.canceled || selected.filePaths.length === 0) return null;
    const directory = selected.filePaths[0];
    if (directory === undefined || Str.isEmpty(directory)) return null;
    const images = yield* tryHost("capture", () => hosts.captureShare(options.payload, options.imageCount));
    return yield* tryHost("share", () => hosts.saveShareParts(directory, images, options.defaultFileName));
  });
  const shareFile = Effect.fnUntraced(function* (options: {
    readonly data: Uint8Array;
    readonly fileName: string;
  }): Effect.fn.Return<boolean, MainFailure> {
    if (hosts.platform !== "darwin") return false;
    const base = paths.basename(Str.isEmpty(options.fileName) ? "VidBeep.png" : options.fileName);
    const fileName = Str.replace(/[<>:"/\\|?*]+/g, "_")(base);
    const shared = yield* Effect.exit(tryHost("share", () => hosts.share(fileName, options.data)));
    return Exit.isSuccess(shared) ? shared.value : false;
  });
  const validateCookiesFile = Effect.fnUntraced(function* (
    filePath: string
  ): Effect.fn.Return<Validation, MainFailure> {
    const hasPath = Boolean(filePath);
    if (!hasPath) return yield* decodeValidation(false, "not-found");
    const normalized = paths.normalize(sanitizePath(filePath));
    const read = yield* Effect.exit(tryHost("cookies", () => hosts.readSample(normalized)));
    if (Exit.isFailure(read)) {
      const failure = Cause.squash(read.cause);
      const code = S.is(MainFailure)(failure) ? hostCode(failure) : undefined;
      if (code !== "ENOENT") hosts.logError("Failed to validate cookies file:", thrownOf(failure));
      return yield* decodeValidation(false, code === "ENOENT" ? "not-found" : "binary");
    }
    const sample = read.value.subarray(0, 1024);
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
  const openPath = Effect.fnUntraced(function* (target: string, message: string) {
    const opened = yield* tryHost("open", () => hosts.openPath(target));
    if (Str.isNonEmpty(opened)) {
      hosts.logError(message, opened);
      return false;
    }
    return true;
  });
  const openLocation = Effect.fnUntraced(function* (filePath: string) {
    const hasPath = Boolean(filePath);
    if (!hasPath) return false;
    const normalized = paths.normalize(sanitizePath(filePath));
    const stats = yield* tryHost("stat", () => hosts.stat(normalized)).pipe(Effect.orElseSucceed(() => null));
    if (stats?.isFile() === true) {
      hosts.trace("reveal");
      yield* Effect.try({ try: () => hosts.reveal(normalized), catch: (error) => carry("reveal", error) });
      return true;
    }
    if (stats?.isDirectory() === true) return yield* openPath(normalized, "Failed to open directory:");
    const parent = paths.dirname(normalized);
    const parentStats = yield* tryHost("stat", () => hosts.stat(parent)).pipe(Effect.orElseSucceed(() => null));
    if (parentStats?.isDirectory() === true) return yield* openPath(parent, "Failed to open parent directory:");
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
    const stats = yield* tryHost("stat", () => hosts.stat(normalized)).pipe(Effect.orElseSucceed(() => null));
    if (stats === null || !(stats.isFile() || stats.isDirectory())) {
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
      tryHost("clipboard", () =>
        hosts.execFile("powershell.exe", ["-NoLogo", "-NoProfile", "-Command", `Set-Clipboard -Path '${escaped}'`])
      )
    );
    if (Exit.isSuccess(copied)) return;
    hosts.logError(
      "PowerShell clipboard copy failed, falling back to manual buffer:",
      thrownOf(copied.cause.pipe(Cause.squash))
    );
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
    hosts.logError(
      "osascript clipboard copy failed, falling back to manual buffer:",
      thrownOf(copied.cause.pipe(Cause.squash))
    );
    const plist = utf8(
      A.join(
        [
          '<?xml version="1.0" encoding="UTF-8"?>',
          '<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">',
          '<plist version="1.0">',
          "<array>",
          `  <string>${escapePlist(resolved)}</string>`,
          "</array>",
          "</plist>",
        ],
        "\n"
      )
    );
    yield* writeClipboard("NSFilenamesPboardType", plist);
    yield* writeClipboard("public.file-url", utf8(`${hosts.toFileUrl(resolved)}\n`));
  });
  const copyLinux = Effect.fnUntraced(function* (resolved: string): Effect.fn.Return<void, MainFailure> {
    const fileUrl = hosts.toFileUrl(resolved);
    yield* writeClipboard("x-special/gnome-copied-files", utf8(`copy\n${fileUrl}`));
    yield* writeClipboard("text/uri-list", utf8(`${fileUrl}\n`));
  });
  const copyFileToClipboard = Effect.fnUntraced(function* (filePath: string): Effect.fn.Return<boolean, MainFailure> {
    const hasPath = Boolean(filePath);
    if (!hasPath) return false;
    const normalized = paths.normalize(sanitizePath(filePath));
    const observed = yield* Effect.exit(tryHost("stat", () => hosts.stat(normalized)));
    if (Exit.isFailure(observed)) {
      hosts.logError("Failed to copy file to clipboard:", thrownOf(observed.cause.pipe(Cause.squash)));
      return false;
    }
    if (!observed.value.isFile()) return false;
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
    const urls = [
      "x-apple.systempreferences:com.apple.preference.security?Privacy_FilesAndFolders",
      "x-apple.systempreferences:com.apple.settings.PrivacySecurity.extension?Privacy_FilesAndFolders",
    ];
    for (const url of urls) {
      const opened = yield* Effect.exit(tryHost("open", () => hosts.openExternal(url)));
      if (Exit.isSuccess(opened)) return true;
    }
    hosts.logError("Failed to open Files & Folders settings");
    return false;
  });
  const fileExists = Effect.fnUntraced(function* (filePath: string): Effect.fn.Return<boolean, MainFailure> {
    const hasPath = Boolean(filePath);
    if (!hasPath) return false;
    const normalized = paths.normalize(sanitizePath(filePath));
    const stats = yield* tryHost("stat", () => hosts.stat(normalized)).pipe(Effect.orElseSucceed(() => null));
    return stats?.isFile() === true;
  });
  const deleteBody = Effect.fnUntraced(function* (
    filePath: string,
    allowMissing: boolean
  ): Effect.fn.Return<boolean, MainFailure> {
    const hasPath = Boolean(filePath);
    if (!hasPath) return false;
    const normalized = paths.normalize(sanitizePath(filePath));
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
        yield* tryHost("rmdir", () => hosts.rmdir(normalized)).pipe(
          Effect.catchIf(
            (failure) => hostCode(failure) === "ENOENT",
            () => Effect.void
          )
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
        for (const filePath of input.filePaths) {
          const normalized = paths.normalize(sanitizePath(filePath));
          const stats = yield* tryHost("stat", () => hosts.stat(normalized)).pipe(Effect.orElseSucceed(() => null));
          if (stats === null || !stats.isFile()) continue;
          const opened = yield* tryHost("open", () => hosts.openPath(normalized));
          if (opened.length === 0) return;
          hosts.logError("Failed to open notification file target:", opened);
        }
        const hasDownloadPath = Boolean(input.downloadPath);
        if (!hasDownloadPath) return;
        const directory = paths.normalize(sanitizePath(input.downloadPath));
        const opened = yield* tryHost("open", () => hosts.openPath(directory));
        if (Str.isNonEmpty(opened)) hosts.logError("Failed to open notification download path:", opened);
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
export const layer = (hosts: FilesHosts) => Layer.effect(Files, make(hosts)).pipe(Layer.provide(Path.layer));
