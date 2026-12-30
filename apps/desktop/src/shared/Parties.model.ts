import { $DesktopId } from "@vidbee/identity/packages";
import { LiteralKit } from "@vidbee/schema/LiteralKit";
import * as R from "effect/Record";
import * as S from "effect/Schema";
import { AddressProblem } from "./PartyAddresses.model.js";
import { connectionRequests } from "./PartyConnections.model.js";
import { CurationRequest, PreviewRequest } from "./PartyCuration.model.js";
import { discoveryRequests } from "./PartyDiscovery.model.js";
import { FolderChange } from "./PartyFolders.model.js";
import { Maintenance, MaintenanceOutcome } from "./PartyMaintenance.model.js";
import { MapQueueChange } from "./PartyMapQueue.model.js";
import { PartyUpdateCommand } from "./PartyUpdate.model.js";

const $I = $DesktopId.create("shared/Parties.model");
const Count = S.Int.check(S.isGreaterThanOrEqualTo(0)).pipe(
  $I.annoteSchema("Count", { description: "A nonnegative item count, timestamp or revision." })
);
const Id = S.NonEmptyString.check(S.isMaxLength(160)).pipe(
  $I.annoteSchema("Id", { description: "A bounded identifier for a local record or an opaque session token." })
);
const Locator = S.String.check(S.isMaxLength(2048)).pipe(
  $I.annoteSchema("Locator", { description: "A web address, or the name of a site or an account." })
);
const Search = S.String.check(S.isMaxLength(256)).pipe(
  $I.annoteSchema("Search", { description: "A bounded label or search string for the party directory." })
);
const ActionToken = S.Struct({ token: Id }).pipe(
  $I.annoteSchema("ActionToken", { description: "A single preview token scoped to the requesting document." })
);
const paging = {
  cursor: S.optionalKey(Id),
  limit: S.optionalKey(S.Int.check(S.isBetween({ minimum: 1, maximum: 100 }))),
};
const optionalParty = { partyId: S.optionalKey(Id) };
const party = { partyId: Id };
const PartyName = S.Trim.check(S.isMinLength(1), S.isMaxLength(160)).pipe(
  $I.annoteSchema("PartyName", { description: "The trimmed name of a party, up to 160 characters." })
);
const entity = { ...party, itemId: Id };
const version = { ...entity, version: Count };
const kinds = LiteralKit(["image", "video", "audio"]).pipe(
  $I.annoteSchema("kinds", { description: "The media types available in a local library." })
);
const batchPhase = LiteralKit(["running", "paused", "complete", "cancelled"]).pipe(
  $I.annoteSchema("batchPhase", { description: "Whether a download batch runs, is paused or has ended." })
);
const verdicts = LiteralKit(["appears", "absent", "unjudged"]).pipe(
  $I.annoteSchema("verdicts", {
    description: "An appearance judgment, with unjudged denoting a cleared or missing answer.",
  })
);

/**
 * Bounded JPEG snapshot stored with a party and rendered by directory cards.
 *
 * **Example** (Validate a stored JPEG before display)
 *
 * ```ts
 * import { Portrait } from "./Parties.model.js"
 * import * as S from "effect/Schema"
 * export const isPortrait = S.is(Portrait)
 * ```
 *
 * @category schemas
 * @since 0.0.0
 */
export const Portrait = S.String.check(
  S.isMaxLength(48 * 1024),
  S.isPattern(/^data:image\/jpeg;base64,[A-Za-z0-9+/]+={0,2}$/)
).pipe($I.annoteSchema("Portrait", { description: "A normalized party profile picture." }));

/**
 * Normalized JPEG snapshot accepted by {@link Portrait}.
 *
 * @category models
 * @since 0.0.0
 */
export type Portrait = typeof Portrait.Type;

/**
 * Ask for a smaller copy of a saved picture. Without `make` the answer only says whether one could be made.
 *
 * **Example** (Look for a copy without making one)
 *
 * ```ts
 * import { TileRequest } from "./Parties.model.js"
 * export const lookup = (path: string) => TileRequest.make({ path, width: 480, make: false })
 * ```
 *
 * @category models
 * @since 0.0.0
 */
export const TileRequest = S.Struct({
  path: S.NonEmptyString,
  width: S.Literals([480, 800]),
  make: S.Boolean,
}).pipe($I.annoteSchema("TileRequest", { description: "A saved picture and the width of the gallery copy." }));
/**
 * Decoded data for {@link TileRequest}.
 *
 * @category models
 * @since 0.0.0
 */
export type TileRequest = typeof TileRequest.Type;

/**
 * The copy for a gallery tile. A null address means that the original has to be shown.
 *
 * **Example** (Decide whether a copy should be made)
 *
 * ```ts
 * import type { TilePicture } from "./Parties.model.js"
 * export const shouldMake = (picture: TilePicture) => picture.url === null && picture.missing
 * ```
 *
 * @category models
 * @since 0.0.0
 */
export const TilePicture = S.Struct({ url: S.NullOr(S.String), missing: S.Boolean }).pipe(
  $I.annoteSchema("TilePicture", { description: "The address of a gallery copy, or whether one can be made." })
);
/**
 * Decoded data for {@link TilePicture}.
 *
 * @category models
 * @since 0.0.0
 */
export type TilePicture = typeof TilePicture.Type;

/**
 * Closed choice used when creating a directory entry.
 *
 * **Example** (Validate the kind selected on the create form)
 *
 * ```ts
 * import * as Effect from "effect/Effect"
 * import * as S from "effect/Schema"
 * import { PartyKind } from "./Parties.model.js"
 *
 * export const draft = Effect.gen(function* () {
 *   const kind = yield* S.decodeEffect(PartyKind)("organization")
 *   return { name: "Quartz Demo Studio", kind, requestId: "create-17" }
 * })
 * ```
 *
 * @category schemas
 * @since 0.0.0
 */
export const PartyKind = LiteralKit(["person", "organization", "collective"]).pipe(
  $I.annoteSchema("PartyKind", { description: "The kind selected by the operator when creating a party." })
);
/**
 * Kind carried by a decoded create request or directory entry. See {@link PartyKind} for the codec and example.
 *
 * @category models
 * @since 0.0.0
 */
export type PartyKind = typeof PartyKind.Type;
/**
 * Minimal identity suitable for naming a party in the directory or a claim conflict.
 *
 * **Example** (Render a claim holder)
 *
 * ```ts
 * import * as Effect from "effect/Effect"
 * import * as S from "effect/Schema"
 * import { PartyLabel } from "./Parties.model.js"
 *
 * export const claimNotice = Effect.gen(function* () {
 *   const holder = yield* S.decodeEffect(PartyLabel)({ id: "party-quartz", name: "Quartz Demo Studio", kind: "organization" })
 *   return "Already linked to " + holder.name
 * })
 * ```
 *
 * @category schemas
 * @since 0.0.0
 */
export const PartyLabel = S.Struct({ id: Id, name: Search, kind: PartyKind }).pipe(
  $I.annoteSchema("PartyLabel", {
    description: "The minimal identity needed to name a party or disclose the holder of an account.",
  })
);
/**
 * Identity fields available when rendering a party or account holder. See {@link PartyLabel} for the codec and example.
 *
 * @category models
 * @since 0.0.0
 */
export type PartyLabel = typeof PartyLabel.Type;
/**
 * Stable failure codes a view can use to choose a recovery action. A stale preview requires a fresh preview before attempting the mutation again.
 *
 * **Example** (Select recovery after an expired preview)
 *
 * ```ts
 * import * as Effect from "effect/Effect"
 * import * as S from "effect/Schema"
 * import { FailureCode } from "./Parties.model.js"
 *
 * export const reopenPreview = Effect.gen(function* () {
 *   const code = yield* S.decodeEffect(FailureCode)("stalePreview")
 *   return code === "stalePreview"
 * })
 * ```
 *
 * @category schemas
 * @since 0.0.0
 */
export const FailureCode = LiteralKit([
  "invalid",
  "claimed",
  "stalePreview",
  "staleCursor",
  "conflict",
  "changed",
  "missing",
  "pending",
  "partial",
  "unavailable",
  "cleanup",
  "newer",
  "recovery",
  "oversize",
  "cancelled",
  "folder",
  "collecting",
  "queueFull",
  "backup",
  "kept",
  "unsaved",
  "space",
  "unwritten",
  "nameInUse",
]).pipe(
  $I.annoteSchema("FailureCode", {
    description: "Recoverable conditions that a Parties view can handle without exposing database details.",
  })
);
/**
 * Code used by the renderer to handle a decoded Parties failure. See {@link FailureCode} for the codec and example.
 *
 * @category models
 * @since 0.0.0
 */
export type FailureCode = typeof FailureCode.Type;

/**
 * Recoverable library failure with a safe code. A claim conflict can name the existing holder. A face conflict can
 * carry a mark of the file answers that it asks about, which the choice has to send back.
 *
 * **Example** (Carry the current holder through a claim conflict)
 *
 * ```ts
 * import * as Effect from "effect/Effect"
 * import * as S from "effect/Schema"
 * import { PartyFailure } from "./Parties.model.js"
 *
 * export const holderName = Effect.gen(function* () {
 *   const failure = PartyFailure.make({
 *     code: "claimed",
 *     holder: { id: "party-quartz", name: "Quartz Demo Studio", kind: "organization" },
 *   })
 *   const payload = yield* S.encodeEffect(PartyFailure)(failure)
 *   const conflict = yield* S.decodeEffect(PartyFailure)(payload)
 *   return conflict.holder?.name
 * })
 * ```
 *
 * @category errors
 * @since 0.0.0
 */
export class PartyFailure extends S.TaggedError<PartyFailure, { readonly brand: unique symbol }>()(
  "PartyFailure",
  { code: FailureCode, holder: S.optionalKey(PartyLabel), answers: S.optionalKey(S.String) },
  $I.annoteError("PartyFailure", {
    description: "A recoverable library failure with no private file or database details.",
  })
) {}

/**
 * Directory card data with local account and file counts. Each saved file of a party is counted once, in the first
 * that applies: `items` (in the library), `waiting` (the owner has to confirm its source) or `unavailable` (not on
 * disk). A null cover calls for the directory placeholder.
 *
 * **Example** (Render a directory card without a cover)
 *
 * ```ts
 * import * as Effect from "effect/Effect"
 * import * as S from "effect/Schema"
 * import { Summary } from "./Parties.model.js"
 *
 * export const card = Effect.gen(function* () {
 *   const summary = yield* S.decodeEffect(Summary)({
 *     id: "party-quartz", name: "Quartz Demo Studio", kind: "organization",
 *     accounts: 1,
 *     items: 3,
 *     waiting: 2,
 *     unavailable: 0,
 *     cover: null,
 *     confirmed: 1,
 *   })
 *   return { title: summary.name, count: summary.items, showPlaceholder: summary.cover === null }
 * })
 * ```
 *
 * @category schemas
 * @since 0.0.0
 */
export const Summary = S.Struct({
  ...PartyLabel.fields,
  matchedAccounts: S.optionalKey(
    S.Array(
      S.Struct({
        site: Locator,
        account: Locator,
        standing: S.optionalKey(
          S.Literal("historical").annotate({
            description: "This party used the handle in the past. Another account can have it now.",
          })
        ),
      })
    )
      .check(S.isMaxLength(4))
      .annotate({
        description:
          "Up to four matching handles, exact matches first. Empty when only the name matched or no search was entered.",
      })
  ),
  accounts: Count,
  items: Count.annotate({ description: "Files in the party library, without hidden and withheld files." }),
  waiting: Count.annotate({
    description:
      "Files on disk with an uncertain source on a linked account, which are neither in the library nor hidden. They join the library after the owner attaches a source.",
  }),
  unavailable: Count.annotate({
    description: "Known files with no copy on disk, without the files hidden for this party.",
  }),
  cover: S.NullOr(S.String),
  portrait: Portrait.pipe(S.NullOr, S.optionalKey),
  confirmed: Count,
}).pipe(
  $I.annoteSchema("Summary", {
    description: "A directory entry with separate counts for files in the library, waiting for review and not on disk.",
  })
);
/**
 * Decoded directory row for a card or search result. See {@link Summary} for the codec and example.
 *
 * @category models
 * @since 0.0.0
 */
export type Summary = typeof Summary.Type;
/**
 * Scan and recovery state at a committed library revision. `partial` covers the whole library: an account has a gap,
 * a saved record could not be matched to an account, or the last scan did not finish.
 *
 * **Example** (Show progress while a local scan runs)
 *
 * ```ts
 * import * as Effect from "effect/Effect"
 * import * as S from "effect/Schema"
 * import { Status } from "./Parties.model.js"
 *
 * export const progress = Effect.gen(function* () {
 *   const status = yield* S.decodeEffect(Status)({
 *     revision: 8,
 *     folders: 1,
 *     scanning: true,
 *     partial: true,
 *     unattributed: 1,
 *     pending: 2,
 *     verified: 6,
 *     withheld: false,
 *     cleanup: false,
 *     lastRefresh: 1_700_000_000_000,
 *     backup: true,
 *   })
 *   return status.scanning ? `${status.pending} items pending` : "Scan idle"
 * })
 * ```
 *
 * @category schemas
 * @since 0.0.0
 */
