import * as Atom from "effect/reactivity/Atom";

/** Conversation handoff consumed on the destination transcript page.
 *
 * @category models
 * @since 0.0.0
 */
export interface TranscriptPromptHandoff {
  downloadId: string;
  promptId: string;
  threadId?: string;
}

/** The destination transcript consumes a conversation handoff once.
 *
 * **Example** (Remember an existing conversation)
 *
 * ```ts
 * import * as AtomRegistry from "effect/reactivity/AtomRegistry"
 * import { transcriptPromptHandoff } from "./TranscriptPromptTab.atoms.js"
 * const registry = AtomRegistry.make()
 * registry.set(transcriptPromptHandoff, { downloadId: "video", promptId: "chat", threadId: "thread" })
 * registry.get(transcriptPromptHandoff)?.threadId // => "thread"
 * registry.dispose()
 * ```
 *
 * @category atoms
 * @since 0.0.0
 */
export const transcriptPromptHandoff = Atom.make<TranscriptPromptHandoff | null>(null).pipe(Atom.keepAlive);
