import { prepareMermaidExport } from "@vidbee/ui/lib/mermaid-export";
import { mermaid } from "@vidbee/ui/lib/pele-mermaid-plugin";
import * as Effect from "effect/Effect";
import { svgToRasterBlob } from "streamdown";
import { InvalidMermaidDimensions, InvalidMermaidSvg } from "./MermaidExport.errors.js";
import type { MermaidExportImage, MermaidExportPayload } from "@shared/types/mermaid-export";

type MermaidSvgExport = {
  readonly svg: SVGSVGElement;
  readonly source: string;
};

const applyMermaidTheme = (theme: MermaidExportPayload["theme"]): void => {
  document.documentElement.classList.remove("light", "dark");
  document.documentElement.classList.add(theme);
};

/**
 * Validate rendered Mermaid SVG bytes before raster export.
 *
 * **Example** (Reject a zero viewBox under test fakes)
 *
 * ```ts
 * import * as Effect from "effect/Effect";
 * import { validateMermaidSvg } from "./mermaid-export.js";
 * const exit = await Effect.runPromiseExit(
 *   validateMermaidSvg({ theme: "light", format: "png", source: "graph TD" })
 * );
 * exit._tag === "Failure"; // => true for invalid dimensions fakes
 * ```
 *
 * @category utilities
 * @since 0.0.0
 */
export const validateMermaidSvg = Effect.fn("validateMermaidSvg")(function* (payload: MermaidExportPayload) {
  const { svg: source } = yield* Effect.tryPromise({
    try: () =>
      mermaid
        .getMermaid({ theme: payload.theme === "dark" ? "dark" : "default" })
        .render("mermaid-export", payload.source),
    catch: () => InvalidMermaidSvg.make({ message: "Invalid Mermaid SVG" }),
  });
  const parsed = new DOMParser().parseFromString(source, "image/svg+xml");
  const svg = parsed.documentElement;
  const invalidSvg = !(svg instanceof SVGSVGElement);
  const hasParserError = parsed.querySelector("parsererror") !== null;
  if (invalidSvg || hasParserError) {
    return yield* InvalidMermaidSvg.make({ message: "Invalid Mermaid SVG" });
  }
  const { width, height } = svg.viewBox.baseVal;
  const dimensionsValid = width > 0 && height > 0 && Number.isFinite(width) && Number.isFinite(height);
  if (!dimensionsValid) {
    return yield* InvalidMermaidDimensions.make({ message: "Invalid Mermaid diagram dimensions" });
  }
  return { svg, source } satisfies MermaidSvgExport;
});

const encodeMermaidExport = Effect.fn("encodeMermaidExport")(function* (
  payload: MermaidExportPayload,
  svg: SVGSVGElement,
  source: string
) {
  yield* Effect.sync(() => {
    document.body.appendChild(svg);
  });
  return yield* Effect.tryPromise({
    try: async () => {
      await document.fonts.ready;
      const serialized = prepareMermaidExport(source, svg);
      try {
        if (payload.format === "svg") {
          const exported = new DOMParser().parseFromString(serialized, "image/svg+xml").documentElement;
          return {
            data: new TextEncoder().encode(serialized),
            width: Number(exported.getAttribute("width")),
            height: Number(exported.getAttribute("height")),
          } satisfies MermaidExportImage;
        }
        const mimeType = payload.format === "jpg" ? "image/jpeg" : "image/png";
        const blob = await svgToRasterBlob(serialized, mimeType, svg, 4096);
        const image = await createImageBitmap(blob);
        try {
          return {
            data: new Uint8Array(await blob.arrayBuffer()),
            width: image.width,
            height: image.height,
          } satisfies MermaidExportImage;
        } finally {
          image.close();
        }
      } finally {
        svg.remove();
      }
    },
    catch: () => InvalidMermaidSvg.make({ message: "Invalid Mermaid SVG" }),
  });
});

const renderMermaidExportEffect = Effect.fn("renderMermaidExportEffect")(function* (payload: MermaidExportPayload) {
  applyMermaidTheme(payload.theme);
  const { svg, source } = yield* validateMermaidSvg(payload);
  return yield* encodeMermaidExport(payload, svg, source);
});

/** Render with Desktop's Pele plugin and freeze the app palette for standalone image files. */
export const renderMermaidExport = async (payload: MermaidExportPayload): Promise<MermaidExportImage> =>
  Effect.runPromise(
    renderMermaidExportEffect(payload).pipe(
      Effect.catchTag("InvalidMermaidSvg", (error) => Effect.fail(new Error(error.message))),
      Effect.catchTag("InvalidMermaidDimensions", (error) => Effect.fail(new Error(error.message))),
      Effect.mapError((cause) => (cause instanceof Error ? cause : new Error(String(cause))))
    )
  );
