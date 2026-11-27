import { $DesktopId } from "@vidbee/identity/packages";
import { LiteralKit } from "@vidbee/schema/LiteralKit";
import * as A from "effect/Array";
import { dual } from "effect/Function";
import * as Option from "effect/Option";
import * as S from "effect/Schema";
import * as Str from "effect/String";
import { cookieSampleKind } from "./CookieSample.model.js";
import { mediaFileDialogFilters } from "./LocalMediaDialog.model.js";

const $I = $DesktopId.create("main/lib/FilesPolicy.model");

/**
 * Original positional validation reasons; RPC encoding remains in the native service.
 *
 * **Example** (Recognize a missing file)
 * ```ts
 * import { FileCookieValidationReason } from "./FilesPolicy.model.js";
 * import * as S from "effect/Schema";
 * S.is(FileCookieValidationReason)("not-found");
 * ```
 * @category schemas
 * @since 0.0.0
 */
export const FileCookieValidationReason = LiteralKit(["not-found", "sqlite", "binary", "not-netscape"]).pipe(
  $I.annoteSchema("FileCookieValidationReason", { description: "The original Files cookie validation reasons." })
);

/**
 * Exact positional cookie-validation result before the existing RPC adapter encodes it.
 *
 * **Example** (Recognize success)
 * ```ts
 * import { FileCookieValidation } from "./FilesPolicy.model.js";
 * import * as S from "effect/Schema";
 * S.is(FileCookieValidation)({ valid: true });
 * ```
 * @category schemas
 * @since 0.0.0
 */
export const FileCookieValidation = S.Struct({ valid: S.Boolean, reason: S.optional(FileCookieValidationReason) }).pipe(
  $I.annoteSchema("FileCookieValidation", { description: "The original undecorated Files cookie validation result." })
);

/**
 * Shared synchronous Files policy; retained frames and native programs use the same operation.
 *
 * **Example** (Policy export)
 *
 * ```ts
 * import { replaceAll } from "./FilesPolicy.model.js"
 * typeof replaceAll === "function"
 * ```
 *
 * @category utilities
 * @since 0.0.0
 */
export const replaceAll: {
  (value: string, from: string, to: string): string;
  (from: string, to: string): (value: string) => string;
} = dual(3, (value: string, from: string, to: string): string => {
  const parts = Str.split(from)(value);
  return A.join(parts, to);
});

/**
 * Shared synchronous Files policy; retained frames and native programs use the same operation.
 *
 * **Example** (Policy export)
 *
 * ```ts
 * import { utf8 } from "./FilesPolicy.model.js"
 * typeof utf8 === "function"
 * ```
 *
 * @category utilities
 * @since 0.0.0
 */
export const utf8 = (value: string): Uint8Array => new TextEncoder().encode(value);

/**
 * Shared synchronous Files policy; retained frames and native programs use the same operation.
 *
 * **Example** (Policy export)
 *
 * ```ts
 * import { utf16le } from "./FilesPolicy.model.js"
 * typeof utf16le === "function"
 * ```
 *
 * @category utilities
 * @since 0.0.0
 */
export const utf16le = (value: string): Uint8Array => {
  const bytes = new Uint8Array(value.length * 2);
  for (let index = 0; index < value.length; index += 1) {
    const code = Str.charCodeAt(index)(value).pipe(Option.getOrElse(() => 0));
    bytes[index * 2] = code & 0xff;
    bytes[index * 2 + 1] = code >> 8;
  }
  return bytes;
};

/**
 * Shared synchronous Files policy; retained frames and native programs use the same operation.
 *
 * **Example** (Policy export)
 *
 * ```ts
 * import { ascii } from "./FilesPolicy.model.js"
 * typeof ascii === "function"
 * ```
 *
 * @category utilities
 * @since 0.0.0
 */
export const ascii = (value: string): Uint8Array => {
  const bytes = new Uint8Array(value.length);
  for (let index = 0; index < value.length; index += 1) {
    bytes[index] = Str.charCodeAt(index)(value).pipe(Option.getOrElse(() => 0)) & 0xff;
  }
  return bytes;
};

/**
 * Shared synchronous Files policy; retained frames and native programs use the same operation.
 *
 * **Example** (Policy export)
 *
 * ```ts
 * import { escapePlist } from "./FilesPolicy.model.js"
 * typeof escapePlist === "function"
 * ```
 *
 * @category utilities
 * @since 0.0.0
 */
