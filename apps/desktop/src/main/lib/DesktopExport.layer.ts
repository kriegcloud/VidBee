import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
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
  readonly mkdtemp: (prefix: string) => Promise<string>;
  readonly printPdf: (
    htmlPath: string,
    options: { readonly partition: string; readonly signal: AbortSignal }
  ) => Promise<Uint8Array>;
  readonly renderHtml: (
    markdown: string,
    title: string | undefined,
    thinkingLabel: string | undefined,
    source: ExportVideoSource | undefined
  ) => string;
  readonly rm: (directory: string, options: { readonly force: true; readonly recursive: true }) => Promise<void>;
  readonly tmpdir: () => string;
  readonly writeFile: (path: string, bytes: Uint8Array, flag: "w" | "wx") => Promise<void>;
  readonly writeHtml: (path: string, html: string) => Promise<void>;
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
 *   tmpdir: () => "/tmp",
 *   mkdtemp: (prefix: string) => Promise.resolve(prefix),
 *   writeHtml: () => Promise.resolve(),
 *   printPdf: () => Promise.resolve(new Uint8Array()),
 *   rm: () => Promise.resolve(),
 *   writeFile: () => Promise.resolve(),
 * }
 * Layer.isLayer(layer(access)) === true
 * ```
 *
 * @category layers
 * @since 0.0.0
 */
const make = Effect.fn("DesktopExport.compose")(function* (access: ExportAccess) {
  const paths = yield* Path.Path;
  return DesktopExport.of({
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
      const directory = yield* tryHost("export", () => access.mkdtemp(paths.join(access.tmpdir(), "vidbee-pdf-")));
      const printDocument = Effect.fn("DesktopExport.print")(function* (): Effect.fn.Return<Uint8Array, MainFailure> {
        const htmlPath = paths.join(directory, "document.html");
        yield* tryHost("export", () => access.writeHtml(htmlPath, html));
        if (abort.aborted) return yield* carry("export", abort.reason ?? new Error("The operation was aborted"));
        const pdf = yield* tryHost("export", () =>
          access.printPdf(htmlPath, { partition: `vidbee-pdf-${paths.basename(directory)}`, signal: abort })
        );
        if (abort.aborted) return yield* carry("export", abort.reason ?? new Error("The operation was aborted"));
        return pdf;
      });
      const rendered = yield* Effect.exit(printDocument());
      const removed = yield* Effect.exit(
        tryHost("export", () => access.rm(directory, { recursive: true, force: true }))
      );
      if (Exit.isFailure(removed)) return yield* Effect.failCause(removed.cause);
      if (Exit.isFailure(rendered)) return yield* Effect.failCause(rendered.cause);
      const flag = "overwrite" in options && options.overwrite === false ? "wx" : "w";
      yield* tryHost("export", () => access.writeFile(outputPath, rendered.value, flag));
    }),
  });
});

/**
 * Markdown and PDF export layer. Print uses an isolated directory and removes it afterward.
 *
 * **Example** (The layer is a layer)
 *
 * ```ts
 * import { layer, type ExportAccess } from "./DesktopExport.layer.js"
 * import * as Layer from "effect/Layer"
 * declare const access: ExportAccess
 * Layer.isLayer(layer(access)) === true
 * ```
 *
 * @category layers
 * @since 0.0.0
 */
export const layer = (access: ExportAccess) =>
  Layer.effect(DesktopExport, make(access)).pipe(Layer.provide(Path.layer));

export type { ExportVideoSource };
