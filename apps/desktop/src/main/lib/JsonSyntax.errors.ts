import { $DesktopId } from "@vidbee/identity/packages";
import * as S from "effect/Schema";

const $SyntaxId = $DesktopId.create("main/lib/JsonSyntax.errors");

/**
 * Carries the parser's thrown value as a main-only defect so a syntax diagnostic is not reconstructed or sent across RPC.
 *
 * **Details**
 *
 * The example handles a non-JSON value at the boundary; decoding fails before a capability handler receives a value.
 *
 * **Example** (Handle invalid boundary input)
 *
 * ```ts
 * import { JsonSyntaxFailure } from "./JsonSyntax.errors.js"
 * import * as S from "effect/Schema"
 * import * as Result from "effect/Result"
 * export const decoded = S.decodeUnknownResult(JsonSyntaxFailure)(Symbol("not-wire-data"));
 * Result.isFailure(decoded) // => true
 * ```
 *
 * @category schemas
 * @since 0.0.0
 */
export class JsonSyntaxFailure extends S.TaggedError<JsonSyntaxFailure, { readonly brand: unique symbol }>()(
  "JsonSyntaxFailure",
  {
    defect: S.Defect({ includeStack: true }),
    operation: S.String,
  },
  $SyntaxId.annoteError("JsonSyntaxFailure", {
    description: "Json Syntax Failure preserves the thrown parser value as a main-only defect.",
  })
) {}
