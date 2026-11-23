import { InstagramProfileCategory } from "@vidbee/downloader-core/Profile.model";
import { ProfileCheckResult } from "@vidbee/subscriptions-core/Subscription.model";
import { dual } from "effect/Function";
import * as S from "effect/Schema";
import * as Str from "effect/String";
import type { ProfileCategoryError } from "@vidbee/subscriptions-core/Subscription.model";

/**
 * One Instagram category summary returned by the injected inspector.
 *
 * **Example** (Reject a non-object category summary)
 *
 * ```ts
 * import * as S from "effect/Schema"
 * import { InstagramCategorySummary } from "./SubscriptionProfile.model.js"
 * S.is(InstagramCategorySummary)(Symbol.for("category")) // => false
 * ```
 *
 * @category schemas
 * @since 0.0.0
 */
export const InstagramCategorySummary = S.Struct({
  assetCount: S.Finite.pipe(S.optional, S.mutableKey),
  category: InstagramProfileCategory.pipe(S.mutableKey),
  errorCode: S.String.pipe(S.optional, S.mutableKey),
  items: S.Array(
    S.Struct({
      assetCount: S.Finite.pipe(S.optional, S.mutableKey),
      id: S.String.pipe(S.mutableKey),
      sourceVersion: S.String.pipe(S.optional, S.mutableKey),
      title: S.String.pipe(S.optional, S.mutableKey),
      url: S.String.pipe(S.mutableKey),
    })
  ).pipe(S.mutable, S.optional, S.mutableKey),
  retryAfter: S.Finite.pipe(S.optional, S.mutableKey),
});
/** One inspected Instagram category.
 * @category type-level
 * @since 0.0.0
 */
export type InstagramCategorySummary = typeof InstagramCategorySummary.Type;

/**
 * Instagram inspection consumed by profile admission. It has no abort signal.
 *
 * **Example** (Reject a non-object inspection)
 *
 * ```ts
 * import * as S from "effect/Schema"
 * import { InstagramInspection } from "./SubscriptionProfile.model.js"
 * S.is(InstagramInspection)(null) // => false
 * ```
 *
 * @category schemas
 * @since 0.0.0
 */
export const InstagramInspection = S.Struct({
  categories: S.Array(InstagramCategorySummary).pipe(S.mutable, S.mutableKey),
  profile: S.Struct({
    avatarUrl: S.String.pipe(S.optional, S.mutableKey),
    displayName: S.String.pipe(S.optional, S.mutableKey),
    username: S.String.pipe(S.mutableKey),
  }).pipe(S.mutableKey),
});
/** Inspector result for one Instagram profile.
 * @category type-level
 * @since 0.0.0
 */
export type InstagramInspection = typeof InstagramInspection.Type;

/**
 * One saved social category after mapAndWait.
 *
 * **Example** (Reject a non-object mapped category)
 *
 * ```ts
 * import * as S from "effect/Schema"
 * import { MappedProfileCategory } from "./SubscriptionProfile.model.js"
 * S.is(MappedProfileCategory)(undefined) // => false
 * ```
 *
 * @category schemas
 * @since 0.0.0
 */
export const MappedProfileCategory = S.Struct({
  error: S.String.pipe(S.optional, S.mutableKey),
  items: S.Array(
    S.Struct({
      id: S.String.pipe(S.mutableKey),
      publishedAt: S.Finite.pipe(S.optional, S.mutableKey),
      thumbnail: S.String.pipe(S.optional, S.mutableKey),
      title: S.String.pipe(S.optional, S.mutableKey),
      url: S.String.pipe(S.mutableKey),
    })
  ).pipe(S.mutable, S.mutableKey),
  state: S.String.pipe(S.mutableKey),
});
/** Items and terminal state for one mapped category.
 * @category type-level
 * @since 0.0.0
 */
export type MappedProfileCategory = typeof MappedProfileCategory.Type;

/**
 * Social profile map keyed by the mapper category.
 *
 * **Example** (Reject a non-object mapped profile)
 *
 * ```ts
 * import * as S from "effect/Schema"
 * import { MappedProfile } from "./SubscriptionProfile.model.js"
 * S.is(MappedProfile)(0) // => false
 * ```
 *
 * @category schemas
 * @since 0.0.0
 */
export const MappedProfile = S.Struct({
  categories: S.Record(S.String, S.UndefinedOr(MappedProfileCategory).pipe(S.mutableKey)).pipe(S.mutableKey),
});
/** Mapper result for one social profile.
 * @category type-level
 * @since 0.0.0
 */
export type MappedProfile = typeof MappedProfile.Type;

/** Classify a mapper error string the same way the desktop fetcher does.
 *
 * **Example** (Recognize a rate-limit prefix)
 *
 * ```ts
 * import { classifyProfileMapError } from "./SubscriptionProfile.model.js"
 * classifyProfileMapError("RateLimited: slow down") // => "rate-limited"
 * ```
 *
 * @category utilities
 * @since 0.0.0
 */
export const classifyProfileMapError = (error: string | undefined): ProfileCategoryError =>
  error !== undefined && Str.startsWith("RateLimited")(error)
    ? "rate-limited"
    : error !== undefined && Str.includes("AuthRequired")(error)
      ? "auth-required"
      : "error";

/** Map a subscription category onto the social mapper key.
 *
 * **Example** (Translate the X media category)
 *
 * ```ts
 * import { mapperCategory } from "./SubscriptionProfile.model.js"
 * mapperCategory("x", "posts-with-media") // => "tweets"
 * ```
 *
 * @category utilities
 * @since 0.0.0
 */
export const mapperCategory: {
  (platform: string, category: string): string;
  (category: string): (platform: string) => string;
} = dual(2, (platform: string, category: string): string =>
  platform === "x" && category === "posts-with-media" ? "tweets" : category
);

/** Fresh abort handle for one social profile check.
 *
 * **Example** (Abort a profile check)
 *
 * ```ts
 * import { openProfileAbort } from "./SubscriptionProfile.model.js"
 * const handle = openProfileAbort()
 * handle.abort()
 * handle.signal.aborted // => true
 * ```
 *
 * @category utilities
 * @since 0.0.0
 */
export const openProfileAbort = () => {
  const controller = new AbortController();
  return { abort: () => controller.abort(), signal: controller.signal };
};

export { ProfileCheckResult };
