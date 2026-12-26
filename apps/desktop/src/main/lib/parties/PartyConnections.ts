import * as A from "effect/Array";
import * as Clock from "effect/Clock";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as HashSet from "effect/HashSet";
import * as MutableHashMap from "effect/MutableHashMap";
import * as O from "effect/Option";
import * as Redacted from "effect/Redacted";
import * as S from "effect/Schema";
import * as Str from "effect/String";
import * as C from "../../../shared/PartyConnections.model.js";
import { parsePartyProfile } from "../../../shared/PartySourceUrls.model.js";
import { pageMeta, showTile } from "./PartyEvidence.js";
import { encodePartyJson, fail, key } from "./PartyStore.js";
import type { PartyFailure, PartyLabel, Request } from "../../../shared/Parties.model.js";
import type { Session } from "./PartySession.js";
import type { Store } from "./PartyStore.js";

/**
 * Only main can resolve physical bytes or copy a fresh configuration to the clipboard.
 * @category ports
 * @since 0.0.0
 */
export interface FriendPort {
  readonly copy: (token: Redacted.Redacted<string>) => Effect.Effect<void, PartyFailure>;
  readonly generation: () => number;
  readonly thumbnail: (file: {
    readonly path: string;
    readonly stamp: string;
    readonly sha: string;
    readonly kind: string;
  }) => Effect.Effect<string, PartyFailure>;
}

