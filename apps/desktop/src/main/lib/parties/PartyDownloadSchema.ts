/**
 * Store immutable review selections and their queue handoffs in the party database.
 * Only pending and active rows reserve a download across batches.
 *
 * **Example** (Include the tables before advancing the store version)
 * ```ts
 * import { downloadSchema } from "./PartyDownloadSchema.js"
 * export const migration = [...downloadSchema, "PRAGMA user_version=10"]
 * ```
 * @category migrations
 * @since 0.0.0
 */
export const downloadSchema: ReadonlyArray<string> = [
  `CREATE TABLE download_batch (
    id TEXT PRIMARY KEY, scope TEXT NOT NULL, created INTEGER NOT NULL,
    phase TEXT NOT NULL CHECK(phase IN ('preview','running','paused','cancelled','complete')),
    reason TEXT, client INTEGER, session TEXT, turn INTEGER NOT NULL DEFAULT 0
  ) STRICT`,
  "CREATE INDEX download_turn ON download_batch(phase,turn,created,id)",
  "CREATE INDEX download_clock ON download_batch(turn)",
  `CREATE TABLE download_item (
    batch TEXT NOT NULL REFERENCES download_batch(id) ON DELETE CASCADE,
    identity TEXT NOT NULL, party TEXT NOT NULL, round INTEGER NOT NULL,
    candidate TEXT NOT NULL, target TEXT NOT NULL, task TEXT NOT NULL UNIQUE,
    state TEXT NOT NULL CHECK(state IN ('preview','pending','active','completed','failed','skipped')),
    retry INTEGER NOT NULL DEFAULT 0, PRIMARY KEY(batch,identity)
  ) STRICT`,
  "CREATE UNIQUE INDEX download_reserved ON download_item(identity) WHERE state IN ('pending','active')",
  "CREATE INDEX download_next ON download_item(batch,state,round)",
  "CREATE INDEX download_active ON download_item(state,batch)",
  "CREATE INDEX download_party ON download_item(party,batch)",
];
/**
 * Keep every owner of a shared download, what was approved, why a download was held and what the file check found.
 * Batches of earlier versions stay untracked. Nobody recorded their other owners or checked their files.
 *
 * **Example** (Add the columns to an existing library)
 * ```ts
 * import { downloadPlanSchema } from "./PartyDownloadSchema.js"
 * export const migration = [...downloadPlanSchema, "PRAGMA user_version=24"]
 * ```
 * @category migrations
 * @since 0.0.0
 */
export const downloadPlanSchema: ReadonlyArray<string> = [
  "ALTER TABLE download_batch ADD COLUMN tracked INTEGER NOT NULL DEFAULT 0",
  "ALTER TABLE download_item ADD COLUMN reason TEXT",
  "ALTER TABLE download_item ADD COLUMN path TEXT NOT NULL DEFAULT ''",
  "ALTER TABLE download_item ADD COLUMN owners INTEGER NOT NULL DEFAULT 1",
  "ALTER TABLE download_item ADD COLUMN conflict TEXT",
  "ALTER TABLE download_item ADD COLUMN gallery INTEGER NOT NULL DEFAULT 0",
  "ALTER TABLE download_item ADD COLUMN files INTEGER",
  "ALTER TABLE download_item ADD COLUMN replaces TEXT",
  "ALTER TABLE download_item ADD COLUMN checked TEXT",
  "ALTER TABLE download_item ADD COLUMN looked INTEGER",
  "ALTER TABLE download_item ADD COLUMN found INTEGER",
  "ALTER TABLE download_item ADD COLUMN gone INTEGER",
  "ALTER TABLE download_item ADD COLUMN expected INTEGER",
  "UPDATE download_item SET path=target->>'$.path'",
  "CREATE INDEX download_check ON download_item(checked) WHERE checked IN ('waiting','unavailable')",
  // A part keeps its own candidate and target only when its party would save the download in another folder.
  `CREATE TABLE download_part (
    task TEXT NOT NULL REFERENCES download_item(task) ON DELETE CASCADE,
    party TEXT NOT NULL, account TEXT NOT NULL, mapped TEXT NOT NULL, batch TEXT NOT NULL,
    post TEXT NOT NULL, listing TEXT NOT NULL, profile TEXT NOT NULL, site TEXT NOT NULL, url TEXT NOT NULL,
    path TEXT NOT NULL, candidate TEXT, target TEXT
  ) STRICT`,
  "CREATE INDEX download_part_task ON download_part(task,party)",
  "CREATE INDEX download_owner ON download_part(batch,party,site,post,task)",
];