export const Status = S.Struct({
  /** Current transfers and downloads waiting to start for the requested party only. */
  downloads: S.optionalKey(S.Struct({ partyId: Id, active: Count, waiting: Count })),
  revision: Count,
  /** Rises when a download folder changes while the app runs. The revision does not, because no media changed. */
  folders: Count,
  scanning: S.Boolean,
  partial: S.Boolean.annotate({
    description:
      "Something in the library is incomplete: an account gap, an unattributed record or an incomplete last scan.",
  }),
  unattributed: Count.annotate({
    description: "Saved records that could not be read or matched to an account.",
  }),
  pending: Count,
  verified: Count,
  withheld: S.Boolean,
  cleanup: S.Boolean,
  lastRefresh: S.NullOr(Count),
  backup: S.Boolean,
  maintenance: S.optionalKey(Maintenance),
  recentMaintenance: MaintenanceOutcome.pipe(S.Array, S.optionalKey),
  error: S.optionalKey(FailureCode),
}).pipe(
  $I.annoteSchema("Status", {
    description: "Local scan progress, coverage and recovery state at a committed revision.",
  })
);
/**
 * Decoded scan, coverage and recovery indicators for a committed revision. See {@link Status} for the codec and example.
 *
 * @category models
 * @since 0.0.0
 */
export type Status = typeof Status.Type;
/**
 * Account lookup row with a claim state and optional local account ID and holder. Unclaimed accounts have a null owner.
 *
 * **Example** (Render an unclaimed account match)
 *
 * ```ts
 * import * as Effect from "effect/Effect"
 * import * as S from "effect/Schema"
 * import { Profile } from "./Parties.model.js"
 *
 * export const canOfferLink = Effect.gen(function* () {
 *   const match = yield* S.decodeEffect(Profile)({
 *     site: "x",
 *     account: "quartz_demo",
 *     url: "https://x.com/quartz_demo",
 *     accountId: "acct-41",
 *     owner: null,
 *     standing: "live",
 *     state: "unclaimed",
 *     files: 3,
 *     posts: 2,
 *   })
 *   return match.state === "unclaimed"
 * })
 * ```
 *
 * @category schemas
 * @since 0.0.0
 */
export const Profile = S.Struct({
  standing: LiteralKit(["live", "historical"]),
  site: S.String,
  account: S.String,
  url: S.String,
  accountId: S.NullOr(Id),
  owner: S.NullOr(PartyLabel),
  state: LiteralKit(["unclaimed", "claimed", "ambiguous", "invalid", "duplicate"]),
  files: Count,
  posts: Count,
  updatesStopped: S.optionalKey(
    S.Literal(true).annotate({
      description: "The owner stopped the party updates of this account. Absent when updates include it.",
    })
  ),
}).pipe(
  $I.annoteSchema("Profile", {
    description: "An account locator and its current claim, including ambiguous and duplicate inputs.",
  })
);
/**
 * Decoded account match shown during lookup or ownership review. See {@link Profile} for the codec and example.
 *
 * @category models
 * @since 0.0.0
 */
export type Profile = typeof Profile.Type;
/**
 * Why the evidence of an account is incomplete: `map` when a check of its posts stopped before the end, `files` when
 * a download reported more files than were found.
 *
 * **Example** (Choose the action that can close a gap)
 *
 * ```ts
 * import { GapCause } from "./Parties.model.js"
 *
 * export const action = (cause: GapCause) => GapCause.is.map(cause) ? "check the posts again" : "check the files"
 * ```
 *
 * @category schemas
 * @since 0.0.0
 */
export const GapCause = LiteralKit(["map", "files"]).pipe(
  $I.annoteSchema("GapCause", { description: "The reason why the evidence of an account is incomplete." })
);
/**
 * Decoded reason for an account gap. See {@link GapCause} for the codec and example.
 *
 * @category models
 * @since 0.0.0
 */
export type GapCause = typeof GapCause.Type;
/**
 * One cause of incomplete evidence, attributed to the linked account it belongs to.
 *
 * **Example** (Name the lists that a check did not finish)
 *
 * ```ts
 * import * as A from "effect/Array"
 * import * as Effect from "effect/Effect"
 * import * as S from "effect/Schema"
 * import { AccountGap } from "./Parties.model.js"
 *
 * export const unfinished = Effect.gen(function* () {
 *   const gap = yield* S.decodeEffect(AccountGap)({
 *     accountId: "acct-41",
 *     site: "instagram",
 *     account: "quartz_demo",
 *     cause: "map",
 *     listings: ["posts", "reels"],
 *     count: 0,
 *   })
 *   return `${gap.account}: ${A.join(gap.listings, ", ")}`
 * })
 * ```
 *
 * @category schemas
 * @since 0.0.0
 */
export const AccountGap = S.Struct({
  accountId: Id,
  site: S.String,
  account: S.String,
  cause: GapCause,
  listings: S.Array(S.String).annotate({
    description: "For cause map: the lists that stopped before their end. Empty when the map does not name them.",
  }),
  count: Count.annotate({
    description: "For cause files: the downloads that reported more files than were found. Zero for cause map.",
  }),
}).pipe(
  $I.annoteSchema("AccountGap", {
    description: "A cause of incomplete evidence and the linked account whose check can resolve it.",
  })
);
/**
 * Decoded account gap. See {@link AccountGap} for the codec and example.
 *
 * @category models
 * @since 0.0.0
 */
export type AccountGap = typeof AccountGap.Type;
/**
 * Selected directory entry with counts for its library views. `uncertain` counts review rows, so one waiting
 * file can account for several. `gaps` is empty once every linked account is fully checked. The nullable undo ID
 * identifies an available account correction to reverse, and `undoes` says what that correction was.
 *
 * **Example** (Render the selected party's review badges)
 *
 * ```ts
 * import * as Effect from "effect/Effect"
 * import * as S from "effect/Schema"
 * import { Party } from "./Parties.model.js"
 *
 * export const badges = Effect.gen(function* () {
 *   const selected = yield* S.decodeEffect(Party)({
 *     ...{ id: "party-quartz", name: "Quartz Demo Studio", kind: "organization", accounts: 1, items: 3, waiting: 1, unavailable: 0, cover: null, confirmed: 1 },
 *     mapped: 2,
 *     uncertain: 1,
 *     withheld: 0,
 *     excluded: 0,
 *     references: 1,
 *     undoId: null,
 *     undoes: null,
 *     gaps: [],
 *   })
 *   return { mappedPosts: selected.mapped, sourcesToReview: selected.uncertain }
 * })
 * ```
 *
 * @category schemas
 * @since 0.0.0
 */
export const Party = S.Struct({
  ...Summary.fields,
  mapped: Count,
  partialPosts: S.optionalKey(Count),
  uncertain: Count.annotate({
    description: "Source matches to review. One file can have several, and a file in the library can have some too.",
  }),
  withheld: Count.annotate({ description: "Library files that stay hidden until their content is verified." }),
  excluded: Count,
  references: Count,
  undoId: S.NullOr(Id),
  undoes: S.NullOr(
    S.Struct({
      action: LiteralKit(["link", "unlink", "transfer", "join", "split", "retire", "restore"]),
      site: S.String,
      account: S.String,
    })
  ).annotate({ description: "The account change that undoId takes back, and the account it changed." }),
  gaps: S.Array(AccountGap).annotate({
    description: "What is still incomplete for the linked accounts of this party.",
  }),
}).pipe(
  $I.annoteSchema("Party", {
    description: "The selected party and its view counts, with the latest available account correction.",
  })
);
/**
 * Decoded selected-party view with library counts and the available undo handle. See {@link Party} for the codec and example.
 *
 * @category models
 * @since 0.0.0
 */
export type Party = typeof Party.Type;
/**
 * Proposed account or identity change to preview. Supply the fields for the requested action, such as URLs for linking or an account for a transfer to the named party. Only a join takes a target party.
 *
 * **Example** (Prepare an account link for preview)
 *
 * ```ts
 * import * as Effect from "effect/Effect"
 * import * as S from "effect/Schema"
 * import { AccountDraft } from "./Parties.model.js"
 *
 * export const previewPayload = Effect.gen(function* () {
 *   const draft = yield* S.decodeEffect(AccountDraft)({
 *     partyId: "party-quartz",
 *     action: "link",
 *     urls: ["https://x.com/quartz_demo"],
 *   })
 *   return yield* S.encodeEffect(AccountDraft)(draft)
 * })
 * ```
 *
 * @category schemas
 * @since 0.0.0
 */
export const AccountDraft = S.Struct({
  ...party,
  action: LiteralKit(["link", "unlink", "transfer", "join", "split", "retire", "restore", "undo"]),
  footprints: S.optionalKey(
    S.Array(S.Struct({ site: Locator, handle: Locator })).check(S.isMinLength(1), S.isMaxLength(100))
  ),
  urls: S.optionalKey(S.Array(Locator).check(S.isMaxLength(100))),
  accountId: S.optionalKey(Id),
  targetId: S.optionalKey(Id),
  undoId: S.optionalKey(Id),
  observationIds: S.optionalKey(S.Array(Id).check(S.isMaxLength(100))),
})
  .check(
    S.makeFilter(
      (draft) =>
        draft.footprints === undefined ||
        (draft.action === "link" && draft.urls === undefined && draft.accountId === undefined)
    )
  )
  .pipe(
    $I.annoteSchema("AccountDraft", {
      description: "A proposed ownership or identity change that needs an impact preview.",
    })
  );
/**
 * Decoded proposal sent to the account impact preview. See {@link AccountDraft} for the codec and example.
 *
 * @category models
 * @since 0.0.0
 */
export type AccountDraft = typeof AccountDraft.Type;
/**
 * Impact of an account change, including which items would enter, leave or stay in the library. A null token means there is no change to apply from this preview.
 *
 * **Example** (Prepare confirmation from a link preview)
 *
 * ```ts
 * import * as Effect from "effect/Effect"
 * import * as S from "effect/Schema"
 * import { AccountPreview } from "./Parties.model.js"
 *
 * export const confirmation = Effect.gen(function* () {
 *   const preview = yield* S.decodeEffect(AccountPreview)({
 *     token: "preview-4",
 *     revision: 4,
 *     rows: [{
 *       site: "x",
 *       account: "quartz_demo",
 *       url: "https://x.com/quartz_demo",
 *       accountId: "acct-41",
 *       owner: null,
 *       standing: "live",
 *       state: "unclaimed",
 *       files: 3,
 *       posts: 2,
 *     }],
 *     files: 3,
 *     posts: 2,
 *     uncertain: 0,
 *     changes: 1,
 *     gained: 3,
 *     existing: 0,
 *     lost: 0,
 *     retainedByAccount: 0,
 *     retainedByAppearance: 0,
 *   })
 *   return preview.token === null ? null : {
 *     label: "Link account and add " + preview.gained + " items",
 *     payload: { token: preview.token },
 *   }
 * })
 * ```
 *
 * @category schemas
 * @since 0.0.0
 */
export const AccountPreview = S.Struct({
  revision: Count,
  token: S.NullOr(Id),
  rows: S.Array(Profile).check(S.isMaxLength(100)),
  files: Count,
  posts: Count,
  uncertain: Count,
  changes: Count,
  gained: Count,
  existing: Count,
  lost: Count,
  retainedByAccount: Count,
  retainedByAppearance: Count,
}).pipe(
  $I.annoteSchema("AccountPreview", {
    description: "The affected accounts and media counts at the revision used for this preview.",
  })
);
/**
 * Decoded impact and confirmation token returned before an account change. See {@link AccountPreview} for the codec and example.
 *
 * @category models
 * @since 0.0.0
 */
export type AccountPreview = typeof AccountPreview.Type;
/**
 * Display identity for the account and listing through which a local item or mapped post was found.
 *
 * **Example** (Name the listing that supplied a file)
 *
 * ```ts
 * import * as Effect from "effect/Effect"
 * import * as S from "effect/Schema"
 * import { Origin } from "./Parties.model.js"
 *
 * export const attribution = Effect.gen(function* () {
 *   const source = yield* S.decodeEffect(Origin)({ site: "x", account: "quartz_demo", listing: "media" })
 *   return source.site + "/" + source.account + " · " + source.listing
 * })
 * ```
 *
 * @category schemas
 * @since 0.0.0
 */
export const Origin = S.Struct({ site: S.String, account: S.String, listing: S.String }).pipe(
  $I.annoteSchema("Origin", {
    description: "An account and listing through which a file or mapped post was discovered.",
  })
);
/**
 * Decoded listing identity used for source attribution. See {@link Origin} for the codec and example.
 *
 * @category models
 * @since 0.0.0
 */
