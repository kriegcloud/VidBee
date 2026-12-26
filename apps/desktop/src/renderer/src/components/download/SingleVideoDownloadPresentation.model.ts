import { LiteralKit } from "@vidbee/schema/LiteralKit";
import * as Arr from "effect/Array";
import * as HashSet from "effect/HashSet";
import * as Option from "effect/Option";
import * as Order from "effect/Order";
import * as S from "effect/Schema";
import * as Str from "effect/String";
import {
  VideoFormat as FormatSchema,
  OneClickQualityPreset as PresetSchema,
} from "../../../../shared/types/Desktop.model.js";
import type { OneClickQualityPreset, VideoFormat } from "../../../../shared/types/index.js";

const mediaKind = LiteralKit(["video", "audio"]);
const formatRows = FormatSchema.pipe(S.Array, S.mutable);
const presetInput = S.Struct({ presetFormats: formatRows, preset: PresetSchema });
const containerInput = S.Struct({ relevantFormats: formatRows, selectedContainer: S.UndefinedOr(S.String) });
const codecInput = S.Struct({ formatsByContainer: formatRows, activeTab: mediaKind });
const codecFilterInput = S.Struct({ ...codecInput.fields, selectedCodec: S.UndefinedOr(S.String) });
const fpsInput = S.Struct({ formatsByCodec: formatRows, activeTab: mediaKind });
const fpsFilterInput = S.Struct({ ...fpsInput.fields, selectedFps: S.UndefinedOr(S.String) });
const displayInput = S.Struct({ formats: formatRows, type: mediaKind, codec: S.optional(S.String) });
const displayResult = S.Struct({ videoFormats: formatRows, audioFormats: formatRows });
const publicationInput = S.Struct({
  formats: formatRows,
  type: mediaKind,
  codec: S.UndefinedOr(S.String),
  selectedFormat: S.String,
  preset: PresetSchema,
  preferredLanguage: S.UndefinedOr(S.String),
});
const containerSelection = S.Struct({
  containers: S.String.pipe(S.Array, S.mutable),
  selectedContainer: S.UndefinedOr(S.String),
  activeTab: mediaKind,
});
const containerPatch = S.Struct({ selectedContainer: S.optional(S.String), selectedCodec: S.optionalKey(S.String) });
const codecSelection = S.Struct({ codecs: S.String.pipe(S.Array, S.mutable), selectedCodec: S.UndefinedOr(S.String) });
const codecPatch = S.Struct({ selectedCodec: S.String });
const fpsSelection = S.Struct({
  framerates: S.Finite.pipe(S.Array),
  selectedFps: S.UndefinedOr(S.String),
  activeTab: mediaKind,
});
const fpsPatch = S.Struct({ selectedFps: S.String });

type UpperCaseCapability = { readonly toUpperCase: () => string };
type DetailFormat = Omit<VideoFormat, "ext"> & { readonly ext: UpperCaseCapability | "webm" };

const truthy = (value: unknown): boolean => Boolean(value);

const pad2 = (value: number): string => Str.padStart(2, "0")(String(value));

/**
 * Human-readable duration label for the single-video preview header.
 *
 * **Example** (Minutes and seconds)
 *
 * ```ts
 * import { singleVideoFormatDurationLabel } from "./SingleVideoDownloadPresentation.model.js"
 * singleVideoFormatDurationLabel(125) // => "2:05"
 * ```
 *
 * @category utilities
 * @since 0.0.0
 */
export const singleVideoFormatDurationLabel = (seconds?: number): string => {
  if (seconds === undefined || !truthy(seconds)) {
    return "00:00";
  }
  const hours = Math.floor(seconds / 3600);
  const minutes = Math.floor((seconds % 3600) / 60);
  const remainingSeconds = Math.floor(seconds % 60);
  if (hours > 0) {
    return `${hours}:${pad2(minutes)}:${pad2(remainingSeconds)}`;
  }
  return `${minutes}:${pad2(remainingSeconds)}`;
};

/**
 * Short label for a codec id in format pickers.
 *
 * **Example** (H264 codec id)
 *
 * ```ts
 * import { singleVideoCodecShortName } from "./SingleVideoDownloadPresentation.model.js"
 * singleVideoCodecShortName("avc1.4D401E") // => "AVC1"
 * ```
 *
 * @category utilities
 * @since 0.0.0
 */
