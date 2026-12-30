import * as A from "effect/Array";
import { downloadPlanSchema, downloadSchema } from "./PartyDownloadSchema.js";
import { graphSchema } from "./PartyGraph.js";
/**
 * The latest schema supported by the separate parties.db store. Newer stores must be preserved without modification.
 *
 * **Example** (Recognize a newer library)
 *
 * ```ts
 * import { schemaVersion } from "./PartySchema.js"
 * export const needsNewerApp = (version: number) => version > schemaVersion
 * ```
 *
 * @category migrations
 * @since 0.0.0
 */
export const schemaVersion = 27;
/**
 * Create the original party, claim, observation, review and gallery tables in one transaction.
 *
 * **Example** (Check the terminal version of migration 1)
 *
 * ```ts
 * import { initialSchema } from "./PartySchema.js"
 * export const advancesVersion = initialSchema.at(-1) === "PRAGMA user_version=1"
 * ```
 *
 * @category migrations
 * @since 0.0.0
 */
export const initialSchema: ReadonlyArray<string> = [
  `CREATE TABLE library (
    singleton INTEGER PRIMARY KEY CHECK(singleton=1), revision INTEGER NOT NULL DEFAULT 0,
    generation INTEGER NOT NULL DEFAULT 0, last_refresh INTEGER, partial INTEGER NOT NULL DEFAULT 0,
    cleanup INTEGER NOT NULL DEFAULT 0
  ) STRICT`,
  "INSERT INTO library(singleton) VALUES (1)",
  `CREATE TABLE party (
    id TEXT PRIMARY KEY, name TEXT NOT NULL CHECK(length(trim(name)) BETWEEN 1 AND 160),
    kind TEXT NOT NULL CHECK(kind IN ('person','organization','collective')), request_id TEXT NOT NULL UNIQUE
  ) STRICT`,
  "CREATE INDEX party_name ON party(name COLLATE NOCASE,id)",
  `CREATE TABLE account (
    id TEXT PRIMARY KEY, site TEXT NOT NULL, handle TEXT NOT NULL COLLATE NOCASE, url TEXT NOT NULL,
    canonical TEXT REFERENCES account, version INTEGER NOT NULL DEFAULT 1,
    CHECK(canonical IS NULL OR canonical<>id)
  ) STRICT`,
  "CREATE INDEX account_locator ON account(site,handle)",
  "CREATE INDEX account_aliases ON account(canonical)",
  `CREATE TABLE claim (
    account_id TEXT PRIMARY KEY REFERENCES account, party_id TEXT NOT NULL REFERENCES party
  ) STRICT`,
  "CREATE INDEX claim_party ON claim(party_id,account_id)",
  `CREATE TABLE mapped_post (
    id TEXT PRIMARY KEY, observed_id TEXT NOT NULL REFERENCES account, listing TEXT NOT NULL,
    post TEXT NOT NULL, url TEXT NOT NULL, expected INTEGER, author TEXT, published INTEGER,
    UNIQUE(observed_id,listing,post)
  ) STRICT`,
  "CREATE INDEX mapped_native ON mapped_post(post,observed_id)",
  `CREATE TABLE content (
    id TEXT PRIMARY KEY, sha TEXT UNIQUE, kind TEXT NOT NULL CHECK(kind IN ('image','video','audio')),
    version INTEGER NOT NULL DEFAULT 1
  ) STRICT`,
  `CREATE TABLE occurrence (
    id TEXT PRIMARY KEY, item_id TEXT NOT NULL REFERENCES content ON DELETE CASCADE,
    path TEXT NOT NULL, stamp TEXT NOT NULL, saved INTEGER NOT NULL, available INTEGER NOT NULL DEFAULT 1,
    current INTEGER NOT NULL DEFAULT 1, UNIQUE(path,stamp)
  ) STRICT`,
  "CREATE UNIQUE INDEX occurrence_current ON occurrence(path) WHERE current=1",
  "CREATE INDEX occurrence_item ON occurrence(item_id,available,saved DESC,id)",
  "CREATE INDEX occurrence_live ON occurrence(current,id)",
  `CREATE TABLE observation (
    id TEXT PRIMARY KEY, occurrence_id TEXT NOT NULL REFERENCES occurrence ON DELETE CASCADE,
    observed_id TEXT NOT NULL REFERENCES account, account_id TEXT NOT NULL REFERENCES account,
    listing TEXT NOT NULL, post TEXT NOT NULL, member TEXT NOT NULL, task_id TEXT NOT NULL, reason TEXT NOT NULL,
    state TEXT NOT NULL CHECK(state IN ('supported','uncertain','dismissed','attached')),
    version INTEGER NOT NULL DEFAULT 1, UNIQUE(occurrence_id,observed_id,listing,post,member,task_id,reason)
  ) STRICT`,
  "CREATE INDEX observed_locator ON observation(observed_id,listing,post)",
  "CREATE INDEX resolved_account ON observation(account_id,state,occurrence_id)",
  "CREATE INDEX observed_task ON observation(task_id,member)",
  "CREATE INDEX observed_file ON observation(occurrence_id,state,account_id)",
  `CREATE TABLE appearance (
    party_id TEXT NOT NULL REFERENCES party, item_id TEXT NOT NULL REFERENCES content ON DELETE CASCADE,
    verdict TEXT NOT NULL CHECK(verdict IN ('appears','absent')), PRIMARY KEY(party_id,item_id)
  ) STRICT`,
  "CREATE INDEX appearance_item ON appearance(item_id,verdict,party_id)",
  "CREATE INDEX appearance_party ON appearance(party_id,verdict,item_id)",
  `CREATE TABLE answer_version (
    party_id TEXT NOT NULL REFERENCES party, item_id TEXT NOT NULL REFERENCES content ON DELETE CASCADE,
    version INTEGER NOT NULL, PRIMARY KEY(party_id,item_id)
  ) STRICT`,
  `CREATE TABLE exclusion (
    party_id TEXT NOT NULL REFERENCES party, item_id TEXT NOT NULL REFERENCES content ON DELETE CASCADE,
    PRIMARY KEY(party_id,item_id)
  ) STRICT`,
  "CREATE INDEX exclusion_item ON exclusion(item_id,party_id)",
  `CREATE TABLE reference (
    party_id TEXT NOT NULL REFERENCES party, item_id TEXT NOT NULL REFERENCES content ON DELETE CASCADE,
    cover INTEGER NOT NULL DEFAULT 0, PRIMARY KEY(party_id,item_id)
  ) STRICT`,
  "CREATE UNIQUE INDEX one_cover ON reference(party_id) WHERE cover=1",
  "CREATE INDEX reference_item ON reference(item_id,party_id)",
  `CREATE TABLE correction (
    id TEXT PRIMARY KEY, party_id TEXT NOT NULL REFERENCES party, action TEXT NOT NULL,
    source_id TEXT NOT NULL REFERENCES account, target_id TEXT REFERENCES account,
    old_owner TEXT REFERENCES party, new_owner TEXT REFERENCES party,
    source_version INTEGER NOT NULL, target_version INTEGER, revision INTEGER NOT NULL
  ) STRICT`,
  "CREATE INDEX corrections_party ON correction(party_id,revision DESC)",
  `CREATE TABLE correction_member (
    correction_id TEXT NOT NULL REFERENCES correction ON DELETE CASCADE,
    observation_id TEXT NOT NULL REFERENCES observation ON DELETE CASCADE,
    before_id TEXT NOT NULL REFERENCES account, version INTEGER NOT NULL,
    PRIMARY KEY(correction_id,observation_id)
  ) STRICT`,
  "CREATE INDEX corrections_file ON correction_member(observation_id)",
  `CREATE TABLE pending_member (
    task_id TEXT NOT NULL, attempt_id TEXT NOT NULL, created INTEGER NOT NULL, completed INTEGER NOT NULL,
    path TEXT NOT NULL, PRIMARY KEY(task_id,path)
  ) STRICT`,
  "CREATE INDEX pending_path ON pending_member(path)",
  "CREATE TABLE ignored(sha TEXT PRIMARY KEY CHECK(length(sha)=64)) STRICT",
  // One row per supported account and content pair. Keeping owner and review state
  // here lets a filtered page seek directly to the selected account, even on a deep page.
  `CREATE TABLE account_item (
    account_id TEXT NOT NULL REFERENCES account ON DELETE CASCADE, item_id TEXT NOT NULL REFERENCES content ON DELETE CASCADE,
    party_id TEXT REFERENCES party, saved INTEGER NOT NULL, verified INTEGER NOT NULL, kind TEXT NOT NULL,
    verdict TEXT NOT NULL, excluded INTEGER NOT NULL, PRIMARY KEY(account_id,item_id)
  ) STRICT`,
  "CREATE INDEX account_item_page ON account_item(account_id,party_id,excluded,saved DESC,item_id DESC)",
  "CREATE INDEX account_item_counts ON account_item(account_id,party_id,excluded,verified,verdict,kind)",
  "CREATE INDEX account_item_dirty ON account_item(item_id,party_id)",
  `CREATE TABLE gallery (
    party_id TEXT NOT NULL REFERENCES party, item_id TEXT NOT NULL REFERENCES content ON DELETE CASCADE,
    saved INTEGER NOT NULL, verified INTEGER NOT NULL, kind TEXT NOT NULL, verdict TEXT NOT NULL, excluded INTEGER NOT NULL,
    PRIMARY KEY(party_id,item_id)
  ) STRICT`,
  "CREATE INDEX gallery_page ON gallery(party_id,excluded,saved DESC,item_id DESC)",
  "CREATE INDEX gallery_verified ON gallery(party_id,excluded,verified,saved DESC,item_id DESC)",
  "CREATE INDEX gallery_verdict ON gallery(party_id,excluded,verdict,saved DESC,item_id DESC)",
  "CREATE INDEX gallery_item ON gallery(item_id,party_id)",
  "CREATE INDEX gallery_counts ON gallery(party_id,excluded,verified,verdict,kind)",
  "CREATE TABLE dirty(item_id TEXT PRIMARY KEY) STRICT",
  // Keep invalidation independent of the mutation path. Refresh only touched items before commit.
  ...A.flatMap(["INSERT", "DELETE", "UPDATE"], (event) => {
    const refs = event === "UPDATE" ? ["OLD", "NEW"] : [event === "INSERT" ? "NEW" : "OLD"];
    return A.map(["occurrence", "observation", "claim", "appearance", "exclusion"], (table) => {
      const statements = A.map(refs, (row) => {
        const selection =
          table === "observation"
            ? `SELECT item_id FROM occurrence WHERE id=${row}.occurrence_id`
            : table === "claim"
              ? `SELECT o.item_id FROM observation s JOIN occurrence o ON o.id=s.occurrence_id WHERE s.account_id=${row}.account_id`
              : `SELECT ${row}.item_id`;
        return `INSERT OR IGNORE INTO dirty ${selection};`;
      });
      return `CREATE TRIGGER dirty_${table}_${event} ${event} ON ${table} BEGIN ${A.join(statements, " ")} END`;
    });
  }),
  "PRAGMA user_version=1",
];

