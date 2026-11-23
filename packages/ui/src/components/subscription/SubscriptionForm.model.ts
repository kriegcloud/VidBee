import { isProfilePlatform, type ProfilePlatform } from "@vidbee/subscriptions-core/types"
import * as A from "effect/Array"
import * as Predicate from "effect/Predicate"

/**
 * Select value for the subscription form's default check interval.
 *
 * **Example** (Read the default interval choice)
 *
 * ```ts
 * import { strictEqual } from "node:assert"
 * import { CHECK_INTERVAL_DEFAULT } from "./SubscriptionForm.model.ts"
 *
 * strictEqual(CHECK_INTERVAL_DEFAULT, "default")
 * ```
 *
 * @category models
 * @since 0.0.0
 */
export const CHECK_INTERVAL_DEFAULT = "default"

/**
 * Profile account read from a host resolve result.
 *
 * **Example** (Name the detected platform)
 *
 * ```ts
 * import { strictEqual } from "node:assert"
 * import { detectProfile } from "./SubscriptionForm.model.ts"
 *
 * const detected = detectProfile({
 *   sourceKind: "profile",
 *   platform: "instagram",
 *   profileOwner: "ada",
 *   availableCategories: ["stories", "posts"],
 * })
 * strictEqual(detected?.platform, "instagram")
 * ```
 *
 * @category models
 * @since 0.0.0
 */
export interface DetectedProfile {
  readonly platform: ProfilePlatform
  readonly owner: string
  readonly availableCategories: Array<string>
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null

const isProfilePlatformValue = (value: unknown): value is ProfilePlatform =>
  Predicate.isString(value) && isProfilePlatform(value)

const stringEntries = (entries: unknown): Array<string> => {
  if (A.isArray(entries) === false) {
    return []
  }
  const picked: Array<string> = []
  for (const entry of entries) {
    if (Predicate.isString(entry)) {
      picked.push(entry)
    }
  }
  return picked
}

/**
 * Narrows a host resolve result to a profile account.
 *
 * **Details**
 *
 * A null or non-object returns before any property read. A record reads `sourceKind` first and
 * stops when it is not a profile. A profile then reads `platform` for the string check,
 * `platform` again for the catalog check, and `availableCategories` for the array check.
 * The returned account reads `platform`, then `profileOwner` twice when it is a string,
 * then `availableCategories` for the string filter.
 *
 * **Example** (Keep only string categories)
 *
 * ```ts
 * import { deepStrictEqual } from "node:assert"
 * import { detectProfile } from "./SubscriptionForm.model.ts"
 *
 * deepStrictEqual(
 *   detectProfile({
 *     sourceKind: "profile",
 *     platform: "instagram",
 *     profileOwner: "ada",
 *     availableCategories: ["stories", 1, "posts"],
 *   })?.availableCategories,
 *   ["stories", "posts"],
 * )
 * ```
 *
 * @category constructors
 * @since 0.0.0
 */
export const detectProfile = (resolved: unknown): DetectedProfile | null => {
  if (isRecord(resolved) === false) {
    return null
  }
  if (resolved.sourceKind !== "profile") {
    return null
  }
  if (Predicate.isString(resolved.platform) === false) {
    return null
  }
  if (isProfilePlatformValue(resolved.platform) === false) {
    return null
  }
  if (A.isArray(resolved.availableCategories) === false) {
    return null
  }
  const platform = resolved.platform
  if (isProfilePlatformValue(platform) === false) {
    return null
  }
  return {
    platform,
    owner: Predicate.isString(resolved.profileOwner) ? resolved.profileOwner : "",
    availableCategories: stringEntries(resolved.availableCategories),
  }
}

/**
 * Reports whether a stored check interval is shown and cleared as a custom value.
 *
 * **Details**
 *
 * This is the truthiness of `subscription?.checkIntervalMs`. Falsy values, including
 * `0`, `-0`, `NaN`, `null`, `false`, and `""`, stay on the default choice.
 *
 * **Example** (Reject a stored false interval)
 *
 * ```ts
 * import { strictEqual } from "node:assert"
 * import { checkIntervalIsCustom } from "./SubscriptionForm.model.ts"
 *
 * strictEqual(checkIntervalIsCustom(false), false)
 * ```
 *
 * @category predicates
 * @since 0.0.0
 */
export const checkIntervalIsCustom = (checkIntervalMs: unknown): boolean => {
  const custom = Boolean(checkIntervalMs)
  return custom
}

/**
 * Chooses the interval select value for a stored check interval.
 *
 * **Details**
 *
 * A custom interval becomes its string form. Every falsy interval, including `0`, `-0`,
 * `NaN`, `null`, `false`, and `""`, chooses the default.
 *
 * **Example** (Show the default for an empty interval)
 *
 * ```ts
 * import { strictEqual } from "node:assert"
 * import { checkIntervalChoice } from "./SubscriptionForm.model.ts"
 *
 * strictEqual(checkIntervalChoice(""), "default")
 * ```
 *
 * @category constructors
 * @since 0.0.0
 */
export const checkIntervalChoice = (checkIntervalMs: unknown): string =>
  checkIntervalIsCustom(checkIntervalMs) ? String(checkIntervalMs) : CHECK_INTERVAL_DEFAULT

/**
 * Reports whether a detect-timer ref currently holds a running timer.
 *
 * **Details**
 *
 * The form clock's first id is a positive number. A browser id is a positive integer and
 * Node returns a Timeout object. The guard follows truthiness, so `0`, `-0`, `NaN`,
 * `null`, `false`, and `""` do not clear a timer.
 *
 * **Example** (Ignore a zero timer id)
 *
 * ```ts
 * import { strictEqual } from "node:assert"
 * import { hasDetectTimer } from "./SubscriptionForm.model.ts"
 *
 * strictEqual(hasDetectTimer(0), false)
 * ```
 *
 * @category predicates
 * @since 0.0.0
 */
export const hasDetectTimer = (timer: unknown): boolean => {
  const running = Boolean(timer)
  return running
}
