import { dual } from "effect/Function";

/**
 * Derived preview facts for one playlist range card.
 *
 * **Example** (Three entries selected)
 *
 * ```ts
 * import { playlistPreviewFacts } from "./PlaylistPreview.model.js"
 * void playlistPreviewFacts
 * ```
 *
 * @category utilities
 * @since 0.0.0
 */
export const playlistPreviewFacts: {
  (
    playlist: { readonly entryCount: number },
    entries: ReadonlyArray<{ readonly index: number }>
  ): {
    readonly totalCount: number;
    readonly selectedCount: number;
    readonly firstIndex: number | null;
    readonly lastIndex: number | null;
  };
  (
    entries: ReadonlyArray<{ readonly index: number }>
  ): (playlist: { readonly entryCount: number }) => {
    readonly totalCount: number;
    readonly selectedCount: number;
    readonly firstIndex: number | null;
    readonly lastIndex: number | null;
  };
} = dual(2, (playlist: { readonly entryCount: number }, entries: ReadonlyArray<{ readonly index: number }>) => {
  const totalCount = playlist.entryCount;
  const selectedCount = entries.length;
  const firstIndex = entries.length > 0 ? (entries[0]?.index ?? null) : null;
  const lastIndex = entries.length > 0 ? (entries[entries.length - 1]?.index ?? firstIndex) : firstIndex;
  return { totalCount, selectedCount, firstIndex, lastIndex } as const;
});
