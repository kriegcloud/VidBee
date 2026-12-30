import * as A from "effect/Array";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as HashMap from "effect/HashMap";
import * as O from "effect/Option";
import * as S from "effect/Schema";
import { listingsForSite } from "../../../shared/Parties.model.js";
import { PartyUpdate } from "../../../shared/PartyUpdate.model.js";
import { updateLinkQuery } from "./PartyDirectory.js";
import { healthSelection } from "./PartyHealth.js";
import { fail, key, TextId } from "./PartyStore.js";
import type { PartyServices } from "./PartyServices.js";
import type { Store } from "./PartyStore.js";
import type { PartyUpdateFiles } from "./PartyUpdateFiles.js";

const Link = S.Struct({
  accountId: S.String,
  accountVersion: S.Int,
  link: S.String,
  site: S.String,
  name: S.String,
  url: S.String,
});
const Listing = S.Literals(["followers", "following", "comments"]);
const Reader = S.Struct({
  accountId: S.String,
  requestId: S.String,
  listings: S.Array(Listing),
});
const Job = S.Struct({
  result: PartyUpdate,
  generation: S.Int,
  links: S.Array(Link),
  readers: S.Array(Reader),
  stage: S.Literals(["checking", "verifying", "saving", "collecting", "finished"]),
  // A continuation narrows every step, including disk checks, to this one claim.
  only: S.NullOr(S.String),
  mapRun: S.NullOr(S.String),
  checkpoint: S.NullOr(S.String),
  signIns: S.Array(S.Struct({ accountId: S.String, steps: S.Array(S.String) })),
  batch: S.NullOr(S.String),
  batches: S.Array(S.String),
  completedReaders: S.Array(S.String),
});
const Stored = S.Struct({ body: S.fromJsonString(Job) });
const encode = S.encodeEffect(Stored.fields.body);
const Counts = S.Struct({ partial: S.Int, missing: S.Int, unverified: S.Int });
const claims = `SELECT accountId,accountVersion,link,site,account name,url
  FROM (${updateLinkQuery} AND c.party_id=? ORDER BY c.rowid)`;

/**
 * An account as it was linked when the button was pressed.
 * @category models
 * @since 0.0.0
 */
export type UpdateLink = typeof Link.Type;
/**
 * The checkpoint and the distinct, safe subset shown to the window.
 * @category models
 * @since 0.0.0
 */
export type UpdateJob = typeof Job.Type;

const active = "body->>'$.result.phase' NOT IN ('finished','cancelled')";

const lookup = (db: Store, filter: string, id: string) =>
  db
    .first(Stored, `SELECT body FROM party_update WHERE ${filter}=? ORDER BY rowid DESC LIMIT 1`, id)
    .pipe(Effect.map((row) => row?.body));

/**
 * Read the most recent update of this party only.
 *
 * **Example** (Restore the result on return)
 * ```ts
 * import { latestUpdate } from "./PartyUpdateStore.js"
 * export const moth = (db: Parameters<typeof latestUpdate>[0]) => latestUpdate(db, "moth")
 * ```
 * @category queries
 * @since 0.0.0
 */
export const latestUpdate = Effect.fnUntraced(function* (db: Store, partyId: string) {
  return yield* lookup(db, "party_id", partyId);
});

/**
 * Invalidate sign-in attempts on a fresh process. Leave all network work paused.
 *
 * **Example** (Reopen a library)
 * ```ts
 * import { interruptUpdates } from "./PartyUpdateStore.js"
 * export const open = interruptUpdates
 * ```
 * @category commands
 * @since 0.0.0
 */
export const interruptUpdates = (db: Store) =>
  db.exec(`UPDATE party_update SET body=json_set(body,
    '$.result.phase',CASE WHEN body->>'$.result.phase' IN ('signingIn','finished') THEN 'finished' ELSE 'paused' END,
    '$.result.reason',CASE WHEN body->>'$.result.phase'='finished' THEN body->>'$.result.reason' ELSE 'interrupted' END,
    '$.result.noticeId',NULL)
    WHERE ${active} OR body->>'$.result.noticeId' IS NOT NULL`);

/**
 * Checkpoint one coordinated transition against the same library generation.
 *
 * **Example** (Store progress)
 * ```ts
 * import { saveUpdate } from "./PartyUpdateStore.js"
 * export const save = saveUpdate
 * ```
 * @category commands
 * @since 0.0.0
 */
