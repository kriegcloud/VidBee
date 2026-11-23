import { $DesktopId } from "@vidbee/identity/packages";
import * as S from "effect/Schema";
import { DesktopLegacyMutation as CensusLegacyMutation } from "../../renderer/src/transport/census/Subscription.model.js";

// Typed wire declarations retain their frozen census targets. This module owns
// the broader main-only compatibility result, which is never part of the RPC union.
export * from "../../renderer/src/transport/census/Subscription.model.js";

const $I = $DesktopId.create("shared/subscriptions/Subscription.model");
const f = CensusLegacyMutation.fields;
// SQLite accepts bigint and binary bindings as well as the existing scalar cases.
// Immediate mutation results retain the original value before SQLite coercion.
// Exact keys distinguish omission from a present undefined; this is main-only.
const compatibilityField = <Field extends S.Constraint>(field: Field) =>
  S.Union([S.toType(field), S.BigInt, S.Uint8Array]).pipe(S.optionalKey, S.mutableKey);

/** Main-only immediate projection, including successful bigint and binary SQLite bindings.
 * Validate its type side and retain the exact original object. Existing legacy calls
 * acquire no new decoder; typed renderer replies continue using the narrow census DTO.
 *
 * **Example** (Accept a retained binary directory)
 * ```ts
 * import * as S from "effect/Schema"
 * import { DesktopLegacyMutation } from "./Subscription.model.js"
 * S.is(S.toType(DesktopLegacyMutation.fields.downloadDirectory))(new Uint8Array([97])) // => true
 * ```
 * @category schemas
 * @since 0.0.0
 */
export const DesktopLegacyMutation = S.Struct({
  id: compatibilityField(f.id),
  title: compatibilityField(f.title),
  sourceUrl: compatibilityField(f.sourceUrl),
  feedUrl: compatibilityField(f.feedUrl),
  platform: compatibilityField(f.platform),
  keywords: compatibilityField(f.keywords),
  tags: compatibilityField(f.tags),
  onlyDownloadLatest: compatibilityField(f.onlyDownloadLatest),
  autoDownload: compatibilityField(f.autoDownload),
  enabled: compatibilityField(f.enabled),
  coverUrl: compatibilityField(f.coverUrl),
  latestVideoTitle: compatibilityField(f.latestVideoTitle),
  latestVideoPublishedAt: compatibilityField(f.latestVideoPublishedAt),
  lastCheckedAt: compatibilityField(f.lastCheckedAt),
  lastSuccessAt: compatibilityField(f.lastSuccessAt),
  status: compatibilityField(f.status),
  lastError: compatibilityField(f.lastError),
  createdAt: compatibilityField(f.createdAt),
  updatedAt: compatibilityField(f.updatedAt),
  downloadDirectory: compatibilityField(f.downloadDirectory),
  namingTemplate: compatibilityField(f.namingTemplate),
  sourceKind: compatibilityField(f.sourceKind),
  profileOwner: compatibilityField(f.profileOwner),
  categories: compatibilityField(f.categories),
  checkIntervalMs: compatibilityField(f.checkIntervalMs),
  nextCheckAt: compatibilityField(f.nextCheckAt),
  downloadType: compatibilityField(f.downloadType),
  downloadQuality: compatibilityField(f.downloadQuality),
  downloadContainer: compatibilityField(f.downloadContainer),
  items: f.items,
}).pipe(
  $I.annoteSchema("DesktopLegacyMutation", {
    description:
      "Main-only projection preserving successful scalar, bigint and binary mutation values without cloning.",
  })
);
/** Broad immediate main result; never a typed renderer RPC result.
 * @category type-level
 * @since 0.0.0
 */
export type DesktopLegacyMutation = typeof DesktopLegacyMutation.Type;

/** Checks populated main-only projections on their type side without cloning, decoding wire fields or rereading storage.
 *
 * **Example** (Reject a missing projection)
 * ```ts
 * import { isDesktopLegacyMutation } from "./Subscription.model.js"
 * isDesktopLegacyMutation(undefined) // => false
 * ```
 * @category guards
 * @since 0.0.0
 */
export const isDesktopLegacyMutation = S.is(S.toType(DesktopLegacyMutation));