// A promoted carousel member remains evidence for the exact completion.
// The foreign key prevents a receipt from referring to a forgotten file.
/**
 * Add receipts for promoted carousel members and a maintenance view of unavailable content.
 *
 * **Example** (Check the terminal version of migration 2)
 *
 * ```ts
 * import { secondSchema } from "./PartySchema.js"
 * export const advancesVersion = secondSchema.at(-1) === "PRAGMA user_version=2"
 * ```
 *
 * @category migrations
 * @since 0.0.0
 */
export const secondSchema: ReadonlyArray<string> = [
  `CREATE TABLE promoted_member (
    task_id TEXT NOT NULL, created INTEGER NOT NULL, completed INTEGER NOT NULL,
    occurrence_id TEXT NOT NULL REFERENCES occurrence ON DELETE CASCADE,
    PRIMARY KEY(task_id,created,completed,occurrence_id)
  ) STRICT`,
  "CREATE INDEX promoted_file ON promoted_member(occurrence_id)",
  "CREATE INDEX unavailable_file ON occurrence(item_id,saved DESC,id) WHERE available=0",
  // Missing and superseded versions are accessible only from maintenance.
  // A different available copy of the same bytes keeps the item in the gallery.
  `CREATE VIEW unavailable_item AS WITH missing AS (
    SELECT item_id,max(saved) saved FROM occurrence o WHERE available=0
      AND NOT EXISTS(SELECT 1 FROM occurrence v WHERE v.item_id=o.item_id AND v.available=1)
    GROUP BY item_id
  ), affected(party_id,item_id) AS (
    SELECT c.party_id,m.item_id FROM missing m CROSS JOIN occurrence o ON o.item_id=m.item_id
      CROSS JOIN observation s ON s.occurrence_id=o.id AND s.state IN ('supported','attached')
      JOIN claim c ON c.account_id=s.account_id
    UNION SELECT a.party_id,m.item_id FROM missing m CROSS JOIN appearance a ON a.item_id=m.item_id
    UNION SELECT r.party_id,m.item_id FROM missing m CROSS JOIN reference r ON r.item_id=m.item_id
    UNION SELECT e.party_id,m.item_id FROM missing m CROSS JOIN exclusion e ON e.item_id=m.item_id
  )
  SELECT e.party_id,e.item_id,m.saved,i.sha IS NOT NULL verified,i.kind,
    coalesce(a.verdict,'unjudged') verdict,x.item_id IS NOT NULL excluded
  FROM affected e JOIN missing m ON m.item_id=e.item_id JOIN content i ON i.id=e.item_id
    LEFT JOIN appearance a ON a.party_id=e.party_id AND a.item_id=e.item_id
    LEFT JOIN exclusion x ON x.party_id=e.party_id AND x.item_id=e.item_id
  WHERE NOT EXISTS(SELECT 1 FROM ignored WHERE sha=i.sha)`,
  "PRAGMA user_version=2",
];

// Project the resolved accounts separately from the immutable observed locator.
// Two members of one carousel can move to different accounts. A mapped post
// without supported members has no owner while its locator remains ambiguous.
const mappedOwners = (withStanding: boolean) => [
  "DELETE FROM mapped_page WHERE mapped_id IN (SELECT id FROM dirty_map)",
  "DELETE FROM mapped_account WHERE mapped_id IN (SELECT id FROM dirty_map)",
  `INSERT OR IGNORE INTO mapped_account(mapped_id,account_id)
    SELECT m.id,s.account_id FROM dirty_map d CROSS JOIN mapped_post m ON m.id=d.id
    CROSS JOIN observation s ON s.observed_id=m.observed_id AND s.listing=m.listing AND s.post=m.post
    CROSS JOIN occurrence o ON o.id=s.occurrence_id
    WHERE s.state IN ('supported','attached') AND NOT EXISTS(SELECT 1 FROM quarantine WHERE item_id=o.item_id)`,
  `INSERT INTO mapped_account(mapped_id,account_id)
    SELECT m.id,coalesce(a.canonical,a.id) FROM dirty_map d CROSS JOIN mapped_post m ON m.id=d.id
    JOIN account a ON a.id=m.observed_id
    WHERE NOT EXISTS(SELECT 1 FROM mapped_account WHERE mapped_id=m.id)
      AND NOT EXISTS(SELECT 1 FROM account other WHERE other.site=a.site AND other.handle=a.handle
        ${withStanding ? "AND other.standing=a.standing" : ""}
        AND coalesce(other.canonical,other.id)<>coalesce(a.canonical,a.id))`,
];
const pageCoverage = `INSERT INTO mapped_page(party_id,account_id,mapped_id,saved,coverage)
    SELECT party_id,scope_id,id,saved,CASE
      WHEN saved=0 AND offline THEN 'unavailable' WHEN saved=0 THEN 'missing'
      WHEN expected IS NULL THEN 'unknown' WHEN saved<expected THEN 'partial' ELSE 'saved' END
    FROM counts`;
// Migration 3 runs before mapped_member exists, so it keeps the count-only projection it shipped with.
const countedPages = [
  ...mappedOwners(false),
  // The empty account scope combines all of a party's accounts. Count each
  // occurrence once even when a split or two reports give it several sources.
  `WITH counts AS (
    SELECT c.party_id,CASE WHEN scope.all_accounts THEN '' ELSE r.account_id END AS scope_id,
      d.id,m.expected,count(DISTINCT o.id) FILTER(WHERE o.available=1 AND q.item_id IS NULL) saved,
      max(o.available=0 AND q.item_id IS NULL) offline
    FROM dirty_map d CROSS JOIN mapped_post m ON m.id=d.id
      CROSS JOIN mapped_account r ON r.mapped_id=d.id
      CROSS JOIN claim c ON c.account_id=r.account_id
      CROSS JOIN (SELECT 0 all_accounts UNION ALL SELECT 1) scope
      LEFT JOIN observation s INDEXED BY observed_locator ON s.observed_id=m.observed_id
        AND s.listing=m.listing AND s.post=m.post AND s.account_id=r.account_id AND s.state IN ('supported','attached')
      LEFT JOIN occurrence o ON o.id=s.occurrence_id LEFT JOIN quarantine q ON q.item_id=o.item_id
    GROUP BY c.party_id,scope_id,d.id
  )
  ${pageCoverage}`,
  "DELETE FROM dirty_map",
];

// Two listings (e.g. posts and media) can describe the very same post. Collapse
// only identical evidence for display. The underlying locators, receipts and
// health checks keep their own IDs. A split, a different member or a different
// history must give back both rows, even if their counts happen to match.
const refreshRepeats = [
  // A changed listing can stop being the representative of its siblings.
  // Expand only the display work, after coverage has been refreshed.
  `INSERT OR IGNORE INTO dirty_map
    SELECT other.id FROM dirty_map d CROSS JOIN mapped_post m ON m.id=d.id
    CROSS JOIN mapped_post other ON other.post=m.post AND other.observed_id=m.observed_id
    WHERE m.post<>'' AND other.id<>m.id`,
  "DELETE FROM repeated_listing WHERE mapped_id IN (SELECT id FROM dirty_map)",
  `WITH matching AS (
    SELECT m.id,min(m.id) OVER (PARTITION BY m.observed_id,m.post,m.url,m.expected,m.media,m.author,m.published,
      (SELECT json_group_array(json_array(member,listed) ORDER BY member) FROM mapped_member WHERE mapped_id=m.id),
      (SELECT json_group_array(json_array(account_id,occurrence_id,member,task_id,state)
          ORDER BY account_id,occurrence_id,member,task_id,state)
        FROM observation WHERE observed_id=m.observed_id AND listing=m.listing AND post=m.post)
    ) shown FROM dirty_map d CROSS JOIN mapped_post m ON m.id=d.id
    WHERE m.post<>''
      -- Each ambiguous source has its own review and can be attached or dismissed independently.
      AND NOT EXISTS(SELECT 1 FROM observation s WHERE s.observed_id=m.observed_id
        AND s.listing=m.listing AND s.post=m.post AND s.state<>'supported')
      AND EXISTS(SELECT 1 FROM mapped_post other
      WHERE other.post=m.post AND other.observed_id=m.observed_id AND other.id<>m.id)
  ) INSERT INTO repeated_listing(mapped_id,shown_id) SELECT id,shown FROM matching WHERE id<>shown`,
];

// A file whose member key the listing has since dropped no longer stands for a
// current member. A file with no key, or with a key no listing has named, may
// be any member. Files with the same key or the same content count once, as in
// PartyHealth, and a post never has more saved files than its listing names.
/**
 * Refresh only affected mapped posts. A split can distribute members between accounts while leaving unsupported posts unresolved. Files of a withdrawn member do not count toward coverage.
 *
 * **Example** (Apply the mapping statements inside a write transaction)
 *
 * ```ts
 * import { rebuildMapped } from "./PartySchema.js"
 * import * as Effect from "effect/Effect"
 * import type { Store } from "./PartyStore.js"
 * export const refresh = (db: Store) =>
 *   db.write(Effect.forEach(rebuildMapped, statement => db.exec(statement), { discard: true, concurrency: 1 }))
 * ```
 *
 * @category queries
 * @since 0.0.0
 */
