import { LiteralKit } from "@vidbee/schema/LiteralKit";
import * as Option from "effect/Option";
import * as Str from "effect/String";

/**
 * File format of an edited image copy. The save procedure accepts only these.
 *
 * **Example** (A format literal)
 *
 * ```ts
 * import { EditedImageFormat } from "./ImageEditor.model.js"
 * EditedImageFormat.Enum.png // => "png"
 * ```
 *
 * @category schemas
 * @since 0.0.0
 */
export const EditedImageFormat = LiteralKit(["jpg", "png"]);

/**
 * Decoded {@link EditedImageFormat}.
 *
 * @category models
 * @since 0.0.0
 */
export type EditedImageFormat = typeof EditedImageFormat.Type;

/**
 * Format of the edited copy of a source file. A JPEG stays JPEG; every other
 * source is saved as PNG, so transparency and lossless sources keep their pixels.
 *
 * **Example** (Choosing a format)
 *
 * ```ts
 * import { editedImageFormat } from "./ImageEditor.model.js"
 * editedImageFormat("/d/photo.JPEG") // => "jpg"
 * editedImageFormat("/d/photo.webp") // => "png"
 * editedImageFormat("/d/photo#draft.png") // => "png"
 * ```
 *
 * @category utilities
 * @since 0.0.0
 */
export const editedImageFormat = (sourcePath: string): EditedImageFormat => {
  // A file name may contain "#" or "?", so the extension comes from the base name as written.
  const base = Str.split(sourcePath, /[\\/]/).at(-1) ?? "";
  const dot = Option.getOrElse(Str.lastIndexOf(".")(base), () => -1);
  const extension = dot > 0 ? Str.toLowerCase(Str.slice(dot + 1)(base)) : "";
  return extension === "jpg" || extension === "jpeg" ? "jpg" : "png";
};

/**
 * Image type name the editor library expects for a format.
 *
 * **Example** (JPEG)
 *
 * ```ts
 * import { editorImageType } from "./ImageEditor.model.js"
 * editorImageType("jpg") // => "jpeg"
 * ```
 *
 * @category utilities
 * @since 0.0.0
 */
export const editorImageType = (format: EditedImageFormat): "jpeg" | "png" => (format === "jpg" ? "jpeg" : "png");

/**
 * Quality used when the edited copy is a JPEG.
 *
 * **Example** (The JPEG quality)
 *
 * ```ts
 * import { EDITED_JPEG_QUALITY } from "./ImageEditor.model.js"
 * EDITED_JPEG_QUALITY // => 0.92
 * ```
 *
 * @category constants
 * @since 0.0.0
 */
export const EDITED_JPEG_QUALITY = 0.92;