export const saveUpdate = Effect.fnUntraced(function* (db: Store, job: UpdateJob) {
  return yield* db.write(
    Effect.gen(function* () {
      const meta = yield* db.metadata;
      if (meta.generation !== job.generation) return yield* fail("changed");
      const next = { ...job, result: { ...job.result, revision: meta.revision } };
      const body = yield* encode(next);
      yield* db.one(
        TextId,
        "UPDATE party_update SET body=? WHERE id=? AND party_id=? RETURNING id",
        body,
        job.result.updateId,
        job.result.partyId
      );
      return next;
    })
  );
});

/**
 * Snapshot all claims in one read transaction, independent of renderer pagination.
 * The mapper covers every media listing. Only the extra non-media listings go to
 * the social reader. Comments depend on the indexed download receipts.
 *
 * **Example** (Begin from an idempotent command)
 * ```ts
 * import { planUpdate } from "./PartyUpdateStore.js"
 * export const begin = (app: Parameters<typeof planUpdate>[0]) => planUpdate(app, "moth", "click")
 * ```
 * @category commands
 * @since 0.0.0
 */
export const planUpdate = Effect.fnUntraced(function* (
  app: PartyServices,
  partyId: string,
  requestId: string,
  blocked?: boolean
) {
  const { db } = app;
  return yield* db.write(
    Effect.gen(function* () {
      const previous = yield* lookup(db, "request_id", requestId);
      if (previous !== undefined) {
        if (previous.result.partyId !== partyId) return yield* fail("conflict");
        return { job: previous, created: false };
      }
      yield* app.directory.requireParty(partyId);
      const current = yield* db.first(Stored, `SELECT body FROM party_update WHERE ${active} LIMIT 1`);
      if (current !== undefined) {
        if (current.body.result.partyId !== partyId) return yield* fail("collecting");
        return { job: current.body, created: false };
      }
      if (blocked === true) return yield* fail("pending");
      const snapshot = yield* db.rows(Link, claims, partyId);
      const links = A.filter(snapshot, ({ site }) => site !== "discord" && site !== "github");
      const readers = A.flatMap(links, (link) => {
        const listings = A.filter(Listing.literals, (entry) => A.contains(listingsForSite(link.site), entry));
        return listings.length === 0 ? [] : [{ accountId: link.accountId, requestId: key(), listings }];
      });
      const issues = A.flatMap(snapshot, ({ site, accountId, name }) =>
        site === "discord" || site === "github"
          ? [{ accountId, site, account: name, reason: "unsupported" as const }]
          : []
      );
      const meta = yield* db.metadata;
      const now = yield* Clock.currentTimeMillis;
      const empty = links.length === 0;
      const id = key();
      const job: UpdateJob = {
        result: {
          updateId: id,
          partyId,
          phase: empty ? "finished" : "checking",
          reason: empty ? "empty" : null,
          startedAt: now,
          finishedAt: empty ? now : null,
          total: links.length,
          checked: 0,
          added: 0,
          restored: 0,
          partial: 0,
          missing: 0,
          unverified: 0,
          pending: 0,
          issues,
          noticeId: null,
          revision: meta.revision,
        },
        stage: empty ? "finished" : "checking",
        generation: meta.generation,
        links,
        readers,
        only: null,
        mapRun: null,
        checkpoint: null,
        signIns: [],
        batch: null,
        batches: [],
        completedReaders: [],
      };
      const body = yield* encode(job);
      yield* db.exec(
        "INSERT INTO party_update(id,party_id,request_id,started,body) VALUES(?,?,?,?,?)",
        id,
        partyId,
        requestId,
        now,
        body
      );
      return { job, created: true };
    })
  );
});

/**
 * Revalidate the immutable locator and current claim, even after a username
 * has been transferred back to the original party.
 *
 * **Example** (Guard an admission)
 * ```ts
 * import { updateLinks } from "./PartyUpdateStore.js"
 * export const links = updateLinks
 * ```
 * @category queries
 * @since 0.0.0
 */
export const updateLinks = Effect.fnUntraced(function* (app: PartyServices, job: UpdateJob) {
  return yield* app.db.read(
    Effect.gen(function* () {
      const meta = yield* app.db.metadata;
      if (job.generation !== meta.generation) return yield* fail("changed");
      const current = yield* app.db.rows(Link, claims, job.result.partyId);
      const byId = HashMap.fromIterable(A.map(current, (link) => [link.accountId, link] as const));
      return A.filter(job.links, (link) => {
        if (job.only !== null && job.only !== link.accountId) return false;
        const known = O.getOrUndefined(HashMap.get(byId, link.accountId));
        return (
          known !== undefined &&
          known.link === link.link &&
          known.accountVersion === link.accountVersion &&
          known.site === link.site &&
          known.name === link.name &&
          known.url === link.url
        );
      });
    })
  );
});

