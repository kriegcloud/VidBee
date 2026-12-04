import * as A from "effect/Array";
import * as HashSet from "effect/HashSet";
import * as S from "effect/Schema";
import * as Str from "effect/String";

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

const subscriptionJson = S.fromJsonString(S.Unknown);

/** Serialized list equality. One unknown-JSON encoding per side.
 * `Schema.fromJsonString(Schema.Unknown)` encodes with the engine `JSON.stringify`, which is the legacy store comparison.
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
}): boolean => {
  const left = S.encodeExit(subscriptionJson)(current);
  const right = S.encodeExit(subscriptionJson)(next);
  return left._tag === "Success" && right._tag === "Success" && left.value === right.value;
};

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
