import { dual } from "effect/Function";
import * as Str from "effect/String";

/**
 * A caption draft update, deletion or no change.
 *
 * **Example** (An empty draft deletes the line)
 *
 * ```ts
 * import type { CaptionDraftEdit } from "./transcript-caption-edit.js"
 * export const edit: CaptionDraftEdit = { kind: "delete" }
 * ```
 *
 * @since 0.0.0
 * @category models
 */
export type CaptionDraftEdit =
  | { readonly kind: "delete" }
  | { readonly kind: "update"; readonly text: string }
  | { readonly kind: "unchanged" };

/**
 * Select the persisted edit for a trimmed draft and the current caption text.
 *
 * **Example** (Whitespace around the current text is equivalent)
 *
 * ```ts
 * import { captionDraftEdit } from "./transcript-caption-edit.js"
 * captionDraftEdit("Keep this", " Keep this ") // => { kind: "unchanged" }
 * ```
 *
 * @since 0.0.0
 * @category utilities
 */
export const captionDraftEdit: {
  (current: string): (trimmedDraft: string) => CaptionDraftEdit;
  (trimmedDraft: string, current: string): CaptionDraftEdit;
} = dual(2, (trimmedDraft: string, current: string): CaptionDraftEdit => {
  if (trimmedDraft === "") {
    return { kind: "delete" };
  }
  return trimmedDraft === Str.trim(current) ? { kind: "unchanged" } : { kind: "update", text: trimmedDraft };
});

/**
 * Normalize the empty speaker choice to an explicit relabeling to no speaker.
 *
 * **Example** (Clear the selected speaker)
 *
 * ```ts
 * import { normalizedCaptionSpeaker } from "./transcript-caption-edit.js"
 * normalizedCaptionSpeaker("") // => null
 * ```
 *
 * @since 0.0.0
 * @category utilities
 */
export const normalizedCaptionSpeaker = (speakerId: string): string | null => (speakerId === "" ? null : speakerId);