export type Origin = typeof Origin.Type;
/**
 * One local media item in the selected party's view. The tile carries up to three origin summaries and a separate source count.
 *
 * **Example** (Render a reviewed image with linked provenance)
 *
 * ```ts
 * import * as Effect from "effect/Effect"
 * import * as S from "effect/Schema"
 * import { Tile } from "./Parties.model.js"
 *
 * export const card = Effect.gen(function* () {
 *   const tile = yield* S.decodeEffect(Tile)({
 *     id: "item-17",
 *     version: 3,
 *     kind: "image",
 *     path: "/library/demo/quartz-17.jpg",
 *     savedAt: 1_700_000_000_000,
 *     verified: true,
 *     verdict: "appears",
 *     excluded: false,
 *     reference: false,
 *     cover: false,
 *     sources: [{ site: "x", account: "quartz_demo", listing: "media" }],
 *     sourceCount: 1,
 *     copies: 1,
 *   })
 *   return { image: tile.path, confirmed: tile.verdict === "appears", sources: tile.sources }
 * })
 * ```
 *
 * @category schemas
 * @since 0.0.0
 */
export const Tile = S.Struct({
  id: Id,
  version: Count,
  kind: kinds,
  path: S.String,
  savedAt: Count,
  verified: S.Boolean,
  verdict: verdicts,
  excluded: S.Boolean,
  reference: S.Boolean,
  cover: S.Boolean,
  linked: S.optionalKey(S.Boolean),
  // Whether an account of this party or a manual link holds the file. `sources` can name accounts of other parties.
  direct: S.optionalKey(S.Boolean),
  sources: S.Array(Origin).check(S.isMaxLength(3)),
  sourceCount: Count,
  partialPost: S.optionalKey(S.Struct({ id: Id, saved: Count, expected: Count })),
  copies: Count,
}).pipe(
  $I.annoteSchema("Tile", {
    description: "A local media item with a short source list and the selected party’s review state.",
  })
);
/**
 * Decoded gallery item and its review state for the selected party. See {@link Tile} for the codec and example.
 *
 * @category models
 * @since 0.0.0
 */
export type Tile = typeof Tile.Type;
/**
 * Mapped publication with the original listing context and local coverage. Expected count and author can be unknown.
 *
 * **Example** (Show partial local coverage for a mapped post)
 *
 * ```ts
 * import * as Effect from "effect/Effect"
 * import * as S from "effect/Schema"
 * import { Post } from "./Parties.model.js"
 *
 * export const coverageLabel = Effect.gen(function* () {
 *   const post = yield* S.decodeEffect(Post)({
 *     id: "mapped-17",
 *     site: "x", account: "quartz_demo", listing: "media",
 *     url: "https://x.com/quartz_demo/status/17",
 *     profileUrl: "https://x.com/quartz_demo",
 *     standing: "live",
 *     post: "17",
 *     author: "quartz_demo",
 *     expected: 3,
 *     saved: 1,
 *     coverage: "partial",
 *   })
 *   return post.expected === null ? "Unknown total" : post.saved + "/" + post.expected + " saved"
 * })
 * ```
 *
 * @category schemas
 * @since 0.0.0
 */
export const Post = S.Struct({
  standing: Profile.fields.standing,
  id: Id,
  ...Origin.fields,
  url: S.String,
  profileUrl: S.String,
  post: S.String,
  author: S.NullOr(S.String),
  // The page and author that the post itself names as the source of its media.
  link: S.optionalKey(S.Struct({ url: S.NullOr(S.String), author: S.NullOr(S.String) })),
  expected: S.NullOr(Count),
  saved: Count,
  coverage: LiteralKit(["saved", "partial", "missing", "unknown", "unavailable"]),
  // How the files of a "partial" or "unavailable" post can come back. "repeat" starts their recorded download again;
  // "new", "missing" and "partial" name the download plan that counts the post; the others say why nothing can.
  repair: S.optionalKey(LiteralKit(["repeat", "new", "missing", "partial", "copied", "unreadable"])),
}).pipe(
  $I.annoteSchema("Post", {
    description: "A saved mapping entry with local coverage and the original listing context.",
  })
);
/**
 * Decoded mapped publication and its current local coverage. See {@link Post} for the codec and example.
 *
 * @category models
 * @since 0.0.0
 */
export type Post = typeof Post.Type;
/**
 * Filter mapped posts by their save status. A post without found files is `missing` only after a finished check, and
 * otherwise `unverified`. `uncounted` posts have saved files, but the site did not say how many files there are.
 *
 * **Example** (Name the posts that need another check)
 * ```ts
 * import { PostStatus } from "./Parties.model.js"
 * export const needsCheck = (status: PostStatus) => PostStatus.is.unverified(status)
 * ```
 * @category schemas
 * @since 0.0.0
 */
export const PostStatus = LiteralKit(["saved", "partial", "missing", "unavailable", "unverified", "uncounted"]).pipe(
  $I.annoteSchema("PostStatus", {
    description:
      "missing: a finished check found no saved file. unverified: no file was found, but the check is not finished. uncounted: files are saved and the total is unknown.",
  })
);
/**
 * Decoded save status of a mapped post. See {@link PostStatus} for the codec and example.
 * @category models
 * @since 0.0.0
 */
export type PostStatus = typeof PostStatus.Type;
/**
 * A file on record for a mapped post. A `copied` file is gone from its place while the same content exists elsewhere.
 *
 * **Example** (Recognize a lost file)
 * ```ts
 * import type { PostFile } from "./Parties.model.js"
 * export const lost = (file: PostFile) => file.state === "missing"
 * ```
 * @category schemas
 * @since 0.0.0
 */
export const PostFile = S.Struct({
  itemId: Id,
  name: S.String,
  kind: kinds,
  state: LiteralKit(["present", "copied", "missing", "unavailable", "changed"]),
  // Hidden from this party by a person. The file itself stays.
  excluded: S.Boolean,
}).pipe($I.annoteSchema("PostFile", { description: "A file on record for a mapped post and where it stands now." }));
/**
 * Decoded file of a mapped post. See {@link PostFile} for the codec and example.
 * @category models
 * @since 0.0.0
 */
export type PostFile = typeof PostFile.Type;
/**
 * Everything on record about one mapped post. Reading it starts no scan and no download.
 *
 * **Example** (Say whether a count of zero is certain)
 * ```ts
 * import type { PostDetail } from "./Parties.model.js"
 * export const isCheckedZero = ({ checked, post }: PostDetail) => checked && post.saved === 0
 * ```
 * @category schemas
 * @since 0.0.0
 */
export const PostDetail = S.Struct({
  revision: Count,
  post: Post,
  // Whether everything that could hold a file of this post was read. Without it more files can exist than were found.
  checked: S.Boolean,
  // Whether any file was ever matched to this post. Forgotten files leave no record, so false does not mean "never".
  recorded: S.Boolean,
  // Files that may belong to this post and wait for an answer about their account.
  waiting: Count,
  files: S.Array(PostFile),
  total: Count,
  // Known files of the saved download that a repeat would transfer again. Null when that is not known or only one.
  transfer: S.NullOr(Count),
  // The one linked account that holds this post, with the sizes of its Library and Posts.
  account: S.NullOr(S.Struct({ id: Id, files: Count, posts: Count })),
}).pipe($I.annoteSchema("PostDetail", { description: "The local record of one mapped post, its files and account." }));
/**
 * Decoded record of one mapped post. See {@link PostDetail} for the codec and example.
 * @category models
 * @since 0.0.0
 */
export type PostDetail = typeof PostDetail.Type;
/**
 * A source observation with its attribution state and version. Use the row version when applying a source correction.
 *
 * **Example** (Select an uncertain observation for review)
 *
 * ```ts
 * import * as Effect from "effect/Effect"
 * import * as S from "effect/Schema"
 * import { Association } from "./Parties.model.js"
 *
 * export const selection = Effect.gen(function* () {
 *   const observation = yield* S.decodeEffect(Association)({
 *     id: "obs-17",
 *     site: "x", account: "quartz_demo", listing: "media",
 *     post: "17",
 *     reason: "author-url:task-output",
 *     path: "/library/demo/quartz-17.jpg",
 *     version: 3,
 *     state: "uncertain",
 *     accountId: "acct-41",
 *   })
 *   return { id: observation.id, version: observation.version }
 * })
 * ```
 *
 * @category schemas
 * @since 0.0.0
 */
export const Association = S.Struct({
  id: Id,
  ...Origin.fields,
  post: S.String,
  reason: S.String,
  path: S.String,
  version: Count,
  state: LiteralKit(["supported", "uncertain", "attached", "dismissed"]),
  accountId: Id,
  // Only the matches of one question name their file, so that a review can group them by file.
  itemId: S.optionalKey(Id),
  kind: S.optionalKey(kinds),
}).pipe(
  $I.annoteSchema("Association", { description: "A source observation with its own decision and concurrency version." })
);
/**
 * Decoded observation displayed and selected in source review. See {@link Association} for the codec and example.
 *
 * @category models
 * @since 0.0.0
 */
export type Association = typeof Association.Type;
/**
 * Why a waiting file needs an answer. `account` doubts whether the file belongs to the account, `post` knows several
 * posts for one file, and `reused-handle` saw a name that more than one account of the library has used. Accounts that
 * have left the party count as well, because their old posts can carry the name.
 *
 * **Example** (Allow one answer for all files only where one doubt covers them)
 *
 * ```ts
 * import type { SourceCause } from "./Parties.model.js"
 *
 * export const oneAnswer = (cause: SourceCause) => cause === "account"
 * ```
 *
 * @category schemas
 * @since 0.0.0
 */
export const SourceCause = LiteralKit(["account", "post", "reused-handle"]).pipe(
  $I.annoteSchema("SourceCause", { description: "The doubt that the waiting files of one question share." })
);
/**
 * Decoded doubt of a question. See {@link SourceCause} for the codec and example.
 *
 * @category models
 * @since 0.0.0
 */
export type SourceCause = typeof SourceCause.Type;
const QuestionKey = S.NonEmptyString.check(S.isMaxLength(2048)).pipe(
  $I.annoteSchema("QuestionKey", { description: "Identifies a question of one party. Take it from a question row." })
);
const QuestionMatches = S.Array(
  Id.annotate({ description: "The id of a match from list_party_sources with question." })
)
  .check(S.isMaxLength(1000))
  .pipe($I.annoteSchema("QuestionMatches", { description: "Matches that an answer names, one for each file." }));
const QuestionVersion = Id.pipe(
  $I.annoteSchema("QuestionVersion", {
    description: "Changes whenever a match of the question changes. An answer to an older version applies to nothing.",
  })
);
/**
 * One question about the waiting files that share an account, a list and a doubt. A file counts in exactly one
 * question, so the files of all questions add up to the waiting files of the party.
 *
 * **Example** (Describe a question about a subscription)
 *
 * ```ts
 * import * as Effect from "effect/Effect"
 * import * as S from "effect/Schema"
 * import { SourceQuestion } from "./Parties.model.js"
 *
 * export const title = Effect.gen(function* () {
 *   const question = yield* S.decodeEffect(SourceQuestion)({
 *     key: "account-x-quartz",
 *     version: "16-16-7",
 *     cause: "account",
 *     site: "x", account: "quartz_demo", listing: "media",
 *     owner: "quartz_demo",
 *     evidence: "subscription",
 *     files: 16,
 *     matches: 16,
 *     samples: [{ id: "item-17", kind: "image", path: "/library/demo/quartz-17.jpg" }],
 *   })
 *   return `Do these ${question.files} files belong to @${question.account}?`
 * })
 * ```
 *
 * @category schemas
 * @since 0.0.0
 */
export const SourceQuestion = S.Struct({
  key: QuestionKey,
  version: QuestionVersion,
  cause: SourceCause,
  ...Origin.fields,
  // The current name of the account that receives the files. A renamed account was observed under another one.
  owner: S.String,
  evidence: S.String,
  files: Count,
  matches: Count,
  samples: S.Array(S.Struct({ id: Id, kind: kinds, path: S.String })).check(S.isMaxLength(4)),
}).pipe(
  $I.annoteSchema("SourceQuestion", {
    description: "Waiting files that one answer about their account, post or reused handle can settle.",
  })
);
/**
 * Decoded question of a source review. See {@link SourceQuestion} for the codec and example.
 *
 * @category models
 * @since 0.0.0
 */
export type SourceQuestion = typeof SourceQuestion.Type;
/**
 * A row of an item inspection page. Its section identifies the payload fields for a source, a saved copy or a party relationship.
 *
 * **Example** (Render a saved copy whose file is unavailable)
 *
 * ```ts
 * import * as Effect from "effect/Effect"
 * import * as S from "effect/Schema"
 * import { Detail } from "./Parties.model.js"
 *
 * export const copyLabel = Effect.gen(function* () {
 *   const copy = yield* S.decodeEffect(Detail)({
 *     id: "copy-17",
 *     section: "copies",
 *     path: "/library/demo/quartz-17.jpg",
 *     available: false,
 *   })
 *   return copy.available === true ? copy.path : "File unavailable"
 * })
 * ```
 *
 * @category schemas
 * @since 0.0.0
 */
