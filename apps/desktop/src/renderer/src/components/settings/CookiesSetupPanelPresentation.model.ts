import { buildBrowserCookiesSetting } from "@vidbee/downloader-core/browser-cookies-setting";
import { isWindowsBlockedCookieBrowser, unconfiguredCookieHealth } from "@vidbee/downloader-core/cookie-setup";
import { LiteralKit } from "@vidbee/schema/LiteralKit";
import * as Cause from "effect/Cause";
import * as Effect from "effect/Effect";
import { dual } from "effect/Function";
import * as Rec from "effect/Record";
import * as S from "effect/Schema";
import * as Str from "effect/String";
import type { CookieHealth } from "@vidbee/downloader-core/cookie-setup";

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

/**
 * Cookie operation failure retaining the original error for legacy log ports.
 *
 * **Example** (Wrap an operation failure)
 *
 * ```ts
 * import { CookieSetupFailure } from "./CookiesSetupPanelPresentation.model.js"
 * CookieSetupFailure.make({error:"unavailable"})
 * ```
 *
 * @category errors
 * @since 0.0.0
 */
export class CookieSetupFailure extends S.TaggedError<CookieSetupFailure, { readonly brand: unique symbol }>()(
  "CookieSetupFailure",
  { error: S.Unknown }
) {}

const cookieError = (cause: Cause.Cause<unknown>): unknown => {
  const failure = Cause.squash(cause);
  return S.is(CookieSetupFailure)(failure) ? failure.error : failure;
};

const truthy = (value: unknown): boolean => Boolean(value);

type SettingKey = "browserForCookies" | "cookiesPath";
type Notices = {
  readonly log: (message: string, ...details: unknown[]) => void;
  readonly error: (key: string) => void;
  readonly success: (key: string) => void;
};
/**
 * Persist one setting while retaining the legacy recovered-save failure policy.
 *
 * **Example** (Injected cookie operations)
 *
 * ```ts
 * import { saveCookieSetting } from "./CookiesSetupPanelPresentation.model.js"
 * void saveCookieSetting
 * ```
 *
 * @category effects
 * @since 0.0.0
 */
export const saveCookieSetting = Effect.fn("saveCookieSetting")(function* (
  key: SettingKey,
  value: string,
  ports: Notices & {
    readonly save: (input: { key: SettingKey; value: string }) => Effect.Effect<unknown, CookieSetupFailure>;
  }
) {
  yield* ports.save({ key, value }).pipe(
    Effect.matchEffect({
      onSuccess: () => Effect.void,
      onFailure: (failure) =>
        Effect.sync(() => {
          ports.log("[CookiesSetup] Failed to change setting", { error: failure.error, key, value });
          ports.error("settings.saveError");
        }),
    })
  );
});
/**
 * Publish health or its recovery fallback and always release loading state.
 *
 * **Example** (Injected cookie operations)
 *
 * ```ts
 * import { refreshCookieHealth } from "./CookiesSetupPanelPresentation.model.js"
 * void refreshCookieHealth
 * ```
 *
 * @category effects
 * @since 0.0.0
 */
export const refreshCookieHealth = Effect.fn("refreshCookieHealth")(function* (
  input: {
    readonly browser: string;
    readonly cookiesPath: string;
    readonly profile: string;
  },
  ports: {
    readonly inspect: (input: {
      browser: string;
      cookiesPath: string;
      profile: string;
    }) => Effect.Effect<CookieHealth, CookieSetupFailure>;
    readonly loading: (value: boolean) => void;
    readonly publish: (health: CookieHealth) => void;
    readonly notify: ((health: CookieHealth) => void) | undefined;
    readonly log: (message: string, error: unknown) => void;
  }
) {
  ports.loading(true);
  return yield* ports.inspect(input).pipe(
    Effect.map((next) => {
      ports.publish(next);
      ports.notify?.(next);
      return next;
    }),
    Effect.catchCause((cause) =>
      Effect.sync(() => {
        ports.log("[CookiesSetup] Failed to inspect cookie health:", cookieError(cause));
        const fallback = unconfiguredCookieHealth();
        ports.publish(fallback);
        ports.notify?.(fallback);
        return fallback;
      })
    ),
    Effect.ensuring(Effect.sync(() => ports.loading(false)))
  );
});
/**
 * Resolve a browser profile and publish settings in the original order.
 *
 * **Example** (Injected cookie operations)
 *
 * ```ts
 * import { applyCookieBrowser } from "./CookiesSetupPanelPresentation.model.js"
 * void applyCookieBrowser
 * ```
 *
 * @category effects
 * @since 0.0.0
 */
