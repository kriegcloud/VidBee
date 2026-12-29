import { $DesktopId } from "@vidbee/identity/packages";
import { LiteralKit } from "@vidbee/schema/LiteralKit";
import * as S from "effect/Schema";

const $I = $DesktopId.create("shared/PartySources.model");
const Key = S.String.check(S.isNonEmpty(), S.isMaxLength(2048)).pipe(
  $I.annoteSchema("Key", { description: "A nonempty source identifier, path or URL with a bounded length." })
);
const Count = S.Finite.check(S.isInt(), S.isGreaterThanOrEqualTo(0)).pipe(
  $I.annoteSchema("Count", { description: "A nonnegative item count, timestamp or revision." })
);

/**
 * Normalized site, account and URL recorded independently of the directory's party claims.
 *
 * **Example** (Read an account locator from saved provenance)
 *
 * ```ts
 * import * as Effect from "effect/Effect"
 * import * as S from "effect/Schema"
 * import { SourceProfile } from "./PartySources.model.js"
 *
 * export const accountKey = Effect.gen(function* () {
 *   const profile = yield* S.decodeEffect(SourceProfile)({ site: "x", account: "quartz_demo", url: "https://x.com/quartz_demo" })
 *   return profile.site + ":" + profile.account
 * })
 * ```
 *
 * @category schemas
 * @since 0.0.0
 */
export const SourceProfile = S.Struct({ site: Key, account: Key, url: Key }).pipe(
  $I.annoteSchema("SourceProfile", {
    description: "A normalized social account locator independent of party ownership.",
  })
);
/**
 * Decoded locator for an observed social account. See {@link SourceProfile} for the codec and example.
 *
 * @category models
 * @since 0.0.0
 */
export type SourceProfile = typeof SourceProfile.Type;

/**
 * The source that a post names for its media, such as the RedGIFs page behind a Reddit link. `site` and `post` identify
 * a supported publication. Every field that the post does not name is null.
 *
 * **Example** (Name the clip behind a link)
 *
 * ```ts
 * import type { SourceLink } from "./PartySources.model.js"
 * export const clip: SourceLink = {
 *   site: "redgifs", post: "quietdemo", url: "https://www.redgifs.com/watch/quietdemo", author: "river"
 * }
 * ```
 *
 * @category schemas
 * @since 0.0.0
 */
export const SourceLink = S.Struct({
  site: S.NullOr(Key),
  post: S.NullOr(Key),
  url: S.NullOr(Key),
  author: S.NullOr(Key),
}).pipe(
  $I.annoteSchema("SourceLink", { description: "The external source and author that a post names for its media." })
);
/**
 * Decoded external source of a post. See {@link SourceLink} for the codec and example.
 *
 * @category models
 * @since 0.0.0
 */
export type SourceLink = typeof SourceLink.Type;

// Listings are scoped by site and account. Post keys are scoped by site,
// with a route discriminator where the site's identifier namespaces differ.
/**
 * One publication observed in an account listing. Post IDs are scoped to a site and the visible author may differ from the listing account.
 *
 * **Example** (Keep the author separate from the listing account)
 *
 * ```ts
 * import * as Effect from "effect/Effect"
 * import * as S from "effect/Schema"
 * import { SourcePost } from "./PartySources.model.js"
 *
 * export const needsAttributionReview = Effect.gen(function* () {
 *   const post = yield* S.decodeEffect(SourcePost)({
 *     profile: { site: "x", account: "quartz_demo", url: "https://x.com/quartz_demo" },
 *     listing: "media",
 *     post: "17",
 *     url: "https://x.com/opal_demo/status/17",
 *     expected: null,
 *     author: "opal_demo",
 *   })
 *   return post.author !== undefined && post.author !== post.profile.account
 * })
 * ```
 *
 * @category schemas
 * @since 0.0.0
 */
export const SourcePost = S.Struct({
  profile: SourceProfile,
  listing: Key,
  post: Key,
  url: Key,
  expected: S.NullOr(Count),
  media: S.optionalKey(LiteralKit(["image", "video", "mixed", "unknown"])),
  author: S.optionalKey(Key),
  publishedAt: S.optionalKey(S.Finite),
  // Present only when the listing names every current member. A count alone
  // cannot tell a replaced member from the one that replaced it.
  members: Key.pipe(S.Array, S.optionalKey),
  link: S.optionalKey(SourceLink),
}).pipe(
  $I.annoteSchema("SourcePost", {
    description:
      "A listing occurrence with a site-scoped post key, optional author evidence and the current member keys when the listing names all of them.",
  })
);
/**
 * Decoded publication occurrence and its listing and author evidence. See {@link SourcePost} for the codec and example.
 *
 * @category models
 * @since 0.0.0
 */