export const Detail = S.Struct({
  id: Id,
  section: LiteralKit(["sources", "copies", "parties"]),
  source: S.optionalKey(Association),
  path: S.optionalKey(S.String),
  available: S.optionalKey(S.Boolean),
  party: S.optionalKey(PartyLabel),
  verdict: S.optionalKey(verdicts),
  version: S.optionalKey(Count),
  reference: S.optionalKey(S.Boolean),
  cover: S.optionalKey(S.Boolean),
  excluded: S.optionalKey(S.Boolean),
}).pipe(
  $I.annoteSchema("Detail", { description: "One source, copy or party relationship from a paged item inspection." })
);
/**
 * Decoded item-inspection row with fields for the requested section. See {@link Detail} for the codec and example.
 *
 * @category models
 * @since 0.0.0
 */
export type Detail = typeof Detail.Type;
/**
 * Resolved local file and any surviving task identity for opening the desktop viewer.
 *
 * **Example** (Open a local image whose original task is gone)
 *
 * ```ts
 * import * as Effect from "effect/Effect"
 * import * as S from "effect/Schema"
 * import { Media } from "./Parties.model.js"
 *
 * export const viewerInput = Effect.gen(function* () {
 *   const media = yield* S.decodeEffect(Media)({
 *     id: "item-17",
 *     version: 3,
 *     kind: "image",
 *     path: "/library/demo/quartz-17.jpg",
 *     savedAt: 1_700_000_000_000,
 *     verified: true,
 *     verdict: "appears",
 *     excluded: false,
 *     reference: false,
 *     cover: false,
 *     sources: [{ site: "x", account: "quartz_demo", listing: "media" }],
 *     sourceCount: 1,
 *     copies: 1,
 *     taskId: null,
 *   })
 *   return { path: media.path, kind: media.kind, taskId: media.taskId }
 * })
 * ```
 *
 * @category schemas
 * @since 0.0.0
 */
export const Media = S.Struct({ ...Tile.fields, taskId: S.NullOr(S.String) }).pipe(
  $I.annoteSchema("Media", {
    description: "An available file and any surviving task identity for the existing viewer.",
  })
);
/**
 * Decoded viewer input returned by a successful media lookup. See {@link Media} for the codec and example.
 *
 * @category models
 * @since 0.0.0
 */
export type Media = typeof Media.Type;
/**
 * Committed revision returned after a mutation so the view can refresh its prior snapshot.
 *
 * **Example** (Detect a snapshot that predates a mutation)
 *
 * ```ts
 * import * as Effect from "effect/Effect"
 * import * as S from "effect/Schema"
 * import { Delta } from "./Parties.model.js"
 *
 * export const refreshNeeded = Effect.gen(function* () {
 *   const snapshotRevision = 8
 *   const delta = yield* S.decodeEffect(Delta)({ revision: 9 })
 *   return delta.revision > snapshotRevision
 * })
 * ```
 *
 * @category schemas
 * @since 0.0.0
 */
export const Delta = S.Struct({ revision: Count }).pipe(
  $I.annoteSchema("Delta", { description: "The committed revision to read after a library mutation." })
);
/**
 * Decoded commit revision used to decide whether to refresh a view. See {@link Delta} for the codec and example.
 *
 * @category models
 * @since 0.0.0
 */
export type Delta = typeof Delta.Type;
/**
 * Observed source ID and version captured together when choosing a row for a correction.
 *
 * **Example** (Build a versioned selection for bulk source review)
 *
 * ```ts
 * import * as Effect from "effect/Effect"
 * import * as S from "effect/Schema"
 * import { Correction } from "./Parties.model.js"
 *
 * export const reviewDraft = Effect.gen(function* () {
 *   const selection = yield* S.decodeEffect(Correction)({ id: "obs-17", version: 3 })
 *   return { partyId: "party-quartz", action: "attach", rows: [selection] }
 * })
 * ```
 *
 * @category schemas
 * @since 0.0.0
 */
export const Correction = S.Struct({ id: Id, version: Count }).pipe(
  $I.annoteSchema("Correction", { description: "A source row and the version seen when it was selected for review." })
);
/**
 * Decoded optimistic-concurrency selection for a source correction. See {@link Correction} for the codec and example.
 *
 * @category models
 * @since 0.0.0
 */
export type Correction = typeof Correction.Type;
/**
 * Outcome of a bulk review. Individual row IDs identify applied, skipped and conflicting selections.
 *
 * **Example** (Keep conflicting selections visible after applying a review)
 *
 * ```ts
 * import * as Effect from "effect/Effect"
 * import * as S from "effect/Schema"
 * import { CorrectionResult } from "./Parties.model.js"
 *
 * export const reviewOutcome = Effect.gen(function* () {
 *   const result = yield* S.decodeEffect(CorrectionResult)({
 *     revision: 9,
 *     changed: ["obs-17"],
 *     skipped: [],
 *     conflicted: ["obs-18"],
 *   })
 *   const retrySelection = result.conflicted
 *   const refreshRevision = result.revision
 *   return { retrySelection, refreshRevision }
 * })
 * ```
 *
 * @category schemas
 * @since 0.0.0
 */
export const CorrectionResult = S.Struct({
  ...Delta.fields,
  changed: S.Array(Id),
  skipped: S.Array(Id),
  conflicted: S.Array(Id),
  // The changed matches with their new versions. Reopen them to take the answer of a question back.
  undo: Correction.pipe(S.Array, S.optionalKey),
}).pipe(
  $I.annoteSchema("CorrectionResult", {
    description: "The changed, skipped and conflicting observations from a bulk source review.",
  })
);
/**
 * Decoded bulk correction outcome, including any rows that need review again. See {@link CorrectionResult} for the codec and example.
 *
 * @category models
 * @since 0.0.0
 */
export type CorrectionResult = typeof CorrectionResult.Type;
/**
 * Library ignore entry with an opaque handle for clearing it and a short fingerprint for display.
 *
 * **Example** (Build a clear action from an ignore-list row)
 *
 * ```ts
 * import * as Effect from "effect/Effect"
 * import * as S from "effect/Schema"
 * import { Ignore } from "./Parties.model.js"
 *
 * export const action = Effect.gen(function* () {
 *   const ignore = yield* S.decodeEffect(Ignore)({ id: "ignore-17", prefix: "cafe17ba91ac" })
 *   return { label: "Clear " + ignore.prefix, payload: { id: ignore.id, revision: 9 } }
 * })
 * ```
 *
 * @category schemas
 * @since 0.0.0
 */
export const Ignore = S.Struct({ id: Id, prefix: S.String }).pipe(
  $I.annoteSchema("Ignore", { description: "An opaque handle and short fingerprint for a local ignore entry." })
);
/**
 * Decoded ignore-list row displayed at a library revision. See {@link Ignore} for the codec and example.
 *
 * @category models
 * @since 0.0.0
 */
export type Ignore = typeof Ignore.Type;
/**
 * Builds the bounded response schema for a list operation. Use the opaque next cursor with the same view to read another slice.
 *
 * **Example** (Decode a directory page and carry its cursor forward)
 *
 * ```ts
 * import * as Effect from "effect/Effect"
 * import * as S from "effect/Schema"
 * import { page, Summary, type Page } from "./Parties.model.js"
 *
 * export const nextPage = Effect.gen(function* () {
 *   const directory: Page<Summary> = yield* S.decodeEffect(page(Summary))({
 *     rows: [{ id: "party-quartz", name: "Quartz Demo Studio", kind: "organization", accounts: 1, items: 3, waiting: 1, unavailable: 0, cover: null, confirmed: 1 }],
 *     total: 2,
 *     next: "directory-page-2",
 *     revision: 8,
 *     partial: false,
 *   })
 *   return directory.next === null ? null : { cursor: directory.next, limit: 1 }
 * })
 * ```
 *
 * @category constructors
 * @since 0.0.0
 */
export const page = <A extends S.Top>(row: A) =>
  S.Struct({
    rows: S.Array(row).check(S.isMaxLength(100)),
    total: Count,
    next: S.NullOr(Id),
    revision: Count,
    partial: S.Boolean,
    changed: S.optionalKey(S.Boolean),
  });
/**
 * Decoded page with the total matching rows, the snapshot's revision and coverage, and a nullable continuation cursor. See {@link page} for an example.
 *
 * @category models
 * @since 0.0.0
 */
export type Page<A> = {
  readonly rows: ReadonlyArray<A>;
  readonly total: number;
  readonly next: string | null;
  readonly revision: number;
  readonly partial: boolean;
  /** The library changed since the previous page. Only callers that may continue over a change see it. */
  readonly changed?: boolean;
};
/**
 * A page of source matches, or all open questions of a party with an empty page when the request asked for questions.
 *
 * **Example** (Count the files that the questions cover)
 *
 * ```ts
 * import * as A from "effect/Array"
 * import * as N from "effect/Number"
 * import type { SourcePage } from "./Parties.model.js"
 *
 * export const covered = (page: SourcePage) => N.sumAll(A.map(page.questions ?? [], ({ files }) => files))
 * ```
 *
 * @category schemas
 * @since 0.0.0
 */
export const SourcePage = S.Struct({
  ...page(Association).fields,
  questions: SourceQuestion.pipe(S.Array, S.optionalKey),
}).pipe(
  $I.annoteSchema("SourcePage", { description: "Source matches of a party, or the questions that settle them." })
);
/**
 * Decoded page of source matches or questions. See {@link SourcePage} for the codec and example.
 *
 * @category models
 * @since 0.0.0
 */
export type SourcePage = typeof SourcePage.Type;
/**
 * Affected relationships and library-wide totals before explicit forgetting. The confirmation token belongs to this preview.
 *
 * **Example** (Summarize what forgetting a local item will remove)
 *
 * ```ts
 * import * as Effect from "effect/Effect"
 * import * as S from "effect/Schema"
 * import { ForgetPreview } from "./Parties.model.js"
 *
 * export const confirmation = Effect.gen(function* () {
 *   const preview = yield* S.decodeEffect(ForgetPreview)({
 *     rows: [{
 *       id: "copy-17",
 *       section: "copies",
 *       path: "/library/demo/quartz-17.jpg",
 *       available: true,
 *     }],
 *     total: 1,
 *     next: null,
 *     revision: 8,
 *     partial: false,
 *     token: "forget-preview-17",
 *     copies: 1,
 *     sources: 1,
 *     parties: 1,
 *     judgments: 1,
 *     references: 0,
 *   })
 *   const impact = { localCopies: preview.copies, judgments: preview.judgments }
 *   const confirm = { token: preview.token }
 *   return { impact, confirm }
 * })
 * ```
 *
 * @category schemas
 * @since 0.0.0
 */
export const ForgetPreview = S.Struct({
  ...page(Detail).fields,
  token: Id,
  copies: Count,
  sources: Count,
  parties: Count,
  judgments: Count,
  references: Count,
}).pipe(
  $I.annoteSchema("ForgetPreview", {
    description: "A page of affected relationships and library-wide totals for explicit forgetting.",
  })
);
/**
 * Decoded page and counts shown before confirming a forget operation. See {@link ForgetPreview} for the codec and example.
 *
 * @category models
 * @since 0.0.0
 */
export type ForgetPreview = typeof ForgetPreview.Type;
/**
 * Request filters for one party's local media. Omitting the cursor starts a fresh view with the selected filters.
 *
 * **Example** (Prepare the first page of confirmed images)
 *
 * ```ts
 * import * as Effect from "effect/Effect"
 * import * as S from "effect/Schema"
 * import { LibraryQuery } from "./Parties.model.js"
 *
 * export const payload = Effect.gen(function* () {
 *   const query = yield* S.decodeEffect(LibraryQuery)({
 *     partyId: "party-quartz",
 *     accountId: "acct-41",
 *     kind: "image",
 *     confirmed: true,
 *     limit: 24,
 *   })
 *   return yield* S.encodeEffect(LibraryQuery)(query)
 * })
 * ```
 *
 * @category schemas
 * @since 0.0.0
 */
export const LibraryQuery = S.Struct({
  ...party,
  ...paging,
  search: S.optionalKey(Search),
  accountId: S.optionalKey(Id),
  confirmed: S.optionalKey(S.Boolean),
  hideAbsent: S.optionalKey(S.Boolean),
  kind: S.optionalKey(kinds),
  references: S.optionalKey(S.Boolean),
  verdict: S.optionalKey(verdicts),
}).pipe(
  $I.annoteSchema("LibraryQuery", {
    description: "Account, media and appearance filters for the selected party’s local files.",
  })
);
/**
 * Decoded request filters shared by the library and appearance views. See {@link LibraryQuery} for the codec and example.
 *
 * @category models
 * @since 0.0.0
 */
export type LibraryQuery = typeof LibraryQuery.Type;

const collectionListings = LiteralKit([
  "highlights",
  "posts",
  "tagged",
  "gallery",
  "photos",
  "albums",
  "reels",
  "comments",
  "followers",
  "following",
]).pipe($I.annoteSchema("collectionListings", { description: "Listings selected for an explicit collection." }));

