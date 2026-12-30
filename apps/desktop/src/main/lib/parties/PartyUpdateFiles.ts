import { LiteralKit } from "@vidbee/schema/LiteralKit";
import * as A from "effect/Array";
import * as Effect from "effect/Effect";
import * as H from "effect/HashSet";
import * as Order from "effect/Order";
import * as S from "effect/Schema";
import * as Str from "effect/String";
import { healthSelection } from "./PartyHealth.js";
import { fail } from "./PartyStore.js";
import { updateAccountCurrent } from "./PartyUpdateStore.js";
import type { Outcome } from "./PartyDownloadPort.js";
import type { PartyServices } from "./PartyServices.js";

/**
 * The option that marks a queue task as part of a party update. It names what the download may add, never where.
 *
 * **Example** (Recognize a staged download)
 * ```ts
 * import { PartyUpdateRef } from "./PartyUpdateFiles.js"
 * import * as S from "effect/Schema"
 * export const isStaged = S.is(PartyUpdateRef)
 * ```
 * @category schemas
 * @since 0.0.0
 */
export const PartyUpdateRef = S.Struct({
  version: S.Literal(1),
  updateId: S.NonEmptyString,
  partyId: S.NonEmptyString,
  accountId: S.NonEmptyString,
  mappedId: S.NonEmptyString,
  /** The completed download whose files are gone, or null for a post without one. */
  receipt: S.NullOr(S.String),
  /** The folder and its drive when the download was handed over. */
  path: S.String,
  volume: S.String,
});
/**
 * One staged download of a party update. See {@link PartyUpdateRef} for the codec.
 * @category models
 * @since 0.0.0
 */
export type PartyUpdateRef = typeof PartyUpdateRef.Type;

const Reason = LiteralKit([
  // Nothing has to be done for these files.
  "present",
  "excluded",
  "forgotten",
  "dismissed",
  "withdrawn",
  "unrelated",
  "repeated",
  // These need another attempt or the owner.
  "unproven",
  "waiting",
  "changed",
  "offline",
  "conflict",
  "notFound",
]);
/**
 * Why a file of a post was not added.
 * @category models
 * @since 0.0.0
 */
export type UpdateReason = typeof Reason.Type;
const FileOutcome = LiteralKit(["new", "restored", "copy"]);
/**
 * What an added file is to the library: content that it did not have, a lost file that is back, or a post's own copy of
 * content that the library already shows elsewhere.
 * @category models
 * @since 0.0.0
 */
export type UpdateOutcome = typeof FileOutcome.Type;
const UpdateRecord = S.Struct({
  files: S.Array(S.Struct({ sha: S.String, member: S.optionalKey(S.String), outcome: FileOutcome })),
  unresolved: S.Array(S.Struct({ member: S.optionalKey(S.String), reason: Reason })),
});
/**
 * What one staged download added and what it left out. It is stored with the batch item.
 * @category models
 * @since 0.0.0
 */
export type UpdateRecord = typeof UpdateRecord.Type;
/**
 * A finished file in the private stage with the identity that its download reports.
 * @category models
 * @since 0.0.0
 */
export type StagedFile = {
  readonly sha: string;
  /** The digest of the same file before or after its source was embedded. It only tells whether the owner forgot it. */
  readonly version?: string;
  readonly member?: string;
  readonly post?: string;
};
type Former = { readonly path: string; readonly stamp: string };
/**
 * The answer for one staged file. `former` lists the places of the lost file that it replaces.
 * @category models
 * @since 0.0.0
 */
export type FileDecision =
  | { readonly outcome: UpdateOutcome; readonly former: ReadonlyArray<Former> }
  | { readonly reason: UpdateReason };

const Post = S.Struct({ post: S.String, expected: S.NullOr(S.Int) });
const Evidence = S.Struct({
  task: S.String,
  covered: S.Int,
  slot: S.String,
  path: S.String,
  stamp: S.String,
  sha: S.NullOr(S.String),
  excluded: S.BooleanFromBit,
});
type Evidence = typeof Evidence.Type;
const Refused = S.Struct({ member: S.String, sha: S.NullOr(S.String), state: S.String });
const Forgotten = S.Struct({ sha: S.String, files: S.Int });
const Member = S.Struct({ member: S.String, listed: S.Int });
const memberOf = (slot: string) => (Str.startsWith("2:")(slot) ? undefined : Str.slice(2)(slot));

