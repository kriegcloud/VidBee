import { LiteralKit } from "@vidbee/schema/LiteralKit";
import * as Arr from "effect/Array";
import * as HashSet from "effect/HashSet";
import * as Option from "effect/Option";
import * as P from "effect/Predicate";
import * as S from "effect/Schema";
import * as Str from "effect/String";

/**
 * What a saved download actually is on disk. Rows, menus and the detail route
 * all branch on this one value.
 *
 * **Example** (Decode a media kind)
 *
 * ```ts
 * import * as S from "effect/Schema"
 * import { MediaKind } from "./MediaKind.model.js"
 * S.is(MediaKind)("image") // => true
 * ```
 *
 * @category schemas
 * @since 0.0.0
 */
export const MediaKind = LiteralKit(["image", "video", "audio"]);

/**
 * Decoded {@link MediaKind}.
 *
 * @category models
 * @since 0.0.0
 */
export type MediaKind = typeof MediaKind.Type;

const NullableText = S.String.pipe(S.NullOr, S.optional);

/**
 * Facts a download record already carries that say what its media is.
 * Every field is optional because history rows drop some of them.
 *
 * **Example** (A saved OnlyFans photo)
 *
 * ```ts
 * import * as S from "effect/Schema"
 * import { MediaKindFacts } from "./MediaKind.model.js"
 * S.is(MediaKindFacts)({ filePath: "/d/a.jpg", taskKind: "social-media" }) // => true
 * ```
 *
 * @category schemas
 * @since 0.0.0
 */
export const MediaKindFacts = S.Struct({
  filePath: NullableText,
  savedFileName: NullableText,
  mimeType: NullableText,
  type: NullableText,
  taskKind: NullableText,
  sourceMediaKind: NullableText,
  mediaKind: NullableText,
  collectionSummary: S.Struct({
    images: S.Finite,
    videos: S.Finite,
  }).pipe(S.NullOr, S.optional),
  url: NullableText,
  title: NullableText,
});

/**
 * Decoded {@link MediaKindFacts}.
 *
 * @category models
 * @since 0.0.0
 */
export type MediaKindFacts = typeof MediaKindFacts.Type;

const IMAGE_EXTENSIONS = HashSet.make(
  "jpg",
  "jpeg",
  "jpe",
  "jfif",
  "png",
  "apng",
  "gif",
  "webp",
  "avif",
  "heic",
  "heif",
  "bmp",
  "tif",
  "tiff",
  "jxl",
  "svg"
);

const VIDEO_EXTENSIONS = HashSet.make(
  "mp4",
  "m4v",
  "mkv",
  "webm",
  "mov",
  "avi",
  "flv",
  "wmv",
  "ts",
  "m2ts",
  "mts",
  "mpg",
  "mpeg",
  "3gp",
  "ogv"
);

const AUDIO_EXTENSIONS = HashSet.make(
  "mp3",
  "m4a",
  "aac",
  "opus",
  "ogg",
  "oga",
  "flac",
  "wav",
  "weba",
  "wma",
  "aiff",
  "aif",
  "alac"
);

const IMAGE_TITLE_WORDS = HashSet.make("photo", "photos", "image", "images", "picture", "pictures", "pics");
const VIDEO_TITLE_WORDS = HashSet.make("video", "videos", "clip", "clips", "reel", "reels");

/**
 * Lower-case extension of a path, file name or URL path, without the dot.
 *
 * **Example** (A Windows path)
 *
 * ```ts
 * import { fileExtensionOf } from "./MediaKind.model.js"
 * fileExtensionOf("C:\\d\\A.JPG") // => "jpg"
 * ```
 *
 * @category utilities
 * @since 0.0.0
 */
