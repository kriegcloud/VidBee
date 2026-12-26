import { $DesktopId } from "@vidbee/identity/packages";
import * as A from "effect/Array";
import * as HashSet from "effect/HashSet";
import * as MutableHashMap from "effect/MutableHashMap";
import * as MutableHashSet from "effect/MutableHashSet";
import * as Option from "effect/Option";
import * as Order from "effect/Order";
import * as Result from "effect/Result";
import * as S from "effect/Schema";
import * as Str from "effect/String";

const $I = $DesktopId.create("main/lib/PlayableMedia.model");

const imageCodecs = HashSet.fromIterable(["bmp", "gif", "jpeg", "jpg", "mjpeg", "png", "webp"]);
const windowsUnsafe = HashSet.fromIterable(["av1", "h265", "hevc"]);
const fullColourPixels = HashSet.fromIterable(["yuv420p", "yuvj420p"]);
const newCodecPixels = HashSet.fromIterable(["yuv420p", "yuvj420p", "yuv420p10le"]);
const directAudio = HashSet.fromIterable(["aac", "flac", "mp3", "opus", "pcm_s16le", "pcm_s24le"]);
const matroska = "matroska,webm";
const cuesId = [0x1c, 0x53, 0xbb, 0x6b];
const segmentId = [0x18, 0x53, 0x80, 0x67];
// Below this, sound and picture still seem to start together.
const lateStartSeconds = 0.05;

const ProbeStream = S.Struct({
  codec_name: S.optionalKey(S.String),
  codec_type: S.optionalKey(S.String),
  disposition: S.optionalKey(S.Struct({ attached_pic: S.optionalKey(S.Finite), default: S.optionalKey(S.Finite) })),
  pix_fmt: S.optionalKey(S.String),
  start_time: S.optionalKey(S.String),
});

const ProbeOutput = S.Struct({
  format: S.optionalKey(
    S.Struct({
      format_name: S.optionalKey(S.String),
      duration: S.optionalKey(S.String),
      start_time: S.optionalKey(S.String),
    })
  ),
  streams: ProbeStream.pipe(S.Array, S.optionalKey),
}).pipe(
  S.fromJsonString,
  $I.annoteSchema("ProbeOutput", { description: "The ffprobe JSON that decides how a file is played." })
);

/**
 * One audio or video stream of a local media file.
 *
 * @category models
 * @since 0.0.0
 */
export interface PlayableStream {
  readonly codec: string;
  readonly isDefault: boolean;
  readonly isPicture: boolean;
  readonly kind: string;
  readonly pixFmt: string | null;
  readonly startsLate: boolean;
}

/**
 * What one ffprobe call tells about a local media file.
 *
 * @category models
 * @since 0.0.0
 */
export interface PlayableFacts {
  readonly container: string;
  readonly hasDuration: boolean;
  readonly startsLate: boolean;
  readonly streams: ReadonlyArray<PlayableStream>;
}

/**
 * Arguments of the one ffprobe call before each play.
 *
 * **Example** (The file comes last)
 * ```ts
 * import { playableProbeArgs } from "./PlayableMedia.model.js";
 * playableProbeArgs("/clip.mkv").at(-1) === "/clip.mkv";
 * ```
 * @category utilities
 * @since 0.0.0
 */
export const playableProbeArgs = (filePath: string): Array<string> => [
  "-v",
  "error",
  "-show_entries",
  "format=format_name,duration,start_time:stream=codec_type,codec_name,pix_fmt,start_time:stream_disposition=default,attached_pic",
  "-of",
  "json",
  filePath,
];

/** A file without a start time starts at zero. */
const isLate = (startTime: string | undefined): boolean => Number(startTime) > lateStartSeconds;

/**
 * Read the ffprobe answer. An unreadable answer has no facts, so the file is converted.
 *
 * **Example** (No facts)
 * ```ts
 * import { parsePlayableFacts } from "./PlayableMedia.model.js";
 * parsePlayableFacts("").streams.length === 0;
 * ```
 * @category utilities
 * @since 0.0.0
 */
