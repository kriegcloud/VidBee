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
const seconds = S.Finite.check(S.isGreaterThanOrEqualTo(0)).pipe(
  $I.annoteSchema("seconds", { description: "A playback position in seconds." })
);

/** Desktop-only review commands. The renderer cannot submit paths or embeddings. */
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
  ]),
  partyId: S.optionalKey(id),
  itemId: S.optionalKey(id),
  ids: S.optionalKey(S.Array(id).check(S.isMaxLength(500))),
  revision: S.optionalKey(count),
  unnamedOnly: S.optionalKey(S.Boolean),
  offset: S.optionalKey(count),
  limit: S.optionalKey(S.Int.check(S.isBetween({ minimum: 1, maximum: 500 }))),
  decision: S.optionalKey(LiteralKit(["keep", "review"])),
  confirmed: S.optionalKey(S.Boolean),
}).pipe($I.annoteSchema("FaceCommand", { description: "A desktop face review, query or scan control." }));
/** Decoded data for {@link FaceCommand}. */
export type FaceCommand = typeof FaceCommand.Type;

/** A single observation for the review screen. */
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
/** Decoded data for {@link FaceRow}. */
export type FaceRow = typeof FaceRow.Type;

/** A page of observations plus durable queue counts. */
export const FacePage = S.Struct({
  enabled: S.Boolean,
  paused: S.Boolean,
  pending: count,
  completed: count,
  failed: count,
  total: count,
  rows: S.Array(FaceRow),
  revision: count,
  error: S.NullOr(S.String),
}).pipe($I.annoteSchema("FacePage", { description: "A page of face observations and index progress." }));
/** Decoded data for {@link FacePage}. */
export type FacePage = typeof FacePage.Type;

/** Resolve a reviewed crop to a current local file. */
export const FaceLookup = S.Struct({ id }).pipe(
  $I.annoteSchema("FaceLookup", { description: "The observation whose original media should open." })
);
/** Decoded data for {@link FaceLookup}. */
export type FaceLookup = typeof FaceLookup.Type;

/** The playback position is a detection, not an inferred interval. */
export const FaceMedia = S.Struct({ url: S.String, seconds, kind }).pipe(
  $I.annoteSchema("FaceMedia", { description: "A verified local media URL and matched playback time." })
);
/** Decoded data for {@link FaceMedia}. */
export type FaceMedia = typeof FaceMedia.Type;
