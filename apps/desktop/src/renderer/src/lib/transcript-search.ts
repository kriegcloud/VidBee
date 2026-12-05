import { dual } from "effect/Function";
import * as Str from "effect/String";

/**
 *
 * **Example** (Describe the first highlighted word)
 *
 * ```ts
 * import type { HighlightPart } from "./transcript-search.js"
 * export const part: HighlightPart = { match: true, start: 0, text: "hello" }
 * ```
 *
 * @category models
 * @since 0.0.0
 */
export interface HighlightPart {
  match: boolean;
  start: number;
  text: string;
}

/**
 * Escape a user query so it can be used in a regular expression.
 *
 * **Example** (Keep a user-supplied dot literal)
 *
 * ```ts
 * import { escapeSearchQuery } from "./transcript-search.js"
 * escapeSearchQuery(".") // => "\\."
 * ```
 *
 * @category utilities
 * @since 0.0.0
 */
export const escapeSearchQuery = (value: string): string => Str.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")(value);

/**
 * Return whether a transcript line matches the current search query.
 *
 * **Example** (Match a speaker case-insensitively)
 *
 * ```ts
 * import { matchesTranscriptQuery } from "./transcript-search.js"
 * matchesTranscriptQuery("alice", "Yes", "Alice") // => true
 * ```
 *
 * @category utilities
 * @since 0.0.0
 */
export const matchesTranscriptQuery: {
  (text: string, speakerName: string): (query: string) => boolean;
  (query: string, text: string, speakerName: string): boolean;
} = dual(3, (query: string, text: string, speakerName: string): boolean => {
  const needle = Str.toLowerCase(Str.trim(query));
  if (needle === "") {
    return true;
  }
  return Str.includes(needle)(Str.toLowerCase(text)) || Str.includes(needle)(Str.toLowerCase(speakerName));
});

/**
 * Split text into highlighted and plain parts for the search query.
 *
 * **Example** (Highlight the query anywhere in the caption)
 *
 * ```ts
 * import { splitHighlightedParts } from "./transcript-search.js"
 * splitHighlightedParts("Hi Alice", "alice") // => [{ match: false, start: 0, text: "Hi " }, { match: true, start: 3, text: "Alice" }]
 * ```
 *
 * @category utilities
 * @since 0.0.0
 */
export const splitHighlightedParts: {
  (query: string): (text: string) => HighlightPart[];
  (text: string, query: string): HighlightPart[];
} = dual(2, (text: string, query: string): HighlightPart[] => {
  const needle = Str.trim(query);
  if (needle === "") {
    return [{ match: false, start: 0, text }];
  }
  const pattern = new RegExp(`(${escapeSearchQuery(needle)})`, "gi");
  const parts: HighlightPart[] = [];
  let start = 0;
  for (const part of Str.split(pattern)(text)) {
    if (part === "") {
      continue;
    }
    parts[parts.length] = {
      match: Str.toLowerCase(part) === Str.toLowerCase(needle),
      start,
      text: part,
    };
    start += part.length;
  }
  return parts;
});
