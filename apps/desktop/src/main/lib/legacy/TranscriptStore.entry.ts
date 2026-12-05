import { randomUUID } from 'node:crypto'
import { runtimeForHandle } from '@vidbee/db/legacy'
import { makeWith } from '@vidbee/transcription/TranscriptStore.layer'
import { TranscriptStore as StoreService } from '@vidbee/transcription/TranscriptStore.service'
import {
  attachTranscriptStore,
  runTranscriptStoreSync
} from '@vidbee/transcription-legacy/attachments'
import * as Context from 'effect/Context'
import * as Effect from 'effect/Effect'
import * as Layer from 'effect/Layer'
import { SqlClient } from 'effect/sql/SqlClient'
import { getDatabaseConnection } from '../database'

const acquire = (sql: SqlClient) => {
  const context = Context.make(SqlClient, sql)
  const store = runTranscriptStoreSync(
    makeWith(Effect.sync(Date.now), Effect.sync(randomUUID)),
    context
  )
  runTranscriptStoreSync(store.applySchema, context)
  return { store, facade: attachTranscriptStore(store, context, runTranscriptStoreSync) }
}

let owner: ReturnType<typeof acquire> | undefined

const getOwner = () => {
  if (owner !== undefined) {
    return owner
  }
  const { sqlite } = getDatabaseConnection()
  const sql = runtimeForHandle(sqlite).runSync(SqlClient)
  owner = acquire(sql)
  return owner
}

export const getTranscriptStore = () => getOwner().facade
export const ownsTranscriptStore = (store: unknown): boolean =>
  owner !== undefined && owner.facade === store
export const getNativeTranscriptStore = () => getOwner().store

// Build on demand so referring to this Layer during startup does not open the database.
export const transcriptStoreLayer = Layer.effect(StoreService)(
  Effect.sync(getNativeTranscriptStore)
)
