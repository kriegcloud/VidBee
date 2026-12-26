import * as A from "effect/Array";
import * as Clock from "effect/Clock";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as HashSet from "effect/HashSet";
import * as MutableHashMap from "effect/MutableHashMap";
import * as MutableHashSet from "effect/MutableHashSet";
import * as O from "effect/Option";
import * as S from "effect/Schema";
import * as Str from "effect/String";
import * as M from "../../../shared/Parties.model.js";
import { classifyPartyAddress } from "../../../shared/PartyAddresses.model.js";
import * as D from "../../../shared/PartyDiscovery.model.js";
import { profileForAccount } from "../../../shared/PartySourceUrls.model.js";
import { Account, accountQuery, pageMeta } from "./PartyEvidence.js";
import { encodePartyJson, fail, key, TextId } from "./PartyStore.js";
import type { Session } from "./PartySession.js";
import type { Store } from "./PartyStore.js";

const encode = S.encodeEffect(S.fromJsonString(D.Observation));
const encodeMembers = S.String.pipe(S.NullOr, S.Array, S.fromJsonString, S.encodeEffect);
const runQuery = `SELECT r.id,r.party_id partyId,r.started,r.finished,r.source,r.status,r.checkpoint,r.withdrawn,
  r.parser,r.detail,r.revision,(SELECT count(*) FROM discovery_batch WHERE run_id=r.id) count FROM discovery_run r`;
const Candidate = S.Struct({
  id: S.String,
  version: S.Int,
  evidence_id: S.String,
  state: D.ReviewRow.fields.state,
  namespace: S.NullOr(S.String),
  native: S.NullOr(S.String),
  previous_native: S.NullOr(S.String),
  linked_id: S.NullOr(S.String),
  joined_id: S.NullOr(S.String),
  site: S.String,
  handle: S.String,
  updated: S.Int,
});
type Candidate = typeof Candidate.Type;
type Selection = D.ReviewCommit["selection"][number];
const Seed = S.Struct({
  id: S.String,
  runId: S.String,
  acquired: S.Int,
  position: S.Int,
  parser: S.String,
  member: S.NullOr(S.String),
  withdrawn: S.BooleanFromBit,
  candidateId: S.NullOr(S.String),
  duplicateOf: S.NullOr(S.Int),
  data: S.fromJsonString(D.Observation),
});
type Seed = typeof Seed.Type;
const seeds = (
  batch: boolean
) => `SELECT e.id,e.run_id runId,r.started acquired,e.position,r.parser,r.withdrawn IS NOT NULL withdrawn,
  (SELECT m.member FROM discovery_member m WHERE m.run_id=e.run_id AND m.evidence_id=e.id) member,
  e.candidate_id candidateId,e.duplicate_of duplicateOf,e.data FROM ${batch ? "discovery_batch" : "discovery_current"} e
  JOIN discovery_run r ON e.run_id=r.id`;
const seedQuery = seeds(false);
const base = {
  kind: "account",
  observed: null,
  namespace: null,
  native: null,
  savedId: null,
  verified: null,
  visible: null,
  revoked: null,
} as const;
// Only the observed account can supply an ID to an observation. Compare all
// currently joined names when checking a claim for conflicting identities.
const socialIdentity = (joined: boolean) => `SELECT DISTINCT native id FROM social_actor WHERE
  account_id ${joined ? "IN (SELECT id FROM account WHERE id=? OR canonical=?)" : "=?"} AND native IS NOT NULL LIMIT 2`;
const groupIds = "SELECT id FROM review_candidate WHERE coalesce(joined_id,id)=?";
// A split gives the original account a stable saved locator. While the name
// is ambiguous only an explicit choice can refer to that account. Once unique,
// an address and a saved choice again identify the same account.
const identifies = `c.locator IN ('saved/'||a.id,a.site||'/'||a.handle)
  AND a.standing='live' AND NOT EXISTS (SELECT 1 FROM account b WHERE b.site=a.site AND b.handle=a.handle
    AND b.standing='live' AND b.id<>a.id)`;
// Keep a claim first. An ambiguous paste must not displace its own saved
// account when that name becomes unique. Across different joined handles,
// prefer the latest decision, breaking same-millisecond ties by row order.
const regroup = `WITH names AS (
  SELECT c.id,first_value(c.id) OVER (
    PARTITION BY c.party_id,coalesce(a.canonical,a.id)
    ORDER BY (c.state='accepted') DESC,(saved.id IS NOT NULL AND saved.id<>c.id),
      (SELECT max(d.rowid) FROM review_decision d WHERE d.candidate_id=c.id) DESC,
      (a.canonical IS NULL) DESC,c.id) leader
  FROM account a JOIN review_candidate c ON ${identifies}
    LEFT JOIN review_candidate saved ON saved.party_id=c.party_id AND saved.locator='saved/'||a.id
)
SELECT c.id,c.joined_id prior,nullif(n.leader,c.id) target FROM review_candidate c
  LEFT JOIN names n ON n.id=c.id WHERE c.joined_id IS NOT nullif(n.leader,c.id)`;
const previousIdentity = `SELECT EXISTS(SELECT 1 FROM discovery_resolved e
  WHERE recorded_id IN (${groupIds}) AND json_extract(data,'$.namespace')=? AND json_extract(data,'$.native')=?
    AND json_extract(data,'$.revoked') IS NOT 1 AND duplicate_of IS NULL
  ) n`;
// A copied or reimported ID keeps its first observation order, even if its first
// source was withdrawn. Choose the newest distinct ID with active support.
const currentIdentity = `SELECT json_extract(e.data,'$.namespace') namespace,
    json_extract(e.data,'$.native') native,min(e.sequence) firstSeen,
    max(CASE WHEN r.withdrawn IS NULL THEN e.sequence END) active
  FROM discovery_current e JOIN discovery_run r ON r.id=e.run_id
  WHERE e.recorded_id IN (${groupIds}) AND e.duplicate_of IS NULL AND json_extract(e.data,'$.native') IS NOT NULL
    AND json_extract(e.data,'$.revoked') IS NOT 1
  GROUP BY 1,2 HAVING active IS NOT NULL ORDER BY firstSeen DESC LIMIT 1`;
// Only roll back an automatic reopening. Any later explicit decision wins.
const priorSuppression = `SELECT d.state FROM review_decision d
    JOIN review_decision changed ON d.candidate_id=changed.candidate_id AND d.version<changed.version
    JOIN discovery_evidence e ON e.id=changed.evidence_id
  WHERE changed.candidate_id=? AND changed.reason='identityChanged' AND e.rowid>?
    AND changed.version=(SELECT max(version) FROM review_decision WHERE candidate_id=changed.candidate_id)
  ORDER BY d.version DESC LIMIT 1`;
const named = (site: string, account: string) => `${site}/${account}`;
const decision = `INSERT INTO review_decision(id,candidate_id,evidence_id,run_id,version,state,account_id,actor,decided,reason)
  SELECT ?,c.id,c.evidence_id,coalesce(?,e.run_id),c.version,c.state,c.linked_id,?,?,?
  FROM review_candidate c JOIN discovery_current e ON e.id=c.evidence_id WHERE c.id=?`;