export const singleVideoCodecShortName: (codec?: string) => string = (
  codec?: { readonly split: (separator: string) => string[] } | "none"
): string => {
  if (codec === undefined || !truthy(codec) || codec === "none") {
    return "Unknown";
  }
  const head = codec.split(".")[0];
  return head === undefined ? "Unknown" : Str.toUpperCase(head);
};

const qualityPresetToVideoHeight: Record<OneClickQualityPreset, number | null> = {
  best: null,
  good: 1080,
  normal: 720,
  bad: 480,
  worst: 360,
};

const getFileSize = (format: VideoFormat): number => format.filesize ?? format.filesize_approx ?? 0;

const sortVideoFormatsByQuality = (a: VideoFormat, b: VideoFormat) => {
  const aHeight = a.height ?? 0;
  const bHeight = b.height ?? 0;
  if (aHeight !== bHeight) {
    return bHeight - aHeight;
  }
  const aFps = a.fps ?? 0;
  const bFps = b.fps ?? 0;
  if (aFps !== bFps) {
    return bFps - aFps;
  }
  const aHasSize = Boolean(a.filesize) || Boolean(a.filesize_approx);
  const bHasSize = Boolean(b.filesize) || Boolean(b.filesize_approx);
  if (aHasSize !== bHasSize) {
    return bHasSize ? 1 : -1;
  }
  return getFileSize(b) - getFileSize(a);
};

/**
 * Select a quality preset while preserving legacy tie ordering.
 *
 * **Example** (Composition wiring)
 *
 * ```ts
 * import { singleVideoPickFormatForPreset } from "./SingleVideoDownloadPresentation.model.js"
 * void singleVideoPickFormatForPreset
 * ```
 * @category utilities
 * @since 0.0.0
 */
export const singleVideoPickFormatForPreset = ({
  presetFormats,
  preset,
}: typeof presetInput.Type): VideoFormat | null => {
  if (presetFormats.length === 0) {
    return null;
  }

  const heightLimit = qualityPresetToVideoHeight[preset];
  const sorted = Arr.sort(
    presetFormats,
    Order.make<VideoFormat>((a, b) => {
      const compared = sortVideoFormatsByQuality(a, b);
      return compared < 0 ? -1 : compared > 0 ? 1 : 0;
    })
  );

  if (preset === "worst") {
    return sorted.at(-1) ?? sorted[0] ?? null;
  }

  if (heightLimit === undefined || heightLimit === null || !truthy(heightLimit)) {
    return sorted[0] ?? null;
  }

  const matchingLimit = Option.getOrUndefined(
    Arr.findFirst(sorted, (format) => {
      if (format.height === undefined || !truthy(format.height)) {
        return false;
      }
      return format.height <= heightLimit;
    })
  );

  return matchingLimit ?? sorted[0] ?? null;
};

/**
 * Build the single-video scalar display interpreters.
 *
 * **Example** (Composition wiring)
 *
 * ```ts
 * import { singleVideoFormatLabels } from "./SingleVideoDownloadPresentation.model.js"
 * void singleVideoFormatLabels
 * ```
 * @category utilities
 * @since 0.0.0
 */
