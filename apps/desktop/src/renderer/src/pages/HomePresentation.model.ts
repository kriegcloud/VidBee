/**
 * Home passes through download-history shell props without renaming.
 *
 * **Example** (Cookies shortcut)
 *
 * ```ts
 * import { homeDownloadHistoryProps } from "./HomePresentation.model.js"
 * homeDownloadHistoryProps({ onOpenCookiesSettings: () => {} }).onOpenCookiesSettings
 * ```
 *
 * @category utilities
 * @since 0.0.0
 */
export const homeDownloadHistoryProps = (input: {
  readonly onOpenSupportedSites?: () => void;
  readonly onOpenSettings?: () => void;
  readonly onOpenCookiesSettings?: () => void;
}) => ({
  onOpenSupportedSites: input.onOpenSupportedSites,
  onOpenSettings: input.onOpenSettings,
  onOpenCookiesSettings: input.onOpenCookiesSettings,
});
