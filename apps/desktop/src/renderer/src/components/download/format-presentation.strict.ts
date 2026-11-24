import {
  filterFormatsByType as filterCoreFormats,
  getDisplayFormats as getCoreDisplayFormats,
} from "@vidbee/downloader-core/format-presentation";
import * as Arr from "effect/Array";
import { dual } from "effect/Function";
import type { VideoFormat as CoreVideoFormat } from "@vidbee/downloader-core/types";
import type { VideoFormat as DesktopVideoFormat } from "../../../../shared/types/Desktop.model.js";

type PresentedFormat = CoreVideoFormat & { readonly original: DesktopVideoFormat };

const isPresented = (value: { readonly [key: string]: unknown }): value is PresentedFormat =>
  typeof value.formatId === "string" && typeof value.ext === "string";

const assignText = (target: { [key: string]: unknown }, key: string, value: string | undefined): void => {
  if (value !== undefined) target[key] = value;
};

const assignNumber = (target: { [key: string]: unknown }, key: string, value: number | undefined): void => {
  if (value !== undefined) target[key] = value;
};

/**
 * Map one desktop format onto the core picker row and keep the desktop value on `original`.
 *
 * **Example** (Keep the desktop format id)
 *
 * ```ts
 * import { filterFormatsByType } from "./format-presentation.strict.js"
 * export const rows = filterFormatsByType(
 *   [{ format_id: "18", ext: "mp4", vcodec: "avc1", video_ext: "mp4" }],
 *   "video"
 * );
 * rows[0]?.format_id // => "18"
 * ```
 *
 * @category utilities
 * @since 0.0.0
 */
const toCoreFormat = (format: DesktopVideoFormat): PresentedFormat => {
  const core: { [key: string]: unknown } = {
    formatId: format.format_id,
    ext: format.ext,
    original: format,
  };
  assignNumber(core, "width", format.width);
  assignNumber(core, "height", format.height);
  assignNumber(core, "fps", format.fps);
  assignText(core, "vcodec", format.vcodec);
  assignText(core, "acodec", format.acodec);
  assignNumber(core, "filesize", format.filesize);
  assignNumber(core, "filesizeApprox", format.filesize_approx);
  assignText(core, "formatNote", format.format_note);
  assignNumber(core, "tbr", format.tbr);
  assignNumber(core, "quality", format.quality);
  assignText(core, "protocol", format.protocol);
  assignText(core, "language", format.language);
  assignText(core, "videoExt", format.video_ext);
  assignText(core, "audioExt", format.audio_ext);
  if (!isPresented(core)) throw new Error("desktop format is missing an id");
  return core;
};

/**
 * Filter desktop formats with the core picker and return the original desktop rows.
 *
 * **Example** (Drop a format without a video codec)
 *
 * ```ts
 * import { filterFormatsByType } from "./format-presentation.strict.js"
 * export const rows = filterFormatsByType([{ format_id: "18", ext: "mp4", vcodec: "none" }], "video");
 * rows.length // => 0
 * ```
 *
 * @category utilities
 * @since 0.0.0
 */
export const filterFormatsByType: {
  (formats: readonly DesktopVideoFormat[], type: "video" | "audio"): DesktopVideoFormat[];
  (type: "video" | "audio"): (formats: readonly DesktopVideoFormat[]) => DesktopVideoFormat[];
} = dual(2, (formats: readonly DesktopVideoFormat[], type: "video" | "audio"): DesktopVideoFormat[] =>
  Arr.map(filterCoreFormats(Arr.map(formats, toCoreFormat), type), (format) => format.original)
);

/**
 * Build the video and audio lists the picker renders.
 *
 * **Example** (Split an empty list)
 *
 * ```ts
 * import { getDisplayFormats } from "./format-presentation.strict.js"
 * export const lists = getDisplayFormats({ formats: [], type: "video" });
 * lists.videoFormats.length // => 0
 * ```
 *
 * @category utilities
 * @since 0.0.0
 */
export const getDisplayFormats = ({
  formats,
  type,
  codec,
}: {
  readonly formats: readonly DesktopVideoFormat[];
  readonly type: "video" | "audio";
  readonly codec?: string;
}): { videoFormats: DesktopVideoFormat[]; audioFormats: DesktopVideoFormat[] } => {
  const presented = Arr.map(formats, toCoreFormat);
  const result =
    codec === undefined
      ? getCoreDisplayFormats({ formats: presented, type })
      : getCoreDisplayFormats({ formats: presented, type, codec });
  return {
    videoFormats: Arr.map(result.videoFormats, (format) => format.original),
    audioFormats: Arr.map(result.audioFormats, (format) => format.original),
  };
};
