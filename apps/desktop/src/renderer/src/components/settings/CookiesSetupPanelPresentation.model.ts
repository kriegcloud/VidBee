import { dual } from "effect/Function";

/**
 * Browser value shown in the cookies setup select when the stored value is allowed.
 *
 * **Example** (Unknown browser becomes none)
 *
 * ```ts
 * import { cookiesSetupSelectedBrowserValue } from "./CookiesSetupPanelPresentation.model.js"
 * cookiesSetupSelectedBrowserValue("firefox", ["chromium", "firefox"]) // => "firefox"
 * ```
 *
 * @category utilities
 * @since 0.0.0
 */
const cookiesSetupSelectedBrowserValueBody = (
  browserForCookies: string,
  selectableBrowsers: readonly string[]
): string => (selectableBrowsers.includes(browserForCookies) ? browserForCookies : "none");

export const cookiesSetupSelectedBrowserValue: {
  (browserForCookies: string, selectableBrowsers: readonly string[]): string;
  (selectableBrowsers: readonly string[]): (browserForCookies: string) => string;
} = dual(2, cookiesSetupSelectedBrowserValueBody);

/**
 * Whether the profile input should render for the current browser choice.
 *
 * **Example** (None hides profile)
 *
 * ```ts
 * import { cookiesSetupShowProfileField } from "./CookiesSetupPanelPresentation.model.js"
 * cookiesSetupShowProfileField("none") // => false
 * ```
 *
 * @category utilities
 * @since 0.0.0
 */
const cookiesSetupShowProfileFieldBody = (selectedBrowserValue: string): boolean => selectedBrowserValue !== "none";

export const cookiesSetupShowProfileField = cookiesSetupShowProfileFieldBody;
