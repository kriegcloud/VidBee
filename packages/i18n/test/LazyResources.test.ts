import { afterEach, expect, it, vi } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as R from "effect/Record";
import { supportedLanguageCodes } from "../src/languages.js";
import de from "../src/locales/de.json" with { type: "json" };
import en from "../src/locales/en.json" with { type: "json" };
import { settled } from "./Settled.driver.js";

/** Loads the resources over a recorded `require`, which stands for the files beside the bundle. */
const withFiles = Effect.fnUntraced(function* (files: (id: string) => unknown) {
  const load = vi.fn(files);
  vi.resetModules();
  vi.doMock("node:module", () => ({ createRequire: () => load }));
  const { translationResources } = yield* settled(() => import("../src/resources.js"));
  return { load, translationResources };
});

afterEach(() => {
  vi.doUnmock("node:module");
  vi.restoreAllMocks();
});

it.effect("reads a language only when its texts are used, and reads it once", () =>
  Effect.gen(function* () {
    const { load, translationResources } = yield* withFiles(() => de);
    expect(R.keys<string, unknown>(translationResources)).toEqual([...supportedLanguageCodes]);
    expect(translationResources.en?.translation).toEqual(en);
    expect(translationResources.de).toBeDefined();
    expect(load).not.toHaveBeenCalled();

    const german = translationResources.de?.translation;
    expect(german).toEqual(de);
    expect(translationResources.de?.translation).toBe(german);
    expect(load.mock.calls).toEqual([["./locales/de.json"]]);
  })
);

it.effect("uses English and warns once when a file is missing or damaged", () =>
  Effect.gen(function* () {
    const warn = vi.spyOn(process, "emitWarning").mockImplementation(() => undefined);
    const { translationResources } = yield* withFiles((id) => {
      if (id === "./locales/ja.json") return null;
      throw new SyntaxError("damaged file");
    });
    for (const code of ["fr", "ja", "fr", "ja"]) expect(translationResources[code]?.translation).toEqual(en);
    expect(warn).toHaveBeenCalledTimes(2);
  })
);