export const parsePlayableFacts = (stdout: string): PlayableFacts => {
  const output = Option.getOrElse(S.decodeOption(ProbeOutput)(stdout), () => ({
    format: undefined,
    streams: undefined,
  }));
  const duration = Number(output.format?.duration);
  return {
    container: output.format?.format_name ?? "",
    hasDuration: Number.isFinite(duration) && duration > 0,
    startsLate: isLate(output.format?.start_time),
    streams: A.map(output.streams ?? [], (stream) => ({
      codec: stream.codec_name ?? "",
      isDefault: stream.disposition?.default === 1,
      isPicture: stream.disposition?.attached_pic === 1,
      kind: stream.codec_type ?? "",
      pixFmt: stream.pix_fmt ?? null,
      startsLate: isLate(stream.start_time),
    })),
  };
};

/**
 * First real video and first audio codec, as the conversion plan reads them.
 *
 * **Example** (A silent file)
 * ```ts
 * import { firstCodecs, parsePlayableFacts } from "./PlayableMedia.model.js";
 * firstCodecs(parsePlayableFacts("")).audio === null;
 * ```
 * @category utilities
 * @since 0.0.0
 */
export const firstCodecs = (facts: PlayableFacts) => {
  const video = Option.getOrUndefined(
    A.findFirst(
      facts.streams,
      (stream) => stream.kind === "video" && stream.codec.length > 0 && !HashSet.has(imageCodecs, stream.codec)
    )
  );
  const audio = Option.getOrUndefined(
    A.findFirst(facts.streams, (stream) => stream.kind === "audio" && stream.codec.length > 0)
  );
  return { audio: audio?.codec ?? null, video: video?.codec ?? null, videoPixFmt: video?.pixFmt ?? null };
};

/**
 * True for Matroska, the only container whose index must be looked for in the file itself.
 *
 * **Example** (MOV has its own index)
 * ```ts
 * import { isMatroska } from "./PlayableMedia.model.js";
 * isMatroska({ container: "mov,mp4,m4a,3gp,3g2,mj2", hasDuration: true, startsLate: false, streams: [] }) === false;
 * ```
 * @category predicates
 * @since 0.0.0
 */
export const isMatroska = (facts: PlayableFacts): boolean => facts.container === matroska;

const findId = (head: Uint8Array, id: ReadonlyArray<number>): number =>
  head.findIndex((_, index) => A.every(id, (byte, offset) => head[index + offset] === byte));

/**
 * True when a Matroska file is as long as its header says. A file that was cut off part way keeps
 * the duration of the whole, so the player would show time that does not exist.
 *
 * **Example** (A start without a segment)
 * ```ts
 * import { holdsWholeSegment } from "./PlayableMedia.model.js";
 * holdsWholeSegment({ fileBytes: 0, head: new Uint8Array() }) === false;
 * ```
 * @category predicates
 * @since 0.0.0
 */
export const holdsWholeSegment = ({
  fileBytes,
  head,
}: {
  readonly fileBytes: number;
  readonly head: Uint8Array;
}): boolean => {
  const start = findId(head, segmentId);
  const first = head[start + segmentId.length];
  if (start < 0 || first === undefined || first === 0) return false;
  // The leading zero bits of the first byte tell how many bytes the length has.
  const width = Math.clz32(first) - 23;
  const from = start + segmentId.length;
  const length = head.subarray(from + 1, from + width).reduce((sum, byte) => sum * 256 + byte, first & (0xff >> width));
  return from + width + length <= fileBytes;
};

/**
 * True when the start of a Matroska file names a Cues index. Without one each seek reads the file.
 *
 * **Example** (An empty start has no index)
 * ```ts
 * import { namesCues } from "./PlayableMedia.model.js";
 * namesCues(new Uint8Array()) === false;
 * ```
 * @category predicates
 * @since 0.0.0
 */
