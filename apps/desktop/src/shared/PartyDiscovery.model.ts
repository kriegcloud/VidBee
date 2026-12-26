import { $DesktopId } from "@vidbee/identity/packages";
import { LiteralKit } from "@vidbee/schema/LiteralKit";
import * as S from "effect/Schema";

const $I = $DesktopId.create("shared/PartyDiscovery.model");

/**
 * Upper bound in bytes for one provider response or saved page, including the
 * page passed to a worker. The standalone Python reader enforces the same cap.
 *
 * **Example** (Reject an oversized response)
 * ```ts
 * import { discoveryResponseByteLimit } from "./PartyDiscovery.model.js"
 * export const tooLarge = (bytes: number) => bytes > discoveryResponseByteLimit
 * ```
 *
 * @category constants
 * @since 0.0.0
 */
export const discoveryResponseByteLimit = 512 * 1024;

/**
 * Decimal application ID used to start a Discord sign-in. Keep it as text.
 *
 * **Example** (Check a public client ID)
 * ```ts
 * import { discordClientIdPattern } from "./PartyDiscovery.model.js"
 * export const valid = discordClientIdPattern.test("123456789012345678")
 * ```
 *
 * @category constants
 * @since 0.0.0
 */
export const discordClientIdPattern = /^[0-9]{15,24}$/;

const Id = S.NonEmptyString.check(S.isMaxLength(160)).pipe(
  $I.annoteSchema("Id", { description: "A local Party, source, request, evidence or candidate identifier." })
);
const Count = S.Int.check(S.isGreaterThanOrEqualTo(0)).pipe(
  $I.annoteSchema("Count", { description: "A nonnegative count, version, timestamp or position." })
);
const Text = S.String.check(S.isMaxLength(2048)).pipe(
  $I.annoteSchema("Text", { description: "A bounded observation value, label or profile address." })
);
const Identity = S.NonEmptyString.check(S.isMaxLength(512)).pipe(
  $I.annoteSchema("Identity", { description: "An opaque provider identifier, namespace or archive member." })
);
const State = LiteralKit(["pending", "deferred", "rejected", "accepted", "withdrawn"]).pipe(
  $I.annoteSchema("State", { description: "The disposition of a review candidate for one Party." })
);
const Source = LiteralKit([
  "saved",
  "paste",
  "contact",
  "instagram",
  "discord",
  "github",
  "maigret",
  "socid",
  "profile",
]).pipe($I.annoteSchema("Source", { description: "The origin of an offline input or source observation." }));
const Coverage = LiteralKit([
  "queued",
  "running",
  "complete",
  "empty",
  "partial",
  "private",
  "blocked",
  "rateLimited",
  "unsupported",
  "failed",
  "cancelled",
]).pipe($I.annoteSchema("Coverage", { description: "The execution state or completeness of one source." }));
const Selection = S.Struct({ id: Id, version: Count, evidenceId: Id, runId: Id }).pipe(
  $I.annoteSchema("Selection", {
    description: "One current candidate bound to its version, evidence and reviewed run.",
  })
);
const action = LiteralKit(["accept", "unlink", "restore", "separate"]).pipe(
  $I.annoteSchema("action", { description: "The ownership action covered by a review preview." })
);
const selection = S.Array(Selection)
  .check(S.isMinLength(1), S.isMaxLength(100))
  .pipe(
    $I.annoteSchema("selection", { description: "The candidates to recheck together in one ownership transaction." })
  );
const category = LiteralKit(["contact", "profile", "connections", "media"]).pipe(
  $I.annoteSchema("category", { description: "The type of participant records to preview." })
);
const jobSource = LiteralKit(["discord", "github", "maigret", "socid", "profile"]).pipe(
  $I.annoteSchema("jobSource", { description: "A reader that can run as an explicit discovery job." })
);
const jobSite = LiteralKit(["github", "pinterest", "tiktok", "vsco"]).pipe(
  $I.annoteSchema("jobSite", { description: "A site supported by the pinned handle checker." })
);

/**
 * Sites offered by Maigret in the request schema and the desktop picker.
 *
 * **Example** (Read the supported sites)
 * ```ts
 * import { maigretSites } from "./PartyDiscovery.model.js"
 * export const numberOfSites = maigretSites.length
 * ```
 *
 * @category constants
 * @since 0.0.0
 */
export const maigretSites = jobSite.literals;

const party = { partyId: Id };
const paging = {
  ...party,
  cursor: S.optionalKey(Id),
  limit: S.optionalKey(S.Int.check(S.isBetween({ minimum: 1, maximum: 100 }))),
};

