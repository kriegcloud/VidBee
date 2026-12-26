import * as A from "effect/Array";
import { dual } from "effect/Function";
import * as MutableHashMap from "effect/MutableHashMap";
import * as Option from "effect/Option";
import * as P from "effect/Predicate";
import * as Result from "effect/Result";
import * as S from "effect/Schema";
import * as Str from "effect/String";
import type { DownloadMediaType } from "./DownloadLiterals.model.js";
import type { VideoFormat } from "./types.js";

type FormatType = typeof DownloadMediaType.Type;

/**
 * What yt-dlp says about the streams of a format. A codec that it does not know is missing.
 * The word "none" means that the format has no such stream.
 */
interface FormatStreams {
  readonly acodec?: unknown;
  readonly vcodec?: unknown;
  readonly videoExt?: unknown;
}

const isMissing = (value: unknown): boolean => !P.isTruthy(value);
const isNamed = (value: unknown): boolean => !isMissing(value) && value !== "none";

const namesVideo = ({ vcodec, videoExt }: FormatStreams): boolean => videoExt !== "none" && isNamed(vcodec);
const namesAudio = ({ acodec, vcodec, videoExt }: FormatStreams): boolean =>
  isNamed(acodec) && (videoExt === "none" || isMissing(videoExt) || !isNamed(vcodec));

/** A direct link to a video file and a stream list without codecs give only the file extension. */
const mayHoldVideo = ({ acodec, vcodec, videoExt }: FormatStreams): boolean =>
  isMissing(vcodec) && !isNamed(acodec) && isNamed(videoExt);
/** A direct link to an audio file says that there is no video, and leaves the audio codec out. */
const mayHoldAudio = ({ acodec, vcodec, videoExt }: FormatStreams): boolean =>
  isMissing(acodec) && vcodec === "none" && videoExt === "none";

/** Tell whether a format can be offered for download as video or as audio. */
export const isDownloadableFormat = (streams: FormatStreams): boolean =>
  namesVideo(streams) || namesAudio(streams) || mayHoldVideo(streams) || mayHoldAudio(streams);

interface FormatSelection<T> {
  readonly streamsOf: (format: T) => FormatStreams;
  readonly type: FormatType;
}

const selectFormatsByTypeDataFirst = <T>(formats: readonly T[], { type, streamsOf }: FormatSelection<T>): T[] => {
  const [names, mayHold] = type === "video" ? [namesVideo, mayHoldVideo] : [namesAudio, mayHoldAudio];
  const named = A.filter(formats, (format) => names(streamsOf(format)));
  return named.length > 0 ? named : A.filter(formats, (format) => mayHold(streamsOf(format)));
};

/**
 * Choose the formats of one type. Formats without a codec name count only when no other format
 * names one, so the lists of sites that describe their formats stay as they are.
 */
export const selectFormatsByType: {
  <T>(selection: FormatSelection<T>): (formats: readonly T[]) => T[];
  <T>(formats: readonly T[], selection: FormatSelection<T>): T[];
} = dual(2, selectFormatsByTypeDataFirst);

const filterFormatsByTypeDataFirst = <T extends VideoFormat>(formats: readonly T[], type: FormatType): T[] =>
  selectFormatsByTypeDataFirst(formats, { type, streamsOf: (format) => format });

export const filterFormatsByType: {
  (type: FormatType): <T extends VideoFormat>(formats: readonly T[]) => T[];
  <T extends VideoFormat>(formats: readonly T[], type: FormatType): T[];
} = dual(2, filterFormatsByTypeDataFirst);

const getFileSize = (format: VideoFormat): number => format.filesize ?? format.filesizeApprox ?? 0;

const compareVideoQuality = (a: VideoFormat, b: VideoFormat): number =>
  (b.height ?? 0) - (a.height ?? 0) ||
  (b.fps ?? 0) - (a.fps ?? 0) ||
  getFileSize(b) - getFileSize(a) ||
  Str.localeCompare(b.formatId)(a.formatId);

const compareAudioQuality = (a: VideoFormat, b: VideoFormat): number =>
  (b.tbr ?? b.quality ?? 0) - (a.tbr ?? a.quality ?? 0) ||
  getFileSize(b) - getFileSize(a) ||
  Str.localeCompare(b.formatId)(a.formatId);

const encodeGroup = S.encodeResult(S.fromJsonString(S.Unknown));
const groupKey = (values: readonly unknown[]): string => Result.getOrElse(encodeGroup(values), () => "");

const videoGroupKey = (format: VideoFormat): string =>
  groupKey([
    format.height ?? format.formatId,
    format.width,
    format.fps,
    format.tbr,
    format.ext,
    format.vcodec,
    format.acodec,
    format.language,
    format.formatNote,
    format.quality,
  ]);

const audioGroupKey = (format: VideoFormat): string =>
  groupKey([
    format.tbr ?? format.quality ?? format.formatId,
    format.ext,
    format.acodec,
    format.language,
    format.formatNote,
  ]);

const isHttp = (format: VideoFormat): boolean => format.protocol === "http" || format.protocol === "https";

const isHls = (format: VideoFormat): boolean => format.protocol === "m3u8" || format.protocol === "m3u8_native";

/** Prefer a direct transfer only after matching the rendition's media properties. */
const compareTransport = (a: VideoFormat, b: VideoFormat): number => {
  if (isHttp(a) && isHls(b)) {
    return -1;
  }
  if (isHls(a) && isHttp(b)) {
    return 1;
  }
  return 0;
};

const pickGroups = <T extends VideoFormat>(
  formats: readonly T[],
  key: (format: T) => string,
  compare: (a: T, b: T) => number
): T[] => {
  const indexes = MutableHashMap.empty<string, number>();
  const groups: T[] = [];
  for (const format of formats) {
    const groupKey = key(format);
    const index = MutableHashMap.get(indexes, groupKey);
    const previous = Option.isSome(index) ? groups[index.value] : undefined;
    if (previous === undefined) {
      MutableHashMap.set(indexes, groupKey, groups.length);
      groups.push(format);
    } else if (Option.isSome(index) && (compareTransport(format, previous) || compare(format, previous)) < 0) {
      groups[index.value] = format;
    }
  }
  return groups;
};

/** Keep the desktop and web format pickers consistent. */
export const getDisplayFormats = <T extends VideoFormat>({
  formats,
  type,
  codec,
}: {
  formats: readonly T[];
  type: FormatType;
  codec?: string;
}): { videoFormats: T[]; audioFormats: T[] } => {
  const videos = filterFormatsByTypeDataFirst(formats, "video");
  const audios = filterFormatsByTypeDataFirst(formats, "audio");
  const videoFormats = pickGroups(videos, videoGroupKey, compareVideoQuality).sort(compareVideoQuality);
  const audioFormats =
    type === "audio" && codec === "auto" ? pickGroups(audios, audioGroupKey, compareAudioQuality) : audios;
  return { videoFormats, audioFormats: audioFormats.sort(compareAudioQuality) };
};

/** Plain implementations for internal data-first calls. */
export const DataFirst = {
  filterFormatsByType: filterFormatsByTypeDataFirst,
};