export type SourcePost = typeof SourcePost.Type;

/**
 * A completed task's saved path with the evidence that connects it to a listing and post. The optional member key identifies a file within the post.
 *
 * **Example** (Record a saved member with enqueue-time provenance)
 *
 * ```ts
 * import * as Effect from "effect/Effect"
 * import * as S from "effect/Schema"
 * import { SourceFile } from "./PartySources.model.js"
 *
 * export const attribution = Effect.gen(function* () {
 *   const file = yield* S.decodeEffect(SourceFile)({
 *     profile: { site: "x", account: "quartz_demo", url: "https://x.com/quartz_demo" },
 *     listing: "media",
 *     post: "17",
 *     path: "/library/demo/quartz-17.jpg",
 *     reason: "source-context:task-output",
 *     uncertain: false,
 *     taskId: "task-17",
 *     member: "image-1",
 *     savedAt: 1_700_000_000_000,
 *   })
 *   return { path: file.path, reason: file.reason, review: file.uncertain }
 * })
 * ```
 *
 * @category schemas
 * @since 0.0.0
 */
export const SourceFile = S.Struct({
  profile: SourceProfile,
  listing: Key,
  post: Key,
  path: Key,
  reason: Key,
  uncertain: S.Boolean,
  taskId: Key,
  member: S.optionalKey(Key),
  savedAt: S.Finite,
}).pipe(
  $I.annoteSchema("SourceFile", { description: "A task observation for one saved path and its attribution evidence." })
);
/**
 * Decoded observation of a saved file and its attribution evidence. See {@link SourceFile} for the codec and example.
 *
 * @category models
 * @since 0.0.0
 */
export type SourceFile = typeof SourceFile.Type;

/**
 * Identifies the part of the inventory that failed and supplies a diagnostic reference for that gap. An issue that
 * names an account is a gap of that account. The listing names the saved list that stopped before its end.
 *
 * **Example** (Report a capture manifest that could not be read)
 *
 * ```ts
 * import * as Effect from "effect/Effect"
 * import * as S from "effect/Schema"
 * import { SourceIssue } from "./PartySources.model.js"
 *
 * export const warning = Effect.gen(function* () {
 *   const issue = yield* S.decodeEffect(SourceIssue)({ kind: "manifest", reference: "task-17" })
 *   return "Could not read the " + issue.kind + " for " + (issue.account?.account ?? issue.reference)
 * })
 * ```
 *
 * @category schemas
 * @since 0.0.0
 */
export const SourceIssue = S.Struct({
  kind: S.Literals(["inventory", "manifest", "output", "callback", "coverage"]),
  reference: Key,
  account: S.optionalKey(SourceProfile),
  listing: S.optionalKey(Key),
}).pipe(
  $I.annoteSchema("SourceIssue", {
    description:
      "The failed part of a local inventory, its diagnostic reference and the account it belongs to, if known.",
  })
);
/**
 * Decoded diagnostic identifying an inventory gap. See {@link SourceIssue} for the codec and example.
 *
 * @category models
 * @since 0.0.0
 */
export type SourceIssue = typeof SourceIssue.Type;

/**
 * Offline inventory of observed profiles, posts and files. The partial flag identifies incomplete coverage, and issues can explain specific gaps.
 *
 * **Example** (Preserve a known account when one manifest is unavailable)
 *
 * ```ts
 * import * as Effect from "effect/Effect"
 * import * as S from "effect/Schema"
 * import { SourceScan } from "./PartySources.model.js"
 *
 * export const inventory = Effect.gen(function* () {
 *   const scan = yield* S.decodeEffect(SourceScan)({
 *     profiles: [{ site: "x", account: "quartz_demo", url: "https://x.com/quartz_demo" }],
 *     posts: [],
 *     files: [],
 *     partial: true,
 *     issues: [{ kind: "manifest", reference: "task-17" }],
 *   })
 *   return { accounts: scan.profiles, coverageIncomplete: scan.partial }
 * })
 * ```
 *
 * @category schemas
 * @since 0.0.0
 */
