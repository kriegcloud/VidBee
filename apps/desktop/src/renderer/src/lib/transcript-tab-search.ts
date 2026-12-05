import { dual } from "effect/Function";
import * as Str from "effect/String";

/**
 * Search params that pin the visible transcript conversation.
 *
 * **Example** (Pin a prompt tab in the transcript route)
 *
 * ```ts
 * import type { TranscriptTabSearch } from "./transcript-tab-search.js"
 * export const search: TranscriptTabSearch = { tab: "overview" }
 * ```
 *
 * @category models
 * @since 0.0.0
 */
export interface TranscriptTabSearch {
  tab?: string;
  thread?: string;
}

/**
 * Parse transcript `tab` / `thread` search params and drop empty values.
 *
 * @param search Raw search params from the URL hash.
 * @returns A typed transcript tab search object.
 *
 * **Example** (Trim and omit empty conversation parameters)
 *
 * ```ts
 * import { validateTranscriptTabSearch } from "./transcript-tab-search.js"
 * validateTranscriptTabSearch({ tab: " overview ", thread: " " }) // => { tab: "overview" }
 * ```
 *
 * @category utilities
 * @since 0.0.0
 */
export const validateTranscriptTabSearch = (search: Record<string, unknown>): TranscriptTabSearch => {
  const tab = typeof search.tab === "string" ? Str.trim(search.tab) : "";
  const thread = typeof search.thread === "string" ? Str.trim(search.thread) : "";
  return {
    ...(tab !== "" ? { tab } : {}),
    ...(thread !== "" ? { thread } : {}),
  };
};

/**
 * Build search params for a transcript tab. The captions tab omits them.
 *
 * @param tab Transcript tab, prompt id, or chat prompt id.
 * @param threadId Chat thread when the tab is a conversation.
 *
 * **Example** (Link to the default captions tab)
 *
 * ```ts
 * import { transcriptTabSearch } from "./transcript-tab-search.js"
 * transcriptTabSearch("transcript", null) // => {}
 * ```
 *
 * @category utilities
 * @since 0.0.0
 */
export const transcriptTabSearch: {
  (threadId: string | null): (tab: string) => TranscriptTabSearch;
  (tab: string, threadId: string | null): TranscriptTabSearch;
} = dual(2, (tab: string, threadId: string | null): TranscriptTabSearch => {
  const hasThread = threadId != null && threadId !== "";
  if ((tab === "transcript" || tab === "") && !hasThread) {
    return {};
  }
  return {
    tab,
    ...(hasThread ? { thread: threadId } : {}),
  };
});