/**
 * Main-issued selection crossing the account worker boundary. It is never part of a caller's account draft.
 *
 * **Example** (Check a worker envelope)
 * ```ts
 * import * as S from "effect/Schema"
 * import { ReviewCommit } from "./PartyDiscovery.model.js"
 * export const isBound = S.is(ReviewCommit)
 * ```
 *
 * @category schemas
 * @since 0.0.0
 */
export const ReviewCommit = S.Struct({ client: S.Int, token: Id, action, selection }).pipe(
  $I.annoteSchema("ReviewCommit", { description: "A single review preview bound to its caller and evidence." })
);
/**
 * Immutable selection for one account transaction.
 * @category models
 * @since 0.0.0
 */
export type ReviewCommit = typeof ReviewCommit.Type;

/**
 * Inputs for discovery and history. Callers select existing evidence by opaque id and version.
 *
 * **Example** (Open the active queue)
 * ```ts
 * import { discoveryRequests } from "./PartyDiscovery.model.js"
 * export const query = discoveryRequests.ReviewAccounts.make({ partyId: "band", view: "queue" })
 * ```
 *
 * @category schemas
 * @since 0.0.0
 */
export const discoveryRequests = {
  PreviewParticipant: S.Struct({ ...party, file: S.optionalKey(S.NonEmptyString.check(S.isMaxLength(4096))) }),
  ParticipantRows: S.Struct({
    ...paging,
    token: Id,
    category,
    search: S.optionalKey(S.String.check(S.isMaxLength(160))),
  }),
  ImportParticipant: S.Struct({
    ...party,
    token: Id,
    positions: S.Array(Count).check(S.isMinLength(1), S.isMaxLength(500)),
  }),
  DiscoveryTools: S.Struct({ ...party }),
  StartDiscoveryJob: S.Struct({
    ...party,
    requestId: Id,
    source: jobSource,
    clientId: S.optionalKey(S.NonEmptyString.check(S.isPattern(discordClientIdPattern))),
    handle: S.optionalKey(S.NonEmptyString.check(S.isPattern(/^[A-Za-z0-9._-]{1,64}$/))),
    sites: S.optionalKey(S.Array(jobSite).check(S.isMinLength(1), S.isMaxLength(4))),
    url: S.optionalKey(S.NonEmptyString.check(S.isMaxLength(2048))),
    file: S.optionalKey(S.NonEmptyString.check(S.isMaxLength(4096))),
  }),
  CancelDiscoveryJob: S.Struct({ ...party, runId: Id }),
  DiscoveryCoverage: S.Struct({ ...party, runId: Id }),
  DiscoverAccounts: S.Struct({
    ...party,
    requestId: Id,
    accountIds: S.Array(Id).check(S.isMaxLength(100)),
    urls: S.Array(Text).check(S.isMaxLength(100)),
  }),
  DiscoveryRuns: S.Struct(paging),
  ReviewAccounts: S.Struct({
    ...paging,
    view: LiteralKit(["queue", "history", "run", "evidence", "candidate"]),
    runId: S.optionalKey(Id),
    candidateId: S.optionalKey(Id),
  }),
  ReviewHistory: S.Struct({ ...paging, candidateId: S.optionalKey(Id) }),
  DecideAccount: S.Struct({
    ...party,
    requestId: Id,
    candidate: Selection,
    action: LiteralKit(["defer", "reject", "reopen"]),
  }),
  PreviewReview: S.Struct({ ...party, action, selection }),
  WithdrawDiscovery: S.Struct({ ...party, runId: Id }),
};

/**
 * Persisted acquisition metadata, independent of any resulting identity judgments.
 *
 * **Example** (Recognize a complete source)
 * ```ts
 * import type { DiscoveryRun } from "./PartyDiscovery.model.js"
 * export const complete = (run: DiscoveryRun) => run.status === "complete"
 * ```
 *
 * @category schemas
 * @since 0.0.0
 */
export const DiscoveryRun = S.Struct({
  id: Id,
  partyId: Id,
  started: Count,
  finished: S.NullOr(Count),
  source: Source,
  status: Coverage,
  count: Count,
  checkpoint: Count,
  withdrawn: S.NullOr(Count),
  parser: Id,
  detail: Text,
  revision: Count,
}).pipe($I.annoteSchema("DiscoveryRun", { description: "Job coverage, parser version and durable checkpoint." }));
/**
 * Run metadata safe to show in the owner library.
 * @category models
 * @since 0.0.0
 */
export type DiscoveryRun = typeof DiscoveryRun.Type;

/**
 * One bounded observation. A provider may describe a link, never name the receiving Party.
 *
 * **Example** (Validate an imported link)
 * ```ts
 * import * as S from "effect/Schema"
 * import { Observation } from "./PartyDiscovery.model.js"
 * export const isObservation = S.is(Observation)
 * ```
 *
 * @category schemas
 * @since 0.0.0
 */