export const applyCookieBrowser = Effect.fn("applyCookieBrowser")(function* (
  browser: string,
  ports: Notices & {
    readonly profile: (browser: string) => Effect.Effect<string, CookieSetupFailure>;
    readonly setting: (key: SettingKey, value: string) => Effect.Effect<void>;
  }
) {
  const operation = Effect.fnUntraced(function* () {
    const profile = yield* ports.profile(browser);
    yield* ports.setting("cookiesPath", "");
    yield* ports.setting("browserForCookies", buildBrowserCookiesSetting(browser, profile));
    ports.success("settings.cookiesSetup.applied");
  });
  yield* operation().pipe(
    Effect.catchCause((cause) =>
      Effect.sync(() => {
        ports.log("[CookiesSetup] Failed to apply browser cookies:", cookieError(cause));
        ports.error("settings.saveError");
      })
    )
  );
});
/**
 * Validate a picked file before publishing browser and path settings.
 *
 * **Example** (Injected cookie operations)
 *
 * ```ts
 * import { selectCookieFile } from "./CookiesSetupPanelPresentation.model.js"
 * void selectCookieFile
 * ```
 *
 * @category effects
 * @since 0.0.0
 */
export const selectCookieFile = Effect.fn("selectCookieFile")(function* (
  ports: Notices & {
    readonly select: () => Effect.Effect<string | null, CookieSetupFailure>;
    readonly validate: (
      path: string
    ) => Effect.Effect<{ readonly valid: boolean; readonly reason?: string }, CookieSetupFailure>;
    readonly setting: (key: SettingKey, value: string) => Effect.Effect<void>;
  }
) {
  const operation = Effect.fnUntraced(function* () {
    const path = yield* ports.select();
    if (!truthy(path) || path === null) return;
    const result = yield* ports.validate(path);
    if (!result.valid) {
      const key =
        result.reason === "sqlite"
          ? "settings.cookiesFileInvalidSqlite"
          : result.reason === "not-found"
            ? "settings.cookiesFileInvalidNotFound"
            : "settings.cookiesFileInvalidFormat";
      ports.error(key);
      return;
    }
    yield* ports.setting("browserForCookies", "none");
    yield* ports.setting("cookiesPath", path);
    ports.success("settings.cookiesSetup.applied");
  });
  yield* operation().pipe(
    Effect.catchCause((cause) =>
      Effect.sync(() => {
        ports.log("[CookiesSetup] Failed to select cookies file:", cookieError(cause));
        ports.error("settings.fileSelectError");
      })
    )
  );
});
/**
 * Retain the profile validation lifetime guard on both success and recovery.
 *
 * **Example** (Injected cookie operations)
 *
 * ```ts
 * import * as Effect from "effect/Effect"
 * import { validateCookieProfile } from "./CookiesSetupPanelPresentation.model.js"
 * const check = validateCookieProfile("firefox", "Default", {
 *   validate: () => Effect.succeed({ valid: true }),
 *   active: () => false,
 *   publish: () => { throw new Error("stale result must not publish") },
 *   log: () => {}
 * })
 * export const checked = check.pipe(Effect.as("checked"))
 * ```
 *
 * @category effects
 * @since 0.0.0
 */
export const validateCookieProfile = Effect.fn("validateCookieProfile")(function* (
  browser: string,
  profile: string,
  ports: {
    readonly validate: (
      browser: string,
      profile: string
    ) => Effect.Effect<{ readonly valid: boolean; readonly reason?: string }, CookieSetupFailure>;
    readonly active: () => boolean;
    readonly publish: (value: { readonly valid: boolean; readonly reason?: string }) => void;
    readonly log: (message: string, error: unknown) => void;
  }
) {
  if (browser === "none" || Str.trim(profile).length === 0) {
    ports.publish({ valid: false, reason: "empty" });
    return;
  }
  yield* ports.validate(browser, profile).pipe(
    Effect.matchEffect({
      onSuccess: (result) =>
        Effect.sync(() => {
          if (ports.active()) ports.publish(result);
        }),
      onFailure: (failure) =>
        Effect.sync(() => {
          if (ports.active()) ports.publish({ valid: false, reason: "pathNotFound" });
          ports.log("[CookiesSetup] Failed to validate browser profile path:", failure.error);
        }),
    })
  );
});
/**
 * Auto-detect a missing browser profile while preserving late publication.
 *
 * **Example** (Injected cookie operations)
 *
 * ```ts
 * import { detectCookieProfile } from "./CookiesSetupPanelPresentation.model.js"
 * void detectCookieProfile
 * ```
 *
 * @category effects
 * @since 0.0.0
 */
