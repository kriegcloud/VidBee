import { describe, expect, it, vi } from "@effect/vitest";
import * as A from "effect/Array";
import * as Effect from "effect/Effect";
import * as R from "effect/Record";
import * as S from "effect/Schema";
import * as Str from "effect/String";
import { createInstance } from "i18next";
import { I18nInitializerLive } from "../src/I18n.driver.js";
import {
  I18nOptions,
  LanguageCode,
  LanguageDefinition,
  SystemProfile,
  SystemProfileHints,
  SystemProfileInput,
  TranslationDictionary,
} from "../src/I18n.model.js";
import { createI18nOptions, initSharedI18n } from "../src/init.js";
import { languages } from "../src/languages.js";
import { initSharedI18n as initializeLegacy } from "../src/legacy/index.js";
import { translationResources } from "../src/resources.js";
import type { TranslationObject } from "../src/I18n.model.js";

const decodeDictionary = S.decodeUnknownEffect(TranslationDictionary);
const decodeSteps = S.decodeUnknownEffect(
  S.Struct({
    settings: S.Struct({ title: S.String, providersTab: S.String, promptsTab: S.String }),
    transcript: S.Struct({ promptSolutions: TranslationDictionary }),
  })
);
const decodeNames = S.decodeUnknownEffect(
  S.Struct({
    about: S.Struct({ title: S.String }),
    error: S.Struct({ helpText: S.String }),
    errors: S.Struct({ batchRequiresOneClick: S.String }),
    settings: S.Struct({ title: S.String, cookiesTab: S.String, oneClickDownload: S.String }),
    socialMedia: S.Struct({ tiktokSignIn: S.Struct({ missing: S.String }) }),
  })
);
const Cancel = S.Struct({ cancel: S.String });
const decodeAnswers = S.decodeUnknownEffect(
  S.Struct({
    app: S.Struct({ quitConfirm: Cancel }),
    download: Cancel,
    imageDetail: S.Struct({ discard: S.String, editor: S.Struct({ undo: S.String }) }),
    settings: S.Struct({ ai: Cancel }),
  })
);
const decodeOptions = S.decodeUnknownEffect(I18nOptions);
const decodeLanguage = S.decodeUnknownEffect(LanguageCode);
const decodeDefinition = S.decodeUnknownEffect(LanguageDefinition);
const decodeInput = S.decodeUnknownEffect(SystemProfileInput);
const decodeHints = S.decodeUnknownEffect(SystemProfileHints);
const decodeProfile = S.decodeUnknownEffect(SystemProfile);

const optionalPluralCategories = ["zero", "two", "few", "many"];

/** Dotted path of every text in a dictionary. */
const textKeys = (dictionary: TranslationObject, prefix = ""): string[] =>
  A.flatMap(R.toEntries(dictionary), ([key, value]) =>
    typeof value === "string" ? [`${prefix}${key}`] : textKeys(value, `${prefix}${key}.`)
  );

/** Texts that insert a name, error or size without isolating it from the text around it. */
const bareInsertions = (dictionary: TranslationObject): string[] =>
  A.flatMap(R.values(dictionary), (value) => {
    if (typeof value !== "string") return bareInsertions(value);
    const bare =
      /(?<!\u2068)\{\{(?:error|message|title|names?|owner|previous|next|account|site|lists|listing|post|url|file|model|value|when|size|received|ram|gpu|os|browser|platform|sites|channel|feed|query|reply|sources?|resolved|transport)\}\}/;
    return bare.test(value) ? [value] : [];
  });

/** All texts of a dictionary. */
const textValues = (dictionary: TranslationObject): string[] =>
  A.flatMap(R.values(dictionary), (value) => (typeof value === "string" ? [value] : textValues(value)));

/** The other way to say "you" in languages whose texts use one of two. A text for the assistant may use it. */
const otherAddress = {
  de: /^(?!Hilf mir).*\b(?:du|dir|dich|dein\w*|gib|öffne|prüfe|richte|versuche es|verwende|wähle)\b/isu,
  zh: /您/u,
  "zh-TW": /您/u,
};

const decodeTokenTexts = S.decodeUnknownEffect(
  S.Struct({ settings: S.Struct({ mcp: S.Struct({ accessNote: S.String, rotateDescription: S.String }) }) })
);
/** Words that the texts about a new access token must not use, because its button and title use another one. */
const otherTokenWord = { ko: /갱신/u, tr: /token/iu };

