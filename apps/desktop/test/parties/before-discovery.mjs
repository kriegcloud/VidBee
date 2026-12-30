import * as Effect from 'effect/Effect'
import { downloadSchema } from '../../src/main/lib/parties/PartyDownloadSchema.js'

/** Bring back the batch tables of v23, without what saved download plans added. Some fixtures have dropped them already. */
export const beforePlans = Effect.fnUntraced(function* (db) {
  yield* beforePartyUpdate(db)
  yield* db.exec('DROP TABLE download_part')
  const batches = "SELECT count(*) n FROM sqlite_master WHERE type='table' AND name='download_item'"
  if ((yield* db.number(batches)) === 0) {
    return
  }
  yield* db.exec('DROP TABLE download_item')
  yield* db.exec('DROP TABLE download_batch')
  for (const statement of downloadSchema) {
    yield* db.exec(statement)
  }
})

/** Before version 26. */
export const beforePostCounts = Effect.fnUntraced(function* (db) {
  yield* db.exec('DROP TABLE IF EXISTS mapped_link')
  const copies = "SELECT count(*) n FROM pragma_table_info('forgotten_file') WHERE name='copies'"
  if ((yield* db.number(copies)) > 0) {
    yield* db.exec('ALTER TABLE forgotten_file DROP COLUMN copies')
  }
  yield* db.exec('DROP VIEW IF EXISTS post_page')
  yield* db.exec('DROP VIEW IF EXISTS post_account')
  yield* db.exec('DROP TRIGGER IF EXISTS listing_change')
  yield* db.exec('DROP TRIGGER IF EXISTS listing_remove')
  yield* db.exec('DROP TRIGGER IF EXISTS listing_member_remove')
  yield* db.exec('DROP TABLE IF EXISTS repeated_listing')
})

/** Before version 25. */
export const beforeAccountUpdates = Effect.fnUntraced(function* (db) {
  yield* beforePostCounts(db)
  yield* db.exec('DROP TABLE IF EXISTS claim_updates')
  yield* db.exec('DROP TABLE IF EXISTS correction_stopped')
})

// The downgrade fixtures start with a fresh database. Remove the current additions
// so the old schema goes through the same migration as a real pre-review library.
export const beforePartyUpdate = Effect.fnUntraced(function* (db) {
  yield* beforeAccountUpdates(db)
  yield* db.exec('DROP TABLE party_update_reader')
  yield* db.exec('DROP TABLE party_update_file')
  yield* db.exec('DROP TABLE party_update_post')
  yield* db.exec('DROP TABLE party_update')
})

export const beforeDiscovery = Effect.fnUntraced(function* (db) {
  for (const trigger of [
    'withdraw_claim',
    'social_post_initial',
    'social_post_changed',
    'social_comment_initial',
    'social_comment_changed'
  ]) {
    yield* db.exec(`DROP TRIGGER ${trigger}`)
  }
  yield* db.exec('DROP VIEW discovery_current')
  yield* db.exec('DROP VIEW discovery_batch')
  yield* db.exec('DROP VIEW discovery_resolved')
  for (const table of [
    'friend_selection',
    'connection_origin',
    'social_post_history',
    'social_comment_history',
    'review_receipt',
    'review_decision',
    'discovery_member',
    'discovery_repeat',
    'discovery_evidence',
    'review_candidate',
    'discovery_coverage',
    'discovery_run'
  ]) {
    yield* db.exec(`DROP TABLE ${table}`)
  }
  yield* beforePlans(db)
})