const bySite: Readonly<Record<string, readonly (typeof collectionListings.Type)[]>> = {
  instagram: ["posts", "highlights", "tagged", "comments", "followers", "following"],
  facebook: ["photos", "albums", "reels"],
  vsco: ["gallery"],
  tiktok: ["posts"],
};

/**
 * Listings available for an account, shared by the picker and the desktop queue.
 * Unknown sites have no actions.
 *
 * **Example** (Show only supported galleries)
 * ```ts
 * import { listingsForSite } from "./Parties.model.js"
 * export const listings = listingsForSite("vsco")
 * ```
 * @category utilities
 * @since 0.0.0
 */
export const listingsForSite = (site: string) => (R.has(bySite, site) ? (bySite[site] ?? []) : []);

/**
 * Progress for one explicitly selected listing, independent of download history.
 *
 * **Example** (Recognize a partial collection)
 * ```ts
 * import { Collection } from "./Parties.model.js"
 * import * as S from "effect/Schema"
 * export const known = S.is(Collection)({id:"run",accountId:"a",site:"instagram",handle:"quartz_demo",listing:"posts",status:"partial",count:2,startedAt:10,reason:"rate"})
 * ```
 * @category schemas
 * @since 0.0.0
 */
export const Collection = S.Struct({
  id: Id,
  accountId: Id,
  site: Id,
  handle: Id,
  listing: collectionListings,
  status: LiteralKit(["queued", "running", "partial", "observed", "unavailable", "cancelled"]),
  count: Count,
  startedAt: Count,
  reason: S.NullOr(Id),
}).pipe($I.annoteSchema("Collection", { description: "Progress and coverage of one selected listing." }));
/**
 * A single listing in the local collection log.
 * @category models
 * @since 0.0.0
 */
export type Collection = typeof Collection.Type;

/**
 * A source observation for a party or a file. Remote text is always plain text.
 *
 * **Example** (Decode a per-file tag)
 * ```ts
 * import { SocialRecord } from "./Parties.model.js"
 * import * as S from "effect/Schema"
 * export const tag = S.is(SocialRecord)({id:"tag",site:"instagram",account:"quartz_demo",kind:"file",text:"",observedAt:20,url:null,parent:null})
 * ```
 * @category schemas
 * @since 0.0.0
 */
export const SocialRecord = S.Struct({
  id: Id,
  site: Id,
  account: S.NullOr(Id),
  kind: LiteralKit(["caption", "comment", "file", "post", "coauthor", "followers", "following"]),
  text: S.String,
  observedAt: Count,
  url: S.NullOr(Locator),
  parent: S.NullOr(Id),
}).pipe(
  $I.annoteSchema("SocialRecord", {
    description: "One stored caption, reply, structured association or directional follow.",
  })
);
/**
 * A decoded piece of local social evidence.
 * @category models
 * @since 0.0.0
 */
export type SocialRecord = typeof SocialRecord.Type;

const healthScope = {
  ...optionalParty,
  accountId: S.optionalKey(Id),
  listing: S.optionalKey(Search),
  mappedId: S.optionalKey(Id),
  itemId: S.optionalKey(Id),
};
const source = {
  partyId: S.String,
  party: S.String,
  accountId: S.String,
  account: S.String,
  // A former account keeps its files. Nothing new is downloaded for it.
  standing: Profile.fields.standing,
  site: S.String,
  listing: S.String,
};

/**
 * Intersect the supplied library filters, with an empty selection covering all Parties.
 *
 * **Example** (Check a response field)
 * ```ts
 * import { HealthScope } from "./Parties.model.js"
 * import * as S from "effect/Schema"
 * export const isHealthScope = S.is(HealthScope)
 * ```
 * @category schemas
 * @since 0.0.0
 */
export const HealthScope = S.Struct(healthScope).pipe(
  $I.annoteSchema("HealthScope", {
    description: "Intersect the supplied library filters, with an empty selection covering all Parties.",
  })
);
/**
 * Intersect the supplied library filters, with an empty selection covering all Parties.
 * @category models
 * @since 0.0.0
 */
export type HealthScope = typeof HealthScope.Type;

/**
 * Best available evidence for a mapped post.
 *
 * **Example** (Check a response field)
 * ```ts
 * import { HealthState } from "./Parties.model.js"
 * import * as S from "effect/Schema"
 * export const isHealthState = S.is(HealthState)
 * ```
 * @category schemas
 * @since 0.0.0
 */
export const HealthState = LiteralKit([
  "present",
  "missing",
  "partial",
  "never",
  "unavailable",
  "unknown",
  "changed",
]).pipe($I.annoteSchema("HealthState", { description: "Best available evidence for a mapped post." }));
/**
 * Best available evidence for a mapped post.
 * @category models
 * @since 0.0.0
 */
export type HealthState = typeof HealthState.Type;

/**
 * Mapped posts grouped by evidence state.
 *
 * **Example** (Check a response field)
 * ```ts
 * import { HealthCounts } from "./Parties.model.js"
 * import * as S from "effect/Schema"
 * export const isHealthCounts = S.is(HealthCounts)
 * ```
 * @category schemas
 * @since 0.0.0
 */
export const HealthCounts = S.Struct({
  present: Count,
  missing: Count,
  partial: Count,
  never: Count,
  unavailable: Count,
  unknown: Count,
  changed: Count,
}).pipe($I.annoteSchema("HealthCounts", { description: "Mapped posts grouped by evidence state." }));
/**
 * Mapped posts grouped by evidence state.
 * @category models
 * @since 0.0.0
 */
export type HealthCounts = typeof HealthCounts.Type;

/**
 * Files behind the mapped posts. `listed` sums the known totals and `missing` the listed files that are not here.
 * `uncounted` posts have no known total. `sourceChanged` posts no longer list a file that they listed before.
 *
 * **Example** (Check a file total)
 * ```ts
 * import { HealthMedia } from "./Parties.model.js"
 * import * as S from "effect/Schema"
 * export const isHealthMedia = S.is(HealthMedia)
 * ```
 * @category schemas
 * @since 0.0.0
 */
export const HealthMedia = S.Struct({
  listed: Count,
  saved: Count,
  missing: Count,
  uncounted: Count,
  sourceChanged: Count,
}).pipe($I.annoteSchema("HealthMedia", { description: "File totals and changed sources of mapped posts." }));
/**
 * Decoded file totals of mapped posts. See {@link HealthMedia} for the codec and example.
 * @category models
 * @since 0.0.0
 */
export type HealthMedia = typeof HealthMedia.Type;

/**
 * Progress and scope of the latest filesystem check.
 *
 * **Example** (Check a response field)
 * ```ts
 * import { HealthScan } from "./Parties.model.js"
 * import * as S from "effect/Schema"
 * export const isHealthScan = S.is(HealthScan)
 * ```
 * @category schemas
 * @since 0.0.0
 */
export const HealthScan = S.Struct({
  phase: LiteralKit(["idle", "running", "paused", "complete", "failed"]),
  checked: Count,
  total: Count,
  updatedAt: Count,
  scope: HealthScope,
}).pipe($I.annoteSchema("HealthScan", { description: "Progress and scope of the latest filesystem check." }));
/**
 * Progress and scope of the latest filesystem check.
 * @category models
 * @since 0.0.0
 */
export type HealthScan = typeof HealthScan.Type;

/**
 * Coverage of a mapped post and its missing members.
 *
 * **Example** (Check a response field)
 * ```ts
 * import { HealthRow } from "./Parties.model.js"
 * import * as S from "effect/Schema"
 * export const isHealthRow = S.is(HealthRow)
 * ```
 * @category schemas
 * @since 0.0.0
 */
export const HealthRow = S.Struct({
  ...source,
  mappedId: Id,
  post: S.String,
  state: HealthState,
  expected: S.NullOr(Count),
  saved: Count,
  missing: Count,
  members: S.Array(S.Struct({ itemId: Id, name: S.String })),
}).pipe($I.annoteSchema("HealthRow", { description: "Coverage of a mapped post and its missing members." }));
/**
 * Coverage of a mapped post and its missing members.
 * @category models
 * @since 0.0.0
 */
export type HealthRow = typeof HealthRow.Type;

/**
 * Coverage totals, source breakdown and a page of mapped posts.
 *
 * **Example** (Check a response field)
 * ```ts
 * import { HealthReport } from "./Parties.model.js"
 * import * as S from "effect/Schema"
 * export const isHealthReport = S.is(HealthReport)
 * ```
 * @category schemas
 * @since 0.0.0
 */
export const HealthReport = S.Struct({
  counts: HealthCounts,
  media: HealthMedia,
  sources: S.Array(S.Struct({ ...source, counts: HealthCounts, media: HealthMedia })),
  rows: S.Array(HealthRow),
  total: Count,
  scan: HealthScan,
}).pipe(
  $I.annoteSchema("HealthReport", { description: "Coverage totals, source breakdown and a page of mapped posts." })
);
/**
 * Coverage totals, source breakdown and a page of mapped posts.
 * @category models
 * @since 0.0.0
 */
export type HealthReport = typeof HealthReport.Type;

/**
 * One request for the original files of one party. The desktop finds the folder and keeps the preview, so a caller names
 * neither a path nor a file. Repair takes the token of a preview, and restore takes the token of a repair.
 *
 * **Example** (Request a repair that was reviewed before)
 * ```ts
 * import { OriginalCommand } from "./Parties.model.js"
 * import * as S from "effect/Schema"
 * export const request = S.decodeEffect(OriginalCommand)({ partyId: "party-quartz", action: "repair", token: "reviewed" })
 * ```
 * @category schemas
 * @since 0.0.0
 */
export const OriginalCommand = S.Struct({
  ...party,
  action: LiteralKit(["status", "scan", "preview", "repair", "restore", "derivatives", "export"]),
  token: S.optionalKey(Id),
})
  .check(
    S.makeFilter(({ action, token }) =>
      token !== undefined || (action !== "repair" && action !== "restore") ? true : "Repair and restore need a token"
    )
  )
  .pipe($I.annoteSchema("OriginalCommand", { description: "A check or repair of the original files of one party." }));
/**
 * One request for the original files of one party.
 * @category models
 * @since 0.0.0
 */
export type OriginalCommand = typeof OriginalCommand.Type;

/**
 * State of the original files of one party and the rows that a person can review. A preview or a repair adds the token
 * for the step that follows it.
 *
 * **Example** (Check a response field)
 * ```ts
 * import { OriginalReport } from "./Parties.model.js"
 * import * as S from "effect/Schema"
 * export const isOriginalReport = S.is(OriginalReport)
 * ```
 * @category schemas
 * @since 0.0.0
 */
export const OriginalReport = S.Struct({
  state: LiteralKit(["unscanned", "complete", "partial", "unavailable"]),
  files: Count,
  bytes: Count,
  /** Files with at least one verified source. */
  linked: Count,
  unknown: Count,
  metadataGaps: Count,
  multiSource: Count,
  /** Groups of files with the same content. */
  duplicateGroups: Count,
  /** Pairs that look alike. Only a person can say whether they belong together. */
  derivativePairs: Count,
  review: Count,
  rows: S.Array(
    S.Struct({
      kind: LiteralKit(["duplicate", "derivative", "match", "review"]),
      path: S.String,
      other: S.String,
      source: S.String,
    })
  ),
  token: S.optionalKey(Id),
  restored: S.optionalKey(Count),
  repaired: S.optionalKey(Count),
  /** Where the local report was saved. */
  exported: S.optionalKey(S.String),
  /** The rows leave out some of what was found. */
  truncated: S.optionalKey(S.Boolean),
}).pipe(
  $I.annoteSchema("OriginalReport", { description: "Totals and review rows for the original files of one party." })
);
/**
 * Totals and review rows for the original files of one party.
 * @category models
 * @since 0.0.0
 */
export type OriginalReport = typeof OriginalReport.Type;

/**
 * One-use approval token and counts of saved download tasks.
 *
 * **Example** (Check a response field)
 * ```ts
 * import { HealthPreview } from "./Parties.model.js"
 * import * as S from "effect/Schema"
 * export const isHealthPreview = S.is(HealthPreview)
 * ```
 * @category schemas
 * @since 0.0.0
 */
export const HealthPreview = S.Struct({
  token: Id,
  eligible: Count,
  queued: Count,
  unavailable: Count,
  failed: Count,
}).pipe(
  $I.annoteSchema("HealthPreview", { description: "One-use approval token and counts of saved download tasks." })
);
/**
 * One-use approval token and counts of saved download tasks.
 * @category models
 * @since 0.0.0
 */
export type HealthPreview = typeof HealthPreview.Type;

/**
 * Queue admissions after rechecking a confirmed selection.
 *
 * **Example** (Check a response field)
 * ```ts
 * import { HealthResult } from "./Parties.model.js"
 * import * as S from "effect/Schema"
 * export const isHealthResult = S.is(HealthResult)
 * ```
 * @category schemas
 * @since 0.0.0
 */
