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

/**
 * Performs the migration parser's original root property observation in the
 * native parser frame. A null root throws the engine's actual TypeError before
 * the driver checks version or items; no error is reconstructed.
 *
 * **Example** (Parse an empty migration envelope)
 *
 * ```ts
 * import { parseNativeMigrationJson } from "./JsonSyntaxHost.entry.js"
 * export const parsed = parseNativeMigrationJson('{"version":1,"items":[]}')
 * ```
 *
 * @category utilities
 * @since 0.0.0
 */
export const parseNativeMigrationJson = (text: string): unknown => {
  const payload: { version?: unknown } = JSON.parse(text)
  void payload.version
  return payload
}

/**
 * Keeps parsed manifest values behind the native property operations that the
 * historical publisher performs. Null reads and scalar writes retain the
 * engine's TypeError at the caller's actual read/write position.
 *
 * **Example** (Retain a manifest observation)
 *
 * ```ts
 * import { parseNativeVideoManifest } from "./JsonSyntaxHost.entry.js"
 * const manifest = parseNativeVideoManifest("{}");
 * manifest.assign("overview.md", { hash: "digest", createdAt: 1 });
 * ```
 *
 * @category utilities
 * @since 0.0.0
 */
export const parseNativeVideoManifest = (text: string) => {
  const manifest: Record<string, unknown> = JSON.parse(text)
  return {
    value: manifest,
    read: (name: string): unknown => manifest[name],
    assign: (name: string, value: unknown): void => {
      manifest[name] = value
    }
  }
}