// Score the entire queue before seeking a page. The same expression supplies the explanation
// and the preview check. A follow counts once per independently claimed account, never itself.
// Start with this Party's recorded candidates so the effective-ID expression
// cannot force a scan of every observation for each row of a page.
const scoring = (single: boolean) => `WITH votes AS (
  SELECT c.id,c.locator,c.site,c.handle,c.party_id,c.native,c.namespace,c.evidence_id,e.origin,
    coalesce(json_extract(e.data,'$.observed'),r.started) seen,
    json_extract(e.data,'$.verified') IS 1 verified,
    json_extract(e.data,'$.revoked') IS 1 OR
      (c.native IS NOT NULL AND c.namespace=json_extract(e.data,'$.namespace')
       AND json_extract(e.data,'$.native') IS NOT NULL AND c.native<>json_extract(e.data,'$.native')) contrary
  FROM review_candidate member
    CROSS JOIN review_candidate c ON c.id=coalesce(member.joined_id,member.id)
    CROSS JOIN discovery_current e ON e.recorded_id=member.id
    JOIN discovery_run r ON r.id=e.run_id
  WHERE member.party_id=? ${single ? "AND coalesce(member.joined_id,member.id)=?" : "AND c.state IN ('pending','deferred')"}
    AND r.withdrawn IS NULL AND e.duplicate_of IS NULL
), signals AS (
  SELECT v.id,v.locator,v.site,v.handle,v.party_id,v.native,v.namespace,v.evidence_id,
    count(DISTINCT CASE WHEN NOT contrary THEN origin END) origins,
    count(DISTINCT CASE WHEN contrary THEN origin END) contradictions,
    coalesce(max(CASE WHEN NOT contrary THEN seen END),0) lastSeen,
    max(verified AND NOT contrary) verified
  FROM votes v GROUP BY v.id
), combined AS (
  SELECT s.*,
    (SELECT count(DISTINCT k.account_id) FROM social_actor a JOIN social_follow f ON f.actor_id=a.id
      JOIN social_run r ON r.id=f.run_id JOIN claim k ON k.account_id=r.account_id
      JOIN account parent ON parent.id=k.account_id
      WHERE k.party_id=s.party_id AND a.site=s.site AND a.handle=s.handle AND r.status='observed'
      AND (a.account_id IS NULL OR s.locator IN ('saved/'||a.account_id,a.site||'/'||a.handle))
      AND parent.standing='live' AND NOT EXISTS (
        SELECT 1 FROM account name WHERE name.site=s.site AND name.handle=s.handle AND name.standing='live'
          AND coalesce(name.canonical,name.id)=parent.id)
      AND (a.native IS NULL OR s.native IS NULL OR a.native=s.native)) neighbors,
    EXISTS(SELECT 1 FROM account a JOIN account b
      ON b.id=coalesce(a.canonical,a.id) OR b.canonical=coalesce(a.canonical,a.id)
      JOIN social_actor x ON x.account_id=b.id
      WHERE a.site=s.site AND a.handle=s.handle AND a.standing='live' AND x.native IS NOT NULL
      AND s.locator IN ('saved/'||a.id,a.site||'/'||a.handle)
      GROUP BY coalesce(a.canonical,a.id)
      HAVING count(DISTINCT x.native)>1 OR (s.namespace=s.site AND min(x.native)<>s.native)) collision
  FROM signals s
), ranked AS (
  SELECT id,origins,contradictions,lastSeen,neighbors,
    CASE WHEN origins=0 OR collision OR contradictions>0 THEN 0 ELSE
      min(origins,3)*3 + min(neighbors,2) + (lastSeen>=?) + (native IS NOT NULL)*2 + verified*2 END score
  FROM combined
)`;
const stats = S.Struct({ origins: S.Int, contradictions: S.Int, lastSeen: S.Int, neighbors: S.Int, score: S.Int });
const empty = { origins: 0, contradictions: 0, neighbors: 0, score: 0, lastSeen: 0 };
const recent = Effect.map(Clock.currentTimeMillis, (now) => now - Duration.toMillis(Duration.days(90)));
// Never persist pasted userinfo or query credentials as source text.
const safeInput = (raw: string) => {
  if (!URL.canParse(raw)) return /(?:@|[?#]|bearer\s)/i.test(raw) ? "[redacted]" : raw;
  const parsed = new URL(raw);
  if (parsed.username !== "" || parsed.password !== "") return "[redacted]";
  if (parsed.search !== "" || parsed.hash !== "") {
    parsed.search = "";
    parsed.hash = "";
    return parsed.href.length <= 2048 ? parsed.href : "[redacted]";
  }
  return raw;
};
type Batch = {
  readonly partyId: string;
  readonly requestId: string;
  readonly source: D.DiscoveryRun["source"];
  readonly parser: string;
  readonly status: D.DiscoveryRun["status"];
  readonly detail: string;
  readonly observations: ReadonlyArray<D.Observation>;
  readonly members?: ReadonlyArray<string | null>;
};
type Prepared = {
  readonly source: D.Observation;
  readonly hash: string | null;
  readonly origin: string;
};
type PreparedBatch = Omit<Batch, "observations"> & { readonly observations: ReadonlyArray<Prepared> };
const local = (source: D.Observation): Prepared => ({ source, hash: null, origin: source.origin });
type Ports = {
  readonly db: Store;
  readonly session: Session;
  readonly requireParty: (id: string) => Effect.Effect<M.PartyLabel, M.PartyFailure>;
  readonly resolve: (urls: readonly string[]) => Effect.Effect<ReadonlyArray<M.Profile>, M.PartyFailure>;
  readonly profileFor: (account: Account) => Effect.Effect<M.Profile, M.PartyFailure>;
  readonly impact: (
    draft: M.AccountDraft
  ) => Effect.Effect<Omit<M.AccountPreview, "token" | "revision">, M.PartyFailure>;
};

/**
 * Keep every input in its original position. Only a current, explicitly selected candidate can become a claim.
 *
 * **Example** (Resume an unfinished review)
 * ```ts
 * import { makeDiscovery } from "./PartyDiscovery.js"
 * export const resume = (ports: Parameters<typeof makeDiscovery>[0]) =>
 *   makeDiscovery(ports).review(1, { partyId: "band", view: "queue" })
 * ```
 *
 * @category services
 * @since 0.0.0
 */
export const makeDiscovery = ({ db, session, requireParty, resolve, profileFor, impact }: Ports) => {
  const fingerprint = (value: unknown) =>
    encodePartyJson(value).pipe(
      Effect.flatMap(db.digest),
      Effect.catch(() => fail("invalid"))
    );
  // Web Crypto can suspend. Finish it before acquiring the borrowed SQLite connection.
  // Keep the original observation for the evidence trail and use only the declaring
  // page for ranking. A participant need not select the export owner's username.
  const publisher = (partyId: string, url: string) =>
    Effect.map(fingerprint([partyId, url]), (digest) => `publisher/${digest}`);
  const prepare = Effect.fnUntraced(function* (batch: Pick<Batch, "source" | "partyId" | "parser" | "observations">) {
    const imported = batch.source === "contact" || batch.source === "instagram";
    const parser = Str.replace("instagram-zip/", "instagram-json/")(batch.parser);
    const prepared: Prepared[] = [];
    const publishers = MutableHashMap.empty<string, string>();
    for (const source of batch.observations) {
      const hash = imported ? yield* fingerprint([batch.partyId, parser, source]) : null;
      let origin = source.origin;
      if (Str.startsWith("page/")(origin)) {
        const url = Str.slice(5)(origin);
        origin = O.getOrUndefined(MutableHashMap.get(publishers, url)) ?? (yield* publisher(batch.partyId, url));
        MutableHashMap.set(publishers, url, origin);
      }
      prepared.push({ source, hash, origin });
    }
    return prepared;
  });
  const getRun = (partyId: string, id: string) =>
    db.one(D.DiscoveryRun, `${runQuery} WHERE r.party_id=? AND r.id=?`, partyId, id);
  const byId = (partyId: string, id: string) =>
    db.one(Candidate, "SELECT * FROM review_candidate WHERE party_id=? AND id=?", partyId, id);
  // A batch can repeat the same evidence under a different member, position
  // and timestamp. Keep that occurrence when it is the row being reviewed.
  const current = Effect.fnUntraced(function* (candidate: Candidate, seed: Seed) {
    const evidenceId = candidate.evidence_id;
    const runId =
      evidenceId === seed.id
        ? seed.runId
        : (yield* db.one(TextId, "SELECT run_id id FROM discovery_current WHERE id=?", evidenceId)).id;
    return { id: candidate.id, version: candidate.version, evidenceId, runId };
  });
  const selected = Effect.fnUntraced(function* (
    partyId: string,
    input: Selection,
    action: D.ReviewCommit["action"] | M.Request<"DecideAccount">["action"]
  ) {
    const candidate = yield* byId(partyId, input.id);
    if (
      candidate.joined_id !== null ||
      candidate.version !== input.version ||
      candidate.evidence_id !== input.evidenceId
    )
      return yield* fail("stalePreview");
    const seed = yield* db.first(
      Seed,
      `${seeds(true)} WHERE e.id=? AND e.candidate_id=? AND e.run_id=? AND r.party_id=?`,
      input.evidenceId,
      input.id,
      input.runId,
      partyId
    );
    // Withdrawing the last source must not prevent correcting a prior claim.
    if (seed === undefined || (seed.withdrawn && action !== "unlink")) return yield* fail("stalePreview");
    return { candidate, seed };
  });
  const record = Effect.fnUntraced(function* (
    id: string,
    actor: number,
    now: number,
    reason: string,
    runId: string | null = null
  ) {
    yield* db.exec(decision, key(), runId, actor, now, reason, id);
  });
  const setState = Effect.fnUntraced(function* (
    candidate: Candidate,
    actor: number,
    state: Candidate["state"],
    reason: string,
    accountId: string | null,
    runId: string
  ) {
    const now = yield* Clock.currentTimeMillis;
    yield* db.exec(
      "UPDATE review_candidate SET state=?,linked_id=?,version=version+1,updated=? WHERE id=?",
      state,
      accountId,
      now,
      candidate.id
    );
    yield* record(candidate.id, actor, now, reason, runId);
  });
  const locate = Effect.fnUntraced(function* (partyId: string, observation: D.Observation, saved: Account | undefined) {
    if (observation.savedId !== null && (saved === undefined || saved.standing !== "live" || saved.canonical !== null))
      return undefined;
    const address = classifyPartyAddress(saved?.url ?? observation.url);
    if (address.kind !== "account") return undefined;
    const parsed = address.profile;
    if (observation.source === "contact" && observation.native !== null && observation.namespace !== parsed.site)
      return undefined;
    const matches = yield* db.rows(
      Account,
      `${accountQuery} WHERE a.site=? AND a.handle=? AND a.standing='live' LIMIT 2`,
      parsed.site,
      parsed.account
    );
    const account = saved ?? (matches.length === 1 ? matches[0] : undefined);
    const split = saved !== undefined && matches.length > 1;
    const accountId = account?.canonical ?? account?.id;
    const addressLocator = named(parsed.site, parsed.account);
    const recordedLocator =
      account !== undefined &&
      (split ||
        (yield* db.number(
          "SELECT EXISTS(SELECT 1 FROM review_candidate WHERE party_id=? AND locator='saved/'||?) n",
          partyId,
          account.id
        )) === 1)
        ? `saved/${account.id}`
        : addressLocator;
    let locator = recordedLocator;
    if (accountId !== undefined && !split) {
      // A later paste can use another handle joined to the same live account.
      // Reuse its decision only while the other name is also unambiguous.
      const prior = yield* db.first(
        TextId,
        `SELECT c.locator id FROM account a JOIN review_candidate c ON c.party_id=? AND ${identifies}
        WHERE (a.id=? OR a.canonical=?) AND c.joined_id IS NULL
        ORDER BY (c.locator=?) DESC,c.updated DESC,c.id LIMIT 1`,
        partyId,
        accountId,
        accountId,
        locator
      );
      locator = prior?.id ?? locator;
    }
    if (parsed.site === "discord") {
      // A user route already contains the provider ID. A contradictory typed
      // field stays visible in its run but cannot overwrite this identity.
      if (observation.native !== null && (observation.native !== parsed.account || observation.namespace !== "discord"))
        return undefined;
      return { ...parsed, accountId, locator, recordedLocator, native: parsed.account, namespace: parsed.site };
    }
    const natives = account === undefined ? [] : yield* db.rows(TextId, socialIdentity(false), account.id);
    const native = observation.native ?? (natives.length === 1 ? (natives[0]?.id ?? null) : null);
    return {
      ...parsed,
      accountId,
      locator,
      recordedLocator,
      native,
      namespace: observation.namespace ?? (native === null ? null : parsed.site),
    };
  });
  const append = Effect.fnUntraced(function* (
    run: D.DiscoveryRun,
    actor: number,
    observations: PreparedBatch["observations"]
  ) {
    const seen = MutableHashMap.empty<string, { readonly position: number; readonly id: string }>();
    for (const [index, { source, hash, origin }] of observations.entries()) {
      const position = index + 1 + run.count;
      if (hash !== null) {
        const prior = yield* db.first(
          TextId,
          `SELECT e.id FROM discovery_evidence e JOIN discovery_current a ON a.id=e.id
            JOIN discovery_run r ON r.id=a.run_id
            WHERE e.fingerprint=? AND r.party_id=? AND r.withdrawn IS NULL AND a.duplicate_of IS NULL LIMIT 1`,
          hash,
          run.partyId
        );
        if (prior !== undefined) {
          yield* db.exec(
            "INSERT INTO discovery_repeat(run_id,position,evidence_id) VALUES(?,?,?)",
            run.id,
            position,
            prior.id
          );
          continue;
        }
      }
      const id = key();
      // Resolve saved IDs only after begin has checked the request receipt. Forget
      // may have removed an account since the original run, or since selection.
      const saved =
        source.savedId === null ? undefined : yield* db.first(Account, `${accountQuery} WHERE a.id=?`, source.savedId);
      let observation =
        saved === undefined
          ? source
          : { ...source, original: saved.url, url: saved.url, label: saved.handle, value: saved.site };
      const profile =
        source.kind === "account" || source.kind === "declared"
          ? yield* locate(run.partyId, observation, saved)
          : undefined;
      let candidateId: string | null = null;
      let recordedId: string | null = null;
      let duplicateOf: number | null = null;
      let changed = false;
      if (profile !== undefined) {
        observation = {
          ...observation,
          url: profile.url,
          native: profile.native,
          namespace: profile.namespace,
        };
        let existing: Candidate | undefined = yield* db.first(
          Candidate,
          "SELECT * FROM review_candidate WHERE party_id=? AND locator=?",
          run.partyId,
          profile.locator
        );
        // Retire and Undo Restore keep the old claim. Only a new observation of
        // that address needs a fresh candidate. Preserve the old decision and files.
        if (
          existing?.state === "accepted" &&
          (yield* db.number(
            "SELECT count(*) n FROM account WHERE id=? AND standing='historical'",
            existing.linked_id
          )) === 1
        ) {
          yield* db.exec(
            "UPDATE review_candidate SET locator='historical/'||id,version=version+1 WHERE id=?",
            existing.id
          );
          existing = undefined;
        }
        // A joined handle and its current address resolve to the same claim.
        // Identical pasted addresses are duplicates. Distinct declared IDs in the same
        // response must still be counted independently as possible contradictions.
        const duplicateKey =
          hash !== null || source.source === "discord"
            ? `${profile.locator}/${source.origin}/${observation.namespace}/${observation.native}`
            : profile.accountId === undefined
              ? profile.locator
              : `account/${profile.accountId}`;
        const duplicate = O.getOrUndefined(MutableHashMap.get(seen, duplicateKey));
        // Keep one record per observed address, even when first seen during a join.
        // The group decides once. Undo Join can then restore the original evidence.
        const original =
          profile.locator === profile.recordedLocator
            ? existing
            : yield* db.first(
                TextId,
                "SELECT id FROM review_candidate WHERE party_id=? AND locator=?",
                run.partyId,
                profile.recordedLocator
              );
        recordedId = original?.id ?? key();
        candidateId = duplicate?.id ?? existing?.id ?? recordedId;
        if (original === undefined) {
          yield* db.exec(
            `INSERT INTO review_candidate(id,party_id,locator,site,handle,evidence_id,namespace,native,updated,joined_id)
            VALUES(?,?,?,?,?,?,?,?,?,?)`,
            recordedId,
            run.partyId,
            profile.recordedLocator,
            profile.site,
            profile.account,
            id,
            observation.revoked === true ? null : profile.namespace,
            observation.revoked === true ? null : profile.native,
            run.started,
            recordedId === candidateId ? null : candidateId
          );
        }
        duplicateOf = duplicate?.position ?? null;
        if (duplicate === undefined) {
          MutableHashMap.set(seen, duplicateKey, { position, id: candidateId });
          if (existing !== undefined) {
            // A reimport of an older identifier must not reopen a newer rejection.
            const present = profile.native !== null && observation.revoked !== true;
            const novel =
              present &&
              profile.native !== existing.native &&
              (existing.namespace === null || existing.namespace === profile.namespace) &&
              (yield* db.number(previousIdentity, candidateId, profile.namespace, profile.native)) === 0;
            changed = novel && (existing.state === "rejected" || existing.state === "withdrawn");
            const keep =
              existing.state === "accepted" ||
              (observation.revoked === true && existing.native !== null) ||
              (profile.native !== null && existing.native !== null && profile.native !== existing.native && !novel);
            const adopt = !keep && (novel || (present && existing.native === null));
            yield* db.exec(
              `UPDATE review_candidate SET version=version+1,updated=?,evidence_id=?,
              previous_native=CASE WHEN ? THEN native ELSE previous_native END,native=?,namespace=?,state=? WHERE id=?`,
              run.started,
              keep ? existing.evidence_id : id,
              novel && !keep ? 1 : 0,
              adopt ? profile.native : existing.native,
              adopt ? profile.namespace : existing.namespace,
              changed ? "pending" : existing.state,
              candidateId
            );
          }
        }
      }
      const data = yield* encode(observation).pipe(Effect.catch(() => fail("invalid")));
      yield* db.exec(
        `INSERT INTO discovery_evidence(id,run_id,position,candidate_id,duplicate_of,origin,fingerprint,data) VALUES(?,?,?,?,?,?,?,?)`,
        id,
        run.id,
        position,
        recordedId,
        duplicateOf,
        origin,
        hash,
        data
      );
      if (changed && candidateId !== null) yield* record(candidateId, actor, run.started, "identityChanged");
    }
  });
  const begin = Effect.fnUntraced(function* (client: number, batch: PreparedBatch, digest: string) {
    yield* requireParty(batch.partyId);
    const previous = yield* db.first(
      S.Struct({ id: S.String, fingerprint: S.String }),
      "SELECT id,fingerprint FROM discovery_run WHERE party_id=? AND actor=? AND request_id=?",
      batch.partyId,
      client,
      batch.requestId
    );
    if (previous !== undefined) {
      if (previous.fingerprint !== digest) return yield* fail("conflict");
      return yield* getRun(batch.partyId, previous.id);
    }
    const now = yield* Clock.currentTimeMillis;
    const id = key();
    const revision = (yield* db.metadata).revision + 1;
    yield* db.exec(
      `INSERT INTO discovery_run(id,party_id,request_id,actor,fingerprint,started,finished,source,parser,status,detail,revision)
      VALUES(?,?,?,?,?,?,?,?,?,?,?,?)`,
      id,
      batch.partyId,
      batch.requestId,
      client,
      digest,
      now,
      batch.status === "queued" || batch.status === "running" ? null : now,
      batch.source,
      batch.parser,
      batch.status,
      batch.detail,
      revision
    );
    const run = yield* getRun(batch.partyId, id);
    yield* append(run, client, batch.observations);
    if (batch.members !== undefined) {
      const members = yield* encodeMembers(batch.members).pipe(Effect.catch(() => fail("invalid")));
      yield* db.exec(
        `INSERT INTO discovery_member(run_id,evidence_id,member)
          SELECT b.run_id,b.id,m.value FROM discovery_batch b JOIN json_each(?) m ON m.key=b.position-1
          WHERE b.run_id=? AND m.value IS NOT NULL GROUP BY b.id`,
        members,
        run.id
      );
    }
    yield* db.exec("UPDATE discovery_run SET checkpoint=? WHERE id=?", batch.observations.length, id);
    yield* db.advance();
    return yield* getRun(batch.partyId, id);
  });
  const ingest = Effect.fnUntraced(function* (client: number, batch: Batch) {
    if (batch.observations.length > 500) return yield* fail("oversize");
    const digest = yield* fingerprint(batch);
    const observations = yield* prepare(batch);
    return yield* db.write(begin(client, { ...batch, observations }, digest));
  });
  const discover = Effect.fnUntraced(function* (client: number, input: M.Request<"DiscoverAccounts">) {
    if (input.urls.length + input.accountIds.length === 0 || input.urls.length + input.accountIds.length > 100)
      return yield* fail("invalid");
    const digest = yield* fingerprint([input.accountIds, input.urls]);
    const observations: D.Observation[] = [];
    for (const savedId of input.accountIds) {
      observations.push({
        ...base,
        source: "saved",
        origin: `library/${savedId}`,
        savedId,
        original: savedId,
        url: "",
        label: "",
        value: "",
      });
    }
    for (const original of input.urls) {
      // Resolve known wrappers before removing their query. A rejected address must never
      // become eligible merely because a query, credential or fragment was removed.
      const address = classifyPartyAddress(original);
      observations.push({
        ...base,
        source: "paste",
        origin: "owner",
        original: safeInput(original),
        url: address.kind === "account" ? address.profile.url : "",
        label: "",
        value: "",
      });
    }
    return yield* db.write(
      begin(
        client,
        {
          ...input,
          source: input.urls.length > 0 ? "paste" : "saved",
          parser: "profiles/1",
          status: "complete",
          detail: "",
          observations: A.map(observations, local),
        },
        digest
      )
    );
  });
  const runs = Effect.fnUntraced(function* (client: number, input: M.Request<"DiscoveryRuns">) {
    yield* requireParty(input.partyId);
    const total = yield* db.number("SELECT count(*) n FROM discovery_run WHERE party_id=?", input.partyId);
    // The run log is complete even when a particular run or a library scan was partial.
    const metadata = { ...(yield* db.metadata), partial: 0 };
    return yield* session.page(
      client,
      "discoveryRuns",
      input,
      metadata,
      total,
      (after, limit) =>
        db.rows(
          D.DiscoveryRun,
          `${runQuery} WHERE r.party_id=? AND (r.started,r.id)<(?,?) ORDER BY r.started DESC,r.id DESC LIMIT ?`,
          input.partyId,
          after?.rank ?? Number.MAX_SAFE_INTEGER,
          after?.id ?? "",
          limit
        ),
      (row) => ({ rank: row.started, id: row.id })
    );
  }, db.read);
  const describe = Effect.fnUntraced(function* (
    partyId: string,
    seed: Seed,
    view: M.Request<"ReviewAccounts">["view"]
  ): Effect.fn.Return<D.ReviewRow, M.PartyFailure> {
    const asObserved = view === "run" || view === "evidence";
    const { data, candidateId, ...fields } = seed;
    const candidate = candidateId === null ? undefined : yield* byId(partyId, candidateId);
    const row: D.ReviewRow = {
      ...data,
      ...fields,
      ...empty,
      evidenceId: seed.id,
      state: candidate?.state ?? "pending",
      candidate: candidate !== undefined ? yield* current(candidate, seed) : null,
      previousNative: candidate?.evidence_id === seed.id ? candidate.previous_native : null,
      site: candidate?.site ?? "",
      account: candidate?.handle ?? "",
      accountId: null,
      owner: null,
      ownerName: null,
      files: 0,
      posts: 0,
      formerId: null,
      problem:
        data.savedId !== null ? "changed" : data.kind === "account" || data.kind === "declared" ? "invalid" : "record",
    };
    if (candidate === undefined) return row;
    const accepted = candidate.state === "accepted";
    const savedId = accepted ? candidate.linked_id : data.savedId;
    const fixed =
      savedId === null
        ? undefined
        : yield* db.first(Account, `${accountQuery} WHERE a.id=? AND a.canonical IS NULL`, savedId);
    const [resolved] = yield* resolve([data.url]);
    const profile = fixed === undefined ? resolved : yield* profileFor(fixed);
    if (profile === undefined) return row;
    const former =
      profile.state === "unclaimed" && profile.accountId === null
        ? yield* db.rows(
            TextId,
            `SELECT DISTINCT c.account_id id FROM account a JOIN claim c ON c.account_id=coalesce(a.canonical,a.id)
        WHERE c.party_id=? AND a.site=? AND a.handle=? AND a.standing='historical' LIMIT 2`,
            partyId,
            profile.site,
            profile.account
          )
        : [];
    const formerId = former.length === 1 ? (former[0]?.id ?? null) : null;
    const native = candidate.native;
    const known =
      profile.accountId === null
        ? []
        : yield* db.rows(TextId, socialIdentity(true), profile.accountId, profile.accountId);
    const conflict =
      data.revoked === true ||
      known.length > 1 ||
      (native !== null && candidate.namespace === profile.site && A.some(known, (item) => item.id !== native)) ||
      (data.native !== null && data.namespace === candidate.namespace && native !== null && data.native !== native);
    const cutoff = yield* recent;
    const support = yield* db.first(stats, `${scoring(true)} SELECT * FROM ranked`, partyId, candidate.id, cutoff);
    const { origins, lastSeen, score, neighbors: nearby, contradictions } = support ?? empty;
    let problem: D.ReviewRow["problem"] = "eligible";
    if (seed.withdrawn || (origins === 0 && !conflict)) problem = "removed";
    else if (seed.duplicateOf !== null) problem = "duplicate";
    else if (savedId !== null && (fixed === undefined || (fixed.standing !== "live" && !accepted))) problem = "changed";
    else if (profile.owner !== null) problem = profile.owner.id === partyId ? "linked" : "owned";
    else if (conflict) problem = "conflict";
    else if (profile.state === "invalid") problem = "invalid";
    else if (profile.state === "ambiguous" || former.length > 1) problem = "ambiguous";
    else if (formerId !== null) problem = "former";
    else if (resolved?.state === "ambiguous" && fixed !== undefined) problem = "split";
    return {
      ...row,
      account: asObserved ? (resolved?.account ?? row.account) : row.account,
      problem,
      formerId,
      origins,
      contradictions,
      lastSeen,
      score,
      neighbors: nearby,
      // A later identifier belongs to the candidate. It must never appear to have been
      // supplied by an earlier paste or a different provider in the evidence trail.
      native: asObserved ? data.native : (data.native ?? native),
      namespace: asObserved ? data.namespace : (data.namespace ?? candidate.namespace),
      accountId: profile.accountId,
      owner: profile.owner?.id ?? null,
      ownerName: profile.owner?.name ?? null,
      files: profile.files,
      posts: profile.posts,
    };
  });
  const review = Effect.fnUntraced(function* (client: number, input: M.Request<"ReviewAccounts">) {
    yield* requireParty(input.partyId);
    if (
      (input.view === "run") !== (input.runId !== undefined) ||
      (input.view === "evidence" || input.view === "candidate") !== (input.candidateId !== undefined)
    )
      return yield* fail("invalid");
    const active = "(SELECT coalesce(joined_id,id) FROM review_candidate WHERE id=?)";
    const filter =
      input.view === "run"
        ? "e.run_id=?"
        : input.view === "candidate"
          ? `e.candidate_id=${active} AND c.evidence_id=e.id`
          : input.view === "evidence"
            ? `e.candidate_id=${active}`
            : input.view === "queue"
              ? "c.evidence_id=e.id AND c.state IN ('pending','deferred') AND r.withdrawn IS NULL"
              : "c.evidence_id=e.id AND c.state IN ('accepted','rejected','withdrawn')";
    const args = [
      input.partyId,
      ...(input.runId === undefined ? [] : [input.runId]),
      ...(input.candidateId === undefined ? [] : [input.candidateId]),
    ];
    const query = `${seeds(input.view === "run")} LEFT JOIN review_candidate c ON c.id=e.candidate_id WHERE r.party_id=? AND ${filter}`;
    const total = yield* db.number(`SELECT count(*) n FROM (${query})`, ...args);
    const byPosition = input.view === "run";
    const queue = input.view === "queue";
    const prefix = queue ? scoring(false) : "";
    const rankedQuery = queue
      ? `${seedQuery} JOIN review_candidate c ON c.id=e.candidate_id JOIN ranked q ON q.id=c.id WHERE r.party_id=? AND ${filter}`
      : query;
    const rankingArgs = queue ? [input.partyId, yield* recent] : [];
    const rank = byPosition ? "-e.position" : queue ? "q.score" : "r.started";
    const metadata = yield* pageMeta(db, input.partyId);
    return yield* session.page(
      client,
      "reviewAccounts",
      input,
      metadata,
      total,
      (after, limit) =>
        db
          .rows(
            Seed,
            `${prefix} ${rankedQuery} AND (${rank},e.id)<(?,?) ORDER BY ${rank} DESC,e.id DESC LIMIT ?`,
            ...rankingArgs,
            ...args,
            after?.rank ?? Number.MAX_SAFE_INTEGER,
            after?.id ?? "",
            limit
          )
          .pipe(
            Effect.flatMap(
              Effect.forEach((seed) => describe(input.partyId, seed, input.view), {
                concurrency: 1,
              })
            )
          ),
      (row) => ({ id: row.id, rank: byPosition ? -row.position : queue ? row.score : row.acquired })
    );
  }, db.read);
  const history = Effect.fnUntraced(function* (client: number, input: M.Request<"ReviewHistory">) {
    yield* requireParty(input.partyId);
    const from = `FROM review_decision d JOIN review_candidate c ON c.id=d.candidate_id
      JOIN discovery_evidence e ON e.id=d.evidence_id WHERE c.party_id=? AND (? IS NULL OR coalesce(c.joined_id,c.id)=
        (SELECT coalesce(joined_id,id) FROM review_candidate WHERE id=?))`;
    const args = [input.partyId, input.candidateId ?? null, input.candidateId ?? null];
    const total = yield* db.number(`SELECT count(*) n ${from}`, ...args);
    // Decisions are durable local writes. Scan coverage cannot hide a decision.
    const metadata = { ...(yield* db.metadata), partial: 0 };
    return yield* session.page(
      client,
      "reviewHistory",
      input,
      metadata,
      total,
      (after, limit) =>
        db.rows(
          D.ReviewDecision,
          `SELECT d.id,d.candidate_id candidateId,d.evidence_id evidenceId,d.run_id runId,
        d.account_id accountId,d.state,d.version,d.decided,d.actor,d.reason,json_extract(e.data,'$.label') label,
        json_extract(e.data,'$.url') url,json_extract(e.data,'$.source') source,json_extract(e.data,'$.native') native
        ${from} AND (d.decided,d.id)<(?,?) ORDER BY d.decided DESC,d.id DESC LIMIT ?`,
          ...args,
          after?.rank ?? Number.MAX_SAFE_INTEGER,
          after?.id ?? "",
          limit
        ),
      (row) => ({ rank: row.decided, id: row.id })
    );
  }, db.read);
  const receipt = (client: number, token: string) =>
    db.first(
      M.Delta,
      "SELECT revision FROM review_receipt WHERE actor=? AND token=? AND action='apply'",
      client,
      token
    );
  const saveReceipt = (partyId: string, client: number, token: string, action: string, revision: number) =>
    db.exec(
      "INSERT INTO review_receipt(token,actor,party_id,action,revision) VALUES(?,?,?,?,?)",
      token,
      client,
      partyId,
      action,
      revision
    );
  const decide = Effect.fnUntraced(function* (client: number, input: M.Request<"DecideAccount">) {
    const { partyId, requestId, candidate, action } = input;
    const digest = yield* fingerprint([action, candidate.id, candidate.version, candidate.evidenceId, candidate.runId]);
    return yield* db.write(
      Effect.gen(function* () {
        const previous = yield* db.first(
          S.Struct({ party_id: S.String, action: S.String, revision: S.Int }),
          "SELECT party_id,action,revision FROM review_receipt WHERE actor=? AND token=?",
          client,
          requestId
        );
        if (previous !== undefined) {
          if (previous.party_id !== partyId || previous.action !== digest) return yield* fail("conflict");
          return { revision: previous.revision };
        }
        const { candidate: row, seed } = yield* selected(partyId, candidate, action);
        if (
          row.state === "accepted" ||
          (action === "reopen" ? row.state === "pending" : row.state !== "pending" && row.state !== "deferred")
        )
          return yield* fail("conflict");
        const state = action === "reopen" ? "pending" : action === "defer" ? "deferred" : "rejected";
        yield* setState(row, client, state, action, null, seed.runId);
        const result = yield* db.advance();
        yield* saveReceipt(partyId, client, requestId, digest, result.revision);
        return result;
      })
    );
  });
  const draft = Effect.fnUntraced(function* (
    input: M.Request<"PreviewReview">
  ): Effect.fn.Return<M.AccountDraft, M.PartyFailure> {
    const { partyId, selection, action } = input;
    if (
      selection.length === 0 ||
      selection.length > 100 ||
      (action !== "accept" && selection.length !== 1) ||
      A.dedupe(A.map(selection, (row) => row.id)).length !== selection.length
    )
      return yield* fail("invalid");
    const urls: string[] = [];
    for (const item of selection) {
      const { candidate, seed } = yield* selected(partyId, item, action);
      if (action === "unlink") {
        if (
          candidate.state !== "accepted" ||
          candidate.linked_id === null ||
          (yield* db.number(
            "SELECT count(*) n FROM claim WHERE account_id=? AND party_id=?",
            candidate.linked_id,
            partyId
          )) !== 1
        )
          return yield* fail("conflict");
        return { partyId, action: "unlink", accountId: candidate.linked_id };
      }
      if (candidate.state !== "pending" && candidate.state !== "deferred") return yield* fail("conflict");
      const row = yield* describe(partyId, seed, "candidate");
      if (row.contradictions > 0 && selection.length !== 1) return yield* fail("conflict");
      if (row.problem === "former" && row.formerId !== null && action === "restore")
        return { partyId, action: "restore", accountId: row.formerId };
      if (row.problem === "split" && row.accountId !== null && action === "accept" && selection.length === 1)
        return { partyId, action: "link", accountId: row.accountId };
      if (!((action === "accept" && row.problem === "eligible") || (action === "separate" && row.problem === "former")))
        return yield* fail("conflict");
      urls.push(row.url);
    }
    return { partyId, action: "link", urls };
  });
  const preview = Effect.fnUntraced(function* (client: number, input: M.Request<"PreviewReview">) {
    const change = yield* draft(input);
    const summary = yield* impact(change);
    if (summary.changes !== input.selection.length) return yield* fail("conflict");
    const { revision } = yield* db.metadata;
    const token = key();
    const review = { client, token, action: input.action, selection: input.selection };
    yield* session.preview(client, revision, { kind: "accounts", draft: change, review }, token);
    return { ...summary, revision, token };
  }, db.read);
  // These methods run inside the account worker's BEGIN IMMEDIATE transaction.
  const before = Effect.fnUntraced(function* (partyId: string, review: D.ReviewCommit) {
    const change = yield* draft({ partyId, action: review.action, selection: review.selection });
    if (review.action === "unlink") {
      for (const item of review.selection) {
        const { candidate, seed } = yield* selected(partyId, item, review.action);
        yield* setState(candidate, review.client, "withdrawn", "unlink", candidate.linked_id, seed.runId);
      }
    }
    return change;
  });
  const after = Effect.fnUntraced(function* (
    change: M.AccountDraft,
    review: D.ReviewCommit,
    revision: number,
    linked: ReadonlyArray<string>
  ) {
    const { partyId } = change;
    if (review.action !== "unlink") {
      for (const [index, item] of review.selection.entries()) {
        const { candidate, seed } = yield* selected(partyId, item, review.action);
        const accountId = change.accountId ?? linked[index];
        if (accountId === undefined) return yield* fail("conflict");
        yield* setState(candidate, review.client, "accepted", review.action, accountId, seed.runId);
      }
    }
    yield* saveReceipt(partyId, review.client, review.token, "apply", revision);
  });
  // A source withdrawal or an undone join may have removed the active
  // observation. Keep historical evidence and explicit decisions in place.
  const refresh = Effect.fnUntraced(function* (id: string, now: number) {
    const next = yield* db.first(
      Seed,
      `${seedQuery} WHERE e.recorded_id IN (${groupIds}) AND e.duplicate_of IS NULL AND r.withdrawn IS NULL
        ORDER BY r.started DESC,e.sequence DESC LIMIT 1`,
      id
    );
    const identity = yield* db.first(
      S.Struct({ namespace: S.NullOr(S.String), native: S.String, firstSeen: S.Int, active: S.Int }),
      currentIdentity,
      id
    );
    const prior = yield* db.first(
      S.Struct({ state: S.Literals(["rejected", "withdrawn"]) }),
      priorSuppression,
      id,
      identity?.firstSeen ?? 0
    );
    yield* db.exec(
      `UPDATE review_candidate SET version=version+1,
              evidence_id=coalesce((SELECT id FROM discovery_evidence WHERE rowid=?),?,(SELECT id FROM discovery_evidence WHERE candidate_id=? ORDER BY rowid DESC LIMIT 1)),
              previous_native=CASE WHEN ? IS NULL AND native IS ? THEN previous_native END,
              native=?,namespace=?,state=coalesce(?,state),updated=? WHERE id=?`,
      identity?.active ?? null,
      next?.id ?? null,
      id,
      prior?.state ?? null,
      identity?.native ?? null,
      identity?.native ?? null,
      identity?.namespace ?? null,
      prior?.state ?? null,
      now,
      id
    );
    if (prior !== undefined) yield* record(id, 0, now, "identityWithdrawn");
  });
  // Must run before creating the namesake. A previously ambiguous address
  // cannot establish which of several saved accounts was meant.
  const beforeSplit = (accountId: string) =>
    db.exec(
      `UPDATE review_candidate AS c SET locator='saved/'||a.id,version=c.version+1
       FROM account a WHERE a.id=? AND c.locator=a.site||'/'||a.handle AND ${identifies}
        AND NOT EXISTS(SELECT 1 FROM review_candidate prior
          WHERE prior.party_id=c.party_id AND prior.locator='saved/'||a.id)
        AND (c.state<>'accepted' OR c.linked_id=a.id)`,
      accountId
    );
  const reconcile = Effect.fnUntraced(function* () {
    const changes = yield* db.rows(
      S.Struct({ id: S.String, prior: S.NullOr(S.String), target: S.NullOr(S.String) }),
      regroup
    );
    if (changes.length === 0) return;
    const affected = MutableHashSet.empty<string>();
    for (const { id, prior, target } of changes) {
      yield* db.exec("UPDATE review_candidate SET joined_id=?,version=version+1 WHERE id=?", target, id);
      if (prior !== null) MutableHashSet.add(affected, prior);
      MutableHashSet.add(affected, target ?? id);
    }
    const now = yield* Clock.currentTimeMillis;
    for (const id of affected) {
      if ((yield* db.number("SELECT count(*) n FROM review_candidate WHERE id=? AND joined_id IS NULL", id)) === 1)
        yield* refresh(id, now);
    }
  });
  const withdraw = Effect.fnUntraced(function* (input: M.Request<"WithdrawDiscovery">) {
    const run = yield* getRun(input.partyId, input.runId);
    if (run.withdrawn !== null) return { revision: (yield* db.metadata).revision };
    if (run.status === "running" || run.status === "queued") return yield* fail("conflict");
    const now = yield* Clock.currentTimeMillis;
    yield* db.exec("UPDATE discovery_run SET withdrawn=? WHERE id=?", now, run.id);
    const affected = yield* db.rows(
      TextId,
      `SELECT DISTINCT candidate_id id FROM discovery_batch WHERE run_id=? AND candidate_id IS NOT NULL`,
      run.id
    );
    for (const item of affected) yield* refresh(item.id, now);
    return yield* db.advance();
  }, db.write);
  const stage = Effect.fnUntraced(function* (client: number, partyId: string, data: D.ParticipantData) {
    yield* requireParty(partyId);
    if (!S.is(D.ParticipantData)(data) || A.some(data.rows, (row, index) => row.position !== index + 1))
      return yield* fail("invalid");
    const categories: D.ParticipantPreview["categories"][number][] = [];
    const expected =
      data.source === "contact" ? (["contact"] as const) : (["profile", "connections", "media"] as const);
    for (const category of expected) {
      const count = A.filter(data.rows, (row) => row.category === category).length;
      const section = O.getOrUndefined(A.findFirst(data.sections, (item) => item.category === category));
      const status =
        section === undefined ? "missing" : section.partial ? "partial" : count === 0 ? "empty" : "complete";
      categories.push({ category, count, status });
    }
    const now = yield* Clock.currentTimeMillis;
    const token = session.stage(data, client, partyId, now);
    return { source: data.source, parser: data.parser, partial: data.partial, token, categories };
  });
  const staged = Effect.fnUntraced(function* (
    client: number,
    input: { readonly token: string; readonly partyId: string }
  ) {
    const now = yield* Clock.currentTimeMillis;
    const data = session.staged(input.token, client, input.partyId, now);
    if (data === undefined) return yield* fail("stalePreview");
    return data;
  });
  const participantRows = Effect.fnUntraced(function* (client: number, input: M.Request<"ParticipantRows">) {
    const data = yield* staged(client, input);
    const metadata = { ...(yield* db.metadata), partial: data.partial ? 1 : 0 };
    const search = Str.toLowerCase(Str.trim(input.search ?? ""));
    const rows = A.filter(
      data.rows,
      (row) =>
        row.category === input.category &&
        Str.includes(search)(Str.toLowerCase(`${row.group} ${row.label} ${row.value} ${row.url}`))
    );
    return yield* session.page(
      client,
      "participantRows",
      input,
      metadata,
      rows.length,
      (after, limit) => {
        const position = after?.rank ?? 0;
        if (typeof position !== "number") return fail("staleCursor");
        return Effect.succeed(
          A.take(
            A.filter(rows, (row) => row.position > position),
            limit
          )
        );
      },
      (row) => ({ rank: row.position, id: input.token })
    );
  });
  const importParticipant = Effect.fnUntraced(function* (client: number, input: M.Request<"ImportParticipant">) {
    const data = yield* staged(client, input);
    const positions = HashSet.fromIterable(input.positions);
    if (
      HashSet.size(positions) !== input.positions.length ||
      input.positions.length === 0 ||
      input.positions.length > 500
    )
      return yield* fail("invalid");
    const observations: D.Observation[] = [];
    const members: Array<string | null> = [];
    for (const row of data.rows) {
      if (!HashSet.has(positions, row.position)) continue;
      members.push(row.member ?? null);
      // Keep exports from different accounts distinct without saving an unchecked
      // username. Fields from one contact declaring the same link count only once.
      let origin = row.origin;
      if (data.source === "instagram" && Str.startsWith("@")(row.group)) {
        const profile = profileForAccount({ site: "instagram", account: Str.slice(1)(row.group) });
        origin =
          profile !== null && (row.kind === "declared" || row.kind === "account")
            ? yield* publisher(input.partyId, profile.url)
            : `${row.origin}/${yield* fingerprint([input.partyId, row.group])}`;
      } else if (data.source === "contact" && row.kind === "declared") {
        origin = Str.replace(/:[a-f0-9]{32}$/, "")(row.origin);
      }
      observations.push({
        kind: row.kind,
        source: data.source,
        origin,
        original: row.original,
        label: row.label,
        value: row.value,
        url: row.url,
        observed: row.observed,
        namespace: row.namespace,
        native: row.native,
        savedId: null,
        verified: null,
        visible: null,
        revoked: null,
      });
    }
    if (observations.length !== input.positions.length) return yield* fail("invalid");
    const digest = yield* fingerprint([data.source, data.parser, members, observations]);
    const batch: Batch = {
      partyId: input.partyId,
      requestId: `import/${input.token}/${digest}`,
      source: data.source,
      parser: data.parser,
      status: data.partial ? "partial" : "complete",
      detail: "",
      observations,
      members,
    };
    const prepared = yield* prepare(batch);
    return yield* db.write(
      Effect.gen(function* () {
        // The client or preview may have expired while the input was being hashed.
        yield* staged(client, input);
        const existing = yield* db.first(
          TextId,
          "SELECT id FROM discovery_run WHERE party_id=? AND fingerprint=? AND withdrawn IS NULL",
          input.partyId,
          digest
        );
        if (existing !== undefined) return yield* getRun(input.partyId, existing.id);
        return yield* begin(client, { ...batch, observations: prepared }, digest);
      })
    );
  });
  // Reserve before any network access. Duplicate request ids return the first job, even after restart.
  const reserve = Effect.fnUntraced(function* (client: number, input: M.Request<"StartDiscoveryJob">, parser: string) {
    const digest = yield* fingerprint([input.source, input.handle, input.sites, input.clientId, input.url, input.file]);
    return yield* db.write(
      Effect.gen(function* () {
        const previous = yield* db.first(
          TextId,
          "SELECT id FROM discovery_run WHERE party_id=? AND actor=? AND request_id=?",
          input.partyId,
          client,
          input.requestId
        );
        if (
          previous === undefined &&
          (yield* db.number("SELECT count(*) n FROM discovery_run WHERE source=? AND status='running'", input.source)) >
            0
        )
          return yield* fail("collecting");
        const run = yield* begin(
          client,
          { ...input, parser, detail: input.handle ?? safeInput(input.url ?? ""), status: "running", observations: [] },
          digest
        );
        return { run, created: previous === undefined };
      })
    );
  });
  const coverage = Effect.fnUntraced(function* (input: M.Request<"DiscoveryCoverage">) {
    const run = yield* getRun(input.partyId, input.runId);
    const rows = yield* db.rows(
      D.CoverageRow,
      "SELECT * FROM discovery_coverage WHERE run_id=? ORDER BY rowid",
      input.runId
    );
    return { run, rows };
  });
  const checkpoint = Effect.fnUntraced(function* (
    client: number,
    job: D.DiscoveryRun,
    site: string,
    page: D.DiscoveryPage,
    last: boolean
  ) {
    if (!S.is(D.DiscoveryPage)(page)) return yield* fail("invalid");
    const observations = yield* prepare({ ...job, observations: page.observations });
    return yield* db.write(
      Effect.gen(function* () {
        const run = yield* getRun(job.partyId, job.id);
        if (run.status !== "running") return run;
        if (
          run.checkpoint >= 4 ||
          (page.observations.length > 0 &&
            ((page.status !== "complete" && page.status !== "partial") ||
              A.some(
                page.observations,
                (observation) => observation.savedId !== null || observation.source !== run.source
              )))
        )
          return yield* fail("invalid");
        const now = yield* Clock.currentTimeMillis;
        const status = page.status === "complete" && page.observations.length === 0 ? "empty" : page.status;
        yield* db.exec(
          "INSERT INTO discovery_coverage(run_id,site,status,requests,bytes,observed,results) VALUES(?,?,?,?,?,?,?)",
          run.id,
          site,
          status,
          page.requests,
          page.bytes,
          now,
          page.observations.length
        );
        yield* append(run, client, observations);
        const { rows: pages } = yield* coverage({ partyId: run.partyId, runId: run.id });
        const success = A.every(pages, (row) => row.status === "empty" || row.status === "complete");
        const summary = !last
          ? "running"
          : success
            ? A.some(pages, (item) => item.results > 0)
              ? "complete"
              : "empty"
            : A.every(pages, (row) => row.status === status)
              ? status
              : "partial";
        const { revision } = yield* db.advance();
        yield* db.exec(
          "UPDATE discovery_run SET status=?,checkpoint=checkpoint+1,finished=?,revision=? WHERE id=?",
          summary,
          last ? now : null,
          revision,
          run.id
        );
        return yield* getRun(run.partyId, run.id);
      })
    );
  });
  const end = Effect.fnUntraced(function* (partyId: string, id: string, status: "failed" | "cancelled") {
    const run = yield* getRun(partyId, id);
    if (run.status !== "running" && run.status !== "queued") return run;
    const now = yield* Clock.currentTimeMillis;
    const { revision } = yield* db.advance();
    yield* db.exec("UPDATE discovery_run SET status=?,finished=?,revision=? WHERE id=?", status, now, revision, id);
    return yield* getRun(partyId, id);
  }, db.write);
  const interrupted = db.write(
    Effect.gen(function* () {
      if ((yield* db.number("SELECT count(*) n FROM discovery_run WHERE status IN ('queued','running')")) === 0) return;
      const now = yield* Clock.currentTimeMillis;
      const { revision } = yield* db.advance();
      yield* db.exec(
        "UPDATE discovery_run SET status='cancelled',finished=?,revision=? WHERE status IN ('queued','running')",
        now,
        revision
      );
    })
  );
  return {
    reserve,
    coverage,
    checkpoint,
    end,
    interrupted,
    stage,
    participantRows,
    importParticipant,
    discover,
    ingest,
    runs,
    review,
    history,
    decide,
    preview,
    withdraw,
    beforeSplit,
    reconcile,
    receipt,
    before,
    after,
    getRun,
    append,
  };
};