export const rebuildMapped = [
  ...mappedOwners(true),
  `WITH held AS (
    SELECT c.party_id,CASE WHEN scope.all_accounts THEN '' ELSE r.account_id END AS scope_id,
      d.id,m.expected,o.id occurrence_id,o.available=1 AND q.item_id IS NULL live,
      o.available=0 AND q.item_id IS NULL AND max(l.listed) IS NOT 0 offline,o.item_id,
      min(CASE WHEN l.listed=1 THEN '0:'||s.member WHEN l.listed=0 THEN NULL
        WHEN s.member<>'' THEN '1:'||s.member ELSE '2:'||o.item_id END) own
    FROM dirty_map d CROSS JOIN mapped_post m ON m.id=d.id
      CROSS JOIN mapped_account r ON r.mapped_id=d.id
      CROSS JOIN claim c ON c.account_id=r.account_id
      CROSS JOIN (SELECT 0 all_accounts UNION ALL SELECT 1) scope
      LEFT JOIN observation s INDEXED BY observed_locator ON s.observed_id=m.observed_id
        AND s.listing=m.listing AND s.post=m.post AND s.account_id=r.account_id AND s.state IN ('supported','attached')
      LEFT JOIN occurrence o ON o.id=s.occurrence_id LEFT JOIN quarantine q ON q.item_id=o.item_id
      LEFT JOIN mapped_member l ON l.mapped_id=d.id AND l.member=s.member
    GROUP BY c.party_id,scope_id,d.id,o.id
  ), files AS (
    SELECT *,min(own) OVER (PARTITION BY party_id,scope_id,id,item_id) best FROM held
  ), counts AS (
    SELECT party_id,scope_id,id,expected,
      min(count(DISTINCT CASE WHEN live THEN CASE WHEN substr(best,1,1)<substr(own,1,1) THEN best ELSE own END END),
        coalesce(nullif(expected,0),9e9)) saved,
      max(offline) offline
    FROM files GROUP BY party_id,scope_id,id
  )
  ${pageCoverage}`,
  ...refreshRepeats,
  "DELETE FROM dirty_map",
];

/**
 * Track staged file versions, quarantine unverified arrivals and project mapped ownership through account corrections.
 *
 * **Example** (Check the terminal version of migration 3)
 *
 * ```ts
 * import { thirdSchema } from "./PartySchema.js"
 * export const advancesVersion = thirdSchema.at(-1) === "PRAGMA user_version=3"
 * ```
 *
 * @category migrations
 * @since 0.0.0
 */
export const thirdSchema: ReadonlyArray<string> = [
  "ALTER TABLE pending_member ADD COLUMN stamp TEXT",
  "CREATE TABLE quarantine(item_id TEXT PRIMARY KEY REFERENCES content ON DELETE CASCADE) STRICT",
  "INSERT INTO quarantine SELECT id FROM content WHERE sha IS NULL AND EXISTS(SELECT 1 FROM ignored)",
  // Include the quarantine lookup key so filtered counts remain index-only.
  "DROP INDEX account_item_counts",
  "CREATE INDEX account_item_counts ON account_item(account_id,party_id,excluded,verified,verdict,kind,item_id)",
  "DROP INDEX gallery_counts",
  "CREATE INDEX gallery_counts ON gallery(party_id,excluded,verified,verdict,kind,item_id)",
  `CREATE TABLE mapped_account(
    mapped_id TEXT NOT NULL REFERENCES mapped_post ON DELETE CASCADE,
    account_id TEXT NOT NULL REFERENCES account ON DELETE CASCADE,
    PRIMARY KEY(mapped_id,account_id)
  ) STRICT`,
  "CREATE INDEX mapped_by_account ON mapped_account(account_id,mapped_id)",
  `CREATE TABLE mapped_page(
    party_id TEXT NOT NULL REFERENCES party,
    account_id TEXT NOT NULL,
    mapped_id TEXT NOT NULL REFERENCES mapped_post ON DELETE CASCADE,
    saved INTEGER NOT NULL, coverage TEXT NOT NULL,
    PRIMARY KEY(party_id,account_id,mapped_id)
  ) STRICT`,
  "CREATE INDEX mapped_dirty ON mapped_page(mapped_id)",
  "CREATE INDEX mapped_incomplete ON mapped_page(party_id,account_id,mapped_id) WHERE coverage<>'saved'",
  "CREATE TABLE dirty_map(id TEXT PRIMARY KEY) STRICT",
  `CREATE TRIGGER map_insert AFTER INSERT ON mapped_post BEGIN
    INSERT OR IGNORE INTO dirty_map VALUES(NEW.id); END`,
  `CREATE TRIGGER map_expected AFTER UPDATE OF expected ON mapped_post WHEN OLD.expected IS NOT NEW.expected BEGIN
    INSERT INTO dirty_map VALUES(NEW.id) ON CONFLICT DO NOTHING; END`,
  `CREATE TRIGGER map_availability AFTER UPDATE OF available,item_id ON occurrence
    WHEN OLD.available<>NEW.available OR OLD.item_id<>NEW.item_id BEGIN
    INSERT OR IGNORE INTO dirty_map SELECT m.id FROM observation s JOIN mapped_post m
      ON m.observed_id=s.observed_id AND m.listing=s.listing AND m.post=s.post
      WHERE s.occurrence_id=NEW.id; END`,
  ...A.flatMap(["INSERT", "DELETE"], (event) => {
    const row = event === "DELETE" ? "OLD" : "NEW";
    return [
      `CREATE TRIGGER map_claim_${event} AFTER ${event} ON claim BEGIN
        INSERT OR IGNORE INTO dirty_map SELECT mapped_id FROM mapped_account WHERE account_id=${row}.account_id; END`,
      `CREATE TRIGGER map_quarantine_${event} AFTER ${event} ON quarantine BEGIN
        INSERT OR IGNORE INTO dirty_map SELECT m.id FROM occurrence o JOIN observation s ON s.occurrence_id=o.id
          JOIN mapped_post m ON m.observed_id=s.observed_id AND m.listing=s.listing AND m.post=s.post
          WHERE o.item_id=${row}.item_id; END`,
    ];
  }),
  ...A.flatMap(["INSERT", "DELETE", "UPDATE"], (event) => {
    // Observed locator, listing and post are immutable. Corrections change
    // only the resolved account and source decision.
    const row = event === "DELETE" ? "OLD" : "NEW";
    const accountEvent = event === "UPDATE" ? "UPDATE OF canonical" : event;
    const sourceEvent = event === "UPDATE" ? "UPDATE OF state,account_id,occurrence_id" : event;
    return [
      `CREATE TRIGGER map_account_${event} AFTER ${accountEvent} ON account BEGIN
        INSERT OR IGNORE INTO dirty_map SELECT m.id FROM account a JOIN mapped_post m ON m.observed_id=a.id
          WHERE a.site=${row}.site AND a.handle=${row}.handle; END`,
      `CREATE TRIGGER map_source_${event} AFTER ${sourceEvent} ON observation BEGIN
        INSERT OR IGNORE INTO dirty_map SELECT id FROM mapped_post
          WHERE observed_id=${row}.observed_id AND listing=${row}.listing AND post=${row}.post; END`,
    ];
  }),
  "INSERT INTO dirty_map SELECT id FROM mapped_post",
  ...countedPages,
  "PRAGMA user_version=3",
];

/**
 * Store the normalized source facts used to rebuild the local social graph.
 * Staging inherits task lifetime. Post metadata survives as long as at least
 * one indexed member remains. A remote account never creates a party.
 *
 * **Example** (Check the terminal version of migration 4)
 * ```ts
 * import { fourthSchema } from "./PartySchema.js"
 * export const advancesVersion = fourthSchema.at(-1) === "PRAGMA user_version=4"
 * ```
 * @category migrations
 * @since 0.0.0
 */
export const fourthSchema: ReadonlyArray<string> = [
  `CREATE TABLE pending_social (
    task_id TEXT NOT NULL, path TEXT NOT NULL, metadata TEXT NOT NULL CHECK(json_valid(metadata)),
    PRIMARY KEY(task_id,path), FOREIGN KEY(task_id,path) REFERENCES pending_member(task_id,path) ON DELETE CASCADE
  ) STRICT`,
  `CREATE TABLE social_run (
    id TEXT PRIMARY KEY, request_id TEXT NOT NULL, account_id TEXT REFERENCES account ON DELETE SET NULL,
    site TEXT NOT NULL, handle TEXT NOT NULL, url TEXT NOT NULL, listing TEXT NOT NULL, tool TEXT NOT NULL,
    version TEXT NOT NULL, started INTEGER NOT NULL, finished INTEGER, count INTEGER NOT NULL DEFAULT 0,
    status TEXT NOT NULL CHECK(status IN ('queued','running','observed','partial','unavailable','cancelled')),
    reason TEXT, UNIQUE(request_id,listing)
  ) STRICT`,
  "CREATE INDEX social_run_history ON social_run(account_id,started DESC,id DESC)",
  "CREATE INDEX social_run_active ON social_run(status,started) WHERE status IN ('queued','running')",
  `CREATE TABLE social_actor (
    id TEXT PRIMARY KEY, site TEXT NOT NULL, locator TEXT NOT NULL, handle TEXT COLLATE NOCASE, native TEXT,
    account_id TEXT REFERENCES account ON DELETE SET NULL, UNIQUE(site,locator),
    CHECK(handle IS NOT NULL OR native IS NOT NULL)
  ) STRICT`,
  "CREATE INDEX social_actor_binding ON social_actor(account_id,native)",
  "CREATE INDEX social_actor_name ON social_actor(site,handle)",
  `CREATE TABLE social_post (
    id TEXT PRIMARY KEY, site TEXT NOT NULL, post TEXT NOT NULL, native TEXT, page TEXT NOT NULL,
    author_id TEXT REFERENCES social_actor, caption TEXT NOT NULL, hashtags TEXT NOT NULL CHECK(json_valid(hashtags)),
    published INTEGER, expected INTEGER, comment_count INTEGER, UNIQUE(site,post)
  ) STRICT`,
  "CREATE INDEX social_author ON social_post(author_id)",
  `CREATE TABLE social_member (
    id TEXT PRIMARY KEY, post_id TEXT NOT NULL REFERENCES social_post ON DELETE CASCADE,
    occurrence_id TEXT NOT NULL REFERENCES occurrence ON DELETE CASCADE, member TEXT NOT NULL, ordinal INTEGER,
    embedding TEXT NOT NULL, UNIQUE(occurrence_id,post_id,member)
  ) STRICT`,
  "CREATE INDEX social_post_files ON social_member(post_id,member)",
  `CREATE TABLE social_source (
    run_id TEXT NOT NULL REFERENCES social_run ON DELETE CASCADE,
    member_id TEXT NOT NULL REFERENCES social_member ON DELETE CASCADE, observed INTEGER NOT NULL,
    PRIMARY KEY(run_id,member_id)
  ) STRICT`,
  "CREATE INDEX social_source_member ON social_source(member_id,run_id)",
  `CREATE TABLE social_tag (
    id TEXT PRIMARY KEY, post_id TEXT NOT NULL REFERENCES social_post ON DELETE CASCADE,
    member_id TEXT REFERENCES social_member ON DELETE CASCADE, actor_id TEXT NOT NULL REFERENCES social_actor,
    run_id TEXT NOT NULL REFERENCES social_run, observed INTEGER NOT NULL,
    scope TEXT NOT NULL CHECK(scope IN ('file','post','listing','coauthor')), superseded INTEGER NOT NULL DEFAULT 0,
    CHECK((scope='file')=(member_id IS NOT NULL))
  ) STRICT`,
  "CREATE UNIQUE INDEX social_tag_evidence ON social_tag(post_id,actor_id,scope,ifnull(member_id,''),run_id)",
  "CREATE INDEX social_tag_member ON social_tag(member_id)",
  "CREATE INDEX social_tag_actor ON social_tag(actor_id,post_id)",
  `CREATE TABLE social_comment (
    id TEXT PRIMARY KEY, post_id TEXT NOT NULL REFERENCES social_post ON DELETE CASCADE,
    native TEXT NOT NULL, parent TEXT, text TEXT NOT NULL, author_id TEXT REFERENCES social_actor,
    published INTEGER, run_id TEXT NOT NULL REFERENCES social_run, observed INTEGER NOT NULL, UNIQUE(post_id,native)
  ) STRICT`,
  "CREATE INDEX social_comment_author ON social_comment(author_id)",
  `CREATE TABLE social_comment_state (
    post_id TEXT NOT NULL REFERENCES social_post ON DELETE CASCADE, run_id TEXT NOT NULL REFERENCES social_run,
    status TEXT NOT NULL, reason TEXT, count INTEGER NOT NULL, PRIMARY KEY(post_id,run_id)
  ) STRICT`,
  `CREATE TABLE social_follow (
    id TEXT PRIMARY KEY, run_id TEXT NOT NULL REFERENCES social_run, actor_id TEXT NOT NULL REFERENCES social_actor,
    observed INTEGER NOT NULL, UNIQUE(run_id,actor_id)
  ) STRICT`,
  "CREATE INDEX social_follow_actor ON social_follow(actor_id)",
  `CREATE TABLE social_assertion (
    id TEXT PRIMARY KEY, subject_id TEXT NOT NULL REFERENCES party, object_id TEXT NOT NULL REFERENCES party,
    predicate TEXT NOT NULL CHECK(predicate IN ('motherOf','friendOf')), observed INTEGER NOT NULL,
    UNIQUE(subject_id,predicate,object_id), CHECK(subject_id<>object_id)
  ) STRICT`,
  `CREATE TRIGGER social_last_member AFTER DELETE ON social_member BEGIN
    DELETE FROM social_post WHERE id=OLD.post_id AND NOT EXISTS(SELECT 1 FROM social_member WHERE post_id=OLD.post_id);
  END`,
  ...graphSchema,
  "PRAGMA user_version=4",
];

