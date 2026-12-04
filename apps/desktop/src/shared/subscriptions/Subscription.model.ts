import { $DesktopId } from "@vidbee/identity/packages";
import * as S from "effect/Schema";
import * as Getter from "effect/SchemaGetter";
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

const DesktopLegacyItemType = S.Struct({
  id: S.String.pipe(S.mutableKey),
  url: S.String.pipe(S.mutableKey),
  title: S.String.pipe(S.mutableKey),
  publishedAt: S.Finite.pipe(S.mutableKey),
  addedToQueue: S.Boolean.pipe(S.mutableKey),
  thumbnail: key(S.Unknown),
  downloadId: key(S.Unknown),
}).pipe(
  $I.annoteSchema("DesktopLegacyItemType", {
    description: "Type side of a broad feed item. Present null thumbnail and downloadId stay present.",
  })
);
const DesktopLegacyItemEncoded = S.Struct({
  encodedItem: S.Literal("desktop-legacy-item").pipe(S.mutableKey),
}).pipe(
  $I.annoteSchema("DesktopLegacyItemEncoded", {
    description: "Encoded side used only so a runtime projection is not a successful decode.",
  })
);
/** Feed item on the broad main result. `thumbnail` and `downloadId` keep a present null.
 *
 * **Example** (Admit a null thumbnail)
 *
 * ```ts
 * import * as S from "effect/Schema"
 * import { DesktopLegacyItem } from "./Subscription.model.js"
 * S.is(S.toType(DesktopLegacyItem))({
 *   id: "item",
 *   url: "https://example.invalid/item",
 *   title: "Item",
 *   publishedAt: 1,
 *   addedToQueue: false,
 *   thumbnail: null,
 *   downloadId: null,
 * }) // => true
 * ```
 *
 * @category schemas
 * @since 0.0.0
 */
export const DesktopLegacyItem = DesktopLegacyItemEncoded.pipe(
  S.decodeTo(DesktopLegacyItemType, {
    decode: Getter.transform(() => ({
      id: "",
      url: "",
      title: "",
      publishedAt: 0,
      addedToQueue: false,
    })),
    encode: Getter.transform(() => ({ encodedItem: "desktop-legacy-item" as const })),
  }),
  $I.annoteSchema("DesktopLegacyItem", {
    description:
      "Broad feed item. Present null thumbnail and downloadId stay present. The encoded side is not the runtime object.",
  })
);
/** Broad feed item carried by {@link DesktopLegacyMutation}.
 * @category type-level
 * @since 0.0.0
 */
export type DesktopLegacyItem = typeof DesktopLegacyItem.Type;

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
  items: S.Array(DesktopLegacyItem).pipe(S.mutable, S.mutableKey),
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