/** Everything that the library knows about the post now. A missing post, claim or account fails with `missing`. */
const readPost = Effect.fnUntraced(function* ({ db, evidence: inventory }: PartyServices, ref: PartyUpdateRef) {
  const post = yield* db.first(
    Post,
    `SELECT m.post,m.expected FROM mapped_page p JOIN mapped_post m ON m.id=p.mapped_id
    JOIN claim c ON c.account_id=p.account_id AND c.party_id=p.party_id
    JOIN account selected ON selected.id=p.account_id AND selected.standing='live'
    JOIN account origin ON origin.id=m.observed_id AND origin.standing='live'
    WHERE p.party_id=? AND p.account_id=? AND p.mapped_id=?`,
    ref.partyId,
    ref.accountId,
    ref.mappedId
  );
  if (post === undefined || !(yield* updateAccountCurrent(db, ref))) return yield* fail("missing");
  const doubt = yield* inventory.doubt;
  const selection = healthSelection({ doubt, partyId: ref.partyId, accountId: ref.accountId, mappedId: ref.mappedId });
  const evidence = yield* db.rows(
    Evidence,
    `${selection.sql} SELECT DISTINCT e.task_id task,s.status covered,e.slot,o.path,o.stamp,c.sha,
      EXISTS(SELECT 1 FROM exclusion x WHERE x.party_id=? AND x.item_id=c.id) excluded
    FROM evidence e CROSS JOIN slots s USING(account_id,mapped_id,slot)
    CROSS JOIN occurrence o ON o.id=e.occurrence_id CROSS JOIN content c ON c.id=o.item_id
    ORDER BY e.task_id<>?,e.slot,o.path`,
    ...selection.args,
    ref.partyId,
    ref.receipt ?? ""
  );
  const refused = yield* db.rows(
    Refused,
    `SELECT DISTINCT s.member,c.sha,s.state FROM mapped_post m
    JOIN observation s ON s.observed_id=m.observed_id AND s.listing=m.listing AND s.post=m.post
    JOIN occurrence o ON o.id=s.occurrence_id JOIN content c ON c.id=o.item_id
    WHERE m.id=? AND s.state IN ('dismissed','uncertain')`,
    ref.mappedId
  );
  const members = yield* db.rows(Member, "SELECT member,listed FROM mapped_member WHERE mapped_id=?", ref.mappedId);
  // Several downloads of the post can name one forgotten photo. Each of them counts its copies, so the most is right.
  const omissions = yield* db.rows(
    Forgotten,
    `SELECT f.sha,max(f.files) files FROM forgotten_file f WHERE f.task_id IN (
      SELECT s.task_id FROM mapped_post m JOIN observation s
        ON s.observed_id=m.observed_id AND s.listing=m.listing AND s.post=m.post
      WHERE m.id=? AND s.task_id<>''
      UNION SELECT task FROM download_item WHERE candidate->>'$.mappedId'=?) GROUP BY f.sha ORDER BY f.sha`,
    ref.mappedId,
    ref.mappedId
  );
  const forgotten = A.flatMap(omissions, ({ sha, files }) => A.replicate(sha, files));
  return { ...post, evidence, refused, members, forgotten };
});
type PostFacts = Effect.Success<ReturnType<typeof readPost>>;
const slotsOf = (rows: ReadonlyArray<Evidence>) => A.dedupe(A.map(rows, ({ slot }) => slot));
const lostSlots = ({ evidence }: PostFacts) =>
  slotsOf(A.filter(evidence, ({ covered, excluded }) => covered === 1 && !excluded));

/**
 * What a download should bring. `wanted` names the single files to ask for when the site can deliver them alone.
 * @category models
 * @since 0.0.0
 */
export type UpdatePlan = { readonly wanted: ReadonlyArray<string> } | { readonly reason: UpdateReason };

/**
 * Check the post again before its download starts. A file that is back, hidden or forgotten needs no transfer.
 *
 * **Example** (Plan one download)
 * ```ts
 * import { planPartyUpdate } from "./PartyUpdateFiles.js"
 * export const plan = (app: Parameters<typeof planPartyUpdate>[0]) =>
 *   (ref: Parameters<typeof planPartyUpdate>[1]) => planPartyUpdate(app, ref)
 * ```
 * @category queries
 * @since 0.0.0
 */