export const singleVideoFormatLabels = (t: (key: string) => string) => {
  const getCodecShortName = singleVideoCodecShortName;
  const formatSize = (bytes?: number) => {
    if (bytes === undefined || !truthy(bytes)) {
      return t("download.unknownSize");
    }
    const mb = bytes / 1_000_000;
    if (mb < 0.1) {
      return `${Math.max(1, Math.round(bytes / 1000))} KB`;
    }
    if (mb < 10) {
      return `${mb.toFixed(1)} MB`;
    }
    return `${Math.round(mb)} MB`;
  };

  const formatVideoQuality = (format: VideoFormat) => {
    if (format.height !== undefined && truthy(format.height)) {
      return `${format.height}p`;
    }
    if (format.format_note !== undefined && truthy(format.format_note)) {
      return format.format_note;
    }
    if (typeof format.quality === "number") {
      return format.quality.toString();
    }
    return t("download.unknownQuality");
  };

  const formatAudioQuality = (format: VideoFormat) => {
    if (format.tbr !== undefined && truthy(format.tbr)) {
      return `${Math.round(format.tbr)} kbps`;
    }
    if (format.format_note !== undefined && truthy(format.format_note)) {
      return format.format_note;
    }
    if (typeof format.quality === "number") {
      return format.quality.toString();
    }
    return t("download.unknownQuality");
  };

  const formatVideoDetail: (format: VideoFormat) => string = (format: DetailFormat) => {
    const parts: string[] = [];
    if (format.ext !== undefined && truthy(format.ext)) {
      parts.push(format.ext.toUpperCase());
    }
    if (format.vcodec !== undefined && truthy(format.vcodec) && format.vcodec !== "none") {
      parts.push(getCodecShortName(format.vcodec));
    }
    if (format.fps !== undefined && truthy(format.fps)) {
      parts.push(`${format.fps} fps`);
    }
    return Arr.join(parts, " · ");
  };

  const formatAudioDetail: (format: VideoFormat) => string = (format: DetailFormat) => {
    const ext: UpperCaseCapability = format.ext === "webm" ? "opus" : format.ext;
    const parts: string[] = [ext.toUpperCase()];
    if (format.acodec !== undefined && truthy(format.acodec) && format.acodec !== "none") {
      parts.push(getCodecShortName(format.acodec));
    }
    return Arr.join(parts, " · ");
  };

  return { formatSize, formatVideoQuality, formatAudioQuality, formatVideoDetail, formatAudioDetail };
};

/**
 * Interpret containers for the single-video controls.
 *
 * **Example** (Composition wiring)
 *
 * ```ts
 * import { singleVideoContainers } from "./SingleVideoDownloadPresentation.model.js"
 * void singleVideoContainers
 * ```
 * @category utilities
 * @since 0.0.0
 */
export const singleVideoContainers = (relevantFormats: VideoFormat[]) => {
  if (relevantFormats.length === 0) {
    return [];
  }
  const exts = HashSet.fromIterable(Arr.map(relevantFormats, (format) => format.ext));
  return Arr.sort(Array.from(exts), Order.String);
};

/**
 * Interpret formatsByContainer for the single-video controls.
 *
 * **Example** (Composition wiring)
 *
 * ```ts
 * import { singleVideoFormatsByContainer } from "./SingleVideoDownloadPresentation.model.js"
 * void singleVideoFormatsByContainer
 * ```
 * @category utilities
 * @since 0.0.0
 */
export const singleVideoFormatsByContainer = ({ relevantFormats, selectedContainer }: typeof containerInput.Type) => {
  if (relevantFormats.length === 0) {
    return [];
  }

  if (selectedContainer === undefined || !truthy(selectedContainer)) {
    return relevantFormats;
  }

  return Arr.filter(relevantFormats, (format) => format.ext === selectedContainer);
};

/**
 * Interpret codecs for the single-video controls.
 *
 * **Example** (Composition wiring)
 *
 * ```ts
 * import { singleVideoCodecs } from "./SingleVideoDownloadPresentation.model.js"
 * void singleVideoCodecs
 * ```
 * @category utilities
 * @since 0.0.0
 */
export const singleVideoCodecs = ({ formatsByContainer, activeTab }: typeof codecInput.Type) => {
  if (formatsByContainer.length === 0) {
    return [];
  }

  let SetVals = HashSet.empty<string>();
  Arr.forEach(formatsByContainer, (format) => {
    if (activeTab === "video") {
      const c = format.vcodec;
      if (c !== undefined && truthy(c) && c !== "none") {
        SetVals = HashSet.add(SetVals, singleVideoCodecShortName(c));
      }
    } else {
      const c = format.acodec;
      if (c !== undefined && truthy(c) && c !== "none") {
        SetVals = HashSet.add(SetVals, singleVideoCodecShortName(c));
      }
    }
  });
  return Arr.sort(Array.from(SetVals), Order.String);
};

/**
 * Interpret formatsByCodec for the single-video controls.
 *
 * **Example** (Composition wiring)
 *
 * ```ts
 * import { singleVideoFormatsByCodec } from "./SingleVideoDownloadPresentation.model.js"
 * void singleVideoFormatsByCodec
 * ```
 * @category utilities
 * @since 0.0.0
 */
