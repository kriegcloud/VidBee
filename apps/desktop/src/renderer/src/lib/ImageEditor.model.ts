import { LiteralKit } from "@vidbee/schema/LiteralKit";
import { fileExtensionOf } from "./MediaKind.model.js";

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
 * ```
 *
 * @category utilities
 * @since 0.0.0
 */
export const editedImageFormat = (sourcePath: string): EditedImageFormat => {
  const extension = fileExtensionOf(sourcePath);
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