export const HealthResult = S.Struct({ admitted: Count, skipped: Count, failed: Count }).pipe(
  $I.annoteSchema("HealthResult", { description: "Queue admissions after rechecking a confirmed selection." })
);
/**
 * Queue admissions after rechecking a confirmed selection.
 * @category models
 * @since 0.0.0
 */
export type HealthResult = typeof HealthResult.Type;

/**
 * Choose whether to acquire new posts, recover loss or complete galleries.
 *
 * **Example** (Check a download value)
 * ```ts
 * import { DownloadPolicy } from "./Parties.model.js"
 * import * as S from "effect/Schema"
 * export const isDownloadPolicy = S.is(DownloadPolicy)
 * ```
 * @category schemas
 * @since 0.0.0
 */
export const DownloadPolicy = LiteralKit(["new", "missing", "partial", "all"]).pipe(
  $I.annoteSchema("DownloadPolicy", {
    description: "Choose whether to acquire new posts, recover loss or complete galleries.",
  })
);
/**
 * Choose whether to acquire new posts, recover loss or complete galleries.
 * @category models
 * @since 0.0.0
 */
export type DownloadPolicy = typeof DownloadPolicy.Type;

/**
 * Select whole posts whose known media matches this filter.
 *
 * **Example** (Check a download value)
 * ```ts
 * import { DownloadMedia } from "./Parties.model.js"
 * import * as S from "effect/Schema"
 * export const isDownloadMedia = S.is(DownloadMedia)
 * ```
 * @category schemas
 * @since 0.0.0
 */
export const DownloadMedia = LiteralKit(["all", "image", "video"]).pipe(
  $I.annoteSchema("DownloadMedia", { description: "Select whole posts whose known media matches this filter." })
);
/**
 * Select whole posts whose known media matches this filter.
 * @category models
 * @since 0.0.0
 */
export type DownloadMedia = typeof DownloadMedia.Type;

/**
 * Held downloads of one batch. Without taskIds it names all of them.
 *
 * **Example** (Check a download value)
 * ```ts
 * import { DownloadReview } from "./Parties.model.js"
 * import * as S from "effect/Schema"
 * export const isDownloadReview = S.is(DownloadReview)
 * ```
 * @category schemas
 * @since 0.0.0
 */
export const DownloadReview = S.Struct({
  batchId: Id.annotate({ description: "id of the batch from list_party_download_batches." }),
  taskIds: S.optionalKey(
    S.Array(Id).annotate({ description: "Only these held downloads: taskId of items with state review." })
  ),
}).pipe(
  $I.annoteSchema("DownloadReview", {
    description: "Held downloads of one batch. Without taskIds it names all of them.",
  })
);
/**
 * Held downloads of one batch. Without taskIds it names all of them.
 * @category models
 * @since 0.0.0
 */
export type DownloadReview = typeof DownloadReview.Type;

/**
 * Choose downloads by hand. Only the main process starts a party update, so this cannot name one.
 *
 * **Example** (Check a manual choice)
 *
 * ```ts
 * import * as S from "effect/Schema"
 * import { ManualDownloadScope } from "./Parties.model.js"
 *
 * export const isManualDownloadScope = S.is(ManualDownloadScope)
 * ```
 *
 * @category schemas
 * @since 0.0.0
 */
export const ManualDownloadScope = S.Struct({
  partyIds: S.Array(Id),
  accountIds: S.Array(Id),
  listings: S.Array(Search),
  policy: DownloadPolicy,
  media: DownloadMedia,
  review: S.optionalKey(
    DownloadReview.annotate({
      description:
        "Preview only the held downloads (state review) of this batch. The other choices do not narrow or widen it. Pass the scope of that batch along with it.",
    })
  ),
}).pipe(
  $I.annoteSchema("ManualDownloadScope", {
    description: "Intersect owner, account and listing selections. Empty lists allow all values.",
  })
);

/**
 * Runtime type for {@link ManualDownloadScope}.
 *
 * @category schemas
 * @since 0.0.0
 */
export type ManualDownloadScope = typeof ManualDownloadScope.Type;

/**
 * Intersect owner, account and listing selections. Empty lists allow all values.
 *
 * **Example** (Check a download value)
 * ```ts
 * import { DownloadScope } from "./Parties.model.js"
 * import * as S from "effect/Schema"
 * export const isDownloadScope = S.is(DownloadScope)
 * ```
 * @category schemas
 * @since 0.0.0
 */
export const DownloadScope = S.Struct({
  ...ManualDownloadScope.fields,
  // Set only by the update of a party page. Its downloads are staged, checked and added without replacing a file.
  partyUpdateId: S.optionalKey(Id),
}).pipe(
  $I.annoteSchema("DownloadScope", {
    description: "Intersect owner, account and listing selections. Empty lists allow all values.",
  })
);
/**
 * Intersect owner, account and listing selections. Empty lists allow all values.
 * @category models
 * @since 0.0.0
 */
export type DownloadScope = typeof DownloadScope.Type;

/**
 * One repair that fetches a whole gallery again. It starts only when approved.
 *
 * **Example** (Check a download value)
 * ```ts
 * import { DownloadGallery } from "./Parties.model.js"
 * import * as S from "effect/Schema"
 * export const isDownloadGallery = S.is(DownloadGallery)
 * ```
 * @category schemas
 * @since 0.0.0
 */
export const DownloadGallery = S.Struct({
  /** Pass it in `galleries` of StartDownloads. */
  id: Id,
  /** Count the union of these keys across approved galleries in addition to the eligible posts. */
  additionalPosts: S.Array(S.String),
  partyIds: S.Array(Id),
  site: S.String,
  post: S.String,
  url: S.String,
  // Files of the post that are here and that are gone. Null when the evidence cannot tell.
  present: S.NullOr(Count),
  missing: S.NullOr(Count),
  // At most this many files may download again. Null when the total is unknown.
  files: S.NullOr(Count),
  bytes: S.NullOr(Count),
  path: S.String,
  // Set when the parties of this gallery use different folders.
  conflictId: S.optionalKey(Id),
}).pipe(
  $I.annoteSchema("DownloadGallery", {
    description: "One repair that fetches a whole gallery again. It starts only when approved.",
  })
);
/**
 * One repair that fetches a whole gallery again. It starts only when approved.
 * @category models
 * @since 0.0.0
 */
export type DownloadGallery = typeof DownloadGallery.Type;

/**
 * Exact totals of all whole-gallery repairs in a preview, also of those that the list leaves out.
 *
 * **Example** (Check a download value)
 * ```ts
 * import { DownloadRepairs } from "./Parties.model.js"
 * import * as S from "effect/Schema"
 * export const isDownloadRepairs = S.is(DownloadRepairs)
 * ```
 * @category schemas
 * @since 0.0.0
 */
export const DownloadRepairs = S.Struct({
  downloads: Count,
  posts: Count,
  /** Distinct gallery posts not covered by an eligible download. */
  additionalPosts: Count,
  // Sum of the known values, and the galleries without one.
  missing: Count,
  unknownMissing: Count,
  files: Count,
  unknownFiles: Count,
  knownBytes: Count,
  unknownSizes: Count,
}).pipe(
  $I.annoteSchema("DownloadRepairs", {
    description: "Exact totals of all whole-gallery repairs in a preview, also of those that the list leaves out.",
  })
);
/**
 * Exact totals of all whole-gallery repairs in a preview, also of those that the list leaves out.
 * @category models
 * @since 0.0.0
 */
export type DownloadRepairs = typeof DownloadRepairs.Type;

/**
 * Downloads that several parties share while their folders differ. One choice covers the group.
 *
 * **Example** (Check a download value)
 * ```ts
 * import { DownloadConflict } from "./Parties.model.js"
 * import * as S from "effect/Schema"
 * export const isDownloadConflict = S.is(DownloadConflict)
 * ```
 * @category schemas
 * @since 0.0.0
 */
export const DownloadConflict = S.Struct({
  id: Id,
  folders: S.Array(S.Struct({ path: S.String, free: S.NullOr(Count), partyIds: S.Array(Id) })),
  // Downloads that start without further approval, and whole-gallery repairs. A group without the
  // former needs a choice only when one of its galleries is approved.
  downloads: Count,
  galleries: Count,
}).pipe(
  $I.annoteSchema("DownloadConflict", {
    description: "Downloads that several parties share while their folders differ. One choice covers the group.",
  })
);
/**
 * Downloads that several parties share while their folders differ. One choice covers the group.
 * @category models
 * @since 0.0.0
 */
export type DownloadConflict = typeof DownloadConflict.Type;

/**
 * What one party contributes to a preview. Shared downloads count for each party, so never add these up.
 *
 * **Example** (Check a download value)
 * ```ts
 * import { DownloadPreviewParty } from "./Parties.model.js"
 * import * as S from "effect/Schema"
 * export const isDownloadPreviewParty = S.is(DownloadPreviewParty)
 * ```
 * @category schemas
 * @since 0.0.0
 */
export const DownloadPreviewParty = S.Struct({
  ...party,
  name: S.String,
  posts: Count,
  downloads: Count,
  shared: Count,
  galleries: Count,
}).pipe(
  $I.annoteSchema("DownloadPreviewParty", {
    description:
      "What one party contributes to a preview. Shared downloads count for each party, so never add these up.",
  })
);
/**
 * What one party contributes to a preview. Shared downloads count for each party, so never add these up.
 * @category models
 * @since 0.0.0
 */
export type DownloadPreviewParty = typeof DownloadPreviewParty.Type;

/**
 * Posts, downloads and files of a short-lived selection, with the choices that its start needs.
 *
 * **Example** (Check a download value)
 * ```ts
 * import { DownloadPreview } from "./Parties.model.js"
 * import * as S from "effect/Schema"
 * export const isDownloadPreview = S.is(DownloadPreview)
 * ```
 * @category schemas
 * @since 0.0.0
 */
export const DownloadPreview = S.Struct({
  token: Id,
  /** Distinct posts behind the eligible downloads. */
  posts: Count,
  /** Downloads that start without approving a gallery, each counted once. */
  eligible: Count,
  /** Files expected from those downloads. The total is known only while unknown is 0. */
  files: S.Struct({ known: Count, unknown: Count }),
  excluded: Count,
  unavailable: Count,
  // Posts whose saved files were not checked. Present only when there are some.
  unknownFiles: S.optionalKey(Count),
  /** shared plus queued. */
  duplicates: Count,
  /** Repeated sources of a download that this preview counts once. */
  shared: Count,
  /** Left out, because Downloads or another batch has them already. */
  queued: Count,
  knownBytes: Count,
  unknownSizes: Count,
  /** Every possible folder with its eligible downloads. Folders of an open conflict have those left out. */
  destinations: S.Array(S.Struct({ path: S.String, free: S.NullOr(Count), downloads: Count })),
  conflicts: S.Array(DownloadConflict),
  repairs: DownloadRepairs,
  /** The first 500 repairs. All of them are unchecked until approved. */
  galleries: S.Array(DownloadGallery),
  parties: S.Array(DownloadPreviewParty),
}).pipe(
  $I.annoteSchema("DownloadPreview", {
    description: "Posts, downloads and files of a short-lived selection, with the choices that its start needs.",
  })
);
/**
 * Posts, downloads and files of a short-lived selection, with the choices that its start needs.
 * @category models
 * @since 0.0.0
 */
export type DownloadPreview = typeof DownloadPreview.Type;

/**
 * Why a download was held or skipped. wider: it would fetch more files than approved, or some of them again. source: the saved post changed or is gone. account: the account left the party or is no longer live. files: the evidence about its files changed or is unclear. destination: its folder changed. duplicate: Downloads or another batch has it. cancelled: its batch was cancelled. stopped: it was cancelled in Downloads. replaced: a later preview took it over.
 *
 * **Example** (Check a download value)
 * ```ts
 * import { DownloadReason } from "./Parties.model.js"
 * import * as S from "effect/Schema"
 * export const isDownloadReason = S.is(DownloadReason)
 * ```
 * @category schemas
 * @since 0.0.0
 */
export const DownloadReason = LiteralKit([
  // Holds. A fresh preview has to approve them.
  "wider",
  "source",
  "account",
  "files",
  "destination",
  // Skips.
  "duplicate",
  "cancelled",
  "stopped",
  "replaced",
]).pipe(
  $I.annoteSchema("DownloadReason", {
    description:
      "Why a download was held or skipped. wider: it would fetch more files than approved, or some of them again. source: the saved post changed or is gone. account: the account left the party or is no longer live. files: the evidence about its files changed or is unclear. destination: its folder changed. duplicate: Downloads or another batch has it. cancelled: its batch was cancelled. stopped: it was cancelled in Downloads. replaced: a later preview took it over.",
  })
);
/**
 * Why a download was held or skipped. wider: it would fetch more files than approved, or some of them again. source: the saved post changed or is gone. account: the account left the party or is no longer live. files: the evidence about its files changed or is unclear. destination: its folder changed. duplicate: Downloads or another batch has it. cancelled: its batch was cancelled. stopped: it was cancelled in Downloads. replaced: a later preview took it over.
 * @category models
 * @since 0.0.0
 */