// Keep an owner's private graph distinct from every selected-record read. Peer facts are
// independently selectable endpoints. No matching against a hidden Party takes place.
const graph = (selected: boolean) => `WITH focus AS (SELECT id,name,kind FROM party WHERE id=?),
${selected ? "chosen(id) AS (SELECT value FROM json_each(?))," : ""}
observations AS (
  SELECT e.id,e.data,e.candidate_id,r.id run,json_extract(e.data,'$.source') source,r.started,r.status,r.parser,
    json_extract(e.data,'$.kind') tag,json_extract(e.data,'$.value') value,
    json_extract(e.data,'$.observed') observed,json_extract(e.data,'$.label') label
  FROM focus p JOIN discovery_run r ON r.party_id=p.id
    JOIN discovery_current e ON e.run_id=r.id
  WHERE r.withdrawn IS NULL AND e.duplicate_of IS NULL
),
peers AS (
  SELECT 'assert/'||s.id edge,'party/'||q.id peer,q.name value,'' site,s.predicate relation,
    CASE WHEN s.predicate='friendOf' THEN 'both' WHEN s.subject_id=p.id THEN 'out' ELSE 'in' END direction,
    s.observed,NULL acquired,'owner' source,'' coverage,NULL run
  FROM focus p JOIN social_assertion s ON s.subject_id=p.id OR s.object_id=p.id
    JOIN party q ON q.id=CASE WHEN s.subject_id=p.id THEN s.object_id ELSE s.subject_id END
  UNION ALL
  SELECT 'follow/'||f.id,'actor/'||a.id,coalesce(a.handle,a.native),a.site,'follows',
    CASE WHEN r.listing='followers' THEN 'in' ELSE 'out' END,f.observed,r.started,'social',r.status,NULL
  FROM focus p JOIN claim k ON k.party_id=p.id JOIN social_run r ON r.account_id=k.account_id
    JOIN social_follow f ON f.run_id=r.id JOIN social_actor a ON a.id=f.actor_id
  WHERE r.status IN ('observed','partial') AND r.listing IN ('followers','following')
  UNION ALL
  SELECT 'import/'||o.id,'peer/'||o.id,o.value,o.source,
    CASE WHEN o.tag='mention' THEN 'mentions' ELSE 'follows' END,
    CASE WHEN o.tag='followedBy' THEN 'in' ELSE 'out' END,o.observed,o.started,o.source,o.status,o.run
  FROM observations o WHERE o.tag IN ('follows','followedBy','mention')
),
items(id,kind,relation,direction,label,value,site,url,source,observed,acquired,coverage,related,choice,runId,candidateId,peerLabel) AS (
  SELECT 'name','fact','name','out','',p.name,'','','owner',NULL,NULL,'',NULL,'ready',NULL,NULL,'' FROM focus p
  UNION ALL
  SELECT 'kind','fact','kind','out','',p.kind,'','','owner',NULL,NULL,'',NULL,'ready',NULL,NULL,'' FROM focus p
  UNION ALL
  SELECT 'account/'||a.id,'account','owns','out','',a.handle,a.site,a.url,'owner',NULL,NULL,'',NULL,'ready',NULL,
    (SELECT c.id FROM review_candidate c WHERE c.linked_id=a.id AND c.party_id=p.id AND c.state='accepted'
     ORDER BY c.updated DESC,c.id LIMIT 1),''
  FROM focus p JOIN claim k ON k.party_id=p.id JOIN account a ON a.id=k.account_id
  WHERE a.canonical IS NULL AND a.standing='live'
  UNION ALL
  SELECT 'proposal/'||c.id,'suggestion','proposed','out','',c.handle,c.site,json_extract(o.data,'$.url'),
    o.source,o.observed,o.started,o.status,NULL,'private',o.run,c.id,''
  FROM observations o JOIN review_candidate c ON c.id=o.candidate_id AND c.evidence_id=o.id
  WHERE c.state IN ('pending','deferred')
  UNION ALL
  SELECT 'fact/'||o.id,'fact','attribute','out',o.label,o.value,'','',o.source,o.observed,o.started,o.status,NULL,
    'ready',o.run,NULL,'' FROM observations o WHERE o.tag='fact'
  UNION ALL
  SELECT 'reason/'||d.id,'evidence','reviewed','out','',d.reason,a.site,'',
    json_extract(e.data,'$.source'),json_extract(e.data,'$.observed'),d.decided,r.status,
    'account/'||d.account_id,'ready',r.id,c.id,a.handle
  FROM focus p JOIN review_candidate c ON c.party_id=p.id JOIN review_decision d ON d.candidate_id=c.id
    JOIN discovery_run r ON r.id=d.run_id AND r.party_id=p.id AND r.withdrawn IS NULL
    JOIN discovery_resolved e ON e.id=d.evidence_id AND e.duplicate_of IS NULL
    JOIN claim k ON k.account_id=c.linked_id AND k.party_id=p.id
    JOIN account a ON a.id=k.account_id AND a.standing='live' AND a.canonical IS NULL
  WHERE d.state='accepted' AND c.state='accepted' AND d.account_id=k.account_id
    AND d.version=(SELECT max(l.version) FROM review_decision l WHERE l.candidate_id=c.id)
  UNION ALL
  SELECT 'media/'||g.item_id,'media','library','out','',g.kind,'','','library',NULL,g.saved,'',NULL,
    CASE WHEN g.verified=1 THEN 'ready' ELSE 'verify' END,NULL,NULL,''
  FROM focus p JOIN gallery g ON g.party_id=p.id WHERE g.excluded=0 AND ${showTile}
    ${selected ? "AND g.item_id IN (SELECT substr(id,7) FROM chosen WHERE id LIKE 'media/%')" : ""}
  UNION ALL
  SELECT 'archive/'||o.id,'media','library','out',o.label,o.value,'','',o.source,o.observed,o.started,o.status,NULL,
    'private',o.run,NULL,'' FROM observations o WHERE o.tag='media'
  UNION ALL
  SELECT 'source/'||r.id,'source','from','in','',r.parser,'','',r.source,NULL,r.started,r.status,NULL,'private',r.id,NULL,''
  FROM focus p JOIN discovery_run r ON r.party_id=p.id WHERE r.withdrawn IS NULL
  UNION ALL
  SELECT DISTINCT peer,'fact','peer','out','',value,site,'','',NULL,NULL,'',NULL,'ready',NULL,NULL,'' FROM peers
  UNION ALL
  SELECT edge,'relationship',relation,direction,'','',site,'',source,observed,acquired,coverage,peer,'ready',run,NULL,value FROM peers
)`;

