import { $DesktopId } from "@vidbee/identity/packages";
import * as S from "effect/Schema";

const $I = $DesktopId.create("main/lib/VideoLibraryResults.model");

/**
 * Borrowed fields interpreted while exporting an agent's selected root answer.
 * This is a consumption view of the AI owner's data, not a replacement thread
 * contract. Extra owner fields stay on the original object and are not decoded.
 *
 * **Example** (Describe the fields used by the library)
 *
 * ```ts
 * import { VideoAgentResultInput } from "./VideoLibraryResults.model.js"
 * void VideoAgentResultInput
 * ```
 *
 * @category schemas
 * @since 0.0.0
 */
export const VideoAgentResultInput = S.Struct({
  id: S.String,
  downloadId: S.String,
  promptId: S.String,
  leafId: S.NullOr(S.String),
  messages: S.Array(
    S.Struct({
      id: S.String,
      parentId: S.NullOr(S.String),
      runId: S.NullOr(S.String),
      role: S.String,
      text: S.String,
    })
  ),
  runs: S.Array(
    S.Struct({
      id: S.String,
      status: S.String,
      model: S.String,
      createdAt: S.Finite,
    })
  ),
}).pipe(
  $I.annoteSchema("VideoAgentResultInput", {
    description: "Fields borrowed from an already-owned agent thread during library export.",
  })
);

/**
 * Borrowed agent export input.
 * @category type-level
 * @since 0.0.0
 */
export type VideoAgentResultInput = typeof VideoAgentResultInput.Type;

/**
 * Borrowed fields consumed by the retained prompt-run export path. Status stays
 * a string observation: the program only interprets the completed comparison.
 *
 * **Example** (Describe a legacy prompt result)
 *
 * ```ts
 * import { VideoPromptResultInput } from "./VideoLibraryResults.model.js"
 * void VideoPromptResultInput
 * ```
 *
 * @category schemas
 * @since 0.0.0
 */
export const VideoPromptResultInput = S.Struct({
  downloadId: S.String,
  promptId: S.String,
  status: S.String,
  text: S.String,
  updatedAt: S.Finite,
}).pipe(
  $I.annoteSchema("VideoPromptResultInput", {
    description: "Fields borrowed from a retained prompt-run snapshot during library export.",
  })
);

/**
 * Borrowed prompt export input.
 * @category type-level
 * @since 0.0.0
 */
export type VideoPromptResultInput = typeof VideoPromptResultInput.Type;

/**
 * Columns consumed from saved completed prompt runs during startup backfill.
 * The query's download_id is deliberately ignored: publication uses the ID
 * whose backfill is running, preserving the original caller's selection.
 *
 * **Example** (Describe saved prompt columns)
 *
 * ```ts
 * import { VideoLegacyResultRow } from "./VideoLibraryResults.model.js"
 * void VideoLegacyResultRow
 * ```
 *
 * @category schemas
 * @since 0.0.0
 */
export const VideoLegacyResultRow = S.Struct({
  prompt_id: S.String,
  text: S.String,
  updated_at: S.Finite,
}).pipe($I.annoteSchema("VideoLegacyResultRow", { description: "Saved prompt columns consumed by library backfill." }));

/**
 * Saved prompt columns consumed during backfill.
 * @category type-level
 * @since 0.0.0
 */
export type VideoLegacyResultRow = typeof VideoLegacyResultRow.Type;
