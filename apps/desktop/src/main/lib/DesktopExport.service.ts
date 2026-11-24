import { $DesktopId } from "@vidbee/identity/packages";
import * as Context from "effect/Context";
import type * as Effect from "effect/Effect";
import type { AgentArtifact, ExportVideoSource } from "../../shared/Downloads.model.js";
import type { MainFailure } from "./MainFailure.errors.js";

const $I = $DesktopId.create("main/lib/DesktopExport.service");

/**
 * Markdown and PDF export. Artifact bytes are injected; this contract does not read the agent store itself.
 *
 * **Example** (Read the export contract)
 *
 * ```ts
 * import { DesktopExport } from "./DesktopExport.service.js"
 * void DesktopExport
 * ```
 *
 * @category services
 * @since 0.0.0
 */
export class DesktopExport extends Context.Service<
  DesktopExport,
  {
    readonly markdownWithImages: (
      markdown: string,
      threadId?: string,
      artifacts?: ReadonlyArray<AgentArtifact>
    ) => Effect.Effect<string, MainFailure>;
    readonly writePdf: (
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
    ) => Effect.Effect<void, MainFailure>;
  }
>()($I`DesktopExport`) {}
