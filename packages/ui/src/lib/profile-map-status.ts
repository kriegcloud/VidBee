export type ProfileMapCategory = 'media' | 'photos' | 'videos'

interface ProfileMapStatusInput<State extends string> {
  /** Category the saved map was built for, if any. */
  mapCategory?: string | null
  /** Whether the profile has a category-scoped map at all (Fansly and purchased maps do not). */
  categoryScoped: boolean
  /** Tab the dialog shows. */
  tab: ProfileMapCategory
  /** Items listed for the tab. */
  listedCount: number
  mapping: boolean
  state: State
}

/**
 * Status shown under a creator profile's map. A saved map that does not cover
 * the tab reads as "not mapped yet", but only when it lists nothing for it;
 * when the tab has items, the map's real state is shown.
 */
export const profileMapStatus = <State extends string>(
  input: ProfileMapStatusInput<State>
): State | 'idle' => {
  if (!input.categoryScoped || input.mapping || input.listedCount > 0 || !input.mapCategory) {
    return input.state
  }
  const coversTab = input.mapCategory === 'media' || input.mapCategory === input.tab
  return coversTab ? input.state : 'idle'
}
