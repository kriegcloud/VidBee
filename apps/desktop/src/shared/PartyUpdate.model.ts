import { $DesktopId } from "@vidbee/identity/packages";
import { LiteralKit } from "@vidbee/schema/LiteralKit";
import * as S from "effect/Schema";

const $I = $DesktopId.create("shared/PartyUpdate.model");
const id = S.NonEmptyString.check(S.isMaxLength(160)).pipe(
  $I.annoteSchema("Id", { description: "Identifier of a party, account, request, update or notice." })
);
const count = S.Int.check(S.isGreaterThanOrEqualTo(0)).pipe(
  $I.annoteSchema("Count", { description: "A nonnegative count, time or revision." })
);
const owner = { partyId: id };
const existing = { ...owner, updateId: id };
const phase = LiteralKit([
  "checking",
  "verifying",
  "saving",
  "collecting",
  "signingIn",
  "paused",
  "cancelled",
  "finished",
]).pipe($I.annoteSchema("Phase", { description: "The current stage or final state of a party update." }));
const reason = LiteralKit([
  "empty",
  "checks",
  "downloads",
  "interrupted",
  "unavailable",
  "changed",
  "space",
  "account",
  "signIn",
  "disabled",
]).pipe($I.annoteSchema("Reason", { description: "Why an update stopped, paused or could not finish all its work." }));
const issue = S.Struct({
  accountId: id,
  site: S.String,
  account: S.String,
  reason: LiteralKit(["unsupported", "restricted", "incomplete", "changed", "signIn", "unavailable"]),
  listing: S.optionalKey(S.String),
  canSignIn: S.optionalKey(S.Boolean),
}).pipe($I.annoteSchema("Issue", { description: "The account and optional listing that an update could not finish." }));

/**
 * One explicit request or a command tied to an update already shown on that party.
 * The renderer never supplies a provider address, list of retries or login result.
 *
 * **Example** (Ask for the current state without starting work)
 * ```ts
 * import type { PartyUpdateCommand } from "./PartyUpdate.model.js"
 * export const read: PartyUpdateCommand = { action: "status", partyId: "moth" }
 * ```
 * @category schemas
 * @since 0.0.0
 */
export const PartyUpdateCommand = S.Union([
  S.Struct({ ...owner, action: S.Literal("status") }),
  S.Struct({ ...owner, action: S.Literal("start"), requestId: id }),
  S.Struct({ ...existing, action: LiteralKit(["pause", "resume", "cancel"]) }),
  S.Struct({ ...existing, action: S.Literal("signIn"), accountId: id, noticeId: id }),
]).pipe(
  $I.annoteSchema("PartyUpdateCommand", {
    description: "Start or inspect one party update, or act on a specific result.",
  })
);
/**
 * Decoded intent for the party's update control.
 * @category models
 * @since 0.0.0
 */
export type PartyUpdateCommand = typeof PartyUpdateCommand.Type;

/**
 * Progress and local results of one update. Added and restored count distinct
 * verified files. Partial and missing count posts. A task admission is neither.
 *
 * **Example** (Show the total number of files saved)
 * ```ts
 * import type { PartyUpdate } from "./PartyUpdate.model.js"
 * export const saved = (result: PartyUpdate) => result.added + result.restored
 * ```
 * @category schemas
 * @since 0.0.0
 */
export const PartyUpdate = S.Struct({
  ...existing,
  phase,
  reason: S.NullOr(reason),
  startedAt: count,
  finishedAt: S.NullOr(count),
  total: count,
  checked: count,
  added: count,
  restored: count,
  partial: count,
  missing: count,
  unverified: count,
  pending: count,
  issues: S.Array(issue),
  noticeId: S.NullOr(id),
  revision: count,
}).pipe(
  $I.annoteSchema("PartyUpdate", {
    description: "Progress, saved files and specific incomplete work for a single party.",
  })
);
/**
 * Decoded update visible to a renderer.
 * @category models
 * @since 0.0.0
 */
export type PartyUpdate = typeof PartyUpdate.Type;
