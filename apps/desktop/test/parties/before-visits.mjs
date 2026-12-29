import * as Effect from 'effect/Effect'
import { beforeAccountUpdates } from './before-discovery.mjs'

// Give the faces back the shape that they had up to version 22, before a video showed whole visits.
// SQLite checks every view when a column goes, so call this before a table that a view names is dropped.
export const beforeVisits = Effect.fnUntraced(function* (db) {
  yield* beforeAccountUpdates(db)
  for (const index of ['face_moment', 'face_representative', 'face_reference', 'face_reason']) {
    yield* db.exec(`DROP INDEX ${index}`)
  }
  for (const column of ['crop', 'vector']) {
    yield* db.exec(`ALTER TABLE face_sample ADD COLUMN ${column} TEXT NOT NULL DEFAULT ''`)
    yield* db.exec(
      `UPDATE face_sample SET ${column}=(SELECT value FROM face_${column} WHERE face_id=id)`
    )
    yield* db.exec(`DROP TABLE face_${column}`)
  }
  yield* db.exec('ALTER TABLE face_sample DROP COLUMN moment')
  yield* db.exec('ALTER TABLE face_job DROP COLUMN reason')
})