export const planPartyUpdate = Effect.fnUntraced(function* (app: PartyServices, ref: PartyUpdateRef) {
  const facts = yield* readPost(app, ref);
  const { evidence, expected, forgotten, members } = facts;
  const lost = lostSlots(facts);
  const held = slotsOf(A.filter(evidence, ({ covered, excluded }) => covered !== 1 || excluded));
  const refuse = (reason: UpdateReason): UpdatePlan => ({ reason });
  if (ref.receipt !== null) {
    if (lost.length === 0) {
      const hidden = A.some(evidence, ({ covered, excluded }) => covered === 1 && excluded);
      return refuse(hidden ? "excluded" : "present");
    }
    const wanted = A.filter(
      A.map(lost, (slot) => memberOf(slot) ?? ""),
      (member) => member !== ""
    );
    const plan: UpdatePlan = { wanted: wanted.length === lost.length ? wanted : [] };
    return plan;
  }
  const open = expected === null ? undefined : expected - held.length;
  if (held.length > 0 && open !== undefined && open <= 0) return refuse("present");
  if (forgotten.length > 0 && (open === undefined || open <= forgotten.length)) return refuse("forgotten");
  const listed = A.filter(members, ({ listed: current }) => current === 1);
  const missing = A.filter(listed, ({ member }) => !A.contains(held, `0:${member}`));
  const plan: UpdatePlan = {
    wanted: missing.length < listed.length ? A.map(missing, ({ member }) => member) : [],
  };
  return plan;
});

/**
 * Decide for each staged file whether it may join the post. Only a member ID, the same bytes or a complete process of
 * elimination proves a lost file. Names and positions prove nothing.
 *
 * **Example** (Judge a finished transfer)
 * ```ts
 * import { decidePartyUpdate } from "./PartyUpdateFiles.js"
 * type Input = Parameters<typeof decidePartyUpdate>
 * export const judge = (app: Input[0]) => (ref: Input[1], files: Input[2]) => decidePartyUpdate(app, ref, files)
 * ```
 * @category queries
 * @since 0.0.0
 */
