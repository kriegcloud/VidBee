import * as A from "effect/Array";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as S from "effect/Schema";
import * as Semaphore from "effect/Semaphore";
import * as Str from "effect/String";
import * as M from "../../../shared/Parties.model.js";
import { permitsListing } from "./PartyCollection.model.js";
import { updateLinkQuery } from "./PartyDirectory.js";
import { Account, accountQuery, pageMeta, showTile } from "./PartyEvidence.js";
import { fail, key, TextId } from "./PartyStore.js";
import type { CollectionJob, SocialEvent } from "./PartyCollection.model.js";
import type { Evidence } from "./PartyEvidence.js";
import type { Session } from "./PartySession.js";
import type { Store } from "./PartyStore.js";

const active = "status IN ('queued','running')";
const historyFrom = `FROM social_run r JOIN account a ON a.id=r.account_id JOIN claim c ON c.account_id=coalesce(a.canonical,a.id)
  WHERE c.party_id=? AND r.tool<>'download'`;
const Run = S.Struct({ ...M.Collection.fields, url: S.String });
const selectRun = `SELECT r.id,r.account_id accountId,r.site,r.handle,r.listing,r.started startedAt,r.status,r.count,r.reason,r.url`;
const findJob = `${selectRun} FROM social_run r WHERE r.id=?`;
const RecordId = S.Struct({ post: S.String });
const running = S.Struct({ count: S.Int });
const socialFrom = `FROM social_member m JOIN occurrence o ON o.id=m.occurrence_id
  JOIN social_post p ON p.id=m.post_id JOIN gallery g ON g.item_id=o.item_id`;
const mediaWhere = `g.party_id=? AND g.excluded=0 AND ${showTile} AND (? IS NULL OR g.item_id=?)
  AND (? IS NULL OR EXISTS(SELECT 1 FROM account_item a WHERE a.item_id=g.item_id AND a.party_id=g.party_id AND a.account_id=?))`;
const actorName = "coalesce(u.handle,u.native)";
const statements = {
  posts: `SELECT p.id,p.site,p.page url,${actorName} account,'caption' kind,p.caption text,null parent,
    max(s.observed) observedAt,p.hashtags tokens ${socialFrom}
    JOIN social_source s ON s.member_id=m.id LEFT JOIN social_actor u ON u.id=p.author_id
    WHERE ${mediaWhere} GROUP BY p.id`,
  comments: `SELECT DISTINCT n.id,p.site,p.page url,${actorName} account,'comment' kind,n.text,n.parent,
    n.observed observedAt,'' tokens ${socialFrom}
    JOIN social_comment n ON n.post_id=p.id LEFT JOIN social_actor u ON u.id=n.author_id WHERE ${mediaWhere}`,
  tags: `SELECT min(t.id) id,p.site,p.page url,${actorName} account,
    CASE WHEN t.scope='listing' THEN 'post' ELSE t.scope END kind,'' text,null parent,max(t.observed) observedAt,'' tokens
    ${socialFrom} JOIN social_tag t ON t.post_id=p.id AND (t.member_id IS NULL OR t.member_id=m.id)
    JOIN social_actor u ON u.id=t.actor_id WHERE ${mediaWhere} AND t.superseded=0
    GROUP BY p.id,coalesce(u.account_id,u.id),CASE WHEN t.scope='listing' THEN 'post' ELSE t.scope END,t.member_id`,
};
const relations = `SELECT f.id,r.site,r.url,${actorName} account,r.listing kind,r.handle text,null parent,f.observed observedAt,'' tokens
    FROM social_follow f JOIN social_actor u ON u.id=f.actor_id JOIN social_run r ON r.id=f.run_id
    JOIN account a ON a.id=r.account_id JOIN claim c ON c.account_id=coalesce(a.canonical,a.id)
    WHERE c.party_id=? AND r.listing=? AND (? IS NULL OR c.account_id=?)`;
/**
 * A provider refusal ends the outstanding requests on that site for the same update.
 *
 * **Example** (Recognize a sign-in requirement)
 * ```ts
 * import * as A from "effect/Array"
 * import { restrictedListings } from "./PartyCollections.js"
 * export const requiresAccess = A.contains(restrictedListings, "login_required")
 * ```
 *
 * @category constants
 * @since 0.0.0
 */