export const escapePlist = (value: string): string =>
  replaceAll(
    replaceAll(replaceAll(replaceAll(replaceAll(value, "&", "&amp;"), "<", "&lt;"), ">", "&gt;"), '"', "&quot;"),
    "'",
    "&apos;"
  );

/**
 * Shared synchronous Files policy; retained frames and native programs use the same operation.
 *
 * **Example** (Policy export)
 *
 * ```ts
 * import { sanitizePath } from "./FilesPolicy.model.js"
 * typeof sanitizePath === "function"
 * ```
 *
 * @category utilities
 * @since 0.0.0
 */
export const sanitizePath = (target: string): string => Str.replace(/^['"]|['"]$/g, "")(Str.trim(target));

/**
 * Shared synchronous Files policy; retained frames and native programs use the same operation.
 *
 * **Example** (Policy export)
 *
 * ```ts
 * import { validateCookieSample } from "./FilesPolicy.model.js"
 * typeof validateCookieSample === "function"
 * ```
 *
 * @category utilities
 * @since 0.0.0
 */
export const validateCookieSample = (sample: Uint8Array): typeof FileCookieValidation.Type => {
  const kind = cookieSampleKind(sample);
  if (kind !== "text") return { valid: false, reason: kind };
  const text = new TextDecoder("utf-8", { ignoreBOM: true }).decode(sample);
  const looksNetscape =
    Str.includes("# Netscape HTTP Cookie File")(text) ||
    Str.includes("# HTTP Cookie File")(text) ||
    /^[#\s]/.test(text) ||
    /\t(TRUE|FALSE)\t/i.test(text);
  return looksNetscape ? { valid: true } : { valid: false, reason: "not-netscape" };
};

/**
 * Shared Files platform policy, preserving the original order and contents.
 *
 * **Example** (Policy export)
 * ```ts
 * import { macFilesSettingsUrls } from "./FilesPolicy.model.js";
 * typeof macFilesSettingsUrls === "function";
 * ```
 * @category utilities
 * @since 0.0.0
 */
export const macFilesSettingsUrls = (): ReadonlyArray<string> => [
  "x-apple.systempreferences:com.apple.preference.security?Privacy_FilesAndFolders",
  "x-apple.systempreferences:com.apple.settings.PrivacySecurity.extension?Privacy_FilesAndFolders",
];

/**
 * Shared Files platform policy, preserving the original order and contents.
 *
 * **Example** (Policy export)
 * ```ts
 * import { clipboardPlist } from "./FilesPolicy.model.js";
 * typeof clipboardPlist === "function";
 * ```
 * @category utilities
 * @since 0.0.0
 */
export const clipboardPlist = (escapedPath: string): string =>
  A.join(
    [
      '<?xml version="1.0" encoding="UTF-8"?>',
      '<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">',
      '<plist version="1.0">',
      "<array>",
      `  <string>${escapedPath}</string>`,
      "</array>",
      "</plist>",
    ],
    "\n"
  );

/**
 * Shared clipboard command policy for the retained platform frame.
 *
 * **Example** (Policy export)
 * ```ts
 * import { windowsClipboardCommand } from "./FilesPolicy.model.js";
 * typeof windowsClipboardCommand === "function";
 * ```
 * @category utilities
 * @since 0.0.0
 */
export const windowsClipboardCommand = (escaped: string): string[] => [
  "-NoLogo",
  "-NoProfile",
  "-Command",
  `Set-Clipboard -Path '${escaped}'`,
];

/**
 * Shared clipboard command policy for the retained platform frame.
 *
 * **Example** (Policy export)
 * ```ts
 * import { clipboardCopyFailure } from "./FilesPolicy.model.js";
 * typeof clipboardCopyFailure === "function";
 * ```
 * @category utilities
 * @since 0.0.0
 */
export const clipboardCopyFailure = (platform: string): string =>
  platform === "win32"
    ? "PowerShell clipboard copy failed, falling back to manual buffer:"
    : "osascript clipboard copy failed, falling back to manual buffer:";

/**
 * Shared synchronous Files dialog or validation projection.
 *
 * **Example** (Policy export)
 * ```ts
 * import { directoryDialogProperties } from "./FilesPolicy.model.js";
 * typeof directoryDialogProperties === "function";
 * ```
 * @category utilities
 * @since 0.0.0
 */
export const directoryDialogProperties = (): Array<"openDirectory" | "createDirectory"> => [
  "openDirectory",
  "createDirectory",
];

/**
 * Shared synchronous Files dialog or validation projection.
 *
 * **Example** (Policy export)
 * ```ts
 * import { fileDialogProperties } from "./FilesPolicy.model.js";
 * typeof fileDialogProperties === "function";
 * ```
 * @category utilities
 * @since 0.0.0
 */
export const fileDialogProperties = (): Array<"openFile"> => ["openFile"];

/**
 * Shared synchronous Files dialog or validation projection.
 *
 * **Example** (Policy export)
 * ```ts
 * import { mediaDialogOptions } from "./FilesPolicy.model.js";
 * typeof mediaDialogOptions === "function";
 * ```
 * @category utilities
 * @since 0.0.0
 */
export const mediaDialogOptions = () => ({
  filters: [...mediaFileDialogFilters()],
  properties: mediaDialogProperties(),
});

/**
 * Shared synchronous Files dialog or validation projection.
 *
 * **Example** (Policy export)
 * ```ts
 * import { mediaDialogProperties } from "./FilesPolicy.model.js";
 * typeof mediaDialogProperties === "function";
 * ```
 * @category utilities
 * @since 0.0.0
 */
export const mediaDialogProperties = (): Array<"openFile" | "multiSelections"> => ["openFile", "multiSelections"];

/**
 * Shared synchronous Files dialog or validation projection.
 *
 * **Example** (Policy export)
 * ```ts
 * import { fileSaveFilters } from "./FilesPolicy.model.js";
 * typeof fileSaveFilters === "function";
 * ```
 * @category utilities
 * @since 0.0.0
 */
export const fileSaveFilters = (format: string) => [{ extensions: [format], name: format === "pdf" ? "PDF" : "PNG" }];

/**
 * Shared synchronous Files dialog or validation projection.
 *
 * **Example** (Policy export)
 * ```ts
 * import { cookieValidationFailure } from "./FilesPolicy.model.js";
 * typeof cookieValidationFailure === "function";
 * ```
 * @category utilities
 * @since 0.0.0
 */
export const cookieValidationFailure = (
  reason: "binary" | "not-found"
): { valid: false; reason: "binary" | "not-found" } => ({ valid: false, reason });

/**
 * Read the legacy optional error code without narrowing away function or primitive providers.
 *
 * **Example** (Read a missing-file code)
 * ```ts
 * import { fileErrorCode } from "./FilesPolicy.model.js";
 * fileErrorCode({ code: "ENOENT" }) === "ENOENT";
 * ```
 * @category utilities
 * @since 0.0.0
 */
export const fileErrorCode = (error: unknown): unknown => {
  if (error === null || error === undefined) return undefined;
  return Reflect.get(Object(error), "code", error);
};

const nonemptySelection = <A>(values: ReadonlyArray<A>): values is readonly [A, ...Array<A>] => values.length !== 0;

/**
 * Shared Files decision used by native programs and retained JavaScript frames.
 *
 * **Example** (Read the shared decision)
 * ```ts
 * import { withSuffix } from "./FilesPolicy.model.js";
 * void withSuffix;
 * ```
 * @category utilities
 * @since 0.0.0
 */
export const withSuffix: {
  (fileName: string, suffix: string): string;
  (suffix: string): (fileName: string) => string;
} = dual(2, (fileName: string, suffix: string): string =>
  Str.endsWith(suffix)(Str.toLowerCase(fileName)) ? fileName : `${fileName}${suffix}`
);

/**
 * Shared Files decision used by native programs and retained JavaScript frames.
 *
 * **Example** (Read the shared decision)
 * ```ts
 * import { namedOr } from "./FilesPolicy.model.js";
 * void namedOr;
 * ```
 * @category utilities
 * @since 0.0.0
 */
export const namedOr: {
  (fileName: string, fallback: string): string;
  (fallback: string): (fileName: string) => string;
} = dual(2, (fileName: string, fallback: string): string => {
  const hasName = Boolean(fileName);
  return hasName ? fileName : fallback;
});

/**
 * Shared Files decision used by native programs and retained JavaScript frames.
 *
 * **Example** (Read the shared decision)
 * ```ts
 * import { fileExtension } from "./FilesPolicy.model.js";
 * void fileExtension;
 * ```
 * @category utilities
 * @since 0.0.0
 */
export const fileExtension = (extension: string): string => {
  const selected = Str.replace(".", "")(extension);
  return Str.isEmpty(selected) ? "txt" : selected;
};

/**
 * Shared Files decision used by native programs and retained JavaScript frames.
 *
 * **Example** (Read the shared decision)
 * ```ts
 * import { saveDialogOptions } from "./FilesPolicy.model.js";
 * void saveDialogOptions;
 * ```
 * @category utilities
 * @since 0.0.0
 */
export const saveDialogOptions: {
  <Filters>(defaultPath: string, filters: Filters): { defaultPath: string; filters: Filters };
  <Filters>(filters: Filters): (defaultPath: string) => { defaultPath: string; filters: Filters };
} = dual(2, <Filters>(defaultPath: string, filters: Filters) => ({ defaultPath, filters }));

/**
 * Shared Files decision used by native programs and retained JavaScript frames.
 *
 * **Example** (Read the shared decision)
 * ```ts
 * import { saveWasCanceled } from "./FilesPolicy.model.js";
 * void saveWasCanceled;
 * ```
 * @category utilities
 * @since 0.0.0
 */
export const saveWasCanceled = (result: { readonly canceled: boolean; readonly filePath?: string }): boolean => {
  if (result.canceled) return true;
  const hasPath = Boolean(result.filePath);
  return !hasPath;
};

/**
 * Shared Files decision used by native programs and retained JavaScript frames.
 *
 * **Example** (Read the shared decision)
 * ```ts
 * import { firstSelectedPath } from "./FilesPolicy.model.js";
 * void firstSelectedPath;
 * ```
 * @category utilities
 * @since 0.0.0
 */
export const firstSelectedPath = (result: {
  readonly canceled: boolean;
  readonly filePaths: ReadonlyArray<string>;
}): string | null => {
  if (result.canceled || !nonemptySelection(result.filePaths)) return null;
  return result.filePaths[0];
};

/**
 * Shared Files decision used by native programs and retained JavaScript frames.
 *
 * **Example** (Read the shared decision)
 * ```ts
 * import { selectedPaths } from "./FilesPolicy.model.js";
 * void selectedPaths;
 * ```
 * @category utilities
 * @since 0.0.0
 */
export const selectedPaths = <Paths extends ReadonlyArray<string>>(result: {
  readonly canceled: boolean;
  readonly filePaths: Paths;
}): Paths | [] => {
  if (result.canceled || result.filePaths.length === 0) return [];
  return result.filePaths;
};

/**
 * Shared Files decision used by native programs and retained JavaScript frames.
 *
 * **Example** (Read the shared decision)
 * ```ts
 * import { fallbackDownloadPath } from "./FilesPolicy.model.js";
 * void fallbackDownloadPath;
 * ```
 * @category utilities
 * @since 0.0.0
 */
export const fallbackDownloadPath: {
  (homedir: () => string, join: (left: string, right: string) => string): string;
  (join: (left: string, right: string) => string): (homedir: () => string) => string;
} = dual(2, (homedir: () => string, join: (left: string, right: string) => string): string =>
  join(homedir(), "Downloads")
);

/**
 * Shared Files decision used by native programs and retained JavaScript frames.
 *
 * **Example** (Read the shared decision)
 * ```ts
 * import { usesXdgDownloads } from "./FilesPolicy.model.js";
 * void usesXdgDownloads;
 * ```
 * @category utilities
 * @since 0.0.0
 */
export const usesXdgDownloads = (platform: string): boolean => platform === "linux" || platform === "freebsd";

/**
 * Choose and construct the text-save filter without reading a host.
 *
 * **Example** (Markdown filter)
 * ```ts
 * import { textSaveFilters } from "./FilesPolicy.model.js";
 * textSaveFilters("md");
 * ```
 * @category utilities
 * @since 0.0.0
 */
export const textSaveFilters = (extension: string): Array<{ extensions: Array<string>; name: string }> => [
  { extensions: [extension], name: extension === "md" ? "Markdown" : "Text" },
];

/**
 * Select portable, nonempty XDG or fallback paths with lazy ordered host reads.
 * The caller retains the platform read and XDG warning/throw boundary.
 *
 * **Example** (Portable path skips all fallback reads)
 * ```ts
 * import { selectDownloadDirectory } from "./FilesPolicy.model.js";
 * selectDownloadDirectory(() => true, () => "/portable", () => "/home/Downloads", () => "");
 * ```
 * @category utilities
 * @since 0.0.0
 */
export const selectDownloadDirectory: {
  (isPortable: () => boolean, portablePath: () => string, fallbackPath: () => string, xdgPath: () => string): string;
  (
    portablePath: () => string,
    fallbackPath: () => string,
    xdgPath: () => string
  ): (isPortable: () => boolean) => string;
} = dual(
  4,
  (
    isPortable: () => boolean,
    portablePath: () => string,
    fallbackPath: () => string,
    xdgPath: () => string
  ): string => {
    if (isPortable()) return portablePath();
    const fallback = fallbackPath();
    const xdg = xdgPath();
    const hasXdg = Boolean(xdg);
    return hasXdg ? xdg : fallback;
  }
);

/**
 * Preserve legacy truthiness for inputs and host results.
 *
 * **Example** (Use the shared Files decision)
 * ```ts
 * import { hasValue } from "./FilesPolicy.model.js";
 * void hasValue;
 * ```
 * @category utilities
 * @since 0.0.0
 */
export const hasValue = <A>(value: A): value is NonNullable<A> => Boolean(value);

/**
 * Choose video-source attribution only for Markdown exports.
 *
 * **Example** (Use the shared Files decision)
 * ```ts
 * import { isMarkdown } from "./FilesPolicy.model.js";
 * void isMarkdown;
 * ```
 * @category utilities
 * @since 0.0.0
 */
export const isMarkdown = (extension: string): boolean => extension === "md";

/**
 * Replace each run of forbidden share basename characters.
 *
 * **Example** (Use the shared Files decision)
 * ```ts
 * import { shareBasename } from "./FilesPolicy.model.js";
 * void shareBasename;
 * ```
 * @category utilities
 * @since 0.0.0
 */
export const shareBasename = (base: string): string => Str.replace(/[<>:"/\\|?*]+/g, "_")(base);

/**
 * Select macOS-only Files operations.
 *
 * **Example** (Use the shared Files decision)
 * ```ts
 * import { isDarwin } from "./FilesPolicy.model.js";
 * void isDarwin;
 * ```
 * @category utilities
 * @since 0.0.0
 */
export const isDarwin = (platform: string): boolean => platform === "darwin";

/**
 * Select the Windows, macOS or fallback clipboard frame.
 *
 * **Example** (Use the shared Files decision)
 * ```ts
 * import { clipboardPlatform } from "./FilesPolicy.model.js";
 * void clipboardPlatform;
 * ```
 * @category utilities
 * @since 0.0.0
 */
export const clipboardPlatform = (platform: string): "win32" | "darwin" | "other" =>
  platform === "win32" ? "win32" : isDarwin(platform) ? "darwin" : "other";

/**
 * Test clipboard text before splitting its lines.
 *
 * **Example** (Use the shared Files decision)
 * ```ts
 * import { clipboardHasText } from "./FilesPolicy.model.js";
 * void clipboardHasText;
 * ```
 * @category utilities
 * @since 0.0.0
 */
export const clipboardHasText = (raw: string): boolean => !Str.isEmpty(Str.trim(raw));

/**
 * Split, trim and discard empty clipboard lines.
 *
 * **Example** (Use the shared Files decision)
 * ```ts
 * import { clipboardLines } from "./FilesPolicy.model.js";
 * void clipboardLines;
 * ```
 * @category utilities
 * @since 0.0.0
 */
export const clipboardLines = (raw: string): Array<string> =>
  A.filter(A.map(Str.split(/\r?\n/)(raw), Str.trim), hasValue);

/**
 * Recognize case-insensitive file URL lines.
 *
 * **Example** (Use the shared Files decision)
 * ```ts
 * import { isFileUrl } from "./FilesPolicy.model.js";
 * void isFileUrl;
 * ```
 * @category utilities
 * @since 0.0.0
 */
export const isFileUrl = (line: string): boolean => Str.startsWith("file:")(Str.toLowerCase(line));

/**
 * Interpret a previously acquired filesystem error code.
 *
 * **Example** (Use the shared Files decision)
 * ```ts
 * import { isMissingCode } from "./FilesPolicy.model.js";
 * void isMissingCode;
 * ```
 * @category utilities
 * @since 0.0.0
 */
export const isMissingCode = (code: unknown): boolean => code === "ENOENT";

/**
 * Interpret an empty path or directory-entry list.
 *
 * **Example** (Use the shared Files decision)
 * ```ts
 * import { isEmptySelection } from "./FilesPolicy.model.js";
 * void isEmptySelection;
 * ```
 * @category utilities
 * @since 0.0.0
 */
export const isEmptySelection = (values: ReadonlyArray<unknown>): boolean => values.length === 0;

/**
 * Format a Windows clipboard path list with two NUL terminators.
 *
 * **Example** (Use the shared Files decision)
 * ```ts
 * import { windowsFileList } from "./FilesPolicy.model.js";
 * void windowsFileList;
 * ```
 * @category utilities
 * @since 0.0.0
 */
export const windowsFileList = (resolved: string): string => `${replaceAll(resolved, "/", "\\")}\u0000\u0000`;

/**
 * Terminate a clipboard basename with one NUL.
 *
 * **Example** (Use the shared Files decision)
 * ```ts
 * import { terminatedName } from "./FilesPolicy.model.js";
 * void terminatedName;
 * ```
 * @category utilities
 * @since 0.0.0
 */
export const terminatedName = (base: string): string => `${base}\u0000`;

/**
 * Terminate the clipboard file URL with a newline.
 *
 * **Example** (Use the shared Files decision)
 * ```ts
 * import { uriList } from "./FilesPolicy.model.js";
 * void uriList;
 * ```
 * @category utilities
 * @since 0.0.0
 */
export const uriList = (url: string): string => `${url}\n`;

/**
 * Format the GNOME copied-files clipboard payload.
 *
 * **Example** (Use the shared Files decision)
 * ```ts
 * import { gnomeClipboard } from "./FilesPolicy.model.js";
 * void gnomeClipboard;
 * ```
 * @category utilities
 * @since 0.0.0
 */
export const gnomeClipboard = (url: string): string => `copy\n${url}`;

/**
 * Build the AppleScript clipboard command after escaping.
 *
 * **Example** (Use the shared Files decision)
 * ```ts
 * import { macClipboardCommand } from "./FilesPolicy.model.js";
 * void macClipboardCommand;
 * ```
 * @category utilities
 * @since 0.0.0
 */
export const macClipboardCommand = (escaped: string): Array<string> => [
  "-e",
  `set the clipboard to (POSIX file "${escaped}")`,
];

/**
 * Build the share menu file list.
 *
 * **Example** (Use the shared Files decision)
 * ```ts
 * import { shareMenuOptions } from "./FilesPolicy.model.js";
 * void shareMenuOptions;
 * ```
 * @category utilities
 * @since 0.0.0
 */
export const shareMenuOptions = (target: string): { filePaths: Array<string> } => ({ filePaths: [target] });

/**
 * Build the temp leaf after the caller acquires PID and time in their original order.
 *
 * **Example** (Use the shared Files decision)
 * ```ts
 * import { shareTempName } from "./FilesPolicy.model.js";
 * shareTempName(1, 2, "clip.png");
 * ```
 * @category utilities
 * @since 0.0.0
 */
export const shareTempName: {
  (pid: number, time: number, name: string): string;
  (time: number, name: string): (pid: number) => string;
} = dual(3, (pid: number, time: number, name: string): string => `vidbee-share-${pid}-${time}-${name}`);

/**
 * Preserve the optional share popup parent and callback record.
 *
 * **Example** (Use the shared Files decision)
 * ```ts
 * import { sharePopupOptions } from "./FilesPolicy.model.js";
 * sharePopupOptions(null, () => {});
 * ```
 * @category utilities
 * @since 0.0.0
 */
export const sharePopupOptions: {
  <Window>(window: Window, callback: () => void): { window?: NonNullable<Window>; callback: () => void };
  (callback: () => void): <Window>(window: Window) => { window?: NonNullable<Window>; callback: () => void };
} = dual(2, <Window>(window: Window, callback: () => void) => ({
  ...(window !== null && window !== undefined && hasValue(window) ? { window } : {}),
  callback,
}));

/**
 * Construct the notification options after support has been checked by the caller.
 *
 * **Example** (Use the shared Files decision)
 * ```ts
 * import { notificationOptions } from "./FilesPolicy.model.js";
 * notificationOptions("Complete", "Saved");
 * ```
 * @category utilities
 * @since 0.0.0
 */
export const notificationOptions: {
  (title: string, body: string): { title: string; body: string; silent: boolean };
  (body: string): (title: string) => { title: string; body: string; silent: boolean };
} = dual(2, (title: string, body: string) => ({ title, body, silent: false }));

/**
 * Construct the path result without changing the native validation boundary.
 *
 * **Example** (Use the shared Files decision)
 * ```ts
 * import { pathValue } from "./FilesPolicy.model.js";
 * pathValue("clip.png");
 * ```
 * @category utilities
 * @since 0.0.0
 */
export const pathValue = (path: string): { path: string } => ({ path });

/**
 * Wrap dialog properties without moving the host dialog acquisition.
 *
 * **Example** (Build open options)
 * ```ts
 * import { openDialogOptions } from "./FilesPolicy.model.js";
 * openDialogOptions(["openFile"]);
 * ```
 * @category utilities
 * @since 0.0.0
 */
export const openDialogOptions = <Properties>(properties: Properties): { properties: Properties } => ({ properties });

/**
 * Forward captured images and the chosen split-export name in their original record.
 *
 * **Example** (Build split options)
 * ```ts
 * import { sharePartsOptions } from "./FilesPolicy.model.js";
 * sharePartsOptions([], "clip.png");
 * ```
 * @category utilities
 * @since 0.0.0
 */
export const sharePartsOptions: {
  <Images>(images: Images, defaultFileName: string): { images: Images; defaultFileName: string };
  (defaultFileName: string): <Images>(images: Images) => { images: Images; defaultFileName: string };
} = dual(2, <Images>(images: Images, defaultFileName: string) => ({ images, defaultFileName }));

/**
 * Keep the Windows DROPFILES allocation and copy-effect defaults together.
 *
 * **Example** (Allocate the clipboard payload)
 * ```ts
 * import { windowsDropLayout } from "./FilesPolicy.model.js";
 * windowsDropLayout(12).byteLength === 32;
 * ```
 * @category utilities
 * @since 0.0.0
 */
export const windowsDropLayout = (
  encodedLength: number
): { headerSize: number; byteLength: number; dropEffect: Array<number> } => ({
  headerSize: 20,
  byteLength: 20 + encodedLength,
  dropEffect: [1, 0, 0, 0],
});

/**
 * Bound the original cookie-file sniff to its first kilobyte.
 *
 * **Example** (Read the cookie prefix size)
 * ```ts
 * import { cookieSampleLimit } from "./FilesPolicy.model.js";
 * cookieSampleLimit() === 1024;
 * ```
 * @category utilities
 * @since 0.0.0
 */
export const cookieSampleLimit = (): number => 1024;

/**
 * Choose the existing missing-file deletion result, including the omitted false default.
 *
 * **Example** (Do not accept missing files by default)
 * ```ts
 * import { deletionMissingResult } from "./FilesPolicy.model.js";
 * deletionMissingResult(undefined) === false;
 * ```
 * @category utilities
 * @since 0.0.0
 */
export const deletionMissingResult = (allowMissing: boolean | undefined): boolean =>
  allowMissing === undefined ? false : allowMissing;

/**
 * Double apostrophes for a single-quoted PowerShell path.
 *
 * **Example** (Escape a clipboard path)
 * ```ts
 * import { escapePowerShellPath } from "./FilesPolicy.model.js";
 * escapePowerShellPath("/fixture/clip.mp4");
 * ```
 * @category utilities
 * @since 0.0.0
 */
export const escapePowerShellPath = (value: string): string => replaceAll(value, "'", "''");

/**
 * Escape backslashes before double quotes for an AppleScript path.
 *
 * **Example** (Escape a clipboard path)
 * ```ts
 * import { escapeAppleScriptPath } from "./FilesPolicy.model.js";
 * escapeAppleScriptPath("/fixture/clip.mp4");
 * ```
 * @category utilities
 * @since 0.0.0
 */
export const escapeAppleScriptPath = (value: string): string => replaceAll(replaceAll(value, "\\", "\\\\"), '"', '\\"');