/**
 * Retain an incomplete-report marker for a live task and refresh the graph's
 * tag precedence. No path, handle or member data is stored in the marker.
 *
 * **Example** (Check the terminal version of migration 5)
 *
 * ```ts
 * import { fifthSchema } from "./PartySchema.js"
 * export const advancesVersion = fifthSchema.at(-1) === "PRAGMA user_version=5"
 * ```
 * @category migrations
 * @since 0.0.0
 */
export const fifthSchema: ReadonlyArray<string> = [
  `CREATE TABLE pending_gap (
    task_id TEXT PRIMARY KEY, created INTEGER NOT NULL, completed INTEGER NOT NULL
  ) STRICT`,
  "DROP VIEW IF EXISTS party_graph",
  ...graphSchema,
  "PRAGMA user_version=5",
];

const publisher = (withStanding: boolean) => `INSERT OR IGNORE INTO observation(
    id,occurrence_id,observed_id,account_id,listing,post,member,task_id,reason,state)
  SELECT lower(hex(randomblob(16))),m.occurrence_id,a.id,coalesce(a.canonical,a.id),'posts',p.post,m.member,
    'publisher:'||p.id,'collection-publisher','supported'
  FROM social_post p JOIN social_member m ON m.post_id=p.id
    JOIN social_actor u ON u.id=p.author_id JOIN account a ON a.id=u.account_id AND a.site=p.site
  WHERE EXISTS (SELECT 1 FROM social_source s JOIN social_run r ON r.id=s.run_id
    WHERE s.member_id=m.id AND r.listing='tagged')
    ${withStanding ? "AND a.standing='live'" : ""}
    AND NOT EXISTS (SELECT 1 FROM account other WHERE other.site=a.site AND other.handle=a.handle
      ${withStanding ? "AND other.standing='live'" : ""}
      AND coalesce(other.canonical,other.id)<>coalesce(a.canonical,a.id))`;

/**
 * A publisher belongs to the post. Apply its known account to members acquired
 * through Tagged even if a particular member had no author field. An existing
 * correction or dismissal retains its original observation key.
 *
 * **Example** (Project one post after recording a member)
 *
 * ```ts
 * import { projectPublisher } from "./PartySchema.js"
 * import type { Store } from "./PartyStore.js"
 * export const update = (db: Store) => db.exec(projectPublisher + " AND p.id=?", "post-42")
 * ```
 * @category queries
 * @since 0.0.0
 */
export const projectPublisher = publisher(true);

/**
 * Backfill missing publisher observations without changing file-specific tags.
 *
 * **Example** (Check the terminal version of migration 6)
 *
 * ```ts
 * import { sixthSchema } from "./PartySchema.js"
 * export const advancesVersion = sixthSchema.at(-1) === "PRAGMA user_version=6"
 * ```
 * @category migrations
 * @since 0.0.0
 */
export const sixthSchema: ReadonlyArray<string> = [publisher(false), "PRAGMA user_version=6"];

/**
 * Store normalized profile pictures with the party so they travel with backups.
 *
 * **Example** (Confirm the portrait migration advances the version)
 *
 * ```ts
 * import { seventhSchema } from "./PartySchema.js"
 * export const advancesVersion = seventhSchema.at(-1) === "PRAGMA user_version=7"
 * ```
 *
 * @category migrations
 * @since 0.0.0
 */
export const seventhSchema: ReadonlyArray<string> = [
  `CREATE TABLE party_portrait (
    party_id TEXT PRIMARY KEY REFERENCES party(id) ON DELETE CASCADE,
    picture TEXT NOT NULL
  ) STRICT`,
  "PRAGMA user_version=7",
];

/**
 * Record which member keys a listing names for a mapped post. A key the listing later drops stays as a withdrawn row, so its saved file stops counting toward coverage.
 *
 * **Example** (Check the terminal version of migration 8)
 *
 * ```ts
 * import { eighthSchema } from "./PartySchema.js"
 * export const advancesVersion = eighthSchema.at(-1) === "PRAGMA user_version=8"
 * ```
 *
 * @category migrations
 * @since 0.0.0
 */
export const eighthSchema: ReadonlyArray<string> = [
  `CREATE TABLE mapped_member(
    mapped_id TEXT NOT NULL REFERENCES mapped_post ON DELETE CASCADE,
    member TEXT NOT NULL, listed INTEGER NOT NULL CHECK(listed IN (0,1)),
    PRIMARY KEY(mapped_id,member)
  ) STRICT, WITHOUT ROWID`,
  // An upsert overrides OR IGNORE inside its triggers, so name the conflict rule.
  `CREATE TRIGGER map_member_INSERT AFTER INSERT ON mapped_member BEGIN
    INSERT INTO dirty_map VALUES(NEW.mapped_id) ON CONFLICT DO NOTHING; END`,
  `CREATE TRIGGER map_member_UPDATE AFTER UPDATE OF listed ON mapped_member WHEN OLD.listed<>NEW.listed BEGIN
    INSERT INTO dirty_map VALUES(NEW.mapped_id) ON CONFLICT DO NOTHING; END`,
  "PRAGMA user_version=8",
];

/**
 * Persist the local scan cursor and only those probe outcomes that availability cannot express.
 *
 * **Example** (Check the terminal version of migration 9)
 *
 * ```ts
 * import { ninthSchema } from "./PartySchema.js"
 * export const advancesVersion = ninthSchema.at(-1) === "PRAGMA user_version=9"
 * ```
 *
 * @category migrations
 * @since 0.0.0
 */
export const ninthSchema: ReadonlyArray<string> = [
  `CREATE TABLE health_probe(
    occurrence_id TEXT PRIMARY KEY REFERENCES occurrence(id) ON DELETE CASCADE,
    state TEXT NOT NULL CHECK(state IN ('unavailable','changed'))
  ) STRICT`,
  `CREATE TABLE health_scan(
    singleton INTEGER PRIMARY KEY CHECK(singleton=1), scope TEXT NOT NULL CHECK(json_valid(scope)),
    phase TEXT NOT NULL CHECK(phase IN ('running','paused','complete','failed')),
    checked INTEGER NOT NULL, total INTEGER NOT NULL, updated INTEGER NOT NULL, cursor TEXT NOT NULL
  ) STRICT`,
  `CREATE TRIGGER health_forget AFTER DELETE ON content BEGIN
    DELETE FROM health_scan WHERE json_extract(scope,'$.itemId')=OLD.id;
  END`,
  "PRAGMA user_version=9",
];

/**
 * Project a supported origin even when another copy is the only available file.
 *
 * **Example** (Repopulate affected account rows after removing their previous projection)
 *
 * ```ts
 * import { rebuildAccounts } from "./PartySchema.js"
 * import type { Store } from "./PartyStore.js"
 * export const project = (db: Store) => db.exec(rebuildAccounts)
 * ```
 *
 * @category queries
 * @since 0.0.0
 */
export const rebuildAccounts = `WITH origins(account_id,item_id) AS (
    SELECT DISTINCT s.account_id,d.item_id FROM dirty d
    CROSS JOIN occurrence o ON o.item_id=d.item_id
    CROSS JOIN observation s ON s.occurrence_id=o.id AND s.state IN ('supported','attached')
  )
  INSERT INTO account_item(account_id,item_id,party_id,saved,verified,kind,verdict,excluded)
  SELECT e.account_id,e.item_id,c.party_id,
    (SELECT max(saved) FROM occurrence WHERE item_id=e.item_id AND available=1),
    i.sha IS NOT NULL,i.kind,coalesce(a.verdict,'unjudged'),x.item_id IS NOT NULL
  FROM origins e JOIN content i ON i.id=e.item_id
  LEFT JOIN claim c ON c.account_id=e.account_id
  LEFT JOIN appearance a ON a.party_id=c.party_id AND a.item_id=e.item_id
  LEFT JOIN exclusion x ON x.party_id=c.party_id AND x.item_id=e.item_id
  WHERE EXISTS(SELECT 1 FROM occurrence WHERE item_id=e.item_id AND available=1)
    AND NOT EXISTS(SELECT 1 FROM ignored WHERE sha=i.sha)`;

