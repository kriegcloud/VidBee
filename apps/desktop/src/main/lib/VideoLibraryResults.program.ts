import * as A from "effect/Array";
import * as Effect from "effect/Effect";
import * as HashMap from "effect/HashMap";
import * as HashSet from "effect/HashSet";
import * as O from "effect/Option";
import * as Str from "effect/String";
import type { MainFailure } from "./MainFailure.errors.js";
import type { VideoSkillDocument } from "./VideoLibrary.service.js";
import type { VideoAgentResultInput, VideoPromptResultInput } from "./VideoLibraryResults.model.js";

/**
 * Borrowed task view and export capabilities used inside an admitted library
 * chain. The scheduler invokes these operations; they allocate no chain owner.
 * @category ports
 * @since 0.0.0
 */
export interface VideoResultsHost {
  readonly markdown: (text: string, threadId: string) => Effect.Effect<string, MainFailure>;
  readonly synchronize: (
    downloadId: string,
    documents: ReadonlyArray<VideoSkillDocument>
  ) => Effect.Effect<void, MainFailure>;
  readonly task: (
    downloadId: string
  ) => Effect.Effect<{ readonly input: { readonly title?: string; readonly url: string } } | undefined, MainFailure>;
}

// Keep the selected branch's original order and duplicate-id last-write policy.
// Missing parents and cycles stop traversal without discarding the prefix.
const selectedMessages = (thread: VideoAgentResultInput) => {
  const messages = HashMap.fromIterable(
    A.map(thread.messages, (message): readonly [string, VideoAgentResultInput["messages"][number]] => [
      message.id,
      message,
    ])
  );
  const selected: Array<VideoAgentResultInput["messages"][number]> = [];
  let seen = HashSet.empty<string>();
  let id = thread.leafId;
  while (id !== null && !Str.isEmpty(id) && !HashSet.has(seen, id)) {
    seen = HashSet.add(seen, id);
    const message = O.getOrUndefined(HashMap.get(messages, id));
    if (message === undefined) break;
    selected.unshift(message);
    id = message.parentId;
  }
  return selected;
};

/**
 * Selects completed root answers and publishes their exact document metadata.
 * Follow-up answers never replace a root answer. Legacy prompt snapshots retain
 * their timestamp-derived run id. The host checks chat/status/blank guards before
 * admission; repeating those checks here would reinterpret inputs mutated while
 * waiting for a preceding save. Narrow schema-backed consumption views describe the borrowed input
 * fields; this program does not re-decode or normalize already-owned values.
 *
 * **Example** (Supply the library chain's capabilities)
 *
 * ```ts
 * import { makeVideoResults } from "./VideoLibraryResults.program.js"
 * import type { VideoResultsHost } from "./VideoLibraryResults.program.js"
 * export const bind = (host: VideoResultsHost) => makeVideoResults(host)
 * ```
 *
 * @category programs
 * @since 0.0.0
 */
export const makeVideoResults = (host: VideoResultsHost) => ({
  agent: Effect.fn("VideoLibrary.saveAgentResult")(function* (thread: VideoAgentResultInput) {
    const selected = selectedMessages(thread);
    const answers = A.filter(selected, (message) => {
      const user = O.getOrUndefined(A.findFirst(selected, (entry) => entry.id === message.parentId));
      if (message.role !== "assistant" || user?.role !== "user") return false;
      const hasParent = Boolean(user.parentId);
      return !hasParent;
    });
    const answer = O.getOrUndefined(
      A.findLast(answers, (message) =>
        A.some(thread.runs, (run) => run.id === message.runId && run.status === "completed")
      )
    );
    const run = O.getOrUndefined(A.findFirst(thread.runs, (entry) => entry.id === answer?.runId));
    if (answer === undefined || Str.isEmpty(Str.trim(answer.text)) || run === undefined) return;
    const task = yield* host.task(thread.downloadId);
    const skill = thread.promptId;
    const text = yield* host.markdown(answer.text, thread.id);
    yield* host.synchronize(thread.downloadId, [
      {
        skill,
        text,
        title: task?.input.title ?? thread.promptId,
        sourceUrl: task?.input.url,
        model: run.model,
        runId: run.id,
        createdAt: run.createdAt,
      },
    ]);
  }),
  prompt: Effect.fn("VideoLibrary.savePromptResult")(function* (snapshot: VideoPromptResultInput) {
    const task = yield* host.task(snapshot.downloadId);
    yield* host.synchronize(snapshot.downloadId, [
      {
        skill: snapshot.promptId,
        text: snapshot.text,
        title: task?.input.title ?? snapshot.promptId,
        sourceUrl: task?.input.url,
        runId: `legacy-${snapshot.updatedAt}`,
        createdAt: snapshot.updatedAt,
      },
    ]);
  }),
});
