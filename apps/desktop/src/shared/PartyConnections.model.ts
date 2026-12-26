import { $DesktopId } from "@vidbee/identity/packages";
import { LiteralKit } from "@vidbee/schema/LiteralKit";
import * as S from "effect/Schema";

const $I = $DesktopId.create("shared/PartyConnections.model");
const embeddedToken = /vbf_[0-9a-f-]{72}/i;
const exactToken = new RegExp(`^${embeddedToken.source}$`);

/**
 * Check a friend token's format before looking up its live selection. Only
 * the active publisher can verify that the credential is still valid.
 *
 * **Example** (Discard a malformed credential)
 * ```ts
 * import { isFriendToken } from "./PartyConnections.model.js"
 * export const malformed = !isFriendToken("missing")
 * ```
 *
 * @category predicates
 * @since 0.0.0
 */
export const isFriendToken = (token: string): boolean => exactToken.test(token);

/**
 * Detect a credential in a longer label even after a case change.
 *
 * **Example** (Check a candidate label before sharing)
 * ```ts
 * import { containsFriendToken } from "./PartyConnections.model.js"
 * export const privateLabel = containsFriendToken("Studio")
 * ```
 *
 * @category predicates
 * @since 0.0.0
 */
export const containsFriendToken = (text: string): boolean => embeddedToken.test(text);

// A graph key can prefix a 160-character library ID with its record kind, such as "account/".
const Id = S.NonEmptyString.check(S.isMaxLength(256)).pipe(
  $I.annoteSchema("Id", { description: "An owner or selected record identifier, cursor or preview token." })
);
const Text = S.String.check(S.isMaxLength(2048)).pipe(
  $I.annoteSchema("Text", { description: "A bounded record value, locator or display label." })
);
const Count = S.Int.check(S.isGreaterThanOrEqualTo(0)).pipe(
  $I.annoteSchema("Count", { description: "A nonnegative timestamp or version." })
);
const Kind = LiteralKit(["account", "fact", "relationship", "media", "evidence", "suggestion", "source"]).pipe(
  $I.annoteSchema("Kind", { description: "A category in the owner’s Connections list." })
);
const Relation = LiteralKit([
  "name",
  "kind",
  "owns",
  "proposed",
  "attribute",
  "library",
  "follows",
  "mentions",
  "friendOf",
  "motherOf",
  "reviewed",
  "from",
  "peer",
]).pipe($I.annoteSchema("Relation", { description: "The meaning of an edge relative to this Party." }));
const Records = S.Array(Id)
  .check(S.isMinLength(1), S.isMaxLength(50))
  .pipe($I.annoteSchema("Records", { description: "Between one and fifty explicitly selected record identifiers." }));
const Party = { partyId: Id };
const Change = { ...Party, id: Id, version: Count };
const Name = S.NonEmptyString.check(S.isMaxLength(80)).pipe(
  $I.annoteSchema("Name", { description: "The owner's private name for a friend selection." })
);
const link = {
  id: Id,
  relation: Relation,
  direction: LiteralKit(["in", "out", "both"]),
  label: Text,
  value: Text,
  site: Text,
  url: Text,
  source: Text,
  observed: S.NullOr(Count),
  acquired: S.NullOr(Count),
  coverage: Text,
  related: S.NullOr(Id),
};

/**
 * One item on the owner's one-hop graph and its accessible list.
 *
 * **Example** (Check whether an item can be selected)
 * ```ts
 * import type { Connection } from "./PartyConnections.model.js"
 * export const canChoose = (row: Connection) => row.choice === "ready"
 * ```
 * @category schemas
 * @since 0.0.0
 */
export const Connection = S.Struct({
  ...link,
  kind: Kind,
  peerLabel: Text,
  choice: LiteralKit(["ready", "private", "verify"]),
  runId: S.NullOr(Id),
  candidateId: S.NullOr(Id),
}).pipe(
  $I.annoteSchema("Connection", { description: "One owner record with direction, source date and evidence links." })
);
/**
 * One connection in the owner's list.
 * @category models
 * @since 0.0.0
 */
