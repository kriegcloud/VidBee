import * as A from "effect/Array";
import * as Cause from "effect/Cause";
import * as Digest from "effect/crypto/Digest";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Layer from "effect/Layer";
import * as MutableHashMap from "effect/MutableHashMap";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as S from "effect/Schema";
import * as Str from "effect/String";
import { MainFailure } from "./MainFailure.errors.js";
import { tryHost } from "./MediaFiles.driver.js";
import { ThumbnailCache } from "./ThumbnailCache.service.js";

/** Matches `APP_PROTOCOL_SCHEME` without importing the legacy constants module. */
const APP_PROTOCOL_SCHEME = "vidbee://";
const supportedExtensions = [".jpg", ".jpeg", ".png", ".webp", ".gif", ".svg", ".ico"] as const;
const pngMagic = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const jpegMagic = Uint8Array.from([0xff, 0xd8, 0xff]);
const icoMagic = Uint8Array.from([0x00, 0x00, 0x01, 0x00]);
const gif87 = new TextEncoder().encode("GIF87a");
const gif89 = new TextEncoder().encode("GIF89a");

/**
 * Disk and fetch used by the thumbnail cache. A thrown fetch stays inside the legacy null boundary.
 *
 * @category models
 * @since 0.0.0
 */
export interface ThumbnailDisk {
  readonly existsSync: (filePath: string) => boolean;
  readonly fetchThumbnail: (
    url: string
  ) => Promise<{ readonly buffer: Uint8Array; readonly contentType: string | null }>;
  readonly logError: (message: string, error: unknown) => void;
  readonly mkdirSync: (directory: string, options: { readonly recursive: true }) => void;
  readonly randomId: () => string;
  /** The first 256 bytes, enough to tell the image type. */
  readonly readHead: (filePath: string) => Promise<Uint8Array>;
  readonly rename: (from: string, to: string) => Promise<void>;
  readonly rm: (filePath: string) => Promise<void>;
  readonly stat: (filePath: string) => Promise<{ readonly isFile: () => boolean; readonly size: number }>;
  readonly unlink: (filePath: string) => Promise<void>;
  readonly userDataPath: () => string;
  readonly writeFile: (filePath: string, bytes: Uint8Array, flag: "wx") => Promise<void>;
}

const sameBytes = (left: Uint8Array, right: Uint8Array, length: number): boolean => {
  if (left.length < length || right.length < length) return false;
  for (let index = 0; index < length; index += 1) {
    if (left[index] !== right[index]) return false;
  }
  return true;
};

const contentTypeToExtension = (contentType: string | undefined): string | null => {
  if (contentType === undefined || Str.isEmpty(contentType)) return null;
  const type = Str.toLowerCase(Str.trim(Str.split(contentType, ";")[0]));
  if (Str.includes("svg")(type)) return ".svg";
  if (Str.includes("icon")(type) || type === "image/ico") return ".ico";
  if (Str.includes("jpeg")(type)) return ".jpg";
  if (Str.includes("png")(type)) return ".png";
  if (Str.includes("webp")(type)) return ".webp";
  if (Str.includes("gif")(type)) return ".gif";
  return null;
};

const normalizeExtension = (extension: string): string => (extension === ".jpeg" ? ".jpg" : extension);

const extensionFromBuffer = (buffer: Uint8Array): string | null => {
  if (sameBytes(buffer, pngMagic, pngMagic.length)) return ".png";
  if (sameBytes(buffer, jpegMagic, jpegMagic.length)) return ".jpg";
  if (buffer.length >= 6 && (sameBytes(buffer, gif87, 6) || sameBytes(buffer, gif89, 6))) return ".gif";
  if (buffer.length >= 12) {
    const head = new TextDecoder().decode(buffer.subarray(0, 4));
    const kind = new TextDecoder().decode(buffer.subarray(8, 12));
    if (head === "RIFF" && kind === "WEBP") return ".webp";
  }
  if (sameBytes(buffer, icoMagic, icoMagic.length)) return ".ico";
  const prefix = Str.toLowerCase(
    Str.trimStart(new TextDecoder().decode(buffer.subarray(0, Math.min(buffer.length, 256))))
  );
  if (Str.includes("<svg")(prefix) || Str.includes("<!doctype svg")(prefix)) return ".svg";
  return null;
};