export const namesCues = (head: Uint8Array): boolean => findId(head, cuesId) >= 0;

/**
 * True when the player shows the original with picture, sound, duration and fast seeks.
 *
 * The player reports no error for a missing picture or sound, so only the probe can decide.
 *
 * **Example** (AVI cannot be opened)
 * ```ts
 * import { canPlayOriginal } from "./PlayableMedia.model.js";
 * canPlayOriginal({
 *   facts: { container: "avi", hasDuration: true, startsLate: false, streams: [] },
 *   hasCues: false,
 *   platform: "linux",
 * }) === false;
 * ```
 * @category predicates
 * @since 0.0.0
 */
export const canPlayOriginal = ({
  facts,
  hasCues,
  platform,
}: {
  readonly facts: PlayableFacts;
  readonly hasCues: boolean;
  readonly platform: NodeJS.Platform;
}): boolean => {
  const mkv = isMatroska(facts);
  const videos = A.filter(facts.streams, (stream) => stream.kind === "video" && !stream.isPicture);
  const audios = A.filter(facts.streams, (stream) => stream.kind === "audio");
  const video = videos[0];
  const audio = audios[0];
  if (platform === "win32" && A.some(videos, (stream) => HashSet.has(windowsUnsafe, stream.codec))) return false;
  if (!(mkv || Str.startsWith("mov,mp4,")(facts.container))) return false;
  if (!facts.hasDuration) return false;
  if (mkv && !hasCues) return false;
  // The player keeps the time stamps of the file, but transcripts and links count from zero. In
  // Matroska it also skips a picture that comes before the first sound.
  if (facts.startsLate || (mkv && audio?.startsLate === true)) return false;
  if (audios.length > 1 && audio?.isDefault !== true) return false;
  if (videos.length > 1 || (video === undefined && audio === undefined)) return false;
  if (video !== undefined) {
    const pixels = video.pixFmt ?? "";
    const plays =
      (video.codec === "h264" && HashSet.has(fullColourPixels, pixels)) ||
      (video.codec === "vp8" && mkv && HashSet.has(fullColourPixels, pixels)) ||
      ((video.codec === "vp9" || video.codec === "av1") && HashSet.has(newCodecPixels, pixels));
    if (!plays) return false;
  }
  return audio === undefined || HashSet.has(directAudio, audio.codec) || (mkv && audio.codec === "vorbis");
};

/**
 * Files and clock behind the folder of converted copies. `lstat` must not follow links.
 *
 * @category models
 * @since 0.0.0
 */
export interface PreviewCacheHost {
  readonly basename: (filePath: string) => string;
  readonly isAbsolute: (filePath: string) => boolean;
  readonly join: (directory: string, name: string) => string;
  readonly lstat: (filePath: string) => {
    readonly isDirectory: () => boolean;
    readonly isFile: () => boolean;
    readonly mtimeMs: number;
    readonly size: number;
  };
  readonly now: () => number;
  readonly readDirectory: (directory: string) => ReadonlyArray<string>;
  readonly unlink: (filePath: string) => void;
  readonly utimes: (filePath: string, atimeSeconds: number, mtimeSeconds: number) => void;
}

/**
 * Keeps the folder of converted copies under its limit.
 *
 * @category models
 * @since 0.0.0
 */
export interface PreviewCache {
  /** Remember the copy of the newest request, which is the one the player holds. */
  readonly attached: (request: number, playablePath: string) => void;
  readonly finished: (outputPath: string) => void;
  /** Protect a conversion that starts, until `finished`. */
  readonly making: (outputPath: string) => void;
  /** Record a play in the times of the copy itself. */
  readonly played: (copyPath: string) => void;
  readonly request: () => number;
  /** Delete the copies unplayed for the longest time until the folder is under the limit. */
  readonly trim: (directory: string) => void;
}