export const detectCookieProfile = Effect.fn("detectCookieProfile")(function* (
  browser: string,
  profile: string,
  ports: {
    readonly detect: (browser: string) => Effect.Effect<string, CookieSetupFailure>;
    readonly setting: (key: SettingKey, value: string) => Effect.Effect<void>;
    readonly log: (message: string, error: unknown) => void;
  }
) {
  if (browser === "none" || truthy(profile)) return;
  yield* ports.detect(browser).pipe(
    Effect.flatMap((path) =>
      truthy(path) ? ports.setting("browserForCookies", buildBrowserCookiesSetting(browser, path)) : Effect.void
    ),
    Effect.matchEffect({
      onSuccess: () => Effect.void,
      onFailure: (failure) =>
        Effect.sync(() => ports.log("[CookiesSetup] Failed to detect browser profile path:", failure.error)),
    })
  );
});

/**
 * Derive source and profile presentation facts at their original interpretation sites.
 *
 * **Example** (Cookie panel wiring)
 *
 * ```ts
 * import { cookiePanelFacts } from "./CookiesSetupPanelPresentation.model.js"
 * void cookiePanelFacts
 * ```
 *
 * @category utilities
 * @since 0.0.0
 */
export const cookiePanelFacts = (input: {
  readonly platform: string;
  readonly browser: string;
  readonly profile: string;
  readonly cookiesPath: string | undefined;
  readonly selectable: readonly string[];
  readonly health: CookieHealth;
  readonly loading: boolean;
  readonly validation: { readonly valid: boolean; readonly reason?: string };
}) => {
  const selectedBrowserValue = cookiesSetupSelectedBrowserValue(input.browser, input.selectable);
  const cookiesPathValue = input.cookiesPath ?? "";
  const fileConfigured = Str.trim(cookiesPathValue).length > 0;
  return {
    selectedBrowserValue,
    cookiesPathValue,
    showProfileField: cookiesSetupShowProfileField(selectedBrowserValue),
    currentBrowserUnsupported: input.platform === "win32" && isWindowsBlockedCookieBrowser(input.browser),
    browserActive: input.health.source === "browser",
    fileActive: input.health.source === "file",
    showBrowserProfileWarning:
      Str.trim(input.profile).length > 0 && !input.validation.valid && input.validation.reason !== "empty",
    extensionActive: input.health.source === "extension",
    fileConfigured,
    browserConfigured: selectedBrowserValue !== "none" && !fileConfigured,
    showStatusBadge: input.loading || input.health.status !== "unconfigured",
  };
};
/**
 * Select warning copy while retaining the default for unknown validation reasons.
 *
 * **Example** (Cookie panel wiring)
 *
 * ```ts
 * import { cookieProfileWarningKey } from "./CookiesSetupPanelPresentation.model.js"
 * void cookieProfileWarningKey
 * ```
 *
 * @category utilities
 * @since 0.0.0
 */
export const cookieProfileWarningKey = (reason: string | undefined): string => {
  const keys: Record<string, string> = {
    pathNotFound: "settings.browserForCookiesProfileInvalidPath",
    profileNotFound: "settings.browserForCookiesProfileInvalidProfile",
    browserUnsupported: "settings.browserForCookiesProfileInvalidUnsupported",
    empty: "settings.browserForCookiesProfileInvalidEmpty",
    cookiesFileNotFound: "settings.cookiesSetup.profileMissingDb",
  };
  return reason !== undefined && Rec.has(keys, reason)
    ? (keys[reason] ?? "settings.browserForCookiesProfileInvalid")
    : "settings.browserForCookiesProfileInvalid";
};
/**
 * Describe the active source or an extension fallback without owning rendering.
 *
 * **Example** (Cookie panel wiring)
 *
 * ```ts
 * import { cookieSourceBadge } from "./CookiesSetupPanelPresentation.model.js"
 * void cookieSourceBadge
 * ```
 *
 * @category utilities
 * @since 0.0.0
 */