export const singleVideoFormatsByCodec = ({
  formatsByContainer,
  selectedCodec,
  activeTab,
}: typeof codecFilterInput.Type) => {
  if (selectedCodec === undefined || !truthy(selectedCodec) || selectedCodec === "auto") {
    return formatsByContainer;
  }
  return Arr.filter(formatsByContainer, (format) => {
    if (activeTab === "video") {
      const c = format.vcodec;
      return c !== undefined && truthy(c) && c !== "none" && singleVideoCodecShortName(c) === selectedCodec;
    }
    const c = format.acodec;
    return c !== undefined && truthy(c) && c !== "none" && singleVideoCodecShortName(c) === selectedCodec;
  });
};

/**
 * Interpret framerates for the single-video controls.
 *
 * **Example** (Composition wiring)
 *
 * ```ts
 * import { singleVideoFramerates } from "./SingleVideoDownloadPresentation.model.js"
 * void singleVideoFramerates
 * ```
 * @category utilities
 * @since 0.0.0
 */
export const singleVideoFramerates = ({ formatsByCodec, activeTab }: typeof fpsInput.Type) => {
  if (activeTab !== "video") {
    return [];
  }
  let SetVals = HashSet.empty<number>();
  Arr.forEach(formatsByCodec, (format) => {
    if (format.fps !== undefined && truthy(format.fps)) {
      SetVals = HashSet.add(SetVals, format.fps);
    }
  });
  return Arr.sort(
    Array.from(SetVals),
    Order.make<number>((a, b) => (b < a ? -1 : b > a ? 1 : 0))
  );
};

/**
 * Interpret filteredFormats for the single-video controls.
 *
 * **Example** (Composition wiring)
 *
 * ```ts
 * import { singleVideoFilteredFormats } from "./SingleVideoDownloadPresentation.model.js"
 * void singleVideoFilteredFormats
 * ```
 * @category utilities
 * @since 0.0.0
 */
export const singleVideoFilteredFormats = ({ formatsByCodec, selectedFps, activeTab }: typeof fpsFilterInput.Type) => {
  let res = formatsByCodec;
  if (activeTab === "video" && selectedFps !== undefined && truthy(selectedFps) && selectedFps !== "highest") {
    res = Arr.filter(res, (format) => format.fps === Number(selectedFps));
  }
  return res;
};

/**
 * Publish format lists and select a preferred format at the legacy effect boundary.
 *
 * **Example** (Composition wiring)
 *
 * ```ts
 * import { singleVideoPublishFormats } from "./SingleVideoDownloadPresentation.model.js"
 * void singleVideoPublishFormats
 * ```
 * @category utilities
 * @since 0.0.0
 */
export const singleVideoPublishFormats = ({
  formats,
  type,
  codec,
  selectedFormat,
  preset,
  preferredLanguage,
  getDisplayFormats,
  pickPreferredAudioFormatId,
  setVideoFormats,
  setAudioFormats,
  onFormatChange,
}: typeof publicationInput.Type & {
  readonly getDisplayFormats: (input: typeof displayInput.Type) => typeof displayResult.Type;
  readonly pickPreferredAudioFormatId: (formats: VideoFormat[], language: string | undefined) => string | undefined;
  readonly setVideoFormats: (formats: VideoFormat[]) => void;
  readonly setAudioFormats: (formats: VideoFormat[]) => void;
  readonly onFormatChange: (id: string) => void;
}): void => {
  const { videoFormats: finalVideos, audioFormats: finalAudios } = getDisplayFormats({
    formats,
    type,
    codec,
  });

  setVideoFormats(finalVideos);
  setAudioFormats(finalAudios);

  if (type === "video") {
    const videosWithAudio = Arr.filter(
      finalVideos,
      (format) => format.acodec !== undefined && truthy(format.acodec) && format.acodec !== "none"
    );
    const autoVideos =
      finalAudios.length > 0 ? finalVideos : videosWithAudio.length > 0 ? videosWithAudio : finalVideos;

    const hasSelectedVideo = Arr.some(finalVideos, (format) => format.format_id === selectedFormat);
    if (autoVideos.length > 0 && !(truthy(selectedFormat) && hasSelectedVideo)) {
      const preferred = singleVideoPickFormatForPreset({ presetFormats: autoVideos, preset });
      if (preferred !== null) {
        onFormatChange(preferred.format_id);
      }
    }
  } else {
    const hasSelectedAudio = Arr.some(finalAudios, (format) => format.format_id === selectedFormat);
    if (finalAudios.length > 0 && !(truthy(selectedFormat) && hasSelectedAudio)) {
      const preferredFormatId = pickPreferredAudioFormatId(finalAudios, preferredLanguage);
      if (preferredFormatId !== undefined && truthy(preferredFormatId)) {
        onFormatChange(preferredFormatId);
      }
    }
  }
};

