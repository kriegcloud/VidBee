import { $DesktopId } from "@vidbee/identity/packages";
import * as S from "effect/Schema";
import { DesktopLegacyMutation as CensusLegacyMutation } from "../../renderer/src/transport/census/Subscription.model.js";

// Typed wire declarations retain their frozen census targets. This module owns
// the broader main-only compatibility result, which is never part of the RPC union.
export * from "../../renderer/src/transport/census/Subscription.model.js";

const $I = $DesktopId.create("shared/subscriptions/Subscription.model");
const f = CensusLegacyMutation.fields;
// Create/update spread or `??`-merge these caller values into the immediate result without
// validating them; persistence either coerces through truthiness or binds them directly, so
// a successful write admits whatever the caller supplied.
const ReceivedValue = S.Unknown.pipe(
  $I.annoteSchema("ReceivedValue", { description: "Caller value retained unvalidated by legacy create/update." })
);
// sanitizeList builds a fresh array from each caller element's own trim() result.
const TrimmedList = S.Array(S.Unknown).pipe(
  S.mutable,
  $I.annoteSchema("TrimmedList", { description: "Fresh list of caller elements' trim() results." })
);
// Exact keys keep omission distinct from a present undefined.
const key = <Value extends S.Constraint>(value: Value) => S.mutableKey(S.optionalKey(value));

/** Main-only immediate projection admitting every caller value the existing create/update retain.
 * Producer-built fields (id, updatedAt, categories, items) keep the inherited mutation types.
 * Validate its type side and retain the exact original object. Existing legacy calls
 * acquire no new decoder; typed renderer replies continue using the narrow census DTO.
 *
 * **Example** (Accept a retained caller directory)
 * ```ts
 * import * as S from "effect/Schema"
 * import { DesktopLegacyMutation } from "./Subscription.model.js"
 * S.is(S.toType(DesktopLegacyMutation.fields.downloadDirectory))(new Uint16Array([97])) // => true
 * ```
 * @category schemas
 * @since 0.0.0
 */
export const DesktopLegacyMutation = S.Struct({
  id: f.id,
  title: key(ReceivedValue),
  sourceUrl: key(ReceivedValue),
  feedUrl: key(ReceivedValue),
  platform: key(ReceivedValue),
  keywords: key(TrimmedList),
  tags: key(TrimmedList),
  onlyDownloadLatest: key(ReceivedValue),
  autoDownload: key(ReceivedValue),
  enabled: key(ReceivedValue),
  coverUrl: key(ReceivedValue),
  latestVideoTitle: key(ReceivedValue),
  latestVideoPublishedAt: key(ReceivedValue),
  lastCheckedAt: key(ReceivedValue),
  lastSuccessAt: key(ReceivedValue),
  status: key(ReceivedValue),
  lastError: key(ReceivedValue),
  createdAt: key(ReceivedValue),
  updatedAt: f.updatedAt,
  downloadDirectory: key(ReceivedValue),
  namingTemplate: key(ReceivedValue),
  sourceKind: key(ReceivedValue),
  profileOwner: key(ReceivedValue),
  categories: f.categories,
  checkIntervalMs: key(ReceivedValue),
  nextCheckAt: key(ReceivedValue),
  downloadType: key(ReceivedValue),
  downloadQuality: key(ReceivedValue),
  downloadContainer: key(ReceivedValue),
  items: f.items,
}).pipe(
  $I.annoteSchema("DesktopLegacyMutation", {
    description:
      "Main-only projection preserving every caller value the existing create/update retain, without cloning.",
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