/** Texts about a transcription that runs with the chosen model, which can be one in the cloud. */
const decodeTranscriptionTexts = S.decodeUnknownEffect(
  S.Struct({
    agentChat: S.Struct({ suggestions: S.Struct({ transcribe: S.Struct({ prompt: S.String }) }) }),
    download: S.Struct({ ingestEmptyHint: S.String }),
    settings: S.Struct({
      mcp: S.Struct({ capabilities: S.Struct({ download_and_transcribe: S.String }) }),
      tubeAlfred: S.Struct({ description: S.String, missing: S.String }),
    }),
    transcript: S.Struct({ asrIdle: S.String }),
  })
);
/** "Local" in every language. */
const localWord = /محلي|\blo[ck]al|\byerel|локальн|ローカル|로컬|本地|本机|本機/iu;

/** Plural families of the English dictionary, named without the category. */
const pluralFamilies = (english: readonly string[]): string[] =>
  A.map(A.filter(english, Str.endsWith("_other")), Str.slice(0, -"_other".length));

/** Keys that must exist but do not, for one locale. */
const missingKeys = (keys: readonly string[], english: readonly string[], hreflang: string): string[] => {
  const categories = new Intl.PluralRules(hreflang).resolvedOptions().pluralCategories;
  const forms = A.flatMap(pluralFamilies(english), (family) =>
    A.map(categories, (category) => `${family}_${category}`)
  );
  return A.difference(A.dedupe(A.appendAll(english, forms)), keys);
};

/** Keys English neither has nor allows as an extra plural form. */
const unknownKeys = (keys: readonly string[], english: readonly string[]): string[] =>
  A.difference(
    keys,
    A.appendAll(
      english,
      A.flatMap(pluralFamilies(english), (family) =>
        A.map(optionalPluralCategories, (category) => `${family}_${category}`)
      )
    )
  );