export type DownloadReason = typeof DownloadReason.Type;

/**
 * Local check after a transfer. waiting: not checked yet. complete: all expected files are here. incomplete: files are confirmed missing or fewer than expected. unavailable: the drive cannot be read. unknown: the evidence cannot tell, or an older version did not check.
 *
 * **Example** (Check a download value)
 * ```ts
 * import { DownloadFileState } from "./Parties.model.js"
 * import * as S from "effect/Schema"
 * export const isDownloadFileState = S.is(DownloadFileState)
 * ```
 * @category schemas
 * @since 0.0.0
 */
export const DownloadFileState = LiteralKit(["waiting", "complete", "incomplete", "unavailable", "unknown"]).pipe(
  $I.annoteSchema("DownloadFileState", {
    description:
      "Local check after a transfer. waiting: not checked yet. complete: all expected files are here. incomplete: files are confirmed missing or fewer than expected. unavailable: the drive cannot be read. unknown: the evidence cannot tell, or an older version did not check.",
  })
);
/**
 * Local check after a transfer. waiting: not checked yet. complete: all expected files are here. incomplete: files are confirmed missing or fewer than expected. unavailable: the drive cannot be read. unknown: the evidence cannot tell, or an older version did not check.
 * @category models
 * @since 0.0.0
 */
export type DownloadFileState = typeof DownloadFileState.Type;

/**
 * Files of one finished download that are on disk. expected is null when the total is not known.
 *
 * **Example** (Check a download value)
 * ```ts
 * import { DownloadFileCheck } from "./Parties.model.js"
 * import * as S from "effect/Schema"
 * export const isDownloadFileCheck = S.is(DownloadFileCheck)
 * ```
 * @category schemas
 * @since 0.0.0
 */
export const DownloadFileCheck = S.Struct({
  state: DownloadFileState,
  present: Count,
  missing: Count,
  expected: S.NullOr(Count),
}).pipe(
  $I.annoteSchema("DownloadFileCheck", {
    description: "Files of one finished download that are on disk. expected is null when the total is not known.",
  })
);
/**
 * Files of one finished download that are on disk. expected is null when the total is not known.
 * @category models
 * @since 0.0.0
 */
export type DownloadFileCheck = typeof DownloadFileCheck.Type;

/**
 * Local checks of finished downloads. The states count downloads. present, missing and expected count files.
 *
 * **Example** (Check a download value)
 * ```ts
 * import { DownloadFileProgress } from "./Parties.model.js"
 * import * as S from "effect/Schema"
 * export const isDownloadFileProgress = S.is(DownloadFileProgress)
 * ```
 * @category schemas
 * @since 0.0.0
 */
export const DownloadFileProgress = S.Struct({
  waiting: Count,
  complete: Count,
  incomplete: Count,
  unavailable: Count,
  unknown: Count,
  present: Count,
  missing: Count,
  // Null until every finished download was checked and has a known total.
  expected: S.NullOr(Count),
}).pipe(
  $I.annoteSchema("DownloadFileProgress", {
    description:
      "Local checks of finished downloads. The states count downloads. present, missing and expected count files.",
  })
);
/**
 * Local checks of finished downloads. The states count downloads. present, missing and expected count files.
 * @category models
 * @since 0.0.0
 */
export type DownloadFileProgress = typeof DownloadFileProgress.Type;

/**
 * State of one download in a batch. review waits for a fresh approval. present needed no transfer.
 *
 * **Example** (Check a download value)
 * ```ts
 * import { DownloadItemState } from "./Parties.model.js"
 * import * as S from "effect/Schema"
 * export const isDownloadItemState = S.is(DownloadItemState)
 * ```
 * @category schemas
 * @since 0.0.0
 */
export const DownloadItemState = LiteralKit([
  "pending",
  "active",
  "completed",
  "failed",
  "review",
  "present",
  "skipped",
]).pipe(
  $I.annoteSchema("DownloadItemState", {
    description: "State of one download in a batch. review waits for a fresh approval. present needed no transfer.",
  })
);
/**
 * State of one download in a batch. review waits for a fresh approval. present needed no transfer.
 * @category models
 * @since 0.0.0
 */
export type DownloadItemState = typeof DownloadItemState.Type;

/**
 * One download of a batch with its queue task. `inQueue` is false when the task was never added or was removed, so
 * nothing can be read about it.
 *
 * **Example** (Collect the downloads that need a new approval)
 * ```ts
 * import type { DownloadBatchItem } from "./Parties.model.js"
 * export const held = (item: DownloadBatchItem) => item.state === "review"
 * ```
 * @category schemas
 * @since 0.0.0
 */
export const DownloadBatchItem = S.Struct({
  taskId: Id,
  state: DownloadItemState,
  // Null for the other states and for skips of an older version.
  reason: S.NullOr(DownloadReason),
  ...party,
  /** Everyone who shares this download. Only the first owner is known for batches of an older version. */
  partyIds: S.Array(Id),
  accountId: Id,
  mappedId: Id,
  site: S.String,
  post: S.String,
  url: S.String,
  path: S.String,
  // Only for completed downloads.
  files: S.optionalKey(DownloadFileCheck),
  inQueue: S.Boolean,
}).pipe(
  $I.annoteSchema("DownloadBatchItem", {
    description: "One download of a batch, its result and whether the queue holds its task.",
  })
);
/**
 * One download of a batch. See {@link DownloadBatchItem} for the codec.
 * @category models
 * @since 0.0.0
 */
export type DownloadBatchItem = typeof DownloadBatchItem.Type;

const downloadCounts = {
  // Every download is in exactly one of the seven states, so they add up to total.
  total: Count,
  pending: Count,
  active: Count,
  completed: Count,
  failed: Count,
  review: Count,
  present: Count,
  skipped: Count,
};

/**
 * Progress of one party in a batch, including the downloads that it shares. Never add parties up.
 *
 * **Example** (Check a download value)
 * ```ts
 * import { DownloadPartyProgress } from "./Parties.model.js"
 * import * as S from "effect/Schema"
 * export const isDownloadPartyProgress = S.is(DownloadPartyProgress)
 * ```
 * @category schemas
 * @since 0.0.0
 */
export const DownloadPartyProgress = S.Struct({
  ...party,
  // Null when the party no longer exists.
  name: S.NullOr(S.String),
  // Null for batches of an older version, which did not record it.
  posts: S.NullOr(Count),
  ...downloadCounts,
  /** Downloads that other parties of the batch share. */
  shared: Count,
  /** The chosen folders, also those of another party for shared downloads. */
  folders: S.Array(S.Struct({ path: S.String, downloads: Count, shared: Count })),
  files: DownloadFileProgress,
}).pipe(
  $I.annoteSchema("DownloadPartyProgress", {
    description: "Progress of one party in a batch, including the downloads that it shares. Never add parties up.",
  })
);
/**
 * Progress of one party in a batch, including the downloads that it shares. Never add parties up.
 * @category models
 * @since 0.0.0
 */
export type DownloadPartyProgress = typeof DownloadPartyProgress.Type;

/**
 * Durable acquisition progress for a confirmed scope. `items` accompanies a single requested batch, and `changed`
 * a control request.
 *
 * **Example** (Check a download value)
 * ```ts
 * import { DownloadBatch } from "./Parties.model.js"
 * import * as S from "effect/Schema"
 * export const isDownloadBatch = S.is(DownloadBatch)
 * ```
 * @category schemas
 * @since 0.0.0
 */
export const DownloadBatch = S.Struct({
  id: Id,
  scope: DownloadScope,
  createdAt: Count,
  phase: batchPhase,
  reason: S.NullOr(S.String),
  posts: S.NullOr(Count),
  ...downloadCounts,
  files: DownloadFileProgress,
  /** False for a batch of an older version that may hold parties nobody recorded. */
  partiesKnown: S.Boolean,
  /** Everyone affected. A request with partyId gets only that party here; affected counts them all. */
  parties: S.Array(DownloadPartyProgress),
  affected: Count,
  /** Several parties are affected, or an older version did not record who is. */
  shared: S.Boolean,
  changed: S.optionalKey(S.Boolean),
  /** Failed, held, active, incomplete and other downloads in this order. With partyId only those of that party. */
  items: DownloadBatchItem.pipe(S.Array, S.optionalKey),
  /** Pass it as itemsOffset for the next items. Null after the last one. */
  nextItemsOffset: S.NullOr(Count).pipe(S.optionalKey),
}).pipe($I.annoteSchema("DownloadBatch", { description: "Durable acquisition progress for a confirmed scope." }));
/**
 * Durable acquisition progress for a confirmed scope.
 * @category models
 * @since 0.0.0
 */
export type DownloadBatch = typeof DownloadBatch.Type;

/**
 * Result of linking downloads to parties by hand. Files join a party once their download has finished.
 *
 * **Example** (Count accepted downloads)
 *
 * ```ts
 * import type { LinkResult } from "./Parties.model.js"
 * export const accepted = (result: LinkResult) => result.linked + result.waiting
 * ```
 *
 * @category schemas
 * @since 0.0.0
 */
export const LinkResult = S.Struct({
  linked: Count,
  waiting: Count,
  missing: Count,
  already: S.Array(S.Struct({ partyId: Id, taskIds: S.Array(Id) })),
  restored: S.Array(S.Struct({ partyId: Id, itemId: Id, version: Count })),
}).pipe(
  $I.annoteSchema("LinkResult", {
    description:
      "Downloads that have finished, still have to finish or have no file to link (removed, failed, cancelled or without a saved file), the links each party already had, and the unlinked files that those links bring back.",
  })
);
/**
 * Decoded result of a manual link request. See {@link LinkResult} for the codec.
 *
 * @category models
 * @since 0.0.0
 */
export type LinkResult = typeof LinkResult.Type;

/**
 * Address of a post or media file to download into a party. It may be much longer than an account address, because file
 * servers put a signature into it. The window sorts out longer addresses with this codec before it sends the rest.
 *
 * **Example** (Keep the addresses that one request accepts)
 *
 * ```ts
 * import * as Arr from "effect/Array"
 * import * as S from "effect/Schema"
 * import { MediaAddress } from "./Parties.model.js"
 * export const accepted = (urls: ReadonlyArray<string>) => Arr.filter(urls, S.is(MediaAddress))
 * ```
 *
 * @category schemas
 * @since 0.0.0
 */
export const MediaAddress = S.String.check(S.isMaxLength(8192)).pipe(
  $I.annoteSchema("MediaAddress", { description: "The full http or https address of a post or media file." })
);
/**
 * Decoded address of a post or media file. See {@link MediaAddress} for the codec and example.
 *
 * @category models
 * @since 0.0.0
 */
export type MediaAddress = typeof MediaAddress.Type;

/**
 * Outcome of adding post and media links to a party. `started` downloads are new, `existing` ones were already saved or
 * under way. `unlinked` names the downloads that the library refused to link and why; the links after them were not
 * tried. A skipped profile link carries its resolved address, because linking that account is a separate step. The
 * reason `folder` means that the folder of the party is gone, as after its drive was unplugged.
 *
 * **Example** (Find the profile links that still need an account link)
 *
 * ```ts
 * import * as Arr from "effect/Array"
 * import type { AddLinksResult } from "./Parties.model.js"
 * export const profiles = (result: AddLinksResult) =>
 *   Arr.filter(result.skipped, (row) => row.reason === "profile")
 * ```
 *
 * @category schemas
 * @since 0.0.0
 */
export const AddLinksResult = S.Struct({
  started: S.Array(Id),
  existing: S.Array(Id),
  link: LinkResult,
  unlinked: S.optionalKey(S.Struct({ code: FailureCode, taskIds: S.Array(Id) })),
  skipped: S.Array(
    S.Struct({
      url: S.String,
      reason: LiteralKit(["profile", "collection", "folder", "failed"]),
      message: S.NullOr(S.String),
    })
  ),
}).pipe(
  $I.annoteSchema("AddLinksResult", {
    description:
      "Downloads started or found for the links, their party links or refusal, and the links that were not downloaded.",
  })
);
/**
 * Decoded outcome of adding links to a party. See {@link AddLinksResult} for the codec.
 *
 * @category models
 * @since 0.0.0
 */
export type AddLinksResult = typeof AddLinksResult.Type;

/**
 * A web page about a party that is not one of its social accounts, such as a portfolio or a film database entry. It is a
 * bookmark: VidBeep opens it in the browser and never reads it. Several parties may keep the same page. Without a label
 * the host name stands for it.
 *
 * **Example** (Name a saved website)
 *
 * ```ts
 * import * as Effect from "effect/Effect"
 * import * as S from "effect/Schema"
 * import { PartyWebsite } from "./Parties.model.js"
 * import { websiteHost } from "./PartyAddresses.model.js"
 *
 * export const title = Effect.gen(function* () {
 *   const website = yield* S.decodeEffect(PartyWebsite)({
 *     id: "website-4",
 *     partyId: "party-quartz",
 *     url: "https://www.quartz-demo.example/work",
 *     label: null,
 *   })
 *   return website.label ?? websiteHost(website.url)
 * })
 * ```
 *
 * @category schemas
 * @since 0.0.0
 */