export const Observation = S.Struct({
  kind: LiteralKit(["account", "fact", "follows", "followedBy", "media", "declared", "mention"]),
  source: Source,
  origin: Text,
  original: Text,
  label: Text,
  value: Text,
  url: Text,
  observed: S.NullOr(Count),
  namespace: S.NullOr(Identity),
  native: S.NullOr(Identity),
  savedId: S.NullOr(Id),
  verified: S.NullOr(S.Boolean),
  visible: S.NullOr(S.Boolean),
  revoked: S.NullOr(S.Boolean),
  twoWay: S.optionalKey(S.Boolean),
}).pipe(
  $I.annoteSchema("Observation", {
    description: "An attributed value at source time, preserving the original locator and provider identity.",
  })
);
/**
 * A value from one parser, before the library attaches evidence ids.
 * @category models
 * @since 0.0.0
 */
export type Observation = typeof Observation.Type;

/**
 * A review row keeps the original input alongside the current disposition and derived support.
 *
 * **Example** (Pick an eligible row)
 * ```ts
 * import type { ReviewRow } from "./PartyDiscovery.model.js"
 * export const eligible = (row: ReviewRow) => row.problem === "eligible"
 * ```
 *
 * @category schemas
 * @since 0.0.0
 */
export const ReviewRow = S.Struct({
  ...Observation.fields,
  id: Id,
  runId: Id,
  evidenceId: Id,
  member: S.NullOr(Identity),
  acquired: Count,
  position: Count,
  parser: Id,
  candidate: S.NullOr(Selection),
  state: State,
  previousNative: S.NullOr(Identity),
  site: Text,
  account: Text,
  accountId: S.NullOr(Id),
  owner: S.NullOr(Id),
  ownerName: S.NullOr(Text),
  files: Count,
  posts: Count,
  duplicateOf: S.NullOr(Count),
  formerId: S.NullOr(Id),
  problem: LiteralKit([
    "eligible",
    "invalid",
    "ambiguous",
    "duplicate",
    "owned",
    "linked",
    "former",
    "split",
    "changed",
    "conflict",
    "removed",
    "record",
  ]),
  origins: Count,
  contradictions: Count,
  neighbors: Count,
  score: Count,
  lastSeen: Count,
  withdrawn: S.Boolean,
}).pipe(
  $I.annoteSchema("ReviewRow", {
    description: "A seed with independently checked claim, identity, rank and media impact.",
  })
);
/**
 * A decoded suggestion or source record.
 * @category models
 * @since 0.0.0
 */
export type ReviewRow = typeof ReviewRow.Type;

/**
 * An append-only record of a decision and its source.
 *
 * **Example** (Locate the original evidence)
 * ```ts
 * import type { ReviewDecision } from "./PartyDiscovery.model.js"
 * export const source = (row: ReviewDecision) => row.evidenceId
 * ```
 *
 * @category schemas
 * @since 0.0.0
 */
export const ReviewDecision = S.Struct({
  id: Id,
  candidateId: Id,
  evidenceId: Id,
  runId: Id,
  accountId: S.NullOr(Id),
  state: State,
  version: Count,
  decided: Count,
  actor: S.Int,
  reason: Id,
  label: Text,
  url: Text,
  source: Source,
  native: S.NullOr(Identity),
}).pipe(
  $I.annoteSchema("ReviewDecision", {
    description: "The caller, time, version and evidence behind one recorded decision.",
  })
);
/**
 * A durable judgment, separate from today's ownership.
 * @category models
 * @since 0.0.0
 */
export type ReviewDecision = typeof ReviewDecision.Type;

/**
 * Parse local exports into selectable records. Positions are assigned by main after validating the input.
 *
 * **Example** (Identify a contact field)
 * ```ts
 * import type { ParticipantRow } from "./PartyDiscovery.model.js"
 * export const isContact = (row: ParticipantRow) => row.category === "contact"
 * ```
 *
 * @category schemas
 * @since 0.0.0
 */
export const ParticipantRow = S.Struct({
  category,
  group: S.String.check(S.isMaxLength(160)),
  member: S.optionalKey(Identity),
  position: Count,
  kind: Observation.fields.kind,
  origin: Text,
  original: Text,
  label: Text,
  value: Text,
  url: Text,
  observed: S.NullOr(Count),
  namespace: S.NullOr(Identity),
  native: S.NullOr(Identity),
}).pipe(
  $I.annoteSchema("ParticipantRow", { description: "One field or observation from an uncommitted participant file." })
);
/**
 * One selectable participant field.
 * @category models
 * @since 0.0.0
 */
export type ParticipantRow = typeof ParticipantRow.Type;

