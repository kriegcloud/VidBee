import { describe, expect, it, vi } from "@effect/vitest";
import * as A from "effect/Array";
import * as Effect from "effect/Effect";
import { createInstance } from "i18next";
import { createI18nOptions } from "../src/init.js";
import { createLazyI18nOptions, lazyLocaleBackend } from "../src/LazyLocales.driver.js";
import { supportedLanguageCodes } from "../src/languages.js";
import { translationResources } from "../src/resources.js";
import { settled } from "./Settled.driver.js";
import type { BackendModule, i18n as I18nInstance, ResourceKey } from "i18next";
import type { LanguageCode } from "../src/languages.js";

const start = (backend: BackendModule) => {
  const instance = createInstance();
  return Effect.as(
    settled(() => instance.use(backend).init(createLazyI18nOptions())),
    instance
  );
};
const change = (instance: I18nInstance, language: string) => settled(() => instance.changeLanguage(language));

/** An instance whose languages arrive only when the test releases them. */
const heldInstance = Effect.fnUntraced(function* () {
  const held: Record<string, () => void> = {};
  const instance = yield* start({
    ...lazyLocaleBackend,
    read: (language: string) => {
      const texts = Promise.withResolvers<ResourceKey | undefined>();
      held[language] = () => texts.resolve(translationResources[language]?.translation);
      return texts.promise;
    },
  });
  const changes: Array<string> = [];
  instance.on("languageChanged", (language) => changes.push(language));
  return { changes, instance, release: (language: string) => held[language]?.() };
});

describe("lazy locales", () => {
  it("keeps the shared options and bundles English alone", () => {
    const { resources, partialBundledLanguages, ...lazy } = createLazyI18nOptions();
    const { resources: all, ...shared } = createI18nOptions();
    expect(lazy).toEqual(shared);
    expect(partialBundledLanguages).toBe(true);
    expect(resources).toEqual({ en: all?.en });
  });

  it.effect("starts in English at once and gives every language the texts of the full bundle", () =>
    Effect.gen(function* () {
      const lazy = createInstance();
      const started = lazy.use(lazyLocaleBackend).init(createLazyI18nOptions());
      expect(lazy.isInitialized).toBe(true);
      expect(lazy.t("settings.general")).toBe("General");
      yield* settled(() => started);
      const full = createInstance();
      yield* settled(() => full.init(createI18nOptions()));
      for (const code of supportedLanguageCodes) {
        yield* change(lazy, code);
        yield* change(full, code);
        expect(lazy.language).toBe(code);
        expect(lazy.languages).toEqual(full.languages);
        expect(lazy.resolvedLanguage).toBe(full.resolvedLanguage);
        for (const language of full.languages)
          expect(lazy.getResourceBundle(language, "translation")).toEqual(
            full.getResourceBundle(language, "translation")
          );
      }
    })
  );

  it.effect("applies the last of two fast changes, whichever language arrives first", () =>
    Effect.gen(function* () {
      const orders: ReadonlyArray<readonly [LanguageCode, LanguageCode]> = [
        ["fr", "de"],
        ["de", "fr"],
      ];
      for (const order of orders) {
        const { changes, instance, release } = yield* heldInstance();
        const french = instance.changeLanguage("fr");
        const german = instance.changeLanguage("de");
        expect(instance.t("settings.general")).toBe("General");
        A.forEach(order, release);
        yield* settled(() => french);
        yield* settled(() => german);
        expect(instance.language).toBe("de");
        expect(changes).toEqual(["de"]);
      }
    })
  );

  it.effect("stays in English when English is chosen while another language loads", () =>
    Effect.gen(function* () {
      const { changes, instance, release } = yield* heldInstance();
      const french = instance.changeLanguage("fr");
      yield* change(instance, "en");
      release("fr");
      yield* settled(() => french);
      expect(instance.language).toBe("en");
      expect(changes).toEqual(["en"]);
    })
  );

  it.effect("reads each language once", () =>
    Effect.gen(function* () {
      const read = vi.fn(lazyLocaleBackend.read);
      const instance = yield* start({
        ...lazyLocaleBackend,
        read: (language: string) => read(language, "", () => {}),
      });
      for (const code of ["de", "en", "de"]) yield* change(instance, code);
      expect(A.map(read.mock.calls, ([language]) => language)).toEqual(["de"]);
    })
  );

  it.effect("changes to a language that cannot load with English texts, as a missing text does", () =>
    Effect.gen(function* () {
      const instance = yield* start({
        ...lazyLocaleBackend,
        read: () => Promise.reject(new Error("missing file")),
      });
      yield* change(instance, "de");
      expect(instance.language).toBe("de");
      expect(instance.t("settings.general")).toBe("General");
    })
  );
});
