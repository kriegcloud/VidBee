import { dual } from "effect/Function";
import * as P from "effect/Predicate";
import * as Str from "effect/String";
/** Supplies the two qualified path observations without eagerly reading the home directory.
 * @category services
 * @since 0.0.0
 */
export interface HomePathHost {
  readonly home: () => string;
  readonly join: (...parts: ReadonlyArray<string>) => string;
}
/** Expands only a bare tilde or tilde followed by a path separator.
 * **Example** (Preserve a non-home path)
 * ```ts
 * import * as A from "effect/Array"
 * import { resolvePathWithHome } from "./HomePath.service.js"
 * resolvePathWithHome(" plain ", { home: () => "/home", join: (...parts) => A.join(parts, "/") }) // => "plain"
 * ```
 * @category utilities
 * @since 0.0.0
 */
export const resolvePathWithHome: {
  (raw: string | null | undefined, host: HomePathHost): string | undefined;
  (host: HomePathHost): (raw: string | null | undefined) => string | undefined;
} = dual(2, (raw: string | null | undefined, host: HomePathHost): string | undefined => {
  const trimmed = raw == null ? undefined : Str.trim(raw);
  if (trimmed === undefined || !P.isTruthy(trimmed)) return undefined;
  if (trimmed === "~") return host.home();
  if (Str.startsWith("~/")(trimmed) || Str.startsWith("~\\")(trimmed))
    return host.join(host.home(), Str.slice(2)(trimmed));
  return trimmed;
});
