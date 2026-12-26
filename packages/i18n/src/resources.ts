import { createRequire } from "node:module";
import * as A from "effect/Array";
import * as P from "effect/Predicate";
import * as R from "effect/Record";
import * as Result from "effect/Result";
import { defaultLanguageCode, supportedLanguageCodes } from "./languages.js";
import en from "./locales/en.json" with { type: "json" };
import type { Resource } from "i18next";
import type { LanguageCode } from "./languages.js";

export type TranslationDictionary = typeof en;

// The desktop build puts the same `locales` folder beside its main bundle, so one path serves both.
const requireLocale = createRequire(import.meta.url);

const readDictionary = (code: LanguageCode): TranslationDictionary => {
  const file = Result.try((): unknown => requireLocale(`./locales/${code}.json`));
  if (Result.isSuccess(file) && P.isObject(file.success)) return { ...en, ...file.success };
  process.emitWarning(`The ${code} texts could not be read. English is used instead.`);
  return en;
};

/** English is built in. Another language is read once, when its texts are first used. */
const lazyTranslation = (code: LanguageCode): { readonly translation: TranslationDictionary } => {
  if (code === defaultLanguageCode) return { translation: en };
  let dictionary: TranslationDictionary | undefined;
  return {
    get translation() {
      dictionary ??= readDictionary(code);
      return dictionary;
    },
  };
};

export const translationResources: Resource = R.fromEntries(
  A.map(supportedLanguageCodes, (code) => [code, lazyTranslation(code)] as const)
);