const participant = { source: LiteralKit(["contact", "instagram"]), parser: Id, partial: S.Boolean };
/**
 * Temporary, main-only input. No unselected row goes to the database.
 *
 * **Example** (Check data from an export parser)
 * ```ts
 * import * as S from "effect/Schema"
 * import { ParticipantData } from "./PartyDiscovery.model.js"
 * export const valid = S.is(ParticipantData)
 * ```
 *
 * @category schemas
 * @since 0.0.0
 */
export const ParticipantData = S.Struct({
  ...participant,
  sections: S.Array(S.Struct({ category, partial: S.Boolean })).check(S.isMaxLength(4)),
  rows: S.Array(ParticipantRow).check(S.isMaxLength(5000)),
}).pipe($I.annoteSchema("ParticipantData", { description: "Validated participant file preview held in memory." }));
/**
 * Bounded candidate records staged for the owner.
 * @category models
 * @since 0.0.0
 */
export type ParticipantData = typeof ParticipantData.Type;
/**
 * Available export categories and a caller-bound preview token.
 *
 * **Example** (Determine which categories to show)
 * ```ts
 * import type { ParticipantPreview } from "./PartyDiscovery.model.js"
 * export const categories = (result: ParticipantPreview) => result.categories
 * ```
 *
 * @category schemas
 * @since 0.0.0
 */
export const ParticipantPreview = S.Struct({
  ...participant,
  token: Id,
  categories: S.Array(
    S.Struct({ category, count: Count, status: LiteralKit(["missing", "empty", "partial", "complete"]) })
  ).check(S.isMaxLength(4)),
}).pipe(
  $I.annoteSchema("ParticipantPreview", { description: "File type and available fields before importing anything." })
);
/**
 * Selectable categories in one staged file.
 * @category models
 * @since 0.0.0
 */
export type ParticipantPreview = typeof ParticipantPreview.Type;

/**
 * Local tool availability without credentials, executable locations or network requests.
 *
 * **Example** (Show on-demand discovery only when available)
 * ```ts
 * import type { DiscoveryTools } from "./PartyDiscovery.model.js"
 * export const ready = (tools: DiscoveryTools) => tools.sidecars
 * ```
 *
 * @category schemas
 * @since 0.0.0
 */
export const DiscoveryTools = S.Struct({
  discord: S.Boolean,
  sidecars: S.Boolean,
  sites: S.Array(jobSite).check(S.isMaxLength(4)),
}).pipe(
  $I.annoteSchema("DiscoveryTools", {
    description: "Available local parsers, site checks and public client configuration.",
  })
);
/**
 * Desktop capability indicators for an explicit job.
 * @category models
 * @since 0.0.0
 */
export type DiscoveryTools = typeof DiscoveryTools.Type;
/**
 * One checkpoint from a bounded provider call or local parser.
 *
 * **Example** (Inspect an empty result)
 * ```ts
 * import type { CoverageRow } from "./PartyDiscovery.model.js"
 * export const empty = (row: CoverageRow) => row.status === "empty"
 * ```
 *
 * @category schemas
 * @since 0.0.0
 */
export const CoverageRow = S.Struct({
  site: Id,
  status: Coverage,
  requests: Count,
  bytes: Count,
  results: Count,
  observed: Count,
}).pipe($I.annoteSchema("CoverageRow", { description: "Per-source completeness and actual request and byte counts." }));
/**
 * Coverage of one source in a job.
 * @category models
 * @since 0.0.0
 */
export type CoverageRow = typeof CoverageRow.Type;
/**
 * A parser response has no caller, Party or claim fields.
 *
 * **Example** (Check a driver response)
 * ```ts
 * import * as S from "effect/Schema"
 * import { DiscoveryPage } from "./PartyDiscovery.model.js"
 * export const valid = S.is(DiscoveryPage)
 * ```
 *
 * @category schemas
 * @since 0.0.0
 */
export const DiscoveryPage = S.Struct({
  status: LiteralKit([
    "complete",
    "empty",
    "partial",
    "private",
    "blocked",
    "rateLimited",
    "unsupported",
    "failed",
    "cancelled",
  ]),
  requests: S.Int.check(S.isBetween({ minimum: 0, maximum: 4 })),
  bytes: S.Int.check(S.isBetween({ minimum: 0, maximum: 2097152 })),
  observations: S.Array(Observation).check(S.isMaxLength(100)),
}).pipe(
  $I.annoteSchema("DiscoveryPage", { description: "A single, terminal provider result with its actual coverage." })
);
/**
 * Validated page before writing the next checkpoint.
 * @category models
 * @since 0.0.0
 */
export type DiscoveryPage = typeof DiscoveryPage.Type;