export const PartyWebsite = S.Struct({ id: Id, partyId: Id, url: Locator, label: S.NullOr(Search) }).pipe(
  $I.annoteSchema("PartyWebsite", {
    description: "A web page saved with a party, and the name that the operator gave it.",
  })
);
/**
 * Decoded website of a party. See {@link PartyWebsite} for the codec and example.
 *
 * @category models
 * @since 0.0.0
 */
export type PartyWebsite = typeof PartyWebsite.Type;

/**
 * Outcome of saving websites with a party. `existing` pages were saved before, perhaps under a different spelling of the
 * address. A refused address keeps the spelling of the request. The reason `account` means that it is a social profile,
 * which is linked as an account instead.
 *
 * **Example** (Find the addresses that are accounts)
 *
 * ```ts
 * import * as Arr from "effect/Array"
 * import type { AddWebsitesResult } from "./Parties.model.js"
 * export const accounts = (result: AddWebsitesResult) =>
 *   Arr.filter(result.refused, (row) => row.reason === "account")
 * ```
 *
 * @category schemas
 * @since 0.0.0
 */
export const AddWebsitesResult = S.Struct({
  added: S.Array(PartyWebsite),
  existing: S.Array(PartyWebsite),
  refused: S.Array(S.Struct({ url: Locator, reason: LiteralKit(["account", ...AddressProblem.literals]) })),
}).pipe(
  $I.annoteSchema("AddWebsitesResult", {
    description: "The websites that are new, those that the party had already and the addresses that were not saved.",
  })
);
/**
 * Decoded outcome of saving websites with a party. See {@link AddWebsitesResult} for the codec and example.
 *
 * @category models
 * @since 0.0.0
 */
export type AddWebsitesResult = typeof AddWebsitesResult.Type;

/**
 * Payload codecs for the Parties procedures, keyed by their short method names. Each codec validates the shape used by its RPC.
 *
 * **Example** (Validate directory creation and versioned source review payloads)
 *
 * ```ts
 * import * as Effect from "effect/Effect"
 * import * as S from "effect/Schema"
 * import { requests, type Request } from "./Parties.model.js"
 *
 * export const payloads = Effect.gen(function* () {
 *   const create: Request<"Create"> = yield* S.decodeEffect(requests.Create)({
 *     name: "  Quartz Demo Studio  ",
 *     kind: "organization",
 *     requestId: "create-17",
 *   })
 *   const review: Request<"ResolveSources"> = yield* S.decodeEffect(requests.ResolveSources)({
 *     partyId: "party-quartz",
 *     action: "attach",
 *     rows: [{ id: "obs-17", version: 3 }],
 *   })
 *   return { create, review }
 * })
 * ```
 *
 * @category contracts
 * @since 0.0.0
 */
export const requests = {
  ...connectionRequests,
  ...discoveryRequests,
  Status: S.Struct(optionalParty),
  Health: S.Struct({
    ...healthScope,
    offset: S.optionalKey(Count),
    limit: S.optionalKey(S.Int.check(S.isBetween({ minimum: 1, maximum: 100 }))),
    state: S.optionalKey(HealthState),
  }),
  ScanHealth: S.Struct({ ...healthScope, action: LiteralKit(["start", "pause", "resume"]) }),
  PreviewRecovery: HealthScope,
  ApplyRecovery: ActionToken,
  PreviewDownloads: ManualDownloadScope,
  StartDownloads: S.Struct({
    token: Id,
    galleries: S.optionalKey(
      S.Union([
        S.Literal("all"),
        S.Array(Id.annotate({ description: "id from galleries of the preview." })).check(S.isMaxLength(500)),
      ]).annotate({
        description:
          "Whole-gallery repairs to start as well: ids from galleries of the preview, or all. Left out, none of them starts.",
      })
    ),
    folders: S.optionalKey(
      S.Array(
        S.Struct({
          conflictId: Id.annotate({ description: "id from conflicts of the preview." }),
          path: S.String.check(S.isMaxLength(4096)).annotate({ description: "path from folders of that conflict." }),
        })
      )
        .check(S.isMaxLength(500))
        .annotate({
          description: "One folder for each entry in conflicts of the preview: its id and one of its paths.",
        })
    ),
  }),
  DownloadBatches: S.Struct({
    ...optionalParty,
    id: S.optionalKey(Id),
    phase: S.optionalKey(batchPhase),
    limit: paging.limit,
    itemsOffset: S.optionalKey(
      Count.annotate({ description: "With id: nextItemsOffset of the page of items before. Default 0." })
    ),
    itemState: S.optionalKey(DownloadItemState.annotate({ description: "With id: only items with this state." })),
  }),
  ControlDownloads: S.Struct({
    id: Id,
    action: LiteralKit(["pause", "resume", "cancel", "retry"]),
    partyId: S.optionalKey(
      Id.annotate({
        description: "Act for this party alone. The call is refused when the batch also affects other parties.",
      })
    ),
  }),
  RecoverPost: S.Struct({ ...party, mappedId: Id, accountId: S.optionalKey(Id) }),
  MoveMedia: S.Struct({
    ...party,
    scope: S.Union([
      S.Struct({ accountId: Id }),
      S.Struct({ items: S.Array(S.Struct({ id: Id, version: Count })).check(S.isMinLength(1), S.isMaxLength(500)) }),
    ]),
  }),
  Refresh: S.Struct(optionalParty),
  Find: S.Struct({
    ...paging,
    search: S.optionalKey(Search),
    kind: S.optionalKey(PartyKind.annotate({ description: "Only parties of this kind." })),
  }),
  Get: S.Struct(party),
  Create: S.Struct({ name: PartyName, kind: PartyKind, requestId: Id }),
  Rename: S.Struct({
    ...party,
    name: PartyName,
    expectedName: S.String.annotate({
      description: "The name that the party has now, exactly as you read it.",
    }).check(S.isMaxLength(256)),
  }),
  SetPortrait: S.Union([
    S.Struct({ ...version, action: S.Literal("library") }),
    S.Struct({ ...party, action: S.Literal("file") }),
    S.Struct({ ...party, action: S.Literal("remove") }),
  ]),
  Profiles: S.Struct({
    ...paging,
    ...optionalParty,
    search: S.optionalKey(Search),
    accountId: S.optionalKey(Id.annotate({ description: "Only this account." })),
    renamedFrom: S.optionalKey(
      Id.annotate({
        description:
          "Only accounts that can take over the account with this accountId after a change of username: live ones of the same site and party. Empty when that account cannot be joined.",
      })
    ),
  }),
  SetAccountUpdates: S.Struct({
    ...party,
    accountId: Id,
    stopped: S.Boolean.annotate({ description: "true stops the updates of this account, false resumes them." }),
  }),
  ResolveAccounts: S.Struct({ urls: S.Array(Locator).check(S.isMaxLength(100)) }),
  PreviewAccounts: AccountDraft,
  ApplyAccounts: ActionToken,
  Websites: S.Struct({ ...party, ...paging }),
  AddWebsites: S.Struct({ ...party, urls: S.Array(Locator).check(S.isMinLength(1), S.isMaxLength(100)) }),
  RenameWebsite: S.Struct({
    ...party,
    id: Id,
    label: S.Trim.check(S.isMaxLength(160)).annotate({
      description: "The new name. An empty one shows the host name of the page again.",
    }),
  }),
  RemoveWebsite: S.Struct({ ...party, id: Id }),
  Library: LibraryQuery,
  UpdateParty: PartyUpdateCommand,
  Mapped: S.Struct({
    ...party,
    ...paging,
    accountId: S.optionalKey(Id),
    missing: S.optionalKey(S.Boolean),
    status: S.optionalKey(PostStatus),
    update: S.optionalKey(
      S.Struct({ updateId: Id, result: LiteralKit(["added", "restored", "missing", "partial", "unverified"]) })
    ),
    ids: S.optionalKey(
      S.Array(Id)
        .check(S.isMaxLength(1000))
        .annotate({ description: "Exactly these posts, such as the result of an update. An empty list matches none." })
    ),
  }),
  Post: S.Struct({ ...party, mappedId: Id, accountId: S.optionalKey(Id) }),
  Appearances: LibraryQuery,
  Sources: S.Struct({
    ...party,
    ...paging,
    accountId: S.optionalKey(Id),
    state: S.optionalKey(
      Association.fields.state.annotate({
        description:
          "supported: the app knows the account from the download. uncertain: it needs an answer. attached and dismissed: a person or agent answered. Default uncertain.",
      })
    ),
    waiting: S.optionalKey(
      S.Boolean.annotate({
        description: "With true, list only the uncertain matches of files counted as waiting, not of library files.",
      })
    ),
    questions: S.optionalKey(
      S.Boolean.annotate({
        description:
          "With true, return one question per reason in questions instead of rows. Every waiting file is in exactly one. The other filters do not apply.",
      })
    ),
    question: S.optionalKey(
      QuestionKey.annotate({
        description: "The key of a question. Lists only its matches, those of one file together, with itemId and kind.",
      })
    ),
  }),
  Details: S.Struct({ ...entity, ...paging, section: Detail.fields.section }),
  OpenMedia: S.Struct(version),
  ResolveSources: S.Struct({
    ...party,
    rows: S.optionalKey(S.Array(Correction).check(S.isMinLength(1), S.isMaxLength(100))),
    question: S.optionalKey(
      S.Struct({
        key: QuestionKey,
        version: QuestionVersion,
        except: S.optionalKey(
          QuestionMatches.annotate({
            description: "For attach and dismiss: a match of each file that keeps waiting.",
          })
        ),
        chosen: S.optionalKey(
          QuestionMatches.annotate({
            description:
              "For choose: the right match of a file, at most one each. The other matches of the file are dismissed.",
          })
        ),
        none: S.optionalKey(
          QuestionMatches.annotate({
            description: "For choose: a match of each file that fits none of its matches. All of them are dismissed.",
          })
        ),
      }).annotate({ description: "Answer a whole question instead of rows, in one step." })
    ),
    action: LiteralKit(["attach", "dismiss", "reopen", "choose"]),
  }).check(
    S.makeFilter(({ rows, question, action }) => {
      if (question === undefined)
        return rows !== undefined && action !== "choose"
          ? true
          : "Give rows with attach, dismiss or reopen, or a question";
      return rows === undefined && action !== "reopen"
        ? true
        : "Answer a question with attach, dismiss or choose, without rows";
    })
  ),
  LinkMedia: S.Struct({
    partyIds: S.Array(Id).check(S.isMinLength(1), S.isMaxLength(20)),
    taskIds: S.Array(Id).check(S.isMinLength(1), S.isMaxLength(500)),
    linked: S.Boolean,
  }),
  UnlinkMedia: S.Struct(version),
  Verify: S.Struct(version),
  Judge: S.Struct({ ...version, targetId: Id, verdict: verdicts, expected: verdicts, expectedVersion: Count }),
  SetReference: S.Struct({ ...version, action: LiteralKit(["add", "cover", "remove", "uncover"]) }),
  SetExcluded: S.Struct({ ...version, excluded: S.Boolean }),
  Exclusions: S.Struct({ ...party, ...paging }),
  Unavailable: S.Struct({ ...party, ...paging }),
  PreviewForget: S.Struct({ ...version, ...paging, section: S.optionalKey(Detail.fields.section) }),
  Forget: ActionToken,
  ListIgnores: S.Struct(paging),
  ClearIgnore: S.Struct({ id: Id, revision: Count }),
  Recovery: S.Struct({ action: LiteralKit(["backup", "restore", "retry"]) }),
  Collect: S.Struct({
    ...party,
    accountId: Id,
    requestId: Id,
    listings: S.Array(collectionListings).check(S.isMinLength(1), S.isMaxLength(10)),
  }),
  Collections: S.Struct({ ...party, ...paging }),
  CancelCollection: S.Struct({ ...party, id: Id }),
  SocialEvidence: S.Struct({
    ...party,
    ...paging,
    itemId: S.optionalKey(Id),
    accountId: S.optionalKey(Id),
    section: LiteralKit(["posts", "comments", "tags", "followers", "following"]),
    search: S.optionalKey(Search),
  }),
  Curate: CurationRequest,
  PreviewCrop: PreviewRequest,
  ExportGraph: S.Struct({}),
  Folders: S.Struct(party),
  SetFolder: FolderChange,
  AddLinks: S.Struct({ ...party, urls: S.Array(MediaAddress).check(S.isMinLength(1), S.isMaxLength(50)) }),
  MapQueue: S.Struct({ after: S.optionalKey(S.Finite.check(S.isGreaterThanOrEqualTo(0))) }),
  ControlMapQueue: MapQueueChange,
};
/**
 * Decoded input for one Parties method, selected by its key in {@link requests}.
 *
 * @category models
 * @since 0.0.0
 */
export type Request<K extends keyof typeof requests> = (typeof requests)[K]["Type"];