export const fileExtensionOf = (name: string): string | null => {
  const [withoutQuery] = Str.split(name, /[?#]/);
  const base = Str.split(withoutQuery, /[\\/]/).at(-1) ?? "";
  const dot = Option.getOrElse(Str.lastIndexOf(".")(base), () => -1);
  if (dot <= 0 || dot === base.length - 1) return null;
  return Str.toLowerCase(Str.slice(dot + 1)(base));
};

/**
 * Classify a file extension. Unknown extensions return null.
 *
 * **Example** (A WebP still)
 *
 * ```ts
 * import { mediaKindFromExtension } from "./MediaKind.model.js"
 * mediaKindFromExtension("webp") // => "image"
 * ```
 *
 * @category utilities
 * @since 0.0.0
 */
export const mediaKindFromExtension = (extension: string | null | undefined): MediaKind | null => {
  if (extension === null || extension === undefined || extension === "") return null;
  const ext = Str.toLowerCase(Str.startsWith(".")(extension) ? Str.slice(1)(extension) : extension);
  if (HashSet.has(IMAGE_EXTENSIONS, ext)) return "image";
  if (HashSet.has(VIDEO_EXTENSIONS, ext)) return "video";
  if (HashSet.has(AUDIO_EXTENSIONS, ext)) return "audio";
  return null;
};

/**
 * Classify a MIME type by its top-level type.
 *
 * **Example** (A JPEG mime)
 *
 * ```ts
 * import { mediaKindFromMime } from "./MediaKind.model.js"
 * mediaKindFromMime("image/jpeg") // => "image"
 * ```
 *
 * @category utilities
 * @since 0.0.0
 */
export const mediaKindFromMime = (mime: string | null | undefined): MediaKind | null => {
  if (!P.isString(mime)) return null;
  const normalized = Str.toLowerCase(Str.trim(mime));
  if (Str.startsWith("image/")(normalized)) return "image";
  if (Str.startsWith("video/")(normalized)) return "video";
  if (Str.startsWith("audio/")(normalized)) return "audio";
  return null;
};

// History rows reach the renderer untyped, so a non-text name (false, 0, NaN) is treated as absent.
const fromName = (name: unknown): MediaKind | null =>
  P.isString(name) && name !== "" ? mediaKindFromExtension(fileExtensionOf(name)) : null;

const fromUrl = (url: unknown): MediaKind | null => {
  if (!P.isString(url) || url === "") return null;
  try {
    return mediaKindFromExtension(fileExtensionOf(new URL(url).pathname));
  } catch {
    return null;
  }
};

const fromStoredKind = (facts: MediaKindFacts): MediaKind | null => {
  if (facts.type === "audio" || facts.taskKind === "audio") return "audio";
  if (facts.sourceMediaKind === "image") return "image";
  if (facts.sourceMediaKind === "video") return "video";
  if (facts.mediaKind === "photo") return "image";
  if (facts.mediaKind === "video" || facts.mediaKind === "recording") return "video";
  const summary = facts.collectionSummary;
  if (summary !== null && summary !== undefined) {
    if (summary.images > 0 && summary.videos === 0) return "image";
    if (summary.videos > 0 && summary.images === 0) return "video";
  }
  return null;
};

// Mapper titles separate fields with a middle dot, e.g. "@creator · photos · 123".
const fromTitle = (title: string | null | undefined): MediaKind | null => {
  if (!P.isString(title) || !Str.includes("·")(title)) return null;
  for (const segment of Str.split(title, "·")) {
    const word = Str.toLowerCase(Str.trim(segment));
    if (HashSet.has(IMAGE_TITLE_WORDS, word)) return "image";
    if (HashSet.has(VIDEO_TITLE_WORDS, word)) return "video";
  }
  return null;
};

/**
 * Decide what a download is from what is on disk first, then the stored kind.
 * Order: saved file extension, MIME type, stored kind fields, source URL
 * extension, mapper title hints, and finally video (the legacy assumption).
 *
 * **Example** (A social-media task that saved a JPEG)
 *
 * ```ts
 * import { resolveMediaKind } from "./MediaKind.model.js"
 * resolveMediaKind({ taskKind: "social-media", type: "video", filePath: "/d/a.jpg" }) // => "image"
 * ```
 *
 * @category utilities
 * @since 0.0.0
 */
export const resolveMediaKind = (facts: MediaKindFacts): MediaKind =>
  fromName(facts.filePath) ??
  fromName(facts.savedFileName) ??
  mediaKindFromMime(facts.mimeType) ??
  fromStoredKind(facts) ??
  fromUrl(facts.url) ??
  fromTitle(facts.title) ??
  "video";

/**
 * Normalized key of the source post a record was saved from, so items from one
 * gallery post can be nested together. Query, hash, `www.` and a trailing
 * slash are ignored; a bare site root is not a post.
 *
 * **Example** (Two items of one post share a key)
 *
 * ```ts
 * import { postKeyOf } from "./MediaKind.model.js"
 * postKeyOf("https://www.instagram.com/p/abc/?img_index=2") // => "instagram.com/p/abc"
 * ```
 *
 * @category utilities
 * @since 0.0.0
 */
export const postKeyOf = (url: string | null | undefined): string | null => {
  if (!P.isString(url) || url === "") return null;
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return null;
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return null;
  const path = Str.replace(/\/+$/, "")(parsed.pathname);
  if (path === "") return null;
  const host = Str.replace(/^www\./, "")(Str.toLowerCase(parsed.hostname));
  return `${host}${path}`;
};

/**
 * Identifiers a source post URL and a mapper title carry, for the detail panel.
 *
 * **Example** (An empty description)
 *
 * ```ts
 * import * as S from "effect/Schema"
 * import { SourcePostFacts } from "./MediaKind.model.js"
 * S.is(SourcePostFacts)({ creator: null, postId: null, mediaId: null }) // => true
 * ```
 *
 * @category schemas
 * @since 0.0.0
 */
export const SourcePostFacts = S.Struct({
  creator: S.NullOr(S.String),
  postId: S.NullOr(S.String),
  mediaId: S.NullOr(S.String),
});

/**
 * Decoded {@link SourcePostFacts}.
 *
 * @category models
 * @since 0.0.0
 */
export type SourcePostFacts = typeof SourcePostFacts.Type;

const DIGITS = /^\d+$/;

const postIdFromPath = (host: string, segments: ReadonlyArray<string>): string | null => {
  const [first, second, third] = segments;
  // OnlyFans permalinks are `/<postId>/<username>`.
  if (host === "onlyfans.com" && first !== undefined && DIGITS.test(first) && segments.length === 2) return first;
  // Instagram `/p/<code>`, `/reel/<code>`, `/tv/<code>`.
  if (first === "p" || first === "reel" || first === "reels" || first === "tv") return second ?? null;
  // Fansly `/post/<id>`.
  if (first === "post" && second !== undefined) return second;
  // TikTok `/@user/video/<id>` and `/@user/photo/<id>`.
  if ((second === "video" || second === "photo") && third !== undefined) return third;
  return null;
};

/**
 * Read the creator handle, post id and media id that a source URL and a
 * mapper title such as `@creator · photos · 123` carry. Unknown parts are null.
 *
 * **Example** (An OnlyFans photo)
 *
 * ```ts
 * import { describeSourcePost } from "./MediaKind.model.js"
 * describeSourcePost({ url: "https://onlyfans.com/42/someone", title: "@someone · photos · 7" }).postId // => "42"
 * ```
 *
 * @category utilities
 * @since 0.0.0
 */
export const describeSourcePost = (input: {
  readonly url: string | null | undefined;
  readonly title: string | null | undefined;
}): SourcePostFacts => {
  const titleParts = P.isString(input.title) ? Arr.map(Str.split(input.title, "·"), (part) => Str.trim(part)) : [];
  const handle = titleParts.length > 1 ? (titleParts[0] ?? "") : "";
  const last = titleParts.length > 2 ? (titleParts.at(-1) ?? "") : "";
  let postId: string | null = null;
  let creator: string | null = Str.startsWith("@")(handle) ? handle : null;
  if (P.isString(input.url) && input.url !== "") {
    try {
      const parsed = new URL(input.url);
      const host = Str.replace(/^www\./, "")(Str.toLowerCase(parsed.hostname));
      const segments = Arr.filter(Str.split(parsed.pathname, "/"), (segment) => segment !== "");
      postId = postIdFromPath(host, segments);
      const [first, second] = segments;
      if (creator === null && host === "onlyfans.com" && postId !== null && second !== undefined)
        creator = `@${second}`;
      if (creator === null && first !== undefined && Str.startsWith("@")(first)) creator = first;
    } catch {
      postId = null;
    }
  }
  return { creator, postId, mediaId: DIGITS.test(last) ? last : null };
};

/**
 * Whether a record is one saved still that the image detail view can show.
 * Collections (a profile or post folder) and multi-file records keep their folder view.
 *
 * **Example** (A collection of images is not a single still)
 *
 * ```ts
 * import { opensImageDetail } from "./MediaKind.model.js"
 * opensImageDetail({ filePath: "/d/a.jpg" }) // => true
 * opensImageDetail({ collectionSummary: { images: 3, videos: 0 } }) // => false
 * ```
 *
 * @category utilities
 * @since 0.0.0
 */
export const opensImageDetail = (facts: MediaKindFacts & { readonly fileCount?: number | null | undefined }): boolean =>
  (facts.collectionSummary ?? null) === null && resolveMediaKind(facts) === "image" && (facts.fileCount ?? 1) <= 1;
