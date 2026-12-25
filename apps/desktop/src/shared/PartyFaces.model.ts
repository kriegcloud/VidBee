import { LiteralKit } from "@vidbee/schema/LiteralKit";
import * as S from "effect/Schema";

const id = S.NonEmptyString.check(S.isMaxLength(160));
const count = S.Int.check(S.isGreaterThanOrEqualTo(0));
const kind = LiteralKit(["image", "video"]);
const seconds = S.Finite.check(S.isGreaterThanOrEqualTo(0));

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
});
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
});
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
});
/** Resolve a reviewed crop to a current local file. */
export const FaceLookup = S.Struct({ id });
/** The playback position is a detection, not an inferred interval. */
export const FaceMedia = S.Struct({ url: S.String, seconds, kind });
