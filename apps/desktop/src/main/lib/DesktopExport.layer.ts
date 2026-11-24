import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Str from "effect/String";
import { DesktopExport } from "./DesktopExport.service.js";
import { carry, tryHost } from "./MediaFiles.driver.js";
import type { AgentArtifact, ExportVideoSource } from "../../shared/Downloads.model.js";
import type { MainFailure } from "./MainFailure.errors.js";

/**
 * Injected artifact and print access. This layer does not read the agent store.
 *
 * @category models
 * @since 0.0.0
 */
export interface ExportAccess {
  readonly embed: (markdown: string, artifacts: ReadonlyArray<AgentArtifact>) => Promise<string>;
  readonly loadArtifacts: (threadId: string) => Promise<ReadonlyArray<AgentArtifact> | undefined>;
  readonly printPdf: (html: string, signal: AbortSignal) => Promise<Uint8Array>;
  readonly renderHtml: (
    markdown: string,
    title: string | undefined,
    thinkingLabel: string | undefined,
    source: ExportVideoSource | undefined
  ) => string;
  readonly writeFile: (path: string, bytes: Uint8Array, flag: "w" | "wx") => Promise<void>;
}

const withArtifacts = Effect.fn("DesktopExport.embed")(function* (
  access: ExportAccess,
  markdown: string,
  threadId: string | undefined,
  artifacts: ReadonlyArray<AgentArtifact> | undefined
): Effect.fn.Return<string, MainFailure> {
  const owned = artifacts;
  if (owned !== undefined) {
    if (owned.length === 0) return markdown;
    return yield* tryHost("export", () => access.embed(markdown, owned));
  }
  if (threadId !== undefined && Str.isNonEmpty(threadId)) {
    const loaded = yield* tryHost("export", () => access.loadArtifacts(threadId));
    if (loaded !== undefined && loaded.length > 0)
      return yield* tryHost("export", () => access.embed(markdown, loaded));
  }
  return markdown;
});

/**
 * Markdown and PDF export over injected artifact and print access.
 *
 * **Example** (The layer is a layer)
 *
 * ```ts
 * import { layer } from "./DesktopExport.layer.js"
 * import * as Layer from "effect/Layer"
 * const access = {
 *   embed: (markdown: string) => Promise.resolve(markdown),
 *   loadArtifacts: () => Promise.resolve(undefined),
 *   renderHtml: (markdown: string) => markdown,
 *   printPdf: () => Promise.resolve(new Uint8Array()),
 *   writeFile: () => Promise.resolve(),
 * }
 * Layer.isLayer(layer(access)) === true
 * ```
 *
 * @category layers
 * @since 0.0.0
 */
export const layer = (access: ExportAccess) =>
  Layer.sync(DesktopExport, () =>
    DesktopExport.of({
      markdownWithImages: Effect.fn("DesktopExport.markdownWithImages")(function* (
        markdown: string,
        _threadId?: string,
        artifacts?: ReadonlyArray<AgentArtifact>
      ): Effect.fn.Return<string, MainFailure> {
        return yield* withArtifacts(access, markdown, _threadId, artifacts);
      }),
      writePdf: Effect.fn("DesktopExport.writePdf")(function* (
        outputPath: string,
        options: {
          readonly markdown: string;
          readonly title?: string;
          readonly threadId?: string;
          readonly thinkingLabel?: string;
          readonly source?: ExportVideoSource;
          readonly artifacts?: ReadonlyArray<AgentArtifact>;
          readonly overwrite?: boolean;
        },
        signal?: AbortSignal
      ): Effect.fn.Return<void, MainFailure> {
        const abort =
          signal !== undefined ? AbortSignal.any([signal, AbortSignal.timeout(60_000)]) : AbortSignal.timeout(60_000);
        if (abort.aborted) return yield* carry("export", abort.reason ?? new Error("The operation was aborted"));
        const embedded = yield* withArtifacts(access, options.markdown, options.threadId, options.artifacts);
        const html = access.renderHtml(embedded, options.title, options.thinkingLabel, options.source);
        const pdf = yield* tryHost("export", () => access.printPdf(html, abort));
        if (abort.aborted) return yield* carry("export", abort.reason ?? new Error("The operation was aborted"));
        const flag = "overwrite" in options && options.overwrite === false ? "wx" : "w";
        yield* tryHost("export", () => access.writeFile(outputPath, pdf, flag));
      }),
    })
  );

export type { ExportVideoSource };
