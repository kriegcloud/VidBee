/**
 * Parses text with the process-native JSON parser and returns that value unchanged.
 *
 * **Example** (Parse a JSON boolean)
 *
 * ```ts
 * import { parseNativeJson } from "./JsonSyntaxHost.entry.js"
 * export const parsed = parseNativeJson("false")
 * parsed // => false
 * ```
 *
 * @category utilities
 * @since 0.0.0
 */
export const parseNativeJson = (text: string): unknown => JSON.parse(text)
