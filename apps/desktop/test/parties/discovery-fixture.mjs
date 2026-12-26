import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect } from '@effect/vitest'
import * as Effect from 'effect/Effect'
import * as S from 'effect/Schema'
import {
  makePartyStorage,
  withPartyChangeStore
} from '../../src/main/lib/legacy/PartyStorage.driver.js'
import { Command } from '../../src/main/lib/parties/PartyChangeWorker.model.js'
import { makePartyServices } from '../../src/main/lib/parties/PartyServices.js'

export const fixture = Effect.fnUntraced(function* (friend) {
  const root = mkdtempSync(join(tmpdir(), 'vidbee-discovery-'))
  const storage = makePartyStorage(root)
  yield* Effect.addFinalizer(() =>
    Effect.sync(() => {
      storage.close()
      rmSync(root, { recursive: true, force: true })
    })
  )
  const build = (db) => makePartyServices({ db, storage, friend, files: {}, liveTask: () => false })
  const open = Effect.fnUntraced(function* () {
    storage.close()
    const db = yield* storage.open
    const app = build(db)
    const commit = (draft, revision, review) =>
      withPartyChangeStore(root, (store) => {
        const command = S.decodeUnknownSync(Command)({
          kind: 'commit',
          userData: root,
          draft,
          revision,
          ...(review ? { review } : {})
        })
        return build(store).directory.commit(command.draft, command.revision, command.review)
      })
    const apply = (token, client = 1) => app.directory.apply(client, token, commit)
    return { ...app, discovery: app.directory.discovery, apply }
  })
  const app = yield* open()
  yield* app.db.exec("INSERT INTO party VALUES('p','Rei','person','1'),('q','Sol','person','2')")
  yield* app.db.exec(`INSERT INTO account(id,site,handle,url) VALUES
    ('a','x','rei','https://x.com/rei'),('b','x','sol','https://x.com/sol')`)
  yield* app.db.exec("INSERT INTO claim VALUES('b','q')")
  return { ...app, root, storage, open }
})
export const failWith = Effect.fnUntraced(function* (action, code) {
  expect((yield* Effect.flip(action)).code).toBe(code)
})
export const start = (urls, requestId = 'first', accountIds = []) => ({
  partyId: 'p',
  requestId,
  urls,
  accountIds
})
export const check = (view, options = {}) => ({ partyId: 'p', view, ...options })
export const proposed = (selection, action = 'accept') => ({ partyId: 'p', action, selection })
export const decision = (candidate, action, requestId = action) => ({
  partyId: 'p',
  action,
  requestId,
  candidate
})