/**
 * Build party membership from supported sources, manual links, positive appearances and locally excluded items. Only available content is eligible.
 *
 * **Example** (Repopulate affected gallery rows after updating account membership)
 *
 * ```ts
 * import { rebuildDirty } from "./PartySchema.js"
 * import type { Store } from "./PartyStore.js"
 * export const project = (db: Store) => db.exec(rebuildDirty)
 * ```
 *
 * @category queries
 * @since 0.0.0
 */
export const rebuildDirty = `WITH eligible(party_id,item_id) AS (
    SELECT c.party_id,d.item_id FROM dirty d
    CROSS JOIN account_item c ON c.item_id=d.item_id AND c.party_id IS NOT NULL
    UNION
    SELECT a.party_id,d.item_id FROM dirty d CROSS JOIN appearance a
      ON a.item_id=d.item_id AND a.verdict='appears'
    UNION
    SELECT l.party_id,d.item_id FROM dirty d CROSS JOIN party_item l ON l.item_id=d.item_id
    UNION
    SELECT e.party_id,d.item_id FROM dirty d CROSS JOIN exclusion e ON e.item_id=d.item_id
  )
  INSERT INTO gallery(party_id,item_id,saved,verified,kind,verdict,excluded)
  SELECT e.party_id,e.item_id,
    (SELECT max(saved) FROM occurrence WHERE item_id=e.item_id AND available=1),
    i.sha IS NOT NULL,i.kind,coalesce(a.verdict,'unjudged'),x.item_id IS NOT NULL
  FROM eligible e JOIN content i ON i.id=e.item_id
  LEFT JOIN appearance a ON a.party_id=e.party_id AND a.item_id=e.item_id
  LEFT JOIN exclusion x ON x.party_id=e.party_id AND x.item_id=e.item_id
  WHERE EXISTS(SELECT 1 FROM occurrence WHERE item_id=e.item_id AND available=1)
    AND NOT EXISTS(SELECT 1 FROM ignored WHERE sha=i.sha)`;

/**
 * Preserve media evidence from listings and add durable download batches.
 *
 * **Example** (Check the terminal version of migration 10)
 * ```ts
 * import { tenthSchema } from "./PartySchema.js"
 * export const advancesVersion = tenthSchema.at(-1) === "PRAGMA user_version=10"
 * ```
 * @category migrations
 * @since 0.0.0
 */
export const tenthSchema: ReadonlyArray<string> = [
  "ALTER TABLE mapped_post ADD COLUMN media TEXT CHECK(media IN ('image','video','mixed','unknown'))",
  ...downloadSchema,
  "PRAGMA user_version=10",
];

/**
 * Rebuild the graph view, which `CREATE VIEW IF NOT EXISTS` never replaces, so
 * stores created before the LinkedIn and YouTube hosts export their pages.
 *
 * **Example** (Check the terminal version of migration 11)
 * ```ts
 * import { eleventhSchema } from "./PartySchema.js"
 * export const advancesVersion = eleventhSchema.at(-1) === "PRAGMA user_version=11"
 * ```
 * @category migrations
 * @since 0.0.0
 */
export const eleventhSchema: ReadonlyArray<string> = [
  "DROP VIEW IF EXISTS party_graph",
  ...graphSchema,
  "PRAGMA user_version=11",
];

/**
 * Keep each account's own profile picture, plus the parties whose owner removed their picture. A party without a
 * chosen portrait shows the picture of its first linked account that has one.
 *
 * **Example** (Check the terminal version of migration 12)
 * ```ts
 * import { twelfthSchema } from "./PartySchema.js"
 * export const advancesVersion = twelfthSchema.at(-1) === "PRAGMA user_version=12"
 * ```
 * @category migrations
 * @since 0.0.0
 */
export const twelfthSchema: ReadonlyArray<string> = [
  `CREATE TABLE account_picture (
    account_id TEXT PRIMARY KEY REFERENCES account(id) ON DELETE CASCADE,
    picture TEXT NOT NULL
  ) STRICT`,
  `CREATE TABLE party_portrait_removed (
    party_id TEXT PRIMARY KEY REFERENCES party(id) ON DELETE CASCADE
  ) STRICT`,
  "PRAGMA user_version=12",
];

/**
 * Keep media that the user linked to a party by hand. `party_link` remembers a chosen download until its files are
 * known, and `party_item` keeps the resulting files after the download leaves the history. A link is neither a source
 * nor an appearance answer.
 *
 * **Example** (Check the terminal version of migration 13)
 * ```ts
 * import { thirteenthSchema } from "./PartySchema.js"
 * export const advancesVersion = thirteenthSchema.at(-1) === "PRAGMA user_version=13"
 * ```
 * @category migrations
 * @since 0.0.0
 */
export const thirteenthSchema: ReadonlyArray<string> = [
  // A retry reuses the task ID, so `completed` names the completion whose files were linked.
  `CREATE TABLE party_link (
    party_id TEXT NOT NULL REFERENCES party ON DELETE CASCADE, task_id TEXT NOT NULL,
    created INTEGER NOT NULL, completed INTEGER, PRIMARY KEY(party_id,task_id)
  ) STRICT`,
  "CREATE INDEX party_link_task ON party_link(task_id,party_id)",
  "CREATE INDEX party_link_waiting ON party_link(task_id) WHERE completed IS NULL",
  // Downloads with the same bytes share an item. Each keeps its own row, so removing one link leaves the other.
  `CREATE TABLE party_item (
    party_id TEXT NOT NULL REFERENCES party ON DELETE CASCADE,
    item_id TEXT NOT NULL REFERENCES content ON DELETE CASCADE,
    task_id TEXT NOT NULL, PRIMARY KEY(party_id,item_id,task_id)
  ) STRICT`,
  "CREATE INDEX party_item_content ON party_item(item_id,party_id)",
  "CREATE INDEX party_item_task ON party_item(task_id,party_id)",
  `CREATE TRIGGER dirty_party_item_INSERT INSERT ON party_item BEGIN
    INSERT OR IGNORE INTO dirty VALUES(NEW.item_id); END`,
  `CREATE TRIGGER dirty_party_item_DELETE DELETE ON party_item BEGIN
    INSERT OR IGNORE INTO dirty VALUES(OLD.item_id); END`,
  "DROP VIEW unavailable_item",
  `CREATE VIEW unavailable_item AS WITH missing AS (
    SELECT item_id,max(saved) saved FROM occurrence o WHERE available=0
      AND NOT EXISTS(SELECT 1 FROM occurrence v WHERE v.item_id=o.item_id AND v.available=1)
    GROUP BY item_id
  ), affected(party_id,item_id) AS (
    SELECT c.party_id,m.item_id FROM missing m CROSS JOIN occurrence o ON o.item_id=m.item_id
      CROSS JOIN observation s ON s.occurrence_id=o.id AND s.state IN ('supported','attached')
      JOIN claim c ON c.account_id=s.account_id
    UNION SELECT a.party_id,m.item_id FROM missing m CROSS JOIN appearance a ON a.item_id=m.item_id
    UNION SELECT r.party_id,m.item_id FROM missing m CROSS JOIN reference r ON r.item_id=m.item_id
    UNION SELECT e.party_id,m.item_id FROM missing m CROSS JOIN exclusion e ON e.item_id=m.item_id
    UNION SELECT l.party_id,m.item_id FROM missing m CROSS JOIN party_item l ON l.item_id=m.item_id
  )
  SELECT e.party_id,e.item_id,m.saved,i.sha IS NOT NULL verified,i.kind,
    coalesce(a.verdict,'unjudged') verdict,x.item_id IS NOT NULL excluded
  FROM affected e JOIN missing m ON m.item_id=e.item_id JOIN content i ON i.id=e.item_id
    LEFT JOIN appearance a ON a.party_id=e.party_id AND a.item_id=e.item_id
    LEFT JOIN exclusion x ON x.party_id=e.party_id AND x.item_id=e.item_id
  WHERE NOT EXISTS(SELECT 1 FROM ignored WHERE sha=i.sha)`,
  "PRAGMA user_version=13",
];

/**
 * Replace the stored graph view to admit canonical VK pages.
 *
 * **Example** (Check the terminal version of migration 14)
 * ```ts
 * import { fourteenthSchema } from "./PartySchema.js"
 * export const advancesVersion = fourteenthSchema.at(-1) === "PRAGMA user_version=14"
 * ```
 * @category migrations
 * @since 0.0.0
 */
export const fourteenthSchema: ReadonlyArray<string> = [
  "DROP VIEW IF EXISTS party_graph",
  ...graphSchema,
  "PRAGMA user_version=14",
];

/**
 * Keep historical names separate from accounts eligible for collection.
 *
 * **Example** (Check the terminal version of migration 15)
 * ```ts
 * import { fifteenthSchema } from "./PartySchema.js"
 * export const advancesVersion = fifteenthSchema.at(-1) === "PRAGMA user_version=15"
 * ```
 * @category migrations
 * @since 0.0.0
 */
export const fifteenthSchema: ReadonlyArray<string> = [
  "DROP VIEW IF EXISTS party_graph",
  "ALTER TABLE account ADD COLUMN standing TEXT NOT NULL DEFAULT 'live' CHECK(standing IN ('live','historical'))",
  ...graphSchema,
  "PRAGMA user_version=15",
];

/**
 * Keep every cause of incomplete evidence with the account it belongs to, and count the saved records that name no
 * account. A complete scan replaces both. `unreadable` separates a report whose details could not be read from one
 * that left files out. Reports kept by earlier versions do not say which of the two applies. `forgotten_file` counts
 * the ignored files of each download, so that one of them is not missed once it also leaves the disk. It names no path.
 *
 * **Example** (Check the terminal version of migration 16)
 * ```ts
 * import { sixteenthSchema } from "./PartySchema.js"
 * export const advancesVersion = sixteenthSchema.at(-1) === "PRAGMA user_version=16"
 * ```
 * @category migrations
 * @since 0.0.0
 */