export const cookieSourceBadge = (input: {
  readonly active: boolean;
  readonly configured: boolean;
  readonly extensionActive: boolean;
}): { readonly variant: "secondary" | "outline"; readonly key: string } | null =>
  input.active
    ? { variant: "secondary", key: "settings.cookiesSetup.sourceInUse" }
    : input.configured && input.extensionActive
      ? { variant: "outline", key: "settings.cookiesSetup.sourceFallback" }
      : null;
/**
 * Apply the selected source, including the none shortcut.
 *
 * **Example** (Cookie panel wiring)
 *
 * ```ts
 * import { selectCookieBrowser } from "./CookiesSetupPanelPresentation.model.js"
 * void selectCookieBrowser
 * ```
 *
 * @category effects
 * @since 0.0.0
 */
export const selectCookieBrowser = Effect.fn("selectCookieBrowser")(function* (
  value: string,
  ports: {
    readonly setting: (key: SettingKey, value: string) => Effect.Effect<void>;
    readonly apply: (value: string) => Effect.Effect<void>;
  }
) {
  if (value === "none") yield* ports.setting("browserForCookies", "none");
  else yield* ports.apply(value);
});
/**
 * Publish a supplied platform or recover a platform lookup failure.
 *
 * **Example** (Cookie panel wiring)
 *
 * ```ts
 * import { loadCookiePlatform } from "./CookiesSetupPanelPresentation.model.js"
 * void loadCookiePlatform
 * ```
 *
 * @category effects
 * @since 0.0.0
 */
export const loadCookiePlatform = Effect.fn("loadCookiePlatform")(function* (
  value: string | undefined,
  ports: {
    readonly get: () => Effect.Effect<string, CookieSetupFailure>;
    readonly publish: (value: string) => void;
    readonly log: (message: string, error: unknown) => void;
  }
) {
  if (value !== undefined && truthy(value)) {
    ports.publish(value);
    return;
  }
  yield* ports.get().pipe(
    Effect.matchEffect({
      onSuccess: (platform) => Effect.sync(() => ports.publish(platform)),
      onFailure: (failure) =>
        Effect.sync(() => ports.log("[CookiesSetup] Failed to get platform info:", failure.error)),
    })
  );
});
/**
 * Open the decorated help link with the original recovery notices.
 *
 * **Example** (Cookie panel wiring)
 *
 * ```ts
 * import { openCookieLink } from "./CookiesSetupPanelPresentation.model.js"
 * void openCookieLink
 * ```
 *
 * @category effects
 * @since 0.0.0
 */
export const openCookieLink = Effect.fn("openCookieLink")(function* (
  url: string,
  ports: {
    readonly decorate: (url: string) => string;
    readonly open: (url: string) => Effect.Effect<unknown, CookieSetupFailure>;
    readonly log: (message: string, error: unknown) => void;
    readonly error: (key: string) => void;
  }
) {
  const operation = Effect.fnUntraced(function* () {
    yield* ports.open(ports.decorate(url));
  });
  yield* operation().pipe(
    Effect.catchCause((cause) =>
      Effect.sync(() => {
        ports.log("[CookiesSetup] Failed to open link:", cookieError(cause));
        ports.error("settings.openLinkError");
      })
    )
  );
});
/**
 * Retain false-result and failure notices for operating-system settings.
 *
 * **Example** (Cookie panel wiring)
 *
 * ```ts
 * import { openCookieFilesSettings } from "./CookiesSetupPanelPresentation.model.js"
 * void openCookieFilesSettings
 * ```
 *
 * @category effects
 * @since 0.0.0
 */
export const openCookieFilesSettings = Effect.fn("openCookieFilesSettings")(function* (ports: {
  readonly open: () => Effect.Effect<boolean, CookieSetupFailure>;
  readonly log: (message: string, error: unknown) => void;
  readonly error: (key: string) => void;
}) {
  yield* ports.open().pipe(
    Effect.matchEffect({
      onSuccess: (opened) =>
        Effect.sync(() => {
          if (!opened) ports.error("settings.openLinkError");
        }),
      onFailure: (failure) =>
        Effect.sync(() => {
          ports.log("[CookiesSetup] Failed to open Files & Folders settings:", failure.error);
          ports.error("settings.openLinkError");
        }),
    })
  );
});
