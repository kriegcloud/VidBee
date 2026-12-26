import { defaultLanguageCode, normalizeLanguageCode, supportedLanguageCodes } from "./languages.js";
import en from "./locales/en.json" with { type: "json" };
import type { BackendModule, InitOptions } from "i18next";
import type { LanguageCode } from "./languages.js";
import type { TranslationDictionary } from "./resources.js";

type LocaleModule = { readonly default: TranslationDictionary };

// Bundlers need one literal import per file to give each language its own chunk.
const localeModules: Record<LanguageCode, () => Promise<LocaleModule>> = {
  ar: () => import("./locales/ar.json", { with: { type: "json" } }),
  de: () => import("./locales/de.json", { with: { type: "json" } }),
  en: () => Promise.resolve({ default: en }),
  es: () => import("./locales/es.json", { with: { type: "json" } }),
  fr: () => import("./locales/fr.json", { with: { type: "json" } }),
  id: () => import("./locales/id.json", { with: { type: "json" } }),
  it: () => import("./locales/it.json", { with: { type: "json" } }),
  ja: () => import("./locales/ja.json", { with: { type: "json" } }),
  ko: () => import("./locales/ko.json", { with: { type: "json" } }),
  pt: () => import("./locales/pt.json", { with: { type: "json" } }),
  ru: () => import("./locales/ru.json", { with: { type: "json" } }),
  tr: () => import("./locales/tr.json", { with: { type: "json" } }),
  "zh-TW": () => import("./locales/zh-TW.json", { with: { type: "json" } }),
  zh: () => import("./locales/zh.json", { with: { type: "json" } }),
};

/**
 * Loads a language when i18next first changes to it. i18next loads each language once
 * and applies only the latest of several overlapping changes.
 * **Example** (Read one language)
 * ```ts
 * import { lazyLocaleBackend } from "./LazyLocales.driver.js"
 * lazyLocaleBackend.type // => "backend"
 * ```
 * @category drivers
 * @since 0.0.0
 */
export const lazyLocaleBackend: BackendModule = {
  type: "backend",
  callbackApi: false,
  init: () => {},
  read: (language: string) => localeModules[normalizeLanguageCode(language)]().then((module) => module.default),
};

/**
 * The shared options with English alone bundled. Use them together with `lazyLocaleBackend`.
 * **Example** (Start in English)
 * ```ts
 * import { createLazyI18nOptions } from "./LazyLocales.driver.js"
 * createLazyI18nOptions().lng // => "en"
 * ```
 * @category constructors
 * @since 0.0.0
 */
export const createLazyI18nOptions = (): InitOptions => ({
  resources: { [defaultLanguageCode]: { translation: en } },
  partialBundledLanguages: true,
  lng: defaultLanguageCode,
  fallbackLng: defaultLanguageCode,
  supportedLngs: supportedLanguageCodes,
  interpolation: {
    escapeValue: false,
  },
});
