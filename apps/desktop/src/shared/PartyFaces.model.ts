import { $DesktopId } from "@vidbee/identity/packages";
import { LiteralKit } from "@vidbee/schema/LiteralKit";
import * as S from "effect/Schema";
import { Origin } from "./Parties.model.js";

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
const share = S.Finite.check(S.isBetween({ minimum: 0, maximum: 1 })).pipe(
  $I.annoteSchema("share", { description: "A part of the width or height of a picture." })
);
const seconds = S.Finite.check(S.isGreaterThanOrEqualTo(0)).pipe(
  $I.annoteSchema("seconds", { description: "A playback position in seconds." })
);

/**
 * One question for a review. Unassigned includes suggestions, because a suggestion is not an
 * assignment. Groups holds people without a name who were seen more than once.
 *
 * **Example** (Tell a queue of people without a name from a history)
 *
 * ```ts
 * import { FaceQueue } from "./PartyFaces.model.js"
 * export const isHistory = (queue: FaceQueue) => queue === "confirmed" || queue === "references"
 * ```
 *
 * @category models
 * @since 0.0.0
 */
export const FaceQueue = LiteralKit(["unassigned", "groups", "suggestions", "ignored", "confirmed", "references"]).pipe(
  $I.annoteSchema("FaceQueue", {
    description: "A review queue. A party narrows all but unassigned and groups. Only ignored shows ignored faces.",
  })
);
/**
 * Decoded data for {@link FaceQueue}.
 *
 * @category models
 * @since 0.0.0
 */
export type FaceQueue = typeof FaceQueue.Type;

/**
 * The most faces that one command names or one page shows. Longer work goes in explicit batches.
 *
 * **Example** (Check a selection before sending it)
 *
 * ```ts
 * import { faceLimit } from "./PartyFaces.model.js"
 * export const fits = (ids: ReadonlyArray<string>) => ids.length <= faceLimit
 * ```
 *
 * @category models
 * @since 0.0.0
 */
export const faceLimit = 500;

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
    "status",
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
  /** The name a correction starts from, so a face that got another name meanwhile is refused. */
  from: S.optionalKey(id),
  itemId: S.optionalKey(id),
  ids: S.optionalKey(S.Array(id).check(S.isMaxLength(faceLimit))),
  unnamedOnly: S.optionalKey(S.Boolean),
  queue: S.optionalKey(FaceQueue),
  offset: S.optionalKey(count),
  limit: S.optionalKey(S.Int.check(S.isBetween({ minimum: 1, maximum: faceLimit }))),
  decision: S.optionalKey(LiteralKit(["keep", "review"])),
  /** The mark of the answers that the decision is about, so a choice never reaches an answer given meanwhile. */
  answers: S.optionalKey(id),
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
 * One reviewable moment: a face in a photo, or one uninterrupted visit in a video. Its best frame
 * stands for all of its frames, and a decision covers them together.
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
  file: S.String,
  /** All moments of this group, also those on later pages. */
  groupTotal: count,
}).pipe($I.annoteSchema("FaceRow", { description: "One reviewable moment without its embedding." }));
/**
 * Decoded data for {@link FaceRow}.
 *
 * @category models
 * @since 0.0.0
 */
export type FaceRow = typeof FaceRow.Type;

/**
 * Why a file could not be searched for faces, in terms a person can act on.
 *
 * **Example** (Tell a file problem from a broken installation)
 *
 * ```ts
 * import { FaceReason } from "./PartyFaces.model.js"
 * export const affectsEveryFile = (reason: FaceReason) => reason === "engine"
 * ```
 *
 * @category models
 * @since 0.0.0
 */
export const FaceReason = LiteralKit(["unreadable", "large", "changed", "engine", "unknown"]).pipe(
  $I.annoteSchema("FaceReason", { description: "The cause of an unsuccessful face search in one file." })
);
/**
 * Decoded data for {@link FaceReason}.
 *
 * @category models
 * @since 0.0.0
 */
export type FaceReason = typeof FaceReason.Type;

/**
 * A page of moments plus durable queue counts. Only the list action fills the rows and both totals,
 * which cover every match of the filter, not just this page.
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
  /** Recognition paused itself, because its engine does not start on this computer. */
  stopped: S.Boolean,
  pending: count,
  /** Files that recognition can check once they are back on disk. */
  waiting: count,
  completed: count,
  failed: count,
  /** Up to twenty of the files behind the failed count. */
  failures: S.Array(S.Struct({ id, file: S.String, reason: FaceReason })),
  total: count,
  totalFiles: count,
  rows: S.Array(FaceRow),
  /** Changes with the reviewable faces, not with progress. */
  revision: count,
}).pipe($I.annoteSchema("FacePage", { description: "A page of reviewable moments and index progress." }));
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
export const FaceMedia = S.Struct({
  url: S.String,
  seconds,
  kind,
  /** Left, top, width and height of the face in a photo. A video has no fixed place to mark. */
  box: S.optionalKey(S.Array(share).check(S.isMinLength(4), S.isMaxLength(4))),
  sources: S.optionalKey(S.Array(Origin).check(S.isMaxLength(3))),
}).pipe(
  $I.annoteSchema("FaceMedia", {
    description: "A verified local media URL with its matched playback time, marked face and known sources.",
  })
);
/**
 * Decoded data for {@link FaceMedia}.
 *
 * @category models
 * @since 0.0.0
 */
export type FaceMedia = typeof FaceMedia.Type;
