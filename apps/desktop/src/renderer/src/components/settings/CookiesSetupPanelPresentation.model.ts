import { LiteralKit } from "@vidbee/schema/LiteralKit";
import { dual } from "effect/Function";

/**
 * Browser choices shown in the cookies setup panel select.
 *
 * **Example** (Firefox value)
 *
 * ```ts
 * import { CookiesSetupBrowserSelectionSchema } from "./CookiesSetupPanelPresentation.model.js"
 * CookiesSetupBrowserSelectionSchema.Type // => "firefox" | "chromium" | ...
 * ```
 *
 * @category models
 * @since 0.0.0
 */
export const CookiesSetupBrowserSelectionSchema = LiteralKit([
  "none",
  "chromium",
  "firefox",
  "safari",
  "edge",
  "brave",
  "vivaldi",
  "opera",
]);
/**
 * Cookies setup browser selection inferred from {@link CookiesSetupBrowserSelectionSchema}.
 *
 * @category models
 * @since 0.0.0
 */
export type CookiesSetupBrowserSelection = typeof CookiesSetupBrowserSelectionSchema.Type;

const cookiesSetupSelectedBrowserValueBody = (
  browserForCookies: string,
  selectableBrowsers: readonly string[]
): string => (selectableBrowsers.includes(browserForCookies) ? browserForCookies : "none");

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
export const cookiesSetupSelectedBrowserValue: {
  (browserForCookies: string, selectableBrowsers: readonly string[]): string;
  (selectableBrowsers: readonly string[]): (browserForCookies: string) => string;
} = dual(2, cookiesSetupSelectedBrowserValueBody);

const cookiesSetupShowProfileFieldBody = (selectedBrowserValue: string): boolean => selectedBrowserValue !== "none";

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
export const cookiesSetupShowProfileField = cookiesSetupShowProfileFieldBody;
