import { $DesktopId } from "@vidbee/identity/packages";
import * as S from "effect/Schema";

const $I = $DesktopId.create("renderer/src/lib/MermaidExport.errors");

/**
 * Mermaid SVG output failed structural validation.
 *
 * **Example** (Carry the invalid-svg message)
 *
 * ```ts
 * import { InvalidMermaidSvg } from "./MermaidExport.errors.js";
 * InvalidMermaidSvg.make({ message: "Invalid Mermaid SVG" }).message;
 * // => "Invalid Mermaid SVG"
 * ```
 *
 * @category errors
 * @since 0.0.0
 */
export class InvalidMermaidSvg extends S.TaggedError<InvalidMermaidSvg, { readonly brand: unique symbol }>()(
  "InvalidMermaidSvg",
  {
    message: S.String,
  },
  $I.annoteError("InvalidMermaidSvg", { description: "Rendered Mermaid SVG is not paintable." })
) {}

/**
 * Mermaid viewBox dimensions are missing or non-finite.
 *
 * **Example** (Carry the dimensions message)
 *
 * ```ts
 * import { InvalidMermaidDimensions } from "./MermaidExport.errors.js";
 * InvalidMermaidDimensions.make({ message: "Invalid Mermaid diagram dimensions" }).message;
 * // => "Invalid Mermaid diagram dimensions"
 * ```
 *
 * @category errors
 * @since 0.0.0
 */
export class InvalidMermaidDimensions extends S.TaggedError<
  InvalidMermaidDimensions,
  { readonly brand: unique symbol }
>()(
  "InvalidMermaidDimensions",
  { message: S.String },
  $I.annoteError("InvalidMermaidDimensions", { description: "Rendered Mermaid diagram has no usable viewBox." })
) {}
