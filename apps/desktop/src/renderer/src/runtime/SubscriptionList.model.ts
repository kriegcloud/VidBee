import * as A from "effect/Array";
import * as HashSet from "effect/HashSet";
import * as O from "effect/Option";
import * as Str from "effect/String";

const hex = (code: number): string => {
  const digits = "0123456789abcdef";
  let rest = code;
  let out = "";
  for (let index = 0; index < 4; index++) {
    const digit = digits[rest % 16];
    out = `${digit ?? "0"}${out}`;
    rest = Math.floor(rest / 16);
  }
  return out;
};

/** JSON string encoding. Key order and escapes follow `JSON.stringify`. */
const encodeString = (value: string): string => {
  let out = '"';
  for (let index = 0; index < value.length; index++) {
    const character = value[index] ?? "";
    const found = Str.charCodeAt(value, index);
    if (O.isNone(found)) continue;
    const code = found.value;
    if (character === '"') out += '\\"';
    else if (character === "\\") out += "\\\\";
    else if (character === "\b") out += "\\b";
    else if (character === "\f") out += "\\f";
    else if (character === "\n") out += "\\n";
    else if (character === "\r") out += "\\r";
    else if (character === "\t") out += "\\t";
    else if (character === "\u2028") out += "\\u2028";
    else if (character === "\u2029") out += "\\u2029";
    else if (code < 0x20) out += `\\u${hex(code)}`;
    else out += character;
  }
  return `${out}"`;
};

const encodeNumber = (value: number): string => {
  if (Number.isFinite(value) === false) return "null";
  if (Object.is(value, -0)) return "0";
  return String(value);
};

const applyToJson = (value: unknown, key: string): unknown => {
  if (value === null || (typeof value !== "object" && typeof value !== "bigint")) return value;
  if (typeof value !== "object") return value;
  if (!("toJSON" in value)) return value;
  const method = value.toJSON;
  if (typeof method !== "function") return value;
  return Reflect.apply(method, value, [key]);
};

const containsObject = (stack: ReadonlyArray<object>, value: object): boolean => {
  for (const entry of stack) if (entry === value) return true;
  return false;
};

const write = (value: unknown, stack: ReadonlyArray<object>): string | undefined => {
  if (value === null) return "null";
  if (typeof value === "string") return encodeString(value);
  if (typeof value === "number") return encodeNumber(value);
  if (typeof value === "boolean") return value ? "true" : "false";
  if (typeof value === "bigint") throw new TypeError("Do not know how to serialize a BigInt");
  if (typeof value !== "object") return undefined;
  if (containsObject(stack, value)) throw new TypeError("Converting circular structure to JSON");
  const next = [...stack, value];
  if (A.isArray(value)) {
    const parts: Array<string> = [];
    for (let index = 0; index < value.length; index++) {
      const prepared = applyToJson(Reflect.get(value, String(index)), String(index));
      parts.push(write(prepared, next) ?? "null");
    }
    return `[${A.join(parts, ",")}]`;
  }
  const parts: Array<string> = [];
  for (const key of Reflect.ownKeys(value)) {
    if (typeof key !== "string") continue;
    if (Reflect.getOwnPropertyDescriptor(value, key)?.enumerable !== true) continue;
    const prepared = applyToJson(Reflect.get(value, key), key);
    const encoded = write(prepared, next);
    if (encoded === undefined) continue;
    parts.push(`${encodeString(key)}:${encoded}`);
  }
  return `{${A.join(parts, ",")}}`;
};

/** Encounter-order comma splitting used by subscription create.
 * Empty, blank and repeated entries drop. Case is significant.
 *
 * **Example** (Trim and deduplicate a comma list)
 *
 * ```ts
 * import { normalizeCommaList } from "./SubscriptionList.model.js"
 * normalizeCommaList(" a, b,a, ,B ") // => ["a", "b", "B"]
 * ```
 *
 * @category utilities
 * @since 0.0.0
 */
export const normalizeCommaList = (value: string | undefined): Array<string> => {
  if (value === undefined || value.length === 0) return [];
  const present = A.filter(
    A.map(Str.split(value, ","), (entry) => Str.trim(entry)),
    (entry) => entry.length > 0
  );
  let seen = HashSet.empty<string>();
  const unique: Array<string> = [];
  for (const entry of present) {
    if (HashSet.has(seen, entry)) continue;
    seen = HashSet.add(seen, entry);
    unique.push(entry);
  }
  return unique;
};

/** Serialized list equality. Key order is part of the comparison, matching the renderer store.
 *
 * **Example** (Treat reordered keys as a different publication)
 *
 * ```ts
 * import { sameSubscriptionList } from "./SubscriptionList.model.js"
 * sameSubscriptionList({ current: [{ id: "a", title: "t" }], next: [{ title: "t", id: "a" }] }) // => false
 * ```
 *
 * @category utilities
 * @since 0.0.0
 */
export const sameSubscriptionList = ({
  current,
  next,
}: {
  readonly current: ReadonlyArray<unknown>;
  readonly next: ReadonlyArray<unknown>;
}): boolean => write(applyToJson(current, ""), []) === write(applyToJson(next, ""), []);

/** Case-sensitive platform and case-insensitive owner match for profile subscriptions.
 *
 * **Example** (Match an owner regardless of case)
 *
 * ```ts
 * import { matchesProfileSubscription } from "./SubscriptionList.model.js"
 * const rows = [{ sourceKind: "profile", platform: "instagram", profileOwner: "OwNeR" }]
 * matchesProfileSubscription({ subscriptions: rows, platform: "instagram", owner: "owner" }) // => true
 * ```
 *
 * @category utilities
 * @since 0.0.0
 */
export const matchesProfileSubscription = ({
  subscriptions,
  platform,
  owner,
}: {
  readonly subscriptions: ReadonlyArray<{
    readonly sourceKind?: string | undefined;
    readonly platform?: string | undefined;
    readonly profileOwner?: string | null | undefined;
  }>;
  readonly platform: string | undefined;
  readonly owner: string | undefined;
}): boolean => {
  if (platform === undefined || owner === undefined || platform.length === 0 || owner.length === 0) return false;
  const expected = Str.toLowerCase(owner);
  return A.some(subscriptions, (subscription) => {
    const profileOwner = subscription.profileOwner;
    return (
      subscription.sourceKind === "profile" &&
      subscription.platform === platform &&
      profileOwner !== undefined &&
      profileOwner !== null &&
      Str.toLowerCase(profileOwner) === expected
    );
  });
};

/** Drop a selected subscription id once that id is no longer in the list.
 * An empty selection stays empty.
 *
 * **Example** (Clear a vanished selection)
 *
 * ```ts
 * import { retainSelectedId } from "./SubscriptionList.model.js"
 * retainSelectedId({ selected: "gone", ids: ["kept"] }) // => null
 * ```
 *
 * @category utilities
 * @since 0.0.0
 */
export const retainSelectedId = ({
  selected,
  ids,
}: {
  readonly selected: string | null;
  readonly ids: ReadonlyArray<string>;
}): string | null => (selected !== null && A.contains(ids, selected) === false ? null : selected);