export const SourceScan = S.Struct({
  profiles: S.Array(SourceProfile),
  posts: S.Array(SourcePost),
  files: S.Array(SourceFile),
  partial: S.Boolean,
  issues: SourceIssue.pipe(S.Array, S.optionalKey),
}).pipe(
  $I.annoteSchema("SourceScan", {
    description: "Collected offline observations with explicit gaps in source coverage.",
  })
);
/**
 * Decoded inventory snapshot and optional diagnostics. See {@link SourceScan} for the codec and example.
 *
 * @category models
 * @since 0.0.0
 */
export type SourceScan = typeof SourceScan.Type;

/**
 * Versioned provenance stored with a queued download so later scans can recover its original account, listing and optional post or member.
 *
 * **Example** (Serialize the provenance for a queued download)
 *
 * ```ts
 * import * as Effect from "effect/Effect"
 * import * as S from "effect/Schema"
 * import { SourceContext } from "./PartySources.model.js"
 *
 * export const taskMetadata = Effect.gen(function* () {
 *   const context = yield* S.decodeEffect(SourceContext)({
 *     version: 1,
 *     site: "x",
 *     account: "quartz_demo",
 *     listing: "media",
 *     post: "17",
 *     member: "image-1",
 *   })
 *   return { sourceContext: yield* S.encodeEffect(SourceContext)(context) }
 * })
 * ```
 *
 * @category schemas
 * @since 0.0.0
 */
export const SourceContext = S.Struct({
  version: S.Literal(1),
  site: Key,
  account: Key,
  listing: S.optionalKey(Key),
  post: S.optionalKey(Key),
  member: S.optionalKey(Key),
}).pipe(
  $I.annoteSchema("SourceContext", {
    description: "Versioned provenance recorded at enqueue time, independent of subsequent party links.",
  })
);
/**
 * Decoded enqueue-time provenance attached to a download task. See {@link SourceContext} for the codec and example.
 *
 * @category models
 * @since 0.0.0
 */
export type SourceContext = typeof SourceContext.Type;

/**
 * Decodes the browser capture's JSON manifest for exactly one image file, one post and zero videos.
 *
 * **Example** (Read the single captured image path)
 *
 * ```ts
 * import * as Effect from "effect/Effect"
 * import * as S from "effect/Schema"
 * import { BrowserManifestJson } from "./PartySources.model.js"
 *
 * export const imagePath = Effect.gen(function* () {
 *   const manifest = yield* S.decodeEffect(BrowserManifestJson)(
 *     '{"files":["/library/demo/capture-17.jpg"],"posts":1,"images":1,"videos":0}',
 *   )
 *   return manifest.files[0]
 * })
 * ```
 *
 * @category schemas
 * @since 0.0.0
 */
export const BrowserManifestJson = S.fromJsonString(
  S.Struct({ files: S.Tuple([Key]), posts: S.Literal(1), images: S.Literal(1), videos: S.Literal(0) })
).pipe(
  $I.annoteSchema("BrowserManifestJson", {
    description: "A single-image capture result decoded from the browser task manifest.",
  })
);
/**
 * Decoded single-image browser capture manifest. See {@link BrowserManifestJson} for the codec and example.
 *
 * @category models
 * @since 0.0.0
 */
export type BrowserManifestJson = typeof BrowserManifestJson.Type;
/**
 * An asset from a read-only social manifest. Its path may be null when the manifest has an ID without a local file path.
 *
 * **Example** (Distinguish a manifest-only asset from a known local path)
 *
 * ```ts
 * import * as Effect from "effect/Effect"
 * import * as S from "effect/Schema"
 * import { ManifestRow } from "./PartySources.model.js"
 *
 * export const localCandidate = Effect.gen(function* () {
 *   const asset = yield* S.decodeEffect(ManifestRow)({ id: "media-17", path: null })
 *   return asset.path === null ? null : { id: asset.id, path: asset.path }
 * })
 * ```
 *
 * @category schemas
 * @since 0.0.0
 */
export const ManifestRow = S.Struct({ id: Key, path: S.NullOr(Key) }).pipe(
  $I.annoteSchema("ManifestRow", {
    description: "An asset identifier and its optional path from a read-only social manifest.",
  })
);
/**
 * Decoded asset row with a nullable local path. See {@link ManifestRow} for the codec and example.
 *
 * @category models
 * @since 0.0.0
 */
export type ManifestRow = typeof ManifestRow.Type;