export const decidePartyUpdate = Effect.fnUntraced(function* (
  app: PartyServices,
  ref: PartyUpdateRef,
  files: ReadonlyArray<StagedFile>
) {
  const facts = yield* readPost(app, ref);
  const { evidence, expected, forgotten, members, post, refused } = facts;
  const withdrawn = H.fromIterable(
    A.map(
      A.filter(members, ({ listed }) => listed === 0),
      ({ member }) => member
    )
  );
  const slots = slotsOf(evidence);
  const unkeyed = A.some(slots, (slot) => memberOf(slot) === undefined);
  const lost = lostSlots(facts);
  const decisions: Array<FileDecision | undefined> = A.map(files, () => undefined);
  const filled: string[] = [];
  const seen: string[] = [];
  const restore = (back: ReadonlyArray<string>): FileDecision => {
    if (A.some(back, (slot) => A.contains(filled, slot))) return { reason: "repeated" };
    filled.push(...back);
    return {
      outcome: "restored",
      former: A.dedupeWith(
        A.map(
          A.filter(evidence, (row) => A.contains(back, row.slot)),
          ({ path, stamp }) => ({ path, stamp })
        ),
        (a, b) => a.path === b.path
      ),
    };
  };
  // A whole transfer can include another post. Its files cannot identify a companion or compete for a key here.
  const belongs = (file: StagedFile) => file.post === undefined || file.post === post;
  const candidates = A.filter(files, belongs);
  const arrived: string[] = [];
  let companions = 0;
  const staged = yield* Effect.forEach(
    files,
    Effect.fnUntraced(function* (file, index) {
      if (!belongs(file)) return { file, index, own: undefined, names: [] };
      const own = yield* app.evidence.forgottenAs(file.sha);
      const other = file.version === undefined ? undefined : yield* app.evidence.forgottenAs(file.version);
      return { file, index, own, names: A.dedupe(A.filter([own, other], (name) => name !== undefined)) };
    }),
    { concurrency: 1 }
  );
  // One file answers for one forgotten file, whichever of its two versions the owner forgot. A repeat or an ignore from
  // a different download answers for none. A file that can answer for only one goes first.
  const owed = [...forgotten];
  const returned: number[] = [];
  for (const { index, names } of A.sortWith(staged, ({ names: known }) => known.length, Order.Number)) {
    const entry = A.findFirstIndex(owed, (sha) => A.contains(names, sha));
    if (entry._tag === "None") continue;
    owed.splice(entry.value, 1);
    returned.push(index);
  }
  // The same bytes are the stronger proof, so they take their place before a key can.
  const bySha = (sha: string) => A.filter(evidence, (row) => row.sha === sha);
  const claimed = H.fromIterable(
    A.flatMap(candidates, ({ sha }) =>
      A.map(
        A.filter(bySha(sha), ({ covered }) => covered === 1),
        ({ slot }) => slot
      )
    )
  );
  for (const { file, index, own, names } of staged) {
    if (!belongs(file)) {
      decisions[index] = { reason: "unrelated" };
      continue;
    }
    const { sha, member } = file;
    const judge = Effect.fnUntraced(function* (): Effect.fn.Return<
      FileDecision | undefined,
      Effect.Error<ReturnType<typeof readPost>>
    > {
      if (own !== undefined) return { reason: "forgotten" };
      if (A.contains(seen, sha)) return { reason: "repeated" };
      seen.push(sha);
      const hidden = yield* app.db.number(
        "SELECT EXISTS(SELECT 1 FROM content c JOIN exclusion x ON x.item_id=c.id WHERE c.sha=? AND x.party_id=?) n",
        sha,
        ref.partyId
      );
      const exact = bySha(sha);
      const keyed = A.filter(evidence, ({ slot }) => member !== undefined && memberOf(slot) === member);
      const matched = exact.length > 0 ? exact : keyed;
      // A hidden companion can still identify itself. Use the same match for elimination as for restoration.
      arrived.push(...slotsOf(matched));
      if (matched.length > 0) companions += 1;
      if (hidden === 1) return { reason: "excluded" };
      // A post can list one picture under several members. Its bytes bring all of them back at once.
      const gone = A.filter(matched, ({ covered }) => covered === 1);
      const first = gone[0] ?? matched[0];
      if (first !== undefined) {
        if (A.some(matched, ({ excluded }) => excluded)) return { reason: "excluded" };
        if (first.covered === 4) return { reason: "present" };
        if (first.covered === 3) return { reason: "changed" };
        if (first.covered === 2) return { reason: "offline" };
        // Another staged file has the very bytes of this lost file.
        if (exact.length === 0 && H.has(claimed, first.slot)) return { reason: "unproven" };
        // Two different files with one key cannot both be the lost one.
        const rival = A.some(candidates, (other) => other.member === member && other.sha !== sha);
        if (exact.length === 0 && rival) return { reason: "unproven" };
        return restore(slotsOf(gone));
      }
      const decision = A.findFirst(
        refused,
        (row) => row.sha === sha || (member !== undefined && row.member !== "" && row.member === member)
      );
      if (decision._tag === "Some") return { reason: decision.value.state === "dismissed" ? "dismissed" : "waiting" };
      if (member !== undefined && H.has(withdrawn, member)) return { reason: "withdrawn" };
      // Nothing else is known about these bytes, but the other version of this very file was forgotten.
      return names.length > 0 ? { reason: "forgotten" } : undefined;
    });
    decisions[index] = yield* judge();
  }
  const open = A.filter(lost, (slot) => !A.contains(filled, slot));
  const left = A.filter(
    A.map(files, (file, index) => ({ file, index })),
    ({ index }) => decisions[index] === undefined
  );
  const [slot] = open;
  const [only] = left;
  // A forgotten version can belong to a file that the post still has. That is one file, so it cannot count as two here.
  const ignored = A.filter(returned, (index) => {
    const decision = decisions[index];
    return decision !== undefined && "reason" in decision && decision.reason === "forgotten";
  }).length;
  // Every other file of the complete post is accounted for, so the last one is the lost one. The count alone does not
  // tell that: with a file of another post in it, the last one can be a hidden file that came with other bytes. One
  // picture can also stand for two members, and that must not leave room for a file that is neither.
  const eliminated =
    slot !== undefined &&
    only !== undefined &&
    open.length === 1 &&
    left.length === 1 &&
    ignored === forgotten.length &&
    (memberOf(slot) === undefined || only.file.member === undefined) &&
    A.every(slots, (entry) => entry === slot || A.contains(arrived, entry)) &&
    A.every(candidates, ({ sha }) => A.filter(candidates, (other) => other.sha === sha).length === 1) &&
    candidates.length === slots.length + ignored &&
    candidates.length === companions + ignored + 1 &&
    (expected === null || expected === candidates.length);
  if (eliminated) decisions[only.index] = restore([slot]);
  else {
    // An unkeyed file on record, or a forgotten one that did not come back unchanged, can be any of these.
    const certain = !unkeyed && owed.length === 0;
    for (const { file, index } of left) {
      if (slots.length > 0 && (!certain || file.member === undefined)) decisions[index] = { reason: "unproven" };
      else if (owed.length > 0) decisions[index] = { reason: "unproven" };
      else {
        const known = yield* app.db.number(
          `SELECT EXISTS(SELECT 1 FROM content c JOIN occurrence o ON o.item_id=c.id
          WHERE c.sha=? AND o.current=1 AND o.available=1) n`,
          file.sha
        );
        decisions[index] = { outcome: known === 1 ? "copy" : "new", former: [] };
      }
    }
  }
  const answers = A.map(decisions, (decision): FileDecision => decision ?? { reason: "unproven" });
  // A lost file that nothing in the transfer stands for stays open.
  const missing = A.map(
    A.filter(lost, (entry) => !A.contains(filled, entry)),
    (entry) => {
      const member = memberOf(entry);
      return member === undefined ? {} : { member };
    }
  );
  return { decisions: answers, missing };
});