describe("i18n models", () => {
  it.effect(
    "decodes every packaged locale and its keys against English at test time",
    Effect.fnUntraced(function* () {
      const englishDictionary = yield* decodeDictionary(translationResources.en?.translation);
      const english = textKeys(englishDictionary);
      for (const [code, resource] of R.toEntries<string, { translation?: unknown }>(translationResources)) {
        const language = yield* decodeLanguage(code);
        const dictionary = yield* decodeDictionary(resource.translation);
        const keys = textKeys(dictionary);
        expect({
          code,
          missing: missingKeys(keys, english, languages[language].hreflang),
          unknown: unknownKeys(keys, english),
        }).toEqual({ code, missing: [], unknown: [] });
      }
      for (const definition of R.values(languages)) yield* decodeDefinition(definition);
      yield* decodeOptions(createI18nOptions());
      yield* decodeInput({ env: { LANG: "fr", missing: undefined }, locales: ["fr"] });
      yield* decodeHints({ defaultLocale: "ja", env: {} });
      yield* decodeProfile({ language: "fr", preferChina: false });
      expect(S.is(LanguageCode)("unknown")).toBe(false);
      expect(S.is(TranslationDictionary)({ invalid: 42 })).toBe(false);
    })
  );
  it.effect(
    "keeps inserted names, errors and sizes in their own reading order in Arabic",
    Effect.fnUntraced(function* () {
      const texts = yield* decodeDictionary(translationResources.ar?.translation);
      expect(bareInsertions(texts)).toEqual([]);
      expect(bareInsertions({ failed: "فشل: {{error}}" })).toHaveLength(1);
    })
  );
  it.effect(
    "speaks to the user in one way per language",
    Effect.fnUntraced(function* () {
      for (const [code, other] of R.toEntries(otherAddress)) {
        const texts = yield* decodeDictionary(translationResources[code]?.translation);
        expect({ code, texts: A.filter(textValues(texts), (text) => other.test(text)) }).toEqual({ code, texts: [] });
      }
      expect(otherAddress.de.test("Prüfe deine Eingabe")).toBe(true);
    })
  );
  it.effect(
    "names the access token and its change with one word per language",
    Effect.fnUntraced(function* () {
      for (const [code, other] of R.toEntries(otherTokenWord)) {
        const { mcp } = (yield* decodeTokenTexts(translationResources[code]?.translation)).settings;
        expect(A.filter([mcp.accessNote, mcp.rotateDescription], (text) => other.test(text))).toEqual([]);
      }
    })
  );
  it.effect(
    "does not promise a local transcription where the chosen model can be a cloud model",
    Effect.fnUntraced(function* () {
      for (const [code, { translation }] of R.toEntries(translationResources)) {
        const { agentChat, download, settings, transcript } = yield* decodeTranscriptionTexts(translation);
        const texts = [
          agentChat.suggestions.transcribe.prompt,
          download.ingestEmptyHint,
          settings.mcp.capabilities.download_and_transcribe,
          settings.tubeAlfred.description,
          settings.tubeAlfred.missing,
          transcript.asrIdle,
        ];
        expect({ code, texts: A.filter(texts, (text) => localWord.test(text)) }).toEqual({ code, texts: [] });
        // The choice between the two still names the local one.
        const dictionary = yield* decodeDictionary(translation);
        expect({ code, named: A.some(textValues(dictionary), (text) => localWord.test(text)) }).toEqual({
          code,
          named: true,
        });
      }
    })
  );
  it.effect(
    "sends the user to a settings page by the name that page has",
    Effect.fnUntraced(function* () {
      for (const [code, { translation }] of R.toEntries(translationResources)) {
        const { settings, transcript } = yield* decodeSteps(translation);
        const paths = A.flatMap([settings.providersTab, settings.promptsTab], (tab) =>
          A.map(["→", "←"], (arrow) => `${settings.title} ${arrow} ${tab}`)
        );
        const steps = A.filter(textValues(transcript.promptSolutions), (step) => /[→←]/u.test(step));
        const named = A.filter(steps, (step) => A.some(paths, (path) => Str.includes(path)(step)));
        expect({ code, steps: steps.length, named }).toEqual({ code, steps: 7, named: steps });
      }
    })
  );
  it.effect(
    "repeats the name of a page or a setting as it stands there",
    Effect.fnUntraced(function* () {
      for (const [code, { translation }] of R.toEntries(translationResources)) {
        const { about, error, errors, settings, socialMedia } = yield* decodeNames(translation);
        // Russian puts each name into quotation marks of its own.
        const hint = Str.replaceAll(/[«»]/gu, "")(socialMedia.tiktokSignIn.missing);
        const found = {
          about: Str.includes(about.title)(error.helpText),
          cookies: A.some(["→", "←"], (arrow) =>
            Str.includes(`${settings.title} ${arrow} ${settings.cookiesTab}`)(hint)
          ),
          oneClick: Str.includes(Str.toLowerCase(settings.oneClickDownload))(
            Str.toLowerCase(errors.batchRequiresOneClick)
          ),
        };
        expect({ code, ...found }).toEqual({ code, about: true, cookies: true, oneClick: true });
      }
    })
  );
  it.effect(
    "gives the button that drops picture edits a name of its own",
    Effect.fnUntraced(function* () {
      for (const [code, { translation }] of R.toEntries(translationResources)) {
        const { app, download, imageDetail, settings } = yield* decodeAnswers(translation);
        const harmless = [app.quitConfirm.cancel, download.cancel, settings.ai.cancel, imageDetail.editor.undo];
        expect({ code, same: A.contains(harmless, imageDetail.discard) }).toEqual({ code, same: false });
      }
    })
  );
  it("requires every plural category of the language and refuses forms without a family", () => {
    const english = ["title", "files_one", "files_other"];
    const russian = [...english, "files_few", "files_many"];
    expect(missingKeys(russian, english, "ru")).toEqual([]);
    expect(missingKeys(A.remove(russian, 3), english, "ru")).toEqual(["files_few"]);
    expect(missingKeys(["title", "files_other"], english, "ja")).toEqual(["files_one"]);
    expect(unknownKeys([...russian, "files_zero"], english)).toEqual([]);
    expect(unknownKeys([...russian, "title_few", "files_several"], english)).toEqual(["title_few", "files_several"]);
  });
});

it.layer(I18nInitializerLive)("initialization service", (it) => {
  it.effect(
    "uses the live i18next driver and returns the initialized instance",
    Effect.fnUntraced(function* () {
      const instance = createInstance();
      const result = yield* initSharedI18n(instance, { type: "3rdParty", init: () => {} });
      expect(result).toBe(instance);
      expect(result.t("about.title")).toBe("About");
    })
  );
  it.effect(
    "represents third-party errors as schema-backed errors",
    Effect.fnUntraced(function* () {
      const instance = createInstance();
      const cause = new TypeError("third-party failure");
      vi.spyOn(instance, "init").mockRejectedValue(cause);
      const result = yield* Effect.flip(initSharedI18n(instance, { type: "3rdParty", init: () => {} }));
      expect(result._tag).toBe("I18nInitializationError");
      expect(result.cause).toBe(cause);
    })
  );
});

it("preserves the exact third-party rejection through the legacy Promise facade", () => {
  const instance = createInstance();
  const cause = new TypeError("original error");
  vi.spyOn(instance, "init").mockRejectedValue(cause);
  return expect(initializeLegacy(instance, { type: "3rdParty", init: () => {} })).rejects.toBe(cause);
});
