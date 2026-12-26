import { expect, it } from "@effect/vitest";
import * as A from "effect/Array";
import * as P from "effect/Predicate";
import * as R from "effect/Record";
import * as Str from "effect/String";
import { createInstance } from "i18next";
import { normalizeLanguageCode } from "../src/languages.js";
import { initSharedI18n } from "../src/legacy/index.js";
import { detectSystemProfile } from "../src/legacy/system-locale.js";
import { translationResources } from "../src/resources.js";
import { isMainlandChineseLocale, languageFromTag } from "../src/system-locale.js";

it("M18: corrupt falsy language values retain the pre-port defaults", () => {
  for (const value of [null, undefined, 0, Number.NaN, false, ""]) {
    expect(Reflect.apply(normalizeLanguageCode, undefined, [value])).toBe("en");
    expect(Reflect.apply(languageFromTag, undefined, [value])).toBe(null);
    expect(Reflect.apply(isMainlandChineseLocale, undefined, [value])).toBe(false);
  }
});

it("dual audit: data-last initialization receives its instance after binding", () => {
  const instance = createInstance();
  const binding = { type: "3rdParty", init: () => undefined } as const;
  return initSharedI18n(binding)(instance).then((result) => {
    expect(result).toBe(instance);
    expect(instance.t("about.title")).toBe("About");
  });
});

it("U3: legacy falsy locale lists retain the pre-port environment fallback", () => {
  for (const locales of [null, undefined, false, 0, "", Number.NaN]) {
    expect(
      Reflect.apply(detectSystemProfile, undefined, [
        { locales, env: { LANG: "fr_FR.UTF-8" }, timeZone: "Europe/Berlin" },
      ])
    ).toEqual({ language: "fr", preferChina: false });
  }
});

it("names the number in every form that covers more than one number", () => {
  // Russian uses its singular form for 21, 31 and so on. "This file" would then stand for 21 files.
  const unnamed = (texts: Readonly<Record<string, unknown>>, path: string): ReadonlyArray<string> =>
    A.flatMap(R.toEntries(texts), ([key, value]) => {
      if (P.isObject(value)) return unnamed({ ...value }, `${path}.${key}`);
      const many = String(texts[Str.replace(/_one$/, "_other")(key)]);
      const isUnnamed =
        Str.endsWith("_one")(key) && Str.includes("{{count}}")(many) && !Str.includes("{{count}}")(String(value));
      return isUnnamed ? [`${path}.${key}`] : [];
    });
  const languages = A.filter(
    R.toEntries(translationResources),
    ([language]) => new Intl.PluralRules(language).select(21) === "one"
  );
  expect(A.map(languages, ([language]) => language)).toEqual(["ru"]);
  expect(A.flatMap(languages, ([language, texts]) => unnamed(texts, language))).toEqual([]);
});
