import * as Effect from "effect/Effect";
import { troubleshootMessage } from "../../../../shared/TroubleshootMessage.model.js";

/**
 * Browser-safe ports the troubleshoot button calls after lane I binds clients.
 *
 * **Example** (Happy path returns thread id)
 *
 * ```ts
 * import { runDownloadTroubleshoot } from "./AiTroubleshoot.program.js"
 * void runDownloadTroubleshoot
 * ```
 *
 * @category utilities
 * @since 0.0.0
 */
export const runDownloadTroubleshoot = Effect.fn("runDownloadTroubleshoot")(function* (input: {
  readonly diagnoseText: string;
  readonly uiLanguage: string;
  readonly workspaceDownloadId: string;
  readonly chatPromptId: string;
  readonly createThread: (downloadId: string) => Effect.Effect<{ readonly id: string }, never>;
  readonly sendMessage: (payload: {
    readonly downloadId: string;
    readonly promptId: string;
    readonly threadId: string;
    readonly text: string;
    readonly uiLanguage: string;
  }) => Effect.Effect<void, never>;
  readonly onNavigate: (threadId: string) => Effect.Effect<void, never>;
}) {
  const thread = yield* input.createThread(input.workspaceDownloadId);
  const text = troubleshootMessage(input.diagnoseText);
  yield* input.sendMessage({
    downloadId: input.workspaceDownloadId,
    promptId: input.chatPromptId,
    threadId: thread.id,
    text,
    uiLanguage: input.uiLanguage,
  });
  yield* input.onNavigate(thread.id);
  return thread.id;
});