export const sixteenthSchema: ReadonlyArray<string> = [
  `CREATE TABLE account_gap (
    account_id TEXT NOT NULL REFERENCES account ON DELETE CASCADE,
    cause TEXT NOT NULL CHECK(cause IN ('map','files')), listing TEXT NOT NULL, reference TEXT NOT NULL,
    PRIMARY KEY(account_id,cause,listing,reference)
  ) STRICT`,
  `CREATE TABLE forgotten_file (
    task_id TEXT NOT NULL, sha TEXT NOT NULL REFERENCES ignored ON DELETE CASCADE,
    files INTEGER NOT NULL, PRIMARY KEY(task_id,sha)
  ) STRICT`,
  "CREATE INDEX forgotten_content ON forgotten_file(sha)",
  // Lets a count for one party skip the files on disk without reading each of their rows.
  "CREATE INDEX occurrence_gone ON occurrence(id,item_id) WHERE available=0",
  "ALTER TABLE library ADD COLUMN unattributed INTEGER NOT NULL DEFAULT 0",
  "ALTER TABLE pending_gap ADD COLUMN unreadable INTEGER NOT NULL DEFAULT 1",
  // Post details that could not be written into a saved file leave nothing missing in the library.
  `DELETE FROM pending_gap WHERE EXISTS(SELECT 1 FROM promoted_member k JOIN social_member m USING(occurrence_id)
    WHERE k.task_id=pending_gap.task_id AND m.embedding='failed')`,
  "PRAGMA user_version=16",
];

/**
 * Let an appearance answer be replaced. An upsert overrides `OR IGNORE` inside its triggers, so the second mark for the
 * same item failed the whole change. The trigger now marks each item once and names the conflict rule itself. No other
 * trigger that marks items runs from the update of an upsert. Posts with several saved files are counted again, because
 * earlier versions counted each copy of a file. A former account that gets its name back also keeps note of the account
 * and the posts it took over, so that undo returns them.
 *
 * **Example** (Check the terminal version of migration 17)
 * ```ts
 * import { seventeenthSchema } from "./PartySchema.js"
 * export const advancesVersion = seventeenthSchema.at(-1) === "PRAGMA user_version=17"
 * ```
 * @category migrations
 * @since 0.0.0
 */
export const seventeenthSchema: ReadonlyArray<string> = [
  "DROP TRIGGER dirty_appearance_UPDATE",
  `CREATE TRIGGER dirty_appearance_UPDATE UPDATE ON appearance BEGIN
    INSERT INTO dirty SELECT OLD.item_id UNION SELECT NEW.item_id ON CONFLICT DO NOTHING; END`,
  "INSERT OR IGNORE INTO dirty_map SELECT mapped_id FROM mapped_page WHERE saved>1",
  `CREATE TABLE correction_name (
    correction_id TEXT NOT NULL REFERENCES correction ON DELETE CASCADE,
    account_id TEXT NOT NULL REFERENCES account, version INTEGER NOT NULL,
    PRIMARY KEY(correction_id,account_id)
  ) STRICT`,
  `CREATE TABLE correction_post (
    correction_id TEXT NOT NULL REFERENCES correction ON DELETE CASCADE,
    mapped_id TEXT NOT NULL REFERENCES mapped_post ON DELETE CASCADE,
    before_id TEXT NOT NULL REFERENCES account, PRIMARY KEY(correction_id,mapped_id)
  ) STRICT`,
  "PRAGMA user_version=17",
];

/**
 * Local recognition records have their own lifecycle. Forget cascades even while disabled.
 *
 * **Example** (Check the face index migration version)
 *
 * ```ts
 * import { eighteenthSchema } from "./PartySchema.js"
 * export const advancesVersion = eighteenthSchema.at(-1) === "PRAGMA user_version=18"
 * ```
 *
 * @category migrations
 * @since 0.0.0
 */
export const eighteenthSchema: ReadonlyArray<string> = [
  `CREATE TABLE face_settings (
    singleton INTEGER PRIMARY KEY CHECK(singleton=1), enabled INTEGER NOT NULL DEFAULT 0,
    paused INTEGER NOT NULL DEFAULT 0, since INTEGER, revision INTEGER NOT NULL DEFAULT 0
  ) STRICT`,
  "INSERT INTO face_settings(singleton) VALUES(1)",
  `CREATE TABLE face_job (
    item_id TEXT PRIMARY KEY REFERENCES content ON DELETE CASCADE,
    state TEXT NOT NULL CHECK(state IN ('pending','complete','failed')), deep INTEGER NOT NULL DEFAULT 0,
    ticket TEXT NOT NULL
  ) STRICT`,
  "CREATE INDEX face_pending ON face_job(state,deep)",
  `CREATE TABLE face_sample (
    id TEXT PRIMARY KEY, item_id TEXT NOT NULL REFERENCES face_job ON DELETE CASCADE,
    seconds REAL NOT NULL, box TEXT NOT NULL, score REAL NOT NULL, crop TEXT NOT NULL, vector TEXT NOT NULL,
    cluster TEXT NOT NULL, staging TEXT, party_id TEXT REFERENCES party ON DELETE SET NULL,
    approved INTEGER NOT NULL DEFAULT 0, dismissed INTEGER NOT NULL DEFAULT 0,
    UNIQUE(item_id,seconds,box)
  ) STRICT`,
  "CREATE INDEX face_staging ON face_sample(staging) WHERE staging IS NOT NULL",
  "CREATE INDEX face_cluster ON face_sample(cluster)",
  "CREATE INDEX face_party ON face_sample(party_id,approved)",
  `CREATE TABLE face_suggestion (
    face_id TEXT NOT NULL REFERENCES face_sample ON DELETE CASCADE,
    source_id TEXT NOT NULL REFERENCES face_sample ON DELETE CASCADE,
    party_id TEXT NOT NULL REFERENCES party ON DELETE CASCADE,
    similarity REAL NOT NULL, PRIMARY KEY(face_id,source_id)
  ) STRICT`,
  "CREATE INDEX face_suggestion_party ON face_suggestion(party_id,face_id)",
  "CREATE INDEX face_suggestion_source ON face_suggestion(source_id)",
  `CREATE TABLE face_support (
    face_id TEXT PRIMARY KEY REFERENCES face_sample ON DELETE CASCADE,
    party_id TEXT NOT NULL REFERENCES party ON DELETE CASCADE,
    answer_version INTEGER NOT NULL
  ) STRICT`,
  "PRAGMA user_version=18",
];

/**
 * Remember rejected identities independently so a face remains available to other parties.
 *
 * **Example** (Check the rejection migration version)
 *
 * ```ts
 * import { nineteenthSchema } from "./PartySchema.js"
 * export const advancesVersion = nineteenthSchema.at(-1) === "PRAGMA user_version=19"
 * ```
 *
 * @category migrations
 * @since 0.0.0
 */
export const nineteenthSchema: ReadonlyArray<string> = [
  `CREATE TABLE face_rejection (
    face_id TEXT NOT NULL REFERENCES face_sample ON DELETE CASCADE,
    party_id TEXT NOT NULL REFERENCES party ON DELETE CASCADE,
    PRIMARY KEY(face_id,party_id)
  ) STRICT`,
  "PRAGMA user_version=19",
];

/**
 * Keep web pages with a party and list them in its graph. The key makes a page unique within one party, so other parties
 * may save it too.
 *
 * **Example** (Check the website migration version)
 *
 * ```ts
 * import { twentiethSchema } from "./PartySchema.js"
 * export const advancesVersion = twentiethSchema.at(-1) === "PRAGMA user_version=20"
 * ```
 *
 * @category migrations
 * @since 0.0.0
 */
export const twentiethSchema: ReadonlyArray<string> = [
  `CREATE TABLE party_website (
    id TEXT PRIMARY KEY, party_id TEXT NOT NULL REFERENCES party ON DELETE CASCADE,
    url TEXT NOT NULL, key TEXT NOT NULL, label TEXT, UNIQUE(party_id,key)
  ) STRICT`,
  "DROP VIEW IF EXISTS party_graph",
  ...graphSchema,
  "PRAGMA user_version=20",
];

/**
 * Remember detections set aside in review, apart from identity decisions, so restoring one brings back its old state.
 *
 * **Example** (Check the ignored detection migration version)
 *
 * ```ts
 * import { twentyFirstSchema } from "./PartySchema.js"
 * export const advancesVersion = twentyFirstSchema.at(-1) === "PRAGMA user_version=21"
 * ```
 *
 * @category migrations
 * @since 0.0.0
 */
export const twentyFirstSchema: ReadonlyArray<string> = [
  "CREATE TABLE face_ignore(face_id TEXT PRIMARY KEY REFERENCES face_sample ON DELETE CASCADE) STRICT",
  "PRAGMA user_version=21",
];

/**
 * Preserve evidence independently of file scan previews. Evidence rows never imply a claim.
 *
 * **Example** (Check the review migration version)
 * ```ts
 * import { twentySecondSchema } from "./PartySchema.js"
 * export const advancesVersion = twentySecondSchema.at(-1) === "PRAGMA user_version=22"
 * ```
 *
 * @category migrations
 * @since 0.0.0
 */