export type Connection = typeof Connection.Type;

/**
 * Public record format. Keys are scoped to one friend, and the image is a new JPEG.
 *
 * **Example** (Identify a preview)
 * ```ts
 * import type { SharedRecord } from "./PartyConnections.model.js"
 * export const image = (row: SharedRecord) => row.preview
 * ```
 * @category schemas
 * @since 0.0.0
 */
export const SharedRecord = S.Struct({
  ...link,
  kind: LiteralKit(["account", "fact", "relationship", "media", "evidence"]),
  preview: S.NullOr(S.String.check(S.isMaxLength(65536), S.isPattern(/^data:image\/jpeg;base64,[A-Za-z0-9+/]+=*$/))),
}).pipe(
  $I.annoteSchema("SharedRecord", { description: "An individually selected value or metadata-free media preview." })
);
/**
 * One explicitly selected fact, account, preview, observation or explanation.
 * @category models
 * @since 0.0.0
 */
export type SharedRecord = typeof SharedRecord.Type;

/**
 * Identical envelope for the owner's preview and the live friend tools.
 *
 * **Example** (Look up a selected relationship endpoint)
 * ```ts
 * import * as A from "effect/Array"
 * import type { SharedView } from "./PartyConnections.model.js"
 * export const endpoints = (view: SharedView) => A.map(view.records, (row) => row.related)
 * ```
 * @category schemas
 * @since 0.0.0
 */
export const SharedView = S.Struct({
  library: Id,
  publisher: Id,
  subject: Id,
  revision: Id,
  records: S.Array(SharedRecord).check(S.isMaxLength(50)),
}).pipe($I.annoteSchema("SharedView", { description: "A scoped revision over visible records only." }));
/**
 * View returned without any internal identifier, file path or credential.
 * @category models
 * @since 0.0.0
 */
export type SharedView = typeof SharedView.Type;

/**
 * One saved owner selection. Starting a live session is a separate, explicit clipboard action.
 *
 * **Example** (Find an active session)
 * ```ts
 * import type { FriendSelection } from "./PartyConnections.model.js"
 * export const active = (item: FriendSelection) => item.live
 * ```
 * @category schemas
 * @since 0.0.0
 */
export const FriendSelection = S.Struct({
  ...Change,
  name: Name,
  records: Records,
  live: S.Boolean,
}).pipe(
  $I.annoteSchema("FriendSelection", { description: "An owner-only selection and its current connection state." })
);
/**
 * A saved selection for one friend.
 * @category models
 * @since 0.0.0
 */
export type FriendSelection = typeof FriendSelection.Type;

/**
 * Owner operations. No friend request accepts a Party ID, database key or owner cursor.
 *
 * **Example** (List confirmed accounts for the graph)
 * ```ts
 * import { connectionRequests } from "./PartyConnections.model.js"
 * export const accounts = connectionRequests.Connections.make({partyId:"band",kind:"account"})
 * ```
 * @category schemas
 * @since 0.0.0
 */
export const connectionRequests = {
  Connections: S.Struct({
    ...Party,
    kind: S.optionalKey(Kind),
    search: S.optionalKey(S.String.check(S.isMaxLength(160))),
    cursor: S.optionalKey(Id),
    limit: S.optionalKey(S.Int.check(S.isBetween({ minimum: 1, maximum: 100 }))),
  }),
  ConnectionPreview: S.Struct({ ...Party, id: Id }),
  FriendSelections: S.Struct(Party),
  PreviewFriend: S.Struct({
    ...Party,
    id: S.optionalKey(Id),
    version: S.optionalKey(Count),
    name: Name,
    records: Records,
  }),
  PublishFriend: S.Struct({ ...Party, token: Id }),
  ConnectFriend: S.Struct(Change),
  StopFriend: S.Struct(Change),
};
