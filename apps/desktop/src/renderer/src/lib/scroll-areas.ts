/** Ids of the page scroll containers, read by the router's scroll restoration. */
export const MAIN_SCROLL_AREA = 'main'
export const SETTINGS_SCROLL_AREA = 'settings'

/** Containers that a new page or section opens at the top. */
export const scrollToTopSelectors = [MAIN_SCROLL_AREA, SETTINGS_SCROLL_AREA].map(
  (id) => `[data-scroll-restoration-id="${id}"]`
)