export const twentySecondSchema: ReadonlyArray<string> = [
  `CREATE TABLE connection_origin (
    singleton INTEGER PRIMARY KEY CHECK(singleton=1), library TEXT UNIQUE NOT NULL
  ) STRICT`,
  "INSERT INTO connection_origin VALUES(1,lower(hex(randomblob(16))))",
  // A saved selection contains no bearer credentials. A restart or restore ends all live sessions.
  `CREATE TABLE friend_selection (
    client INTEGER PRIMARY KEY AUTOINCREMENT, id TEXT UNIQUE NOT NULL, party_id TEXT NOT NULL REFERENCES party ON DELETE CASCADE,
    name TEXT NOT NULL CHECK(length(trim(name)) BETWEEN 1 AND 80), version INTEGER NOT NULL,
    records TEXT NOT NULL CHECK(json_valid(records)), UNIQUE(party_id,name COLLATE NOCASE)
  ) STRICT`,
  `CREATE TABLE discovery_run (
    id TEXT PRIMARY KEY, party_id TEXT NOT NULL REFERENCES party ON DELETE CASCADE,
    request_id TEXT NOT NULL, actor INTEGER NOT NULL, fingerprint TEXT NOT NULL,
    started INTEGER NOT NULL, finished INTEGER, source TEXT NOT NULL, parser TEXT NOT NULL,
    status TEXT NOT NULL, checkpoint INTEGER NOT NULL DEFAULT 0, detail TEXT NOT NULL DEFAULT '',
    withdrawn INTEGER, revision INTEGER NOT NULL, UNIQUE(party_id,actor,request_id)
  ) STRICT`,
  "CREATE INDEX discovery_party ON discovery_run(party_id,started DESC,id DESC)",
  `CREATE TABLE discovery_coverage (
    run_id TEXT NOT NULL REFERENCES discovery_run ON DELETE CASCADE,
    site TEXT NOT NULL, status TEXT NOT NULL, requests INTEGER NOT NULL, bytes INTEGER NOT NULL,
    observed INTEGER NOT NULL, results INTEGER NOT NULL, PRIMARY KEY(run_id,site)
  ) STRICT`,
  `CREATE TABLE review_candidate (
    id TEXT PRIMARY KEY, party_id TEXT NOT NULL REFERENCES party ON DELETE CASCADE,
    locator TEXT NOT NULL, site TEXT NOT NULL, handle TEXT NOT NULL, evidence_id TEXT NOT NULL,
    version INTEGER NOT NULL DEFAULT 1, state TEXT NOT NULL DEFAULT 'pending'
      CHECK(state IN ('pending','deferred','accepted','rejected','withdrawn')),
    linked_id TEXT, namespace TEXT, native TEXT, previous_native TEXT, updated INTEGER NOT NULL,
    joined_id TEXT REFERENCES review_candidate ON DELETE SET NULL CHECK(joined_id IS NULL OR joined_id<>id),
    UNIQUE(party_id,locator)
  ) STRICT`,
  "CREATE INDEX review_by_party ON review_candidate(party_id,state,updated DESC,id)",
  "CREATE INDEX review_by_account ON review_candidate(linked_id,party_id)",
  "CREATE INDEX review_by_locator ON review_candidate(locator)",
  "CREATE INDEX review_group ON review_candidate(coalesce(joined_id,id))",
  `CREATE TABLE discovery_evidence (
    id TEXT PRIMARY KEY, run_id TEXT NOT NULL REFERENCES discovery_run ON DELETE CASCADE,
    position INTEGER NOT NULL, candidate_id TEXT REFERENCES review_candidate ON DELETE CASCADE,
    duplicate_of INTEGER, origin TEXT NOT NULL, fingerprint TEXT, data TEXT NOT NULL CHECK(json_valid(data)),
    UNIQUE(run_id,position)
  ) STRICT`,
  "CREATE INDEX evidence_support ON discovery_evidence(candidate_id,origin,run_id)",
  "CREATE INDEX evidence_import ON discovery_evidence(fingerprint) WHERE fingerprint IS NOT NULL",
  // An overlapping import reuses the original observation. Each batch keeps its own positions,
  // and withdrawing one batch leaves any other supporting batch effective.
  `CREATE TABLE discovery_repeat (
    run_id TEXT NOT NULL REFERENCES discovery_run ON DELETE CASCADE, position INTEGER NOT NULL,
    evidence_id TEXT NOT NULL REFERENCES discovery_evidence ON DELETE CASCADE, PRIMARY KEY(run_id,position)
  ) STRICT`,
  "CREATE INDEX repeat_by_evidence ON discovery_repeat(evidence_id)",
  // An overlapping archive can place the same observation in a different member.
  `CREATE TABLE discovery_member (
    run_id TEXT NOT NULL REFERENCES discovery_run ON DELETE CASCADE,
    evidence_id TEXT NOT NULL REFERENCES discovery_evidence ON DELETE CASCADE,
    member TEXT NOT NULL, PRIMARY KEY(run_id,evidence_id)
  ) STRICT`,
  // Joins can be undone. Keep the original candidate on each observation and
  // decision, and apply the current grouping to both original and repeated rows.
  // If a joined name separates, only earlier positions still pointing to the
  // same account can make this row a duplicate. Preserve exact repeats.
  `CREATE VIEW discovery_resolved AS
    SELECT e.id,e.rowid sequence,e.run_id,e.position,e.candidate_id recorded_id,
      coalesce(c.joined_id,e.candidate_id) candidate_id,
      CASE WHEN e.duplicate_of IS NOT NULL THEN (
        SELECT min(prior.position) FROM discovery_evidence prior JOIN review_candidate p ON p.id=prior.candidate_id
        WHERE prior.run_id=e.run_id AND prior.position>=e.duplicate_of AND prior.position<e.position
          AND (prior.position=e.duplicate_of OR prior.duplicate_of=e.duplicate_of)
          AND coalesce(p.joined_id,p.id)=coalesce(c.joined_id,c.id)
      ) END duplicate_of,e.origin,e.fingerprint,e.data
    FROM discovery_evidence e LEFT JOIN review_candidate c ON c.id=e.candidate_id`,
  `CREATE VIEW discovery_batch AS
    SELECT id,run_id,position,candidate_id,duplicate_of,origin,data FROM discovery_resolved UNION ALL
    SELECT e.id,d.run_id,d.position,e.candidate_id,e.duplicate_of,e.origin,e.data
      FROM discovery_repeat d JOIN discovery_resolved e ON e.id=d.evidence_id`,
  `CREATE VIEW discovery_current AS
    SELECT e.id,e.sequence,coalesce(active.position,e.position) position,
      e.recorded_id,e.candidate_id,e.duplicate_of,e.origin,e.data,coalesce(active.run_id,e.run_id) run_id
    FROM discovery_resolved e JOIN discovery_run r ON r.id=e.run_id
    LEFT JOIN discovery_repeat active ON active.rowid=CASE WHEN r.withdrawn IS NOT NULL AND e.fingerprint IS NOT NULL
      THEN (SELECT d.rowid FROM discovery_repeat d JOIN discovery_run s ON s.id=d.run_id
        WHERE d.evidence_id=e.id AND s.withdrawn IS NULL ORDER BY d.rowid LIMIT 1) END`,
  // A decision keeps the source the reviewer saw, even when another batch
  // later becomes the only remaining occurrence of the same evidence.
  `CREATE TABLE review_decision (
    id TEXT PRIMARY KEY, candidate_id TEXT NOT NULL REFERENCES review_candidate ON DELETE CASCADE,
    run_id TEXT NOT NULL REFERENCES discovery_run ON DELETE CASCADE,
    evidence_id TEXT NOT NULL REFERENCES discovery_evidence ON DELETE CASCADE, version INTEGER NOT NULL,
    state TEXT NOT NULL, account_id TEXT, actor INTEGER NOT NULL, decided INTEGER NOT NULL,
    reason TEXT NOT NULL, UNIQUE(candidate_id,version)
  ) STRICT`,
  "CREATE INDEX decision_history ON review_decision(decided DESC,id DESC)",
  `CREATE TABLE review_receipt (
    token TEXT NOT NULL, actor INTEGER NOT NULL, party_id TEXT NOT NULL REFERENCES party ON DELETE CASCADE,
    action TEXT NOT NULL, revision INTEGER NOT NULL, PRIMARY KEY(token,actor)
  ) STRICT`,
  // Also cover ordinary Unlink, transfer, join and undo outside the review panel.
  `CREATE TRIGGER withdraw_claim AFTER DELETE ON claim BEGIN
    INSERT INTO review_decision(id,candidate_id,evidence_id,run_id,version,state,account_id,actor,decided,reason)
      SELECT lower(hex(randomblob(16))),c.id,c.evidence_id,e.run_id,c.version+1,'withdrawn',c.linked_id,0,
        CAST(unixepoch('subsec')*1000 AS INTEGER),'ownershipChanged'
      FROM review_candidate c JOIN discovery_current e ON e.id=c.evidence_id
      WHERE c.linked_id=OLD.account_id AND c.party_id=OLD.party_id AND c.state='accepted';
    UPDATE review_candidate SET state='withdrawn',version=version+1,updated=CAST(unixepoch('subsec')*1000 AS INTEGER)
      WHERE linked_id=OLD.account_id AND party_id=OLD.party_id AND state='accepted';
  END`,
  // Only the last known text exists at upgrade time. Preserve that limitation on the first observation.
  ...A.flatMap(["post", "comment"], (kind) => {
    const column = kind === "post" ? "caption" : "text";
    return [
      `CREATE TABLE social_${kind}_history (
        subject_id TEXT NOT NULL REFERENCES social_${kind} ON DELETE CASCADE,
        version INTEGER NOT NULL, body TEXT NOT NULL, acquired INTEGER NOT NULL, legacy INTEGER NOT NULL,
        PRIMARY KEY(subject_id,version)
      ) STRICT`,
      `INSERT INTO social_${kind}_history SELECT id,1,${column},CAST(unixepoch('subsec')*1000 AS INTEGER),1 FROM social_${kind}`,
      `CREATE TRIGGER social_${kind}_initial AFTER INSERT ON social_${kind} BEGIN
        INSERT INTO social_${kind}_history VALUES(NEW.id,1,NEW.${column},CAST(unixepoch('subsec')*1000 AS INTEGER),0);
      END`,
      `CREATE TRIGGER social_${kind}_changed AFTER UPDATE OF ${column} ON social_${kind}
        WHEN OLD.${column}<>NEW.${column} BEGIN
        INSERT INTO social_${kind}_history SELECT NEW.id,coalesce(max(version),0)+1,NEW.${column},
          CAST(unixepoch('subsec')*1000 AS INTEGER),0 FROM social_${kind}_history WHERE subject_id=NEW.id;
      END`,
    ];
  }),
  "PRAGMA user_version=22",
];

/**
 * Give every uninterrupted visit in a video one lead face, so that a decision reaches all of its
 * frames. Pictures and embeddings move out of the rows that every list and comparison reads.
 *
 * **Example** (Check the visit migration version)
 *
 * ```ts
 * import { twentyThirdSchema } from "./PartySchema.js"
 * export const advancesVersion = twentyThirdSchema.at(-1) === "PRAGMA user_version=23"
 * ```
 *
 * @category migrations
 * @since 0.0.0
 */