export const restrictedListings = [
  "challenge",
  "rate",
  "rate_limited",
  "forbidden",
  "private",
  "session",
  "restricted",
  "session_unavailable",
  "login_required",
];
const safeStatuses = ["observed", "partial", "unavailable"];
type Note = Exclude<SocialEvent, { type: "member" | "end" }>;
const groupLimit = 100;

/**
 * Select linked accounts by ID in main, and apply one trusted reader event
 * at a time. A remote account or a text match cannot claim a party.
 *
 * **Example** (Read a party's recent collection history)
 * ```ts
 * import { makeCollections } from "./PartyCollections.js"
 * export const recent = (ports: Parameters<typeof makeCollections>[0]) =>
 *   makeCollections(ports).history(1,{partyId:"quartz",limit:10})
 * ```
 * @category services
 * @since 0.0.0
 */
export const makeCollections = ({
  db,
  evidence,
  session,
}: {
  readonly db: Store;
  readonly evidence: Evidence;
  readonly session: Session;
}) => {
  const accountFor = Effect.fnUntraced(function* (partyId: string, accountId: string) {
    const row = yield* db.one(Account, `${accountQuery} WHERE a.id=?`, accountId);
    if (row.standing !== "live" || row.owner !== partyId || row.canonical !== null) return yield* fail("claimed");
    if (
      (yield* db.number(
        `SELECT count(DISTINCT coalesce(canonical,id)) n FROM account WHERE standing='live' AND site=? AND handle=?`,
        row.site,
        row.handle
      )) !== 1
    )
      return yield* fail("conflict");
    return row;
  });
  const enqueue = (
    input: M.Request<"Collect">,
    tool = "gallery-dl",
    version = "bundled",
    update?: { readonly id: string; readonly version: number }
  ) =>
    db.write(
      Effect.gen(function* () {
        const account = yield* accountFor(input.partyId, input.accountId);
        if (update !== undefined && account.version !== update.version) return yield* fail("changed");
        const listings = A.dedupe(input.listings);
        if (listings.length === 0 || A.some(listings, (listing) => !permitsListing({ site: account.site, listing })))
          return yield* fail("invalid");
        const previous = yield* db.rows(
          S.Struct({ accountId: S.String, listing: S.String }),
          "SELECT account_id accountId,listing FROM social_run WHERE request_id=?",
          input.requestId
        );
        if (previous.length > 0) {
          if (
            previous.length !== listings.length ||
            A.some(previous, (r) => r.accountId !== input.accountId || !A.some(listings, (l) => r.listing === l))
          )
            return yield* fail("conflict");
          return { revision: (yield* db.metadata).revision };
        }
        const now = yield* Clock.currentTimeMillis;
        if ((yield* db.number(`SELECT count(*) n FROM social_run WHERE ${active}`)) + listings.length > 64)
          return yield* fail("queueFull");
        if (update !== undefined) {
          const saved = yield* db.first(
            TextId,
            `INSERT INTO party_update_reader(request_id,update_id,account_id,version,link)
            SELECT ?,job.id,included.accountId,included.accountVersion,included.link FROM party_update job
            JOIN json_each(job.body,'$.links') planned
            JOIN (${updateLinkQuery}) included ON included.partyId=job.party_id
              AND included.accountId=planned.value->>'$.accountId' AND included.link=planned.value->>'$.link'
            WHERE included.accountId=? AND included.accountVersion=? AND job.id=? AND job.party_id=?
              AND job.body->>'$.result.phase'='collecting'
              AND (job.body->>'$.only' IS NULL OR job.body->>'$.only'=included.accountId)
            RETURNING request_id id`,
            input.requestId,
            account.id,
            account.version,
            update.id,
            input.partyId
          );
          if (saved === undefined) return yield* fail("changed");
        }
        for (const listing of [
          ...A.filter(listings, (s) => s !== "comments"),
          ...A.filter(listings, (s) => s === "comments"),
        ]) {
          if (
            (yield* db.number(
              `SELECT EXISTS(SELECT 1 FROM social_run WHERE account_id=? AND listing=? AND ${active}) n`,
              account.id,
              listing
            )) === 1
          )
            return yield* fail("collecting");
          const reader = listing === "comments" ? "instaloader" : listing === "reels" ? "yt-dlp" : tool;
          yield* db.exec(
            `INSERT INTO social_run(id,request_id,account_id,site,handle,url,listing,tool,version,started,status)
        VALUES(?,?,?,?,?,?,?,?,?,?,'queued')`,
            key(),
            input.requestId,
            account.id,
            account.site,
            account.handle,
            account.url,
            listing,
            reader,
            version,
            now
          );
        }
        return yield* db.advance();
      })
    );
  const start = Effect.fnUntraced(function* (id: string): Effect.fn.Return<CollectionJob, M.PartyFailure> {
    const row = yield* db.one(Run, findJob, id);
    if (row.status !== "queued") return yield* fail("cancelled");
    const selected = yield* db.one(Account, `${accountQuery} WHERE a.id=?`, row.accountId);
    if (selected.owner === null || selected.site !== row.site || selected.handle !== row.handle)
      return yield* fail("changed");
    const changed = yield* db.number(
      `SELECT EXISTS(SELECT 1 FROM social_run r JOIN party_update_reader l ON l.request_id=r.request_id
      JOIN party_update u ON u.id=l.update_id WHERE r.id=? AND (
        l.account_id<>? OR l.version<>? OR u.party_id<>? OR u.body->>'$.result.phase'<>'collecting'
        OR NOT EXISTS(SELECT 1 FROM (${updateLinkQuery}) included WHERE included.partyId=u.party_id
          AND included.accountId=r.account_id AND included.link=l.link))) n`,
      row.id,
      selected.id,
      selected.version,
      selected.owner
    );
    if (changed === 1) return yield* fail("changed");
    const posts =
      row.listing !== "comments"
        ? []
        : yield* db.rows(
            RecordId,
            `SELECT DISTINCT p.post
      FROM social_run r JOIN social_source s ON s.run_id=r.id JOIN social_member m ON m.id=s.member_id
      JOIN social_post p ON p.id=m.post_id JOIN occurrence o ON o.id=m.occurrence_id JOIN gallery g ON g.item_id=o.item_id
      WHERE r.account_id=? AND p.site='instagram' AND p.post NOT LIKE 'story:%' AND coalesce(p.comment_count,1)>0
      AND g.party_id=? AND g.excluded=0 AND ${showTile} ORDER BY p.post`,
            row.accountId,
            selected.owner
          );
    yield* db.exec("UPDATE social_run SET status='running' WHERE id=?", id);
    yield* db.advance();
    return { ...row, posts: A.map(posts, (p) => p.post) };
  });
  const next = db.first(TextId, "SELECT id FROM social_run WHERE status='queued' ORDER BY rowid LIMIT 1");
  const interrupted = db.write(
    Effect.gen(function* () {
      const time = yield* Clock.currentTimeMillis;
      yield* db.exec(
        `UPDATE social_run SET status=CASE WHEN count=0 THEN 'cancelled' ELSE 'partial' END,finished=?,reason='incomplete' WHERE ${active}`,
        time
      );
      if ((yield* db.number("SELECT changes() n")) !== 0) yield* db.advance();
    })
  );
  const cancel = (input: M.Request<"CancelCollection">) =>
    db.write(
      Effect.gen(function* () {
        const time = yield* Clock.currentTimeMillis;
        yield* db.exec(
          `UPDATE social_run SET status='cancelled',finished=? WHERE id=? AND ${active}
      AND account_id IN (SELECT account_id FROM claim WHERE party_id=?)`,
          time,
          input.id,
          input.partyId
        );
        if ((yield* db.number("SELECT changes() n")) === 0) return yield* fail("changed");
        return yield* db.advance();
      })
    );
  const finish = Effect.fnUntraced(function* (id: string, status: string, reason: string | null, at: number) {
    if (!safeStatuses.includes(status)) return yield* fail("invalid");
    yield* db.exec(
      `UPDATE social_run SET status=CASE WHEN count=0 AND ?='observed' THEN 'unavailable'
      WHEN count>0 AND ?='unavailable' THEN 'partial' WHEN reason IS NOT NULL AND ?='observed' THEN 'partial'
      ELSE ? END,reason=coalesce(?,reason,CASE WHEN count=0 THEN 'no_results' END),finished=? WHERE id=? AND ${active}`,
      status,
      status,
      status,
      status,
      reason,
      at,
      id
    );
    if (reason !== null && restrictedListings.includes(reason))
      yield* db.exec(
        `UPDATE social_run SET status='unavailable',reason=?,finished=? WHERE status='queued'
        AND site=(SELECT site FROM social_run WHERE id=?)
        AND (request_id=(SELECT request_id FROM social_run WHERE id=?)
          OR NOT EXISTS(SELECT 1 FROM party_update_reader l JOIN social_run r ON r.request_id=l.request_id WHERE r.id=?))`,
        reason,
        at,
        id,
        id,
        id
      );
    return yield* db.advance();
  });
  const requireLive = Effect.fnUntraced(function* (job: CollectionJob) {
    const live = yield* db.first(
      running,
      `SELECT r.count FROM social_run r JOIN claim c ON c.account_id=r.account_id
      LEFT JOIN party_update_reader l ON l.request_id=r.request_id
      LEFT JOIN party_update u ON u.id=l.update_id
      WHERE r.id=? AND r.status='running' AND r.account_id=? AND (l.request_id IS NULL OR (
        l.account_id=r.account_id AND u.party_id=c.party_id AND u.body->>'$.result.phase'='collecting'
        AND EXISTS(SELECT 1 FROM (${updateLinkQuery}) included WHERE included.partyId=u.party_id
          AND included.accountId=r.account_id AND included.link=l.link)))`,
      job.id,
      job.accountId
    );
    if (live === undefined) return yield* fail("cancelled");
  });
  const countEvent = (job: CollectionJob) => db.exec("UPDATE social_run SET count=count+1 WHERE id=?", job.id);
  const note = Effect.fnUntraced(function* (job: CollectionJob, event: Note, time: number) {
    yield* evidence.social.note(job, event, time);
    if (event.type !== "comments") yield* countEvent(job);
    else if (event.status !== "observed")
      yield* db.exec(
        "UPDATE social_run SET reason=coalesce(reason,?) WHERE id=?",
        event.reason ?? "incomplete",
        job.id
      );
  });
  const receive = (job: CollectionJob, event: SocialEvent, at?: number) =>
    db.write(
      Effect.gen(function* () {
        const time = at ?? (yield* Clock.currentTimeMillis);
        yield* requireLive(job);
        if (event.type === "end") return yield* finish(job.id, event.status, event.reason, time);
        if (event.type === "member") {
          const data = event.metadata;
          if (
            data.site !== job.site ||
            data.embedding === "failed" ||
            job.listing === "followers" ||
            job.listing === "following" ||
            job.listing === "comments"
          )
            return yield* fail("invalid");
          const profile = { site: job.site, account: job.handle, url: job.url };
          const source = {
            profile,
            listing: job.listing,
            post: data.post,
            member: data.member,
            path: event.path,
            reason: "collection",
            uncertain: false,
            taskId: `collection:${job.id}`,
            savedAt: event.savedAt,
          };
          if ((yield* evidence.ignored(event.sha256)) === 1) return { revision: (yield* db.metadata).revision };
          yield* evidence.remember({
            profile,
            listing: job.listing,
            post: data.post,
            url: data.page,
            expected: data.expected,
            ...(data.author.handle === null ? {} : { author: data.author.handle }),
            ...(data.publishedAt === null ? {} : { publishedAt: data.publishedAt }),
          });
          yield* evidence.record({
            source,
            stamp: event.stamp,
            digest: event.sha256,
            social: { runId: job.id, metadata: data },
          });
          yield* countEvent(job);
        } else yield* note(job, event, time);
        return yield* db.advance();
      })
    );
  // Each commit waits for the drive, so the entries of a list are saved in groups. An entry leaves the open group only
  // when it is saved. Only the holder of `turn` may save, which keeps the entries in order.
  const turn = Semaphore.makeUnsafe(1);
  let open:
    | { readonly job: CollectionJob; readonly notes: Array<{ readonly event: Note; readonly at: number }> }
    | undefined;
  let last = 0;
  const flush = Effect.suspend(() => {
    const group = open;
    if (group === undefined) return Effect.void;
    const { job, notes } = group;
    return db
      .write(
        Effect.gen(function* () {
          yield* requireLive(job);
          for (const { event, at } of notes) yield* note(job, event, at);
          yield* db.advance();
        })
      )
      .pipe(
        // Nothing of the group is saved now. One by one, all entries before the bad one are kept.
        Effect.catch(
          Effect.fnUntraced(function* () {
            for (let entry = notes[0]; entry !== undefined; entry = notes[0]) {
              yield* receive(job, entry.event, entry.at);
              notes.shift();
            }
          })
        ),
        Effect.tap(() =>
          Effect.sync(() => {
            open = undefined;
          })
        )
      );
  }).pipe(Effect.uninterruptible);
  const add = (job: CollectionJob, event: SocialEvent) =>
    turn.withPermit(
      Effect.gen(function* () {
        // Lists are sorted by this time, so two entries of a group must not share it.
        const now = yield* Clock.currentTimeMillis;
        last = Math.max(now, last + 1);
        if (event.type === "member" || event.type === "end") {
          yield* flush;
          yield* receive(job, event, last);
          return;
        }
        open ??= { job, notes: [] };
        open.notes.push({ event, at: last });
        if (open.notes.length >= groupLimit) yield* flush;
      })
    );
  const history = (client: number, input: M.Request<"Collections">) =>
    db.read(
      Effect.gen(function* () {
        const total = yield* db.number(`SELECT count(*) n ${historyFrom}`, input.partyId);
        const meta = yield* pageMeta(db, input.partyId);
        return yield* session.page(
          client,
          "collections",
          input,
          meta,
          total,
          (after, limit) =>
            db.rows(
              M.Collection,
              `${selectRun} ${historyFrom} AND (r.started,r.id)<(?,?)
        ORDER BY r.started DESC,r.id DESC LIMIT ?`,
              input.partyId,
              after?.rank ?? Number.MAX_SAFE_INTEGER,
              after?.id ?? "",
              limit
            ),
          (row) => ({ id: row.id, rank: row.startedAt })
        );
      })
    );
  const browse = (client: number, input: M.Request<"SocialEvidence">) =>
    db.read(
      Effect.gen(function* () {
        const { section, partyId } = input;
        const account = input.accountId ?? null;
        const item = input.itemId ?? null;
        const list = section === "followers" || section === "following";
        if (list && item !== null) return yield* fail("invalid");
        const search = Str.toLowerCase(Str.trim(input.search ?? ""));
        const args = list ? [partyId, section, account, account] : [partyId, item, item, account, account];
        const from = `FROM (${list ? relations : statements[section]}) e
      WHERE instr(lower(e.text||' '||e.tokens||' @'||coalesce(e.account,'')),?)>0`;
        const total = yield* db.number(`SELECT count(*) n ${from}`, ...args, search);
        const meta = yield* pageMeta(db, input.partyId);
        return yield* session.page(
          client,
          "social",
          input,
          meta,
          total,
          (after, limit) =>
            db.rows(
              M.SocialRecord,
              `SELECT id,site,url,account,kind,text,parent,observedAt ${from}
        AND (e.observedAt,e.id)<(?,?) ORDER BY e.observedAt DESC,e.id DESC LIMIT ?`,
              ...args,
              search,
              after?.rank ?? Number.MAX_SAFE_INTEGER,
              after?.id ?? "",
              limit
            ),
          (row) => ({ id: row.id, rank: row.observedAt })
        );
      })
    );
  return {
    enqueue,
    next,
    start: (id: string) =>
      turn.withPermit(
        Effect.gen(function* () {
          // A locked database can have kept the last group of the previous listing here.
          yield* Effect.ignore(flush);
          open = undefined;
          last = 0;
          return yield* db.write(start(id));
        })
      ),
    receive,
    add,
    flush: turn.withPermit(flush),
    cancel: (input: M.Request<"CancelCollection">) =>
      turn.withPermit(Effect.andThen(Effect.ignore(flush), cancel(input))),
    history,
    browse,
    interrupted,
    failed: (id: string, reason: string) =>
      turn.withPermit(
        Effect.andThen(
          Effect.ignore(flush),
          db.write(
            Effect.gen(function* () {
              const time = yield* Clock.currentTimeMillis;
              return yield* finish(id, "unavailable", reason, time);
            })
          )
        )
      ),
  };
};