/**
 * Schedule a container reset, returning the host cancellation callback.
 *
 * **Example** (Composition wiring)
 *
 * ```ts
 * import { singleVideoScheduleContainer } from "./SingleVideoDownloadPresentation.model.js"
 * void singleVideoScheduleContainer
 * ```
 * @category utilities
 * @since 0.0.0
 */
export const singleVideoScheduleContainer = ({
  containers,
  selectedContainer,
  activeTab,
  onStateChange,
  schedule,
}: typeof containerSelection.Type & {
  readonly onStateChange: (patch: typeof containerPatch.Type) => void;
  readonly schedule: (callback: () => void) => () => void;
}): (() => void) | undefined => {
  if (containers.length === 0) {
    return undefined;
  }

  if (selectedContainer !== undefined && truthy(selectedContainer) && !Arr.contains(containers, selectedContainer)) {
    let defaultContainer: string | undefined;
    if (activeTab === "video") {
      defaultContainer = Arr.contains(containers, "mp4") ? "mp4" : containers[0];
    } else {
      defaultContainer = Arr.contains(containers, "m4a")
        ? "m4a"
        : Arr.contains(containers, "mp3")
          ? "mp3"
          : containers[0];
    }
    return schedule(() => {
      onStateChange({ selectedContainer: defaultContainer, selectedCodec: "auto" });
    });
  }

  if (selectedContainer === undefined || !truthy(selectedContainer)) {
    let defaultContainer: string | undefined;
    if (activeTab === "video") {
      defaultContainer = Arr.contains(containers, "mp4") ? "mp4" : containers[0];
    } else {
      defaultContainer = Arr.contains(containers, "m4a")
        ? "m4a"
        : Arr.contains(containers, "mp3")
          ? "mp3"
          : containers[0];
    }
    return schedule(() => {
      onStateChange({ selectedContainer: defaultContainer });
    });
  }

  return undefined;
};

/**
 * Schedule invalid codec recovery with an injected cancellable host timer.
 *
 * **Example** (Composition wiring)
 *
 * ```ts
 * import { singleVideoScheduleCodec } from "./SingleVideoDownloadPresentation.model.js"
 * void singleVideoScheduleCodec
 * ```
 * @category utilities
 * @since 0.0.0
 */
export const singleVideoScheduleCodec = ({
  codecs,
  selectedCodec,
  onStateChange,
  schedule,
}: typeof codecSelection.Type & {
  readonly onStateChange: (patch: typeof codecPatch.Type) => void;
  readonly schedule: (callback: () => void) => () => void;
}): (() => void) | undefined => {
  if (codecs.length === 0) {
    return undefined;
  }
  if (
    selectedCodec !== undefined &&
    truthy(selectedCodec) &&
    selectedCodec !== "auto" &&
    !Arr.contains(codecs, selectedCodec)
  ) {
    return schedule(() => {
      onStateChange({ selectedCodec: "auto" });
    });
  }
  return undefined;
};

/**
 * Schedule recovery from a frame rate that the current formats no longer offer.
 *
 * **Example** (Composition wiring)
 *
 * ```ts
 * import { singleVideoScheduleFps } from "./SingleVideoDownloadPresentation.model.js"
 * void singleVideoScheduleFps
 * ```
 * @category utilities
 * @since 0.0.0
 */
export const singleVideoScheduleFps = ({
  framerates,
  selectedFps,
  activeTab,
  onStateChange,
  schedule,
}: typeof fpsSelection.Type & {
  readonly onStateChange: (patch: typeof fpsPatch.Type) => void;
  readonly schedule: (callback: () => void) => () => void;
}): (() => void) | undefined => {
  if (activeTab === "audio" || selectedFps === undefined || !truthy(selectedFps) || selectedFps === "highest") {
    return undefined;
  }
  if (Arr.some(framerates, (fps) => String(fps) === selectedFps)) return undefined;
  return schedule(() => {
    onStateChange({ selectedFps: "highest" });
  });
};