const previewFolder = "html5-preview";
const previewLimitBytes = 5_000_000_000;
const copyName = /^[0-9a-f]{40}\.(mp4|webm)$/;
const leftoverName = /^[0-9a-f]{40}\.part\.(mp4|webm)(\.bridge\.ts)?$/;
const leftoverAgeMs = 24 * 60 * 60 * 1000;
// A copy given to a window can be opened later, and each seek opens it again.
const returnedAgeMs = 60 * 60 * 1000;

/**
 * Make the keeper of one folder of converted copies.
 *
 * **Example** (An unexpected folder is left alone)
 * ```ts
 * import { makePreviewCache, type PreviewCacheHost } from "./PlayableMedia.model.js";
 * declare const host: PreviewCacheHost;
 * makePreviewCache(host).trim("");
 * ```
 * @category constructors
 * @since 0.0.0
 */
export const makePreviewCache = (host: PreviewCacheHost): PreviewCache => {
  // The 40 hex digits at the start of a name are shared by a copy and its unfinished files.
  const stemOf = (filePath: string): string => Str.slice(0, 40)(host.basename(filePath));
  const active = MutableHashSet.empty<string>();
  const returned = MutableHashMap.empty<string, number>();
  let requests = 0;
  let newest = 0;
  let current = "";
  const isProtected = (name: string): boolean => {
    const stem = Str.slice(0, 40)(name);
    if (stem === current || MutableHashSet.has(active, stem)) return true;
    const at = Option.getOrUndefined(MutableHashMap.get(returned, stem));
    if (at === undefined) return false;
    if (host.now() - at < returnedAgeMs) return true;
    MutableHashMap.remove(returned, stem);
    return false;
  };
  const isOurFolder = (directory: string): boolean =>
    host.isAbsolute(directory) &&
    host.basename(directory) === previewFolder &&
    Result.getOrElse(
      Result.try(() => host.lstat(directory).isDirectory()),
      () => false
    );
  // An open file cannot be deleted on Windows. The next trim tries again.
  const removed = (filePath: string): boolean => Result.isSuccess(Result.try(() => host.unlink(filePath)));
  return {
    attached: (request, playablePath) => {
      if (request < newest) return;
      newest = request;
      current = stemOf(playablePath);
    },
    finished: (outputPath) => {
      MutableHashSet.remove(active, stemOf(outputPath));
    },
    making: (outputPath) => {
      MutableHashSet.add(active, stemOf(outputPath));
    },
    played: (copyPath) => {
      const now = host.now();
      MutableHashMap.set(returned, stemOf(copyPath), now);
      Result.try(() => host.utimes(copyPath, now / 1000, now / 1000));
    },
    request: () => {
      requests += 1;
      return requests;
    },
    trim: (directory) => {
      if (!isOurFolder(directory)) return;
      const names = Result.getOrElse(
        Result.try(() => host.readDirectory(directory)),
        () => A.empty<string>()
      );
      const files = A.flatMap(names, (name) => {
        if (!(copyName.test(name) || leftoverName.test(name))) return [];
        const filePath = host.join(directory, name);
        const stats = Result.getOrUndefined(Result.try(() => host.lstat(filePath)));
        return stats?.isFile() === true ? [{ filePath, name, mtimeMs: stats.mtimeMs, size: stats.size }] : [];
      });
      const oldest = host.now() - leftoverAgeMs;
      A.forEach(files, ({ filePath, mtimeMs, name }) => {
        if (leftoverName.test(name) && mtimeMs < oldest && !isProtected(name)) removed(filePath);
      });
      const copies = A.sort(
        A.filter(files, ({ name }) => copyName.test(name)),
        Order.mapInput(Order.Number, (copy: { readonly mtimeMs: number }) => copy.mtimeMs)
      );
      let total = A.reduce(copies, 0, (sum, { size }) => sum + size);
      A.forEach(copies, ({ filePath, name, size }) => {
        if (total > previewLimitBytes && !isProtected(name) && removed(filePath)) total -= size;
      });
    },
  };
};