const resolveImageExtension = (buffer: Uint8Array, contentType: string | undefined, fallback: string): string =>
  extensionFromBuffer(buffer) ??
  contentTypeToExtension(contentType) ??
  (A.some(supportedExtensions, (extension) => extension === fallback) ? fallback : ".jpg");

const extensionFromUrl = (paths: Path.Path, url: string): (typeof supportedExtensions)[number] => {
  try {
    const urlExtension = Str.toLowerCase(paths.extname(new URL(url).pathname));
    const known = A.findFirst(supportedExtensions, (supported) => supported === urlExtension);
    return Option.isSome(known) ? known.value : ".jpg";
  } catch {
    return ".jpg";
  }
};

const appUrl = (paths: Path.Path, userData: string, filePath: string): string => {
  const relativePath = Str.replace(/\\/g, "/")(paths.relative(userData, filePath));
  return `${APP_PROTOCOL_SCHEME}${relativePath}`;
};

/**
 * Thumbnail cache. App, file and data URLs pass through. A bad cached image is removed. A thrown fetch returns null.
 *
 * **Example** (The layer is a layer)
 *
 * ```ts
 * import { layer } from "./ThumbnailCache.layer.js"
 * import * as Layer from "effect/Layer"
 * const disk = {
 *   userDataPath: () => "/fixture",
 *   existsSync: () => true,
 *   mkdirSync: () => undefined,
 *   stat: () => Promise.reject(new Error("missing")),
 *   readHead: () => Promise.reject(new Error("missing")),
 *   unlink: () => Promise.resolve(),
 *   writeFile: () => Promise.resolve(),
 *   rename: () => Promise.resolve(),
 *   rm: () => Promise.resolve(),
 *   randomId: () => "id",
 *   logError: () => undefined,
 *   fetchThumbnail: () => Promise.resolve({ buffer: new Uint8Array(), contentType: null }),
 * }
 * Layer.isLayer(layer(disk)) === true
 * ```
 *
 * @category layers
 * @since 0.0.0
 */