const encodeRecord = S.encodeEffect(S.fromJsonString(UpdateRecord));
/**
 * Store what a staged download added and left out. The results below count only what this names.
 *
 * **Example** (Record that nothing could be added)
 * ```ts
 * import { recordPartyUpdate } from "./PartyUpdateFiles.js"
 * export const none = (app: Parameters<typeof recordPartyUpdate>[0]) => (task: string) =>
 *   recordPartyUpdate(app, task, { files: [], unresolved: [{ reason: "unproven" }] })
 * ```
 * @category services
 * @since 0.0.0
 */
export const recordPartyUpdate = Effect.fnUntraced(function* (app: PartyServices, task: string, result: UpdateRecord) {
  const encoded = yield* encodeRecord(result).pipe(Effect.catch(() => fail("invalid")));
  yield* app.db.exec(
    "UPDATE download_item SET candidate=json_set(candidate,'$.update',json(?)) WHERE task=?",
    encoded,
    task
  );
});

const origin = {
  taskId: S.String,
  batchId: S.String,
  partyId: S.String,
  accountId: S.String,
  mappedId: S.String,
  site: S.String,
  listing: S.String,
  post: S.String,
  url: S.String,
};
const StoredItem = S.Struct({
  ...origin,
  state: LiteralKit(["pending", "active", "completed", "failed", "skipped"]),
  phase: S.String,
  update: UpdateRecord.pipe(S.fromJsonString, S.NullOr),
});
const StoredFile = S.Struct({ task: S.String, sha: S.String, itemId: S.String, member: S.NullOr(S.String) });
type Origin = Pick<typeof StoredItem.Type, keyof typeof origin>;
/**
 * A file that a party update added and that the library has read, hashed and shown in the party since.
 * @category models
 * @since 0.0.0
 */
export type PartyUpdateFile = Origin & {
  readonly itemId: string;
  readonly member?: string;
  readonly outcome: UpdateOutcome;
};
/**
 * One post of a party update. Only `verified`, `failed` and `skipped` are final. `verifying` means that the files are
 * saved but not all of them are shown in the party yet. `unresolved` can also accompany a verified post.
 * @category models
 * @since 0.0.0
 */
export type PartyUpdateItem = Origin & {
  readonly state: "pending" | "active" | "verifying" | "verified" | "failed" | "skipped";
  readonly reason?: Exclude<Outcome, "queued" | "completed"> | UpdateReason | "unverified";
  readonly unresolved: UpdateRecord["unresolved"];
};
/**
 * The files and posts of one party update. `settled` is false while a post waits, downloads or is being verified.
 * @category models
 * @since 0.0.0
 */
export type PartyUpdateFiles = {
  readonly files: ReadonlyArray<PartyUpdateFile>;
  readonly items: ReadonlyArray<PartyUpdateItem>;
  readonly settled: boolean;
};