/**
 * Check the exact owner again before a queued download starts or publishes.
 * Only the update can confirm its current preview. Downloads can resume the
 * approved batch while the update is paused or working on another account.
 * Cancellation stops admissions. A transfer already handed to the global
 * queue can finish only if the same account is still linked.
 *
 * **Example** (Check an admitted download)
 * ```ts
 * import { updateAccountCurrent } from "./PartyUpdateStore.js"
 * export const canPublish = (db: Parameters<typeof updateAccountCurrent>[0]) =>
 *   updateAccountCurrent(db, {updateId: "u", partyId: "p", accountId: "a"})
 * ```
 * @category queries
 * @since 0.0.0
 */
export const updateAccountCurrent = Effect.fnUntraced(function* (
  db: Store,
  scope: { readonly updateId: string; readonly partyId: string; readonly accountId: string },
  admitting?: boolean
) {
  const current = yield* db.number(
    `SELECT EXISTS(SELECT 1 FROM party_update u
     JOIN library meta ON meta.generation=u.body->>'$.generation'
     JOIN json_each(u.body,'$.links') link
     JOIN claim c ON c.party_id=u.party_id AND c.account_id=link.value->>'$.accountId'
     JOIN account a ON a.id=c.account_id AND a.version=link.value->>'$.accountVersion'
     WHERE u.id=? AND u.party_id=? AND a.id=? AND a.standing='live' AND a.canonical IS NULL
     AND a.site=link.value->>'$.site' AND a.url=link.value->>'$.url' AND a.handle=link.value->>'$.name'
     AND (?=0 OR (EXISTS(SELECT 1 FROM (${updateLinkQuery}) included
          WHERE included.partyId=u.party_id AND included.accountId=a.id AND included.link=link.value->>'$.link')
       AND u.body->>'$.result.phase'<>'cancelled'))) n`,
    scope.updateId,
    scope.partyId,
    scope.accountId,
    admitting === true ? 1 : 0
  );
  return current === 1;
});

/**
 * Freeze the post groups that this result opens. A continuation replaces only
 * the results of the account that was interrupted.
 *
 * **Example** (Record current file coverage)
 * ```ts
 * import { recordCoverage } from "./PartyUpdateStore.js"
 * export const snapshot = recordCoverage
 * ```
 * @category commands
 * @since 0.0.0
 */
export const recordCoverage = Effect.fnUntraced(function* (
  app: PartyServices,
  job: UpdateJob,
  links: ReadonlyArray<UpdateLink>
) {
  const { db } = app;
  const { updateId, partyId } = job.result;
  return yield* db.write(
    Effect.gen(function* () {
      const doubt = yield* app.evidence.doubt;
      for (const chunk of A.chunksOf(links, 256)) {
        const accountIds = A.map(chunk, ({ accountId }) => accountId);
        const selection = healthSelection({
          partyId,
          filters: { partyIds: [partyId], accountIds, listings: [], policy: "all", media: "all" },
          doubt,
        });
        const ids = yield* S.encodeEffect(S.String.pipe(S.Array, S.fromJsonString))(accountIds);
        yield* db.exec(
          `DELETE FROM party_update_post WHERE update_id=? AND result IN ('missing','partial','unverified')
        AND account_id IN (SELECT value FROM json_each(?))`,
          updateId,
          ids
        );
        // A split can leave each account with part of a complete post. Only
        // suppress that shortfall, never a confirmed loss or failed file check.
        yield* db.exec(
          `${selection.sql}
        INSERT OR IGNORE INTO party_update_post(update_id,account_id,mapped_id,result)
        SELECT ?,account_id,mapped_id,CASE WHEN state='partial' THEN 'partial' WHEN state IN ('missing','never') THEN 'missing'
          ELSE 'unverified' END FROM posts WHERE state<>'present'
          AND NOT (state='partial' AND missing=0 AND EXISTS(
            SELECT 1 FROM mapped_page whole JOIN mapped_page part USING(party_id,mapped_id)
            WHERE whole.party_id=posts.party_id AND whole.mapped_id=posts.mapped_id AND whole.account_id=''
              AND part.account_id=posts.account_id AND whole.coverage='saved' AND whole.saved>part.saved))`,
          ...selection.args,
          updateId
        );
      }
      return yield* db.one(
        Counts,
        `SELECT count(DISTINCT id) FILTER(WHERE result='partial') partial,
      count(DISTINCT id) FILTER(WHERE result='missing') missing,
      count(DISTINCT id) FILTER(WHERE result='unverified') unverified
      FROM (SELECT coalesce(l.shown_id,r.mapped_id) id,r.result FROM party_update_post r
        LEFT JOIN repeated_listing l ON l.mapped_id=r.mapped_id WHERE r.update_id=?)`,
        updateId
      );
    })
  );
});

