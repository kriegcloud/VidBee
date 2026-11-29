import * as Context from "effect/Context";
import type * as Effect from "effect/Effect";
import type { JsonSyntaxFailure } from "./JsonSyntax.errors.js";

/**
 * Parses text with an injected synchronous parser so a malformed value retains the thrown defect instead of a reconstructed syntax issue.
 *
 * **Example** (Use JsonSyntax with its owner)
 *
 * ```ts
 * import { JsonSyntax } from "./JsonSyntax.service.js"
 * import * as Effect from "effect/Effect"
 * export const parsed = JsonSyntax.use((syntax) => Effect.result(syntax.parse("{bad")));
 * // Provide the driver with an injected parser; the failure retains the thrown defect.
 * ```
 *
 * @category services
 * @since 0.0.0
 */
export class JsonSyntax extends Context.Service<
  JsonSyntax,
  {
    readonly parse: (source: string) => Effect.Effect<unknown, JsonSyntaxFailure>;
  }
>()("vidbee/main/lib/JsonSyntax.service/JsonSyntax") {}
