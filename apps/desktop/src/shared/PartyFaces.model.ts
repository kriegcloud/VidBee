import { $DesktopId } from "@vidbee/identity/packages";
import { LiteralKit } from "@vidbee/schema/LiteralKit";
import * as S from "effect/Schema";

const $I = $DesktopId.create("shared/PartyFaces.model");
const id = S.NonEmptyString.check(S.isMaxLength(160)).pipe(
  $I.annoteSchema("id", { description: "A local face, item or party identifier." })
);
const count = S.Int.check(S.isGreaterThanOrEqualTo(0)).pipe(
  $I.annoteSchema("count", { description: "A nonnegative count, offset or revision." })
);
const kind = LiteralKit(["image", "video"]).pipe(
  $I.annoteSchema("kind", { description: "A supported visual media type." })
);
// Unassigned includes suggestions, because a suggestion is not an assignment. Groups holds unnamed faces only.
const queue = LiteralKit(["unassigned", "groups", "suggestions", "ignored", "confirmed", "references"]).pipe(
  $I.annoteSchema("queue", {
    description: "A review queue. It replaces unnamedOnly, and a party narrows all but unassigned and groups.",
  })
);
const seconds = S.Finite.check(S.isGreaterThanOrEqualTo(0)).pipe(
  $I.annoteSchema("seconds", { description: "A playback position in seconds." })
);

/**
 * Desktop-only review commands. The renderer cannot submit paths or embeddings.
 *
 * **Example** (Request unnamed observations)
 *
 * ```ts
 * import { FaceCommand } from "./PartyFaces.model.js"
 * import * as S from "effect/Schema"
 * export const request = S.decodeEffect(FaceCommand)({ action: "list", unnamedOnly: true })
 * ```
 *
 * @category models
 * @since 0.0.0
 */
export const FaceCommand = S.Struct({
  action: LiteralKit([
    "list",
    "enable",
    "disable",
    "pause",
    "resume",
    "scan",
    "deep",
    "delete",
    "assign",
    "approve",
    "confirm",
    "reject",
    "correct",
    "ignore",
    "restore",
  ]),
  partyId: S.optionalKey(id),
  itemId: S.optionalKey(id),
  ids: S.optionalKey(S.Array(id).check(S.isMaxLength(500))),
  revision: S.optionalKey(count),
  unnamedOnly: S.optionalKey(S.Boolean),
  queue: S.optionalKey(queue),
  offset: S.optionalKey(count),
  limit: S.optionalKey(S.Int.check(S.isBetween({ minimum: 1, maximum: 500 }))),
  decision: S.optionalKey(LiteralKit(["keep", "review"])),
  confirmed: S.optionalKey(S.Boolean),
}).pipe($I.annoteSchema("FaceCommand", { description: "A desktop face review, query or scan control." }));
/**
 * Decoded data for {@link FaceCommand}.
 *
 * @category models
 * @since 0.0.0
 */
export type FaceCommand = typeof FaceCommand.Type;

/**
 * A single observation for the review screen.
 *
 * **Example** (Check a review row received over RPC)
 *
 * ```ts
 * import { FaceRow } from "./PartyFaces.model.js"
 * import * as S from "effect/Schema"
 * export const isObservation = S.is(FaceRow)
 * ```
 *
 * @category models
 * @since 0.0.0
 */
export const FaceRow = S.Struct({
  id,
  itemId: id,
  groupId: id,
  partyId: S.NullOr(id),
  kind,
  seconds,
  score: S.Finite,
  crop: S.String,
  reference: S.Boolean,
  confirmed: S.Boolean,
  suggested: S.Boolean,
}).pipe($I.annoteSchema("FaceRow", { description: "One reviewable observation without its embedding." }));
/**
 * Decoded data for {@link FaceRow}.
 *
 * @category models
 * @since 0.0.0
 */
export type FaceRow = typeof FaceRow.Type;

/**
 * A page of observations plus durable queue counts. Both totals cover every match of the filter, not just this page.
 *
 * **Example** (Read progress from a decoded page)
 *
 * ```ts
 * import { FacePage } from "./PartyFaces.model.js"
 * import * as S from "effect/Schema"
 * export const backlog = (input: unknown) => S.is(FacePage)(input) ? input.pending : undefined
 * ```
 *
 * @category models
 * @since 0.0.0
 */
export const FacePage = S.Struct({
  enabled: S.Boolean,
  paused: S.Boolean,
  pending: count,
  completed: count,
  failed: count,
  total: count,
  totalFiles: count,
  rows: S.Array(FaceRow),
  revision: count,
  error: S.NullOr(S.String),
}).pipe($I.annoteSchema("FacePage", { description: "A page of face observations and index progress." }));
/**
 * Decoded data for {@link FacePage}.
 *
 * @category models
 * @since 0.0.0
 */
export type FacePage = typeof FacePage.Type;

/**
 * Resolve a reviewed crop to a current local file.
 *
 * **Example** (Request the source for a selected observation)
 *
 * ```ts
 * import { FaceLookup } from "./PartyFaces.model.js"
 * import * as S from "effect/Schema"
 * export const request = S.decodeEffect(FaceLookup)({ id: "visit-1" })
 * ```
 *
 * @category models
 * @since 0.0.0
 */
export const FaceLookup = S.Struct({ id }).pipe(
  $I.annoteSchema("FaceLookup", { description: "The observation whose original media should open." })
);
/**
 * Decoded data for {@link FaceLookup}.
 *
 * @category models
 * @since 0.0.0
 */
export type FaceLookup = typeof FaceLookup.Type;

/**
 * The playback position is a detection, not an inferred interval.
 *
 * **Example** (Resolve the instant to seek)
 *
 * ```ts
 * import { FaceMedia } from "./PartyFaces.model.js"
 * import * as S from "effect/Schema"
 * export const seekTime = (input: unknown) => S.is(FaceMedia)(input) ? input.seconds : undefined
 * ```
 *
 * @category models
 * @since 0.0.0
 */
export const FaceMedia = S.Struct({ url: S.String, seconds, kind }).pipe(
  $I.annoteSchema("FaceMedia", { description: "A verified local media URL and matched playback time." })
);
/**
 * Decoded data for {@link FaceMedia}.
 *
 * @category models
 * @since 0.0.0
 */
export type FaceMedia = typeof FaceMedia.Type;
