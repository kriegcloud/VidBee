/**
 * Whether advanced options render inside the accordion shell.
 *
 * **Example** (Flat layout)
 *
 * ```ts
 * import { advancedOptionsWrappedInAccordion } from "./AdvancedOptionsPresentation.model.js"
 * advancedOptionsWrappedInAccordion(false) // => false
 * ```
 *
 * @category utilities
 * @since 0.0.0
 */
export const advancedOptionsWrappedInAccordion = (showAccordion: boolean): boolean => showAccordion;

/**
 * Next subtitles toggle value from the current checked state.
 *
 * **Example** (Turn subtitles on)
 *
 * ```ts
 * import { advancedOptionsNextDownloadSubs } from "./AdvancedOptionsPresentation.model.js"
 * advancedOptionsNextDownloadSubs(false) // => true
 * ```
 *
 * @category utilities
 * @since 0.0.0
 */
export const advancedOptionsNextDownloadSubs = (downloadSubs: boolean): boolean => !downloadSubs;
