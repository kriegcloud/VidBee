import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { JsonSyntaxFailure } from "./JsonSyntax.errors.js";
import { JsonSyntax } from "./JsonSyntax.service.js";

/**
 * Parses text with the injected synchronous parser and retains the thrown value unchanged.
 *
 * **Example** (Use makeJsonSyntax with its owner)
 *
 * ```ts
 * import { makeJsonSyntax } from "./JsonSyntax.driver.js"
 * import * as Effect from "effect/Effect"
 * const syntax = makeJsonSyntax((text) => (text === "1" ? 1 : undefined));
 * export const parsed = Effect.result(syntax.parse("1"));
 * // The caller injects the parser. This driver never selects the native parser.
 * ```
 *
 * @category utilities
 * @since 0.0.0
 */
export const makeJsonSyntax = (parseText: (text: string) => unknown): JsonSyntax["Service"] => ({
  parse: (text) =>
    Effect.try({
      try: () => parseText(text),
      catch: (defect) => JsonSyntaxFailure.make({ defect, operation: "JsonSyntax.parse" }),
    }),
});

/**
 * Provides JsonSyntax from an injected parser. The native parser is supplied by the legacy host, not by this driver.
 *
 * **Example** (Use layer with its owner)
 *
 * ```ts
 * import { layer } from "./JsonSyntax.driver.js"
 * import * as Layer from "effect/Layer"
 * export const acquire = Layer.build(layer((text) => (text === "1" ? 1 : undefined)));
 * // Run acquire inside the metadata scope that owns the injected parser.
 * ```
 *
 * @category layers
 * @since 0.0.0
 */
export const layer = (parseText: (text: string) => unknown) => Layer.succeed(JsonSyntax, makeJsonSyntax(parseText));