/**
 * Read the results of one party update from the stored batches and the library. A finished transfer counts for nothing
 * until its exact bytes are an available, visible file of the same download in the party.
 *
 * **Example** (Count the files that came back)
 * ```ts
 * import { partyUpdateFiles } from "./PartyUpdateFiles.js"
 * import * as Effect from "effect/Effect"
 * import * as A from "effect/Array"
 * type Input = Parameters<typeof partyUpdateFiles>
 * export const restored = (app: Input[0]) => (id: string, status: Input[2]) =>
 *   Effect.map(partyUpdateFiles(app, id, status), ({ files }) => A.filter(files, (file) => file.outcome === "restored").length)
 * ```
 * @category queries
 * @since 0.0.0
 */
export const partyUpdateFiles = Effect.fnUntraced(function* (
  { db }: PartyServices,
  updateId: string,
  status: (taskId: string) => Outcome
) {
  const stored = yield* db.rows(
    StoredItem,
    `SELECT i.task taskId,i.batch batchId,i.state,b.phase,i.candidate->>'$.partyId' partyId,
      i.candidate->>'$.accountId' accountId,i.candidate->>'$.mappedId' mappedId,i.candidate->>'$.site' site,
      i.candidate->>'$.listing' listing,i.candidate->>'$.post' post,i.candidate->>'$.url' url,
      i.candidate->'$.update' "update"
    FROM download_batch b JOIN download_item i ON i.batch=b.id
    WHERE b.phase<>'preview' AND b.scope->>'$.partyUpdateId'=? ORDER BY b.created,b.rowid,i.round,i.rowid`,
    updateId
  );
  const verified = yield* db.rows(
    StoredFile,
    `SELECT DISTINCT i.task,c.sha,c.id itemId,(SELECT max(s.member) FROM observation s
        JOIN occurrence o ON o.id=s.occurrence_id WHERE s.task_id=i.task AND o.item_id=c.id AND s.member<>'') member
    FROM download_batch b JOIN download_item i ON i.batch=b.id
    CROSS JOIN json_each(i.candidate,'$.update.files') f JOIN content c ON c.sha=f.value->>'$.sha'
    JOIN gallery g ON g.party_id=i.party AND g.item_id=c.id AND g.excluded=0 AND g.verified=1
      AND NOT EXISTS(SELECT 1 FROM quarantine WHERE item_id=c.id)
    WHERE b.phase<>'preview' AND i.state='completed' AND b.scope->>'$.partyUpdateId'=?
      AND EXISTS(SELECT 1 FROM occurrence o LEFT JOIN health_probe h ON h.occurrence_id=o.id
        WHERE o.item_id=c.id AND o.current=1 AND o.available=1 AND h.state IS NULL AND (
          EXISTS(SELECT 1 FROM observation s WHERE s.occurrence_id=o.id AND s.task_id=i.task
            AND s.state IN ('supported','attached'))
          OR EXISTS(SELECT 1 FROM promoted_member p WHERE p.occurrence_id=o.id AND p.task_id=i.task)))`,
    updateId
  );
  const files: PartyUpdateFile[] = [];
  const items = A.map(stored, ({ state, phase, update, ...source }): PartyUpdateItem => {
    const unresolved = update?.unresolved ?? [];
    if (state === "completed") {
      const added = update?.files ?? [];
      let shown = 0;
      for (const file of added) {
        const row = A.findFirst(verified, ({ task, sha }) => task === source.taskId && sha === file.sha);
        if (row._tag === "None") continue;
        shown += 1;
        const member = file.member ?? row.value.member ?? undefined;
        const { itemId } = row.value;
        // Two receipts of one post can bring back the same file.
        if (A.some(files, (known) => known.itemId === itemId && known.partyId === source.partyId)) continue;
        files.push({ ...source, itemId, outcome: file.outcome, ...(member === undefined ? {} : { member }) });
      }
      if (added.length === 0) return { ...source, state: "failed", reason: "unverified", unresolved };
      return { ...source, state: shown === added.length ? "verified" : "verifying", unresolved };
    }
    if (state === "failed") {
      const queued = status(source.taskId);
      const reason = unresolved[0]?.reason ?? (queued === "queued" || queued === "completed" ? "unavailable" : queued);
      return { ...source, state, reason, unresolved };
    }
    // A cancelled batch keeps a running download, but never starts another one.
    if (state === "pending" && phase === "cancelled") return { ...source, state: "skipped", unresolved };
    return { ...source, state, unresolved };
  });
  const result: PartyUpdateFiles = {
    files,
    items,
    settled: A.every(items, ({ state }) => state !== "pending" && state !== "active" && state !== "verifying"),
  };
  return result;
});