const Totals = S.Struct({ added: S.Int, restored: S.Int });

/**
 * Only this batch's receipts can explain an addition. A completed queue task
 * without an indexed, readable member is not a saved file. Count content once
 * across listings, continuations and repeated reconciliation.
 *
 * **Example** (Read verified results after indexing)
 * ```ts
 * import { updateReceipts } from "./PartyUpdateStore.js"
 * export const count = updateReceipts
 * ```
 * @category commands
 * @since 0.0.0
 */
export const updateReceipts = Effect.fnUntraced(function* (
  app: PartyServices,
  job: UpdateJob,
  delivery: PartyUpdateFiles
) {
  const { db } = app;
  const { partyId, updateId } = job.result;
  const relevant = (item: PartyUpdateFiles["items"][number] | PartyUpdateFiles["files"][number]) =>
    item.batchId === job.batch && item.partyId === partyId;
  const items = A.filter(delivery.items, relevant);
  const settled = A.every(items, ({ state }) => state !== "verifying" && state !== "active" && state !== "pending");
  // After a pause or sign-in there may be no current batch. Check earlier
  // outcomes too, without crediting any of their files a second time.
  const inspected =
    job.batch === null
      ? A.filter(delivery.items, (item) => item.partyId === partyId && A.contains(job.batches, item.batchId))
      : items;
  const incomplete = A.some(
    inspected,
    (item) =>
      (item.state === "failed" &&
        !A.some(["excluded", "forgotten", "present", "withdrawn", "dismissed"], (reason) => reason === item.reason)) ||
      A.some(item.unresolved, (file) =>
        A.contains(["unproven", "waiting", "changed", "offline", "conflict", "notFound"], file.reason)
      )
  );
  const files = A.filter(delivery.files, (file) => relevant(file) && file.outcome !== "copy");
  if (files.length > 0) {
    const valid = yield* updateLinks(app, job);
    const allowed = HashMap.fromIterable(A.map(valid, (link) => [link.accountId, link] as const));
    for (const chunk of A.chunksOf(files, 128)) {
      yield* db.write(
        Effect.gen(function* () {
          for (const file of chunk) {
            const link = O.getOrUndefined(HashMap.get(allowed, file.accountId));
            if (link === undefined) continue;
            // The staged outcome distinguishes a restored member from a new
            // sibling in the same transfer. Never derive it from the batch.
            const confirmed = yield* db.first(
              TextId,
              `SELECT i.sha id FROM content i JOIN gallery g ON g.item_id=i.id
             JOIN claim c ON c.party_id=g.party_id AND c.account_id=?
             JOIN account a ON a.id=c.account_id AND a.version=? AND a.standing='live'
             WHERE g.party_id=? AND g.verified=1 AND g.excluded=0 AND i.id=? AND i.sha IS NOT NULL
               AND NOT EXISTS(SELECT 1 FROM quarantine WHERE item_id=i.id)`,
              file.accountId,
              link.accountVersion,
              partyId,
              file.itemId
            );
            if (confirmed === undefined) continue;
            const result = file.outcome === "restored" ? "restored" : "added";
            yield* db.exec("INSERT OR IGNORE INTO party_update_file VALUES(?,?,?)", updateId, confirmed.id, result);
            yield* db.exec(
              "INSERT OR IGNORE INTO party_update_post VALUES(?,?,?,?)",
              updateId,
              file.accountId,
              file.mappedId,
              result
            );
          }
        })
      );
    }
  }
  const totals = yield* db.one(
    Totals,
    `SELECT count(*) FILTER(WHERE result='added') added,
    count(*) FILTER(WHERE result='restored') restored FROM party_update_file WHERE update_id=?`,
    updateId
  );
  return { ...totals, settled, incomplete };
});