const file = S.Struct({ path: S.String, stamp: S.String, sha: S.String, kind: S.String });
const saved = S.Struct({
  client: S.Int,
  id: S.String,
  partyId: S.String,
  name: S.String,
  version: S.Int,
  records: S.String.pipe(S.Array, S.fromJsonString),
});
type Saved = typeof saved.Type;
type Preview = {
  readonly client: number;
  readonly expires: number;
  readonly revision: number;
  readonly choice: Request<"PreviewFriend">;
  readonly id: string;
  readonly digest: string;
};
const selection = "SELECT client,id,party_id partyId,name,version,records FROM friend_selection";
const clean = (value: string) =>
  !C.containsFriendToken(value) &&
  !/(?:file:|(?:^|[\s"'(=,:[])\/[^/]|[A-Z]:[\\/](?!\/)|[\\]{2}|https?:\/\/[^/\s]+@|https?:\/\/\S*[?#]|(?:password|api[_-]?key|token|secret|authorization)\s*[:=]|bearer\s+|[a-f0-9]{64})/i.test(
    value
  );
const publicRow = (row: C.Connection) =>
  row.choice === "ready" &&
  clean(row.label) &&
  clean(row.value) &&
  clean(row.site) &&
  clean(row.url) &&
  (row.url === "" || parsePartyProfile(row.url)?.url === row.url);
const available = (row: C.Connection): C.Connection =>
  row.choice === "ready" && !publicRow(row) ? { ...row, choice: "private" } : row;

/**
 * Read one-hop records from authoritative library state. Sharing has its own bounded
 * selection and never uses the owner's paged list, search totals or cached previews.
 *
 * **Example** (Read the first page in one Party)
 * ```ts
 * import { makeConnections } from "./PartyConnections.js"
 * export const first = (ports:Parameters<typeof makeConnections>[0]) =>
 *   makeConnections(ports).list(1,{partyId:"band"})
 * ```
 * @category services
 * @since 0.0.0
 */
export const makeConnections = ({
  db,
  session,
  requireParty,
  port,
}: {
  readonly db: Store;
  readonly session: Session;
  readonly requireParty: (id: string) => Effect.Effect<PartyLabel, PartyFailure>;
  readonly port?: FriendPort;
}) => {
  const previews = MutableHashMap.empty<string, Preview>();
  // A copied database keeps its library origin. A publisher lives exactly as long as
  // this open library's friend sessions. Independently opened copies have separate
  // publisher and record identifiers even before their observations diverge.
  const publisher = key();
  // Owner MCP uses -1 and the mapper uses -2. Friend credentials are unique to the
  // current open library. A restore must never reactivate a previously stopped link.
  const live = MutableHashMap.empty<string, { readonly hash: string; readonly generation: number }>();
  const list = Effect.fnUntraced(function* (client: number, input: Request<"Connections">) {
    yield* requireParty(input.partyId);
    const search = Str.trim(input.search ?? "");
    const filter = `FROM items i WHERE (? IS NULL OR i.kind=?)${
      search === ""
        ? ""
        : `
      AND instr(lower(i.label||' '||i.value||' '||i.site||' '||i.source||' '||i.relation||' '||i.peerLabel),lower(?))>0`
    }`;
    const order = `CASE i.kind WHEN 'account' THEN 7 WHEN 'suggestion' THEN 6 WHEN 'relationship' THEN 5
      WHEN 'evidence' THEN 4 WHEN 'source' THEN 3 WHEN 'fact' THEN 2 ELSE 1 END`;
    const args = [input.partyId, input.kind ?? null, input.kind ?? null, ...(search === "" ? [] : [search])];
    const total = yield* db.number(`${graph(false)} SELECT count(*) n ${filter}`, ...args);
    const metadata = yield* pageMeta(db, input.partyId);
    const rank = { account: 7, suggestion: 6, relationship: 5, evidence: 4, source: 3, fact: 2, media: 1 };
    return yield* session.page(
      client,
      "connections",
      input,
      metadata,
      total,
      (after, limit) =>
        db
          .rows(
            C.Connection,
            `${graph(false)} SELECT i.* ${filter}
        AND (${order},i.id)<(?,?) ORDER BY ${order} DESC,i.id DESC LIMIT ?`,
            ...args,
            after?.rank ?? 8,
            after?.id ?? "",
            limit
          )
          .pipe(Effect.map(A.map(available))),
      (row) => ({ rank: rank[row.kind], id: row.id })
    );
  }, db.read);
  const owner = (row: Saved): C.FriendSelection => ({
    id: row.id,
    partyId: row.partyId,
    name: row.name,
    version: row.version,
    records: row.records,
    live: O.exists(MutableHashMap.get(live, row.id), (item) => item.generation === port?.generation()),
  });
  const selections = Effect.fnUntraced(function* (partyId: string) {
    yield* requireParty(partyId);
    const rows = yield* db.rows(saved, `${selection} WHERE party_id=? ORDER BY name COLLATE NOCASE,id`, partyId);
    return A.map(rows, owner);
  }, db.read);
  const read = (id: string, partyId: string) => db.one(saved, `${selection} WHERE id=? AND party_id=?`, id, partyId);
  const check = Effect.fnUntraced(function* (input: Request<"ConnectFriend">) {
    const row = yield* read(input.id, input.partyId);
    if (row.version !== input.version) return yield* fail("stalePreview");
    return row;
  });
  const gather = Effect.fnUntraced(function* (partyId: string, ids: readonly string[]) {
    const { library } = yield* db.one(S.Struct({ library: S.String }), "SELECT library FROM connection_origin");
    const selected = yield* encodePartyJson(ids);
    const rows = yield* db.rows(
      C.Connection,
      `${graph(true)} SELECT * FROM items
      WHERE id IN (SELECT id FROM chosen) AND choice='ready' ORDER BY id`,
      partyId,
      selected
    );
    const records = A.filter(rows, publicRow);
    const keys = HashSet.fromIterable(A.map(records, (row) => row.id));
    const visible = A.filter(records, (row) => row.related === null || HashSet.has(keys, row.related));
    if (A.filter(visible, (row) => row.kind === "media").length > 3) return yield* fail("oversize");
    const files = MutableHashMap.empty<string, typeof file.Type>();
    for (const row of visible) {
      if (row.kind !== "media") continue;
      const image = yield* db.first(
        file,
        `SELECT o.path,o.stamp,c.sha,c.kind FROM occurrence o
        JOIN content c ON c.id=o.item_id JOIN gallery g ON g.item_id=c.id AND g.party_id=?
        WHERE c.id=? AND o.available=1 AND o.current=1 AND c.sha IS NOT NULL AND g.excluded=0
        ORDER BY o.saved DESC,o.id LIMIT 1`,
        partyId,
        Str.slice(6)(row.id)
      );
      if (image !== undefined) MutableHashMap.set(files, row.id, image);
    }
    return { library, visible, files };
  }, db.read);
  const project = Effect.fnUntraced(function* (id: string, partyId: string, ids: readonly string[]) {
    const { library, visible, files } = yield* gather(partyId, ids);
    const scoped = (item: string) => db.digest(`${library}/${publisher}/${id}/${item}`);
    const subject = yield* scoped("subject");
    const records: C.SharedRecord[] = [];
    const included: string[] = [];
    for (const row of visible) {
      if (row.kind === "suggestion" || row.kind === "source") continue;
      let thumbnail: string | null = null;
      if (row.kind === "media") {
        const image = O.getOrUndefined(MutableHashMap.get(files, row.id));
        if (image === undefined || port === undefined) continue;
        thumbnail = yield* port.thumbnail(image).pipe(Effect.orElseSucceed(() => null));
        if (thumbnail === null) continue;
      }
      const item: C.SharedRecord = {
        id: yield* scoped(row.id),
        kind: row.kind,
        relation: row.relation,
        direction: row.direction,
        value: row.value,
        label: row.label,
        source: row.source,
        site: row.site,
        url: row.url,
        observed: row.observed,
        acquired: row.acquired,
        coverage: row.coverage,
        related: row.related === null ? null : yield* scoped(row.related),
        preview: thumbnail,
      };
      records.push(item);
      included.push(row.id);
    }
    const encoded = yield* encodePartyJson([subject, records]);
    const digest = yield* db.digest(encoded);
    const view: C.SharedView = { library, publisher, subject, records, revision: digest };
    const envelope = yield* encodePartyJson(view);
    if (!S.is(C.SharedView)(view) || Buffer.byteLength(envelope) > 210 * 1024) return yield* fail("oversize");
    return { view, omitted: A.difference(ids, included) };
  });
  const validate = Effect.fnUntraced(function* (input: Request<"PreviewFriend">) {
    yield* requireParty(input.partyId);
    if (
      (input.id === undefined) !== (input.version === undefined) ||
      Str.trim(input.name) === "" ||
      input.records.length === 0 ||
      input.records.length > 50 ||
      A.dedupe(input.records).length !== input.records.length
    )
      return yield* fail("invalid");
    if (input.id !== undefined && input.version !== undefined)
      yield* check({ partyId: input.partyId, id: input.id, version: input.version });
    else if ((yield* db.number("SELECT count(*) n FROM friend_selection WHERE party_id=?", input.partyId)) >= 32)
      return yield* fail("oversize");
    if (
      (yield* db.number(
        "SELECT count(*) n FROM friend_selection WHERE party_id=? AND name=? COLLATE NOCASE AND id IS NOT ?",
        input.partyId,
        Str.trim(input.name),
        input.id ?? null
      )) !== 0
    )
      return yield* fail("conflict");
  });
  const preview = Effect.fnUntraced(function* (client: number, input: Request<"PreviewFriend">) {
    yield* validate(input);
    const revision = (yield* db.metadata).revision;
    const id = input.id ?? key();
    const { view, omitted } = yield* project(id, input.partyId, input.records);
    if ((yield* db.metadata).revision !== revision) return yield* fail("stalePreview");
    const token = key();
    if (omitted.length === 0) {
      const now = yield* Clock.currentTimeMillis;
      for (const [prior, item] of previews)
        if (item.expires < now || MutableHashMap.size(previews) >= 32) MutableHashMap.remove(previews, prior);
      MutableHashMap.set(previews, token, {
        client,
        expires: now + Duration.toMillis(Duration.minutes(2)),
        revision,
        choice: input,
        id,
        digest: view.revision,
      });
    }
    return { token, view, omitted };
  });
  const publish = Effect.fnUntraced(function* (client: number, input: Request<"PublishFriend">) {
    const entry = O.getOrUndefined(MutableHashMap.get(previews, input.token));
    if (
      entry === undefined ||
      entry.client !== client ||
      entry.choice.partyId !== input.partyId ||
      entry.expires < (yield* Clock.currentTimeMillis)
    )
      return yield* fail("stalePreview");
    const { choice, id } = entry;
    const current = yield* project(id, input.partyId, choice.records);
    if (current.view.revision !== entry.digest || current.omitted.length > 0) return yield* fail("stalePreview");
    return yield* db.write(
      Effect.gen(function* () {
        if ((yield* db.metadata).revision !== entry.revision || entry.expires < (yield* Clock.currentTimeMillis))
          return yield* fail("stalePreview");
        yield* validate(choice);
        const records = yield* encodePartyJson(choice.records);
        yield* db.exec(
          `INSERT INTO friend_selection(id,party_id,name,records,version) VALUES(?,?,?,?,1)
        ON CONFLICT(id) DO UPDATE SET name=excluded.name,records=excluded.records,version=version+1`,
          id,
          input.partyId,
          Str.trim(choice.name),
          records
        );
        yield* db.advance();
        MutableHashMap.remove(previews, input.token);
        const row = yield* read(id, input.partyId);
        return owner(row);
      })
    );
  });
  const connect = Effect.fnUntraced(function* (input: Request<"ConnectFriend">) {
    if (port === undefined) return yield* fail("unavailable");
    const row = yield* check(input);
    const token = Redacted.make(`vbf_${key()}${key()}`);
    const hash = yield* db.digest(Redacted.value(token));
    const generation = port.generation();
    yield* port.copy(token);
    yield* check(input);
    if (port.generation() !== generation) return yield* fail("changed");
    MutableHashMap.set(live, row.id, { hash, generation });
    return owner(row);
  });
  const stop = Effect.fnUntraced(function* (input: Request<"StopFriend">) {
    const result = yield* db.write(
      Effect.gen(function* () {
        yield* check(input);
        yield* db.exec("DELETE FROM friend_selection WHERE id=?", input.id);
        return yield* db.advance();
      })
    );
    MutableHashMap.remove(live, input.id);
    return result;
  });
  const identify = Effect.fnUntraced(function* (token: Redacted.Redacted<string>) {
    if (!token.pipe(Redacted.value, C.isFriendToken)) return yield* fail("missing");
    const digest = yield* db.digest(Redacted.value(token));
    for (const [id, current] of live) {
      if (current.hash === digest && current.generation === port?.generation()) {
        const row = yield* db.one(saved, `${selection} WHERE id=?`, id);
        return { row, client: -10000 - row.client };
      }
    }
    return yield* fail("missing");
  });
  const friend = Effect.fnUntraced(function* (token: Redacted.Redacted<string>, client: number) {
    const found = yield* identify(token);
    if (found.client !== client) return yield* fail("missing");
    const { row } = found;
    const revision = (yield* db.metadata).revision;
    const result = yield* project(row.id, row.partyId, row.records);
    const latest = yield* identify(token);
    if (latest.client !== client || latest.row.version !== row.version || (yield* db.metadata).revision !== revision)
      return yield* fail("changed");
    return result.view;
  });
  const media = Effect.fnUntraced(function* (input: Request<"ConnectionPreview">) {
    if (!Str.startsWith("media/")(input.id)) return yield* fail("invalid");
    const revision = (yield* db.metadata).revision;
    const result = yield* project("owner", input.partyId, [input.id]);
    const record = result.view.records[0];
    if (record === undefined || record.preview === null || (yield* db.metadata).revision !== revision)
      return yield* fail("unavailable");
    return { preview: record.preview };
  });
  return { list, media, selections, preview, publish, connect, stop, identify, friend };
};
