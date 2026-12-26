import * as O from "effect/Option";

/** The part of an address that decides which server receives a request: scheme, host and port. */
const origin = (address: string): O.Option<string> => O.map(O.fromNullishOr(URL.parse(address)), (url) => url.origin);

/** Whether a saved provider key may go to an address without a person typing the key again.
 *
 * The key belongs to the server it was saved for. A different path on that server is fine, another
 * scheme, host or port is not. An address that cannot be read never matches another one.
 *
 * **Example** (Keep a key on its own server)
 *
 * ```ts
 * import { deepStrictEqual } from "node:assert"
 * import { mayReuseSavedKey } from "./SavedKeyOrigin.model.js"
 * deepStrictEqual(
 *   [
 *     mayReuseSavedKey({ savedFor: "https://ai.example.test/v1", next: "https://ai.example.test/v2" }),
 *     mayReuseSavedKey({ savedFor: "https://ai.example.test/v1", next: "https://other.example.test/v1" })
 *   ],
 *   [true, false]
 * )
 * ```
 *
 * @category predicates
 * @since 0.0.0
 */
export const mayReuseSavedKey = (input: { readonly savedFor: string; readonly next: string }): boolean =>
  input.savedFor === input.next ||
  O.getOrElse(
    O.zipWith(origin(input.savedFor), origin(input.next), (saved, next) => saved === next),
    () => false
  );