export const twentyThirdSchema: ReadonlyArray<string> = [
  // An interrupted job runs again from the start and discards these anyway.
  "DELETE FROM face_sample WHERE staging IS NOT NULL",
  `CREATE TABLE face_crop (
    face_id TEXT PRIMARY KEY REFERENCES face_sample ON DELETE CASCADE, value TEXT NOT NULL
  ) STRICT`,
  "INSERT INTO face_crop SELECT id,crop FROM face_sample",
  "ALTER TABLE face_sample DROP COLUMN crop",
  `CREATE TABLE face_vector (
    face_id TEXT PRIMARY KEY REFERENCES face_sample ON DELETE CASCADE, value TEXT NOT NULL
  ) STRICT`,
  "INSERT INTO face_vector SELECT id,vector FROM face_sample",
  "ALTER TABLE face_sample DROP COLUMN vector",
  "ALTER TABLE face_sample ADD COLUMN moment TEXT NOT NULL DEFAULT ''",
  // Frames share a visit only when they had the same answers. Then the upgrade neither hides nor shows a
  // face, and nobody is suggested again for a frame that was already said to show someone else.
  `WITH frames AS (
    SELECT f.*,EXISTS(SELECT 1 FROM face_ignore g WHERE g.face_id=f.id) ignored,coalesce((
      SELECT group_concat(party_id) FROM (SELECT party_id FROM face_rejection WHERE face_id=f.id ORDER BY party_id)
    ),'') rejected FROM face_sample f
  ), steps AS (
    SELECT *,coalesce(seconds-lag(seconds) OVER (
      PARTITION BY item_id,cluster,party_id,ignored,rejected ORDER BY seconds,id)>3.5,0) gap FROM frames
  ), visits AS (
    SELECT *,sum(gap) OVER (PARTITION BY item_id,cluster,party_id,ignored,rejected ORDER BY seconds,id) visit FROM steps
  ), leads AS (
    SELECT id,first_value(id) OVER (PARTITION BY item_id,cluster,party_id,ignored,rejected,visit
      ORDER BY approved DESC,score DESC,seconds,id) lead FROM visits
  ) UPDATE face_sample SET moment=leads.lead FROM leads WHERE leads.id=face_sample.id`,
  "DELETE FROM face_ignore WHERE face_id NOT IN (SELECT moment FROM face_sample)",
  "CREATE INDEX face_moment ON face_sample(moment)",
  "CREATE INDEX face_representative ON face_sample(id) WHERE id=cluster",
  "CREATE INDEX face_reference ON face_sample(id) WHERE approved=1",
  `ALTER TABLE face_job ADD COLUMN
    reason TEXT CHECK(reason IN ('unreadable','large','changed','engine','unknown'))`,
  "UPDATE face_job SET reason='unknown' WHERE state='failed'",
  "CREATE INDEX face_reason ON face_job(item_id) WHERE reason IS NOT NULL",
  "PRAGMA user_version=23",
];

/**
 * Record owners, approvals, exceptions and file checks of download batches.
 *
 * **Example** (Check the download plan migration version)
 *
 * ```ts
 * import { twentyFourthSchema } from "./PartySchema.js"
 * export const advancesVersion = twentyFourthSchema.at(-1) === "PRAGMA user_version=24"
 * ```
 *
 * @category migrations
 * @since 0.0.0
 */
export const twentyFourthSchema: ReadonlyArray<string> = [...downloadPlanSchema, "PRAGMA user_version=24"];

// Keep the durable update apart from ephemeral mapping history and renderer pages.
// Its receipts identify the exact posts even after later changes in the gallery.
const partyUpdateSchema = [
  `CREATE TABLE party_update (
    id TEXT PRIMARY KEY, party_id TEXT NOT NULL REFERENCES party(id) ON DELETE CASCADE,
    request_id TEXT NOT NULL UNIQUE, started INTEGER NOT NULL, body TEXT NOT NULL CHECK(json_valid(body))
  ) STRICT`,
  "CREATE INDEX party_update_latest ON party_update(party_id,started DESC)",
  `CREATE TABLE party_update_post (
    update_id TEXT NOT NULL REFERENCES party_update(id) ON DELETE CASCADE,
    account_id TEXT NOT NULL, mapped_id TEXT NOT NULL,
    result TEXT NOT NULL CHECK(result IN ('added','restored','partial','missing','unverified')),
    PRIMARY KEY(update_id,result,mapped_id,account_id)
  ) STRICT`,
  `CREATE TABLE party_update_reader (
    request_id TEXT PRIMARY KEY, update_id TEXT NOT NULL REFERENCES party_update(id) ON DELETE CASCADE,
    account_id TEXT NOT NULL, version INTEGER NOT NULL, link TEXT NOT NULL
  ) STRICT`,
  `CREATE TABLE party_update_file (
    update_id TEXT NOT NULL REFERENCES party_update(id) ON DELETE CASCADE, digest TEXT NOT NULL,
    result TEXT NOT NULL CHECK(result IN ('added','restored')), PRIMARY KEY(update_id,digest)
  ) STRICT`,
];

/**
 * Let a party stop the updates of one linked account. The choice belongs to the claim and goes with it, so a later
 * owner starts without it. A correction that ended a stopped claim keeps note of that, and its undo stops it again.
 * Every claim without a row in `claim_updates` can be updated, as before.
 *
 * **Example** (Check the update choice migration version)
 *
 * ```ts
 * import { twentyFifthSchema } from "./PartySchema.js"
 * export const advancesVersion = twentyFifthSchema.at(-1) === "PRAGMA user_version=25"
 * ```
 *
 * @category migrations
 * @since 0.0.0
 */
export const twentyFifthSchema: ReadonlyArray<string> = [
  ...partyUpdateSchema,
  `CREATE TABLE claim_updates (
    account_id TEXT PRIMARY KEY REFERENCES claim ON DELETE CASCADE,
    stopped INTEGER NOT NULL CHECK(stopped IN (0,1)), version INTEGER NOT NULL DEFAULT 1
  ) STRICT`,
  "CREATE TABLE correction_stopped(correction_id TEXT PRIMARY KEY REFERENCES correction ON DELETE CASCADE) STRICT",
  "PRAGMA user_version=25",
];

// Only repeated listings occupy space. Exact-ID reads and file operations still
// use mapped_page. The two views apply the same rule before counts and paging.
const twentySixthSchema = [
  // Older receipts know only the per-download path count. Never keep a forgotten member's ID or path.
  "ALTER TABLE forgotten_file ADD COLUMN copies INTEGER CHECK(copies>0)",
  `CREATE TABLE repeated_listing(
    mapped_id TEXT PRIMARY KEY REFERENCES mapped_post ON DELETE CASCADE,
    shown_id TEXT NOT NULL REFERENCES mapped_post ON DELETE CASCADE
  ) STRICT, WITHOUT ROWID`,
  "CREATE INDEX repeated_shown ON repeated_listing(shown_id)",
  `CREATE VIEW post_page AS SELECT * FROM mapped_page WHERE mapped_id NOT IN (SELECT mapped_id FROM repeated_listing)`,
  `CREATE VIEW post_account AS SELECT * FROM mapped_account WHERE mapped_id NOT IN (SELECT mapped_id FROM repeated_listing)`,
  `CREATE TRIGGER listing_change AFTER UPDATE OF observed_id,post,url,media,author,published ON mapped_post
    WHEN NEW.observed_id<>OLD.observed_id OR NEW.post<>OLD.post OR NEW.url<>OLD.url OR NEW.media IS NOT OLD.media
      OR NEW.author IS NOT OLD.author OR NEW.published IS NOT OLD.published BEGIN
    INSERT INTO dirty_map VALUES(NEW.id) ON CONFLICT DO NOTHING;
    INSERT INTO dirty_map SELECT id FROM mapped_post WHERE post=OLD.post AND observed_id=OLD.observed_id
      ON CONFLICT DO NOTHING; END`,
  `CREATE TRIGGER listing_remove BEFORE DELETE ON mapped_post BEGIN
    INSERT INTO dirty_map SELECT id FROM mapped_post WHERE post=OLD.post AND observed_id=OLD.observed_id AND id<>OLD.id
      ON CONFLICT DO NOTHING; END`,
  `CREATE TRIGGER listing_member_remove AFTER DELETE ON mapped_member BEGIN
    INSERT INTO dirty_map VALUES(OLD.mapped_id) ON CONFLICT DO NOTHING; END`,
  `INSERT OR IGNORE INTO dirty_map SELECT min(id) FROM mapped_post
    WHERE post<>'' GROUP BY post,observed_id HAVING count(*)>1`,
  "PRAGMA user_version=26",
];

/**
 * Keep the external source that a mapped post names for its media. One post names at most one source, and several posts
 * can name the same one.
 *
 * **Example** (Check the linked media migration version)
 *
 * ```ts
 * import { twentySeventhSchema } from "./PartySchema.js"
 * export const advancesVersion = twentySeventhSchema.at(-1) === "PRAGMA user_version=27"
 * ```
 *
 * @category migrations
 * @since 0.0.0
 */
export const twentySeventhSchema: ReadonlyArray<string> = [
  `CREATE TABLE mapped_link (
    mapped_id TEXT PRIMARY KEY REFERENCES mapped_post ON DELETE CASCADE,
    site TEXT, post TEXT, url TEXT, author TEXT,
    CHECK((site IS NULL)=(post IS NULL) AND (post IS NULL OR url IS NOT NULL))
  ) STRICT`,
  "PRAGMA user_version=27",
];

/**
 * List the statements needed to upgrade an existing library or seed a fresh one.
 * Face preview builds used versions 15–17 for a different sequence of tables.
 *
 * **Example** (Create an empty library for a packaged check)
 *
 * ```ts
 * import { migrationStatements } from "./PartySchema.js"
 * export const fresh = migrationStatements({ current: 0, preview: false })
 * ```
 *
 * @category migrations
 * @since 0.0.0
 */
export const migrationStatements = ({
  current,
  preview,
}: {
  readonly current: number;
  readonly preview: boolean;
}): ReadonlyArray<string> => [
  ...(current === 0 ? initialSchema : []),
  ...(current < 2 ? secondSchema : []),
  ...(current < 3 ? thirdSchema : []),
  ...(current < 4 ? fourthSchema : []),
  ...(current < 5 ? fifthSchema : []),
  ...(current < 6 ? sixthSchema : []),
  ...(current < 7 ? seventhSchema : []),
  ...(current < 8 ? eighthSchema : []),
  ...(current < 9 ? ninthSchema : []),
  ...(current < 10 ? tenthSchema : []),
  ...(current < 11 ? eleventhSchema : []),
  ...(current < 12 ? twelfthSchema : []),
  ...(current < 13 ? thirteenthSchema : []),
  ...(current < 14 ? fourteenthSchema : []),
  ...(current < 15 || (preview && current < 17) ? fifteenthSchema : []),
  ...(current < 16 || preview ? sixteenthSchema : []),
  ...(current < 17 || preview ? seventeenthSchema : []),
  ...(current < 18 && !preview ? eighteenthSchema : []),
  ...(current < 19 && !(preview && current >= 16) ? nineteenthSchema : []),
  ...(current < 20 ? twentiethSchema : []),
  ...(current < 21 ? twentyFirstSchema : []),
  ...(current < 22 ? twentySecondSchema : []),
  ...(current < 23 ? twentyThirdSchema : []),
  ...(current < 24 ? twentyFourthSchema : []),
  ...(current < 25 ? twentyFifthSchema : []),
  ...(current < 26 ? twentySixthSchema : []),
  ...(current < 27 ? twentySeventhSchema : []),
];