const make = Effect.fn("ThumbnailCache.compose")(function* (disk: ThumbnailDisk) {
  const paths = yield* Path.Path;
  const digest = yield* Digest.Digest;
  let cacheDir: string | undefined;
  const pending = MutableHashMap.empty<string, Deferred.Deferred<string | null>>();
  const ensureCacheDir = (): string => {
    if (cacheDir !== undefined) return cacheDir;
    const directory = paths.join(disk.userDataPath(), "thumbnails");
    if (!disk.existsSync(directory)) disk.mkdirSync(directory, { recursive: true });
    cacheDir = directory;
    return directory;
  };
  const step = <A>(operation: string, run: () => Promise<A>) => tryHost(operation, run);
  const publish = Effect.fn("ThumbnailCache.publish")(function* (
    destination: string,
    buffer: Uint8Array
  ): Effect.fn.Return<void, MainFailure> {
    const temporary = `${destination}.${disk.randomId()}.tmp`;
    yield* step("thumbnail", () => disk.writeFile(temporary, buffer, "wx")).pipe(
      Effect.flatMap(() => step("thumbnail", () => disk.rename(temporary, destination))),
      Effect.ensuring(step("thumbnail", () => disk.rm(temporary)).pipe(Effect.ignore))
    );
  });
  const exists = Effect.fn("ThumbnailCache.exists")(function* (
    filePath: string
  ): Effect.fn.Return<boolean, MainFailure> {
    const info = yield* step("thumbnail", () => disk.stat(filePath)).pipe(Effect.orElseSucceed(() => null));
    return info?.isFile() === true && info.size > 0;
  });
  const validCached = Effect.fn("ThumbnailCache.valid")(function* (
    filePath: string,
    extension: string
  ): Effect.fn.Return<boolean, MainFailure> {
    const buffer = yield* step("thumbnail", () => disk.readHead(filePath)).pipe(Effect.orElseSucceed(() => null));
    if (buffer === null || buffer.length === 0) return false;
    const sniffed = extensionFromBuffer(buffer);
    if (sniffed === null) return true;
    return normalizeExtension(sniffed) === normalizeExtension(extension);
  });
  const findExisting = Effect.fn("ThumbnailCache.find")(function* (
    basePath: string,
    defaultExtension: string
  ): Effect.fn.Return<string | null, MainFailure> {
    const extensions: Array<string> = [...supportedExtensions];
    if (Str.isNonEmpty(defaultExtension) && !A.some(extensions, (extension) => extension === defaultExtension)) {
      extensions.push(defaultExtension);
    }
    for (const extension of extensions) {
      const candidate = `${basePath}${extension}`;
      if (!(yield* exists(candidate))) continue;
      if (yield* validCached(candidate, extension)) return candidate;
      yield* step("thumbnail", () => disk.unlink(candidate)).pipe(Effect.ignore);
    }
    return null;
  });
  const load = Effect.fn("ThumbnailCache.load")(function* (url: string): Effect.fn.Return<string | null, MainFailure> {
    const directory = ensureCacheDir();
    const hash = yield* digest.digestHex(Digest.sha1, new TextEncoder().encode(url));
    const extension = extensionFromUrl(paths, url);
    const basePath = paths.join(directory, hash);
    const existing = yield* findExisting(basePath, extension);
    if (existing !== null) return appUrl(paths, disk.userDataPath(), existing);
    const fetched = yield* step("thumbnail", () => disk.fetchThumbnail(url));
    const contentType = fetched.contentType ?? undefined;
    if (extensionFromBuffer(fetched.buffer) === null && contentTypeToExtension(contentType) === null) {
      return yield* step("thumbnail", () => Promise.reject(new Error("Thumbnail response is not an image")));
    }
    const resolved = resolveImageExtension(fetched.buffer, contentType, extension);
    const finalPath = `${basePath}${resolved}`;
    yield* publish(finalPath, fetched.buffer);
    return appUrl(paths, disk.userDataPath(), finalPath);
  });
  const pathFor = Effect.fn("ThumbnailCache.pathFor")(function* (
    url: string
  ): Effect.fn.Return<string | null, MainFailure> {
    if (Str.isEmpty(url)) return null;
    if (Str.startsWith(APP_PROTOCOL_SCHEME)(url) || Str.startsWith("file://")(url) || Str.startsWith("data:")(url)) {
      return url;
    }
    const waiting = MutableHashMap.get(pending, url);
    if (Option.isSome(waiting)) return yield* Deferred.await(waiting.value);
    const deferred = yield* Deferred.make<string | null>();
    MutableHashMap.set(pending, url, deferred);
    const exit = yield* Effect.exit(load(url)).pipe(
      Effect.ensuring(Effect.sync(() => MutableHashMap.remove(pending, url)))
    );
    const value = Exit.isSuccess(exit) ? exit.value : null;
    if (Exit.isFailure(exit)) {
      const failure = Cause.squash(exit.cause);
      disk.logError("Failed to cache thumbnail:", S.is(MainFailure)(failure) ? failure.original : failure);
    }
    yield* Deferred.succeed(deferred, value);
    return value;
  });
  return ThumbnailCache.of({ pathFor });
});

/**
 * Thumbnail cache layer. App, file and data URLs stay unchanged.
 *
 * **Example** (The layer is a layer)
 *
 * ```ts
 * import { layer, type ThumbnailDisk } from "./ThumbnailCache.layer.js"
 * import * as Layer from "effect/Layer"
 * declare const disk: ThumbnailDisk
 * Layer.isLayer(layer(disk)) === true
 * ```
 *
 * @category layers
 * @since 0.0.0
 */
export const layer = (disk: ThumbnailDisk) =>
  Layer.effect(ThumbnailCache, make(disk)).pipe(Layer.provide(Path.layer), Layer.provide(Digest.layerWebCrypto));
